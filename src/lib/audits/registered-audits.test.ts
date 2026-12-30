import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";

const migration = (file: string) => readFileSync("supabase/migrations/" + file + ".sql", "utf8");

it("corrige y retira auditorías de la organización bajo bloqueo sin volver a emitir el folio", async () => {
  const db = new PGlite();
  const [org, other, admin, creator, foreign, blocked, demo, audit, draft, improvement] =
    Array.from({length:10}, () => randomUUID());
  const table = migration("20261207193625_draft_registration_and_verified_progress")
    .match(/create table public\.iq_module_intake\([\s\S]*?create index iq_intake_actor[^;]+;/)![0];
  const save = migration("20261207203739_admin_only_draft_removal")
    .match(/CREATE OR REPLACE FUNCTION public\.iq_save_intake\([\s\S]*?end \$function\$;/)![0];
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create role service_role bypassrls;
      create table organizations(id uuid primary key);
      create table profiles(id uuid primary key, organization_id uuid, user_type text, status text,
        workspace_mode text default 'production', access_blocked boolean default false);
      create table audits(code text);
      create table improvement_projects(code text);
      create table audit_code_sequences(year int primary key, last_value int, updated_at timestamptz);
      insert into organizations values ('${org}'), ('${other}');
      insert into profiles values
        ('${creator}','${org}','internal','active','production',false),
        ('${admin}','${org}','administrator','active','production',false),
        ('${foreign}','${other}','administrator','active','production',false),
        ('${blocked}','${org}','administrator','inactive','production',true),
        ('${demo}','${org}','administrator','active','demo',false);
      grant select,update on profiles to service_role;
      grant select on audits,improvement_projects to service_role;
      grant select,insert,update on audit_code_sequences to service_role;
      ${table}
      ${save}
      ${migration("20261230193813_admin_registered_audits")}
      insert into iq_module_intake(id,organization_id,actor_id,module,payload,code,registered_at)
      values ('${draft}','${org}','${creator}','audits','{}',null,null),
             ('${improvement}','${org}','${creator}','continuous-improvement','{}','MC-2026-001',now());
    `);
    for (const role of ["anon","authenticated"]) {
      const {rows} = await db.query(`select has_function_privilege('${role}',
        'iq_admin_registered_audit(uuid,uuid,uuid,text,integer,jsonb)','execute') as exec,
        has_table_privilege('${role}','iq_registered_audit_history','select') as history`);
      expect(rows).toEqual([{exec:false,history:false}]);
    }
    await db.exec("set role service_role");
    const register = async (id:string) => (await db.query<{code:string;revision:number;registered_at:Date}>(
      "select * from iq_save_intake($1,$2,'audits',$3,'register',0,$4)", [org,creator,id,{title:"Antes"}],
    )).rows[0];
    const initial = await register(audit);
    const run = async (command:string, revision:number, actor=admin, tenant=org, id=audit, title="Después") =>
      (await db.query("select * from iq_admin_registered_audit($1,$2,$3,$4,$5,$6)",
        [tenant,actor,id,command,revision,{title}])).rows[0];
    for (const action of ["update","retire"]) {
      for (const actor of [creator,blocked,demo,foreign]) {
        await expect(run(action,2,actor)).rejects.toMatchObject({code:"42501"});
      }
      await expect(run(action,2,foreign,other)).rejects.toThrow("INTAKE_CHANGED");
      for (const id of [draft,improvement]) await expect(run(action,1,admin,org,id)).rejects.toThrow("INTAKE_CHANGED");
    }
    await expect(run("update",2,admin,org,audit," ")).rejects.toThrow("INVALID_AUDIT");
    expect(await run("update",2)).toMatchObject({id:audit, code:initial.code, registered_at:initial.registered_at,
      actor_id:creator, revision:3, deleted_at:null, payload:{title:"Después"}});
    await expect(run("update",2)).rejects.toThrow("INTAKE_CHANGED");
    await expect(run("retire",2)).rejects.toThrow("INTAKE_CHANGED");
    expect(await run("retire",3,admin,org,audit,"Ignorar")).toMatchObject({id:audit, code:initial.code,
      registered_at:initial.registered_at, actor_id:creator, revision:4, deleted_at:expect.any(Date), payload:{title:"Después"}});
    await expect(run("update",4)).rejects.toThrow("INTAKE_CHANGED");
    await expect(run("retire",4)).rejects.toThrow("INTAKE_CHANGED");
    expect((await register(randomUUID())).code).toBe(initial.code.replace(/0001$/, "0002"));
    await db.exec("reset role");
    expect((await db.query(`select revision, action, changed_by, previous_payload->>'title' as title
      from iq_registered_audit_history order by revision`)).rows).toEqual([
      {revision:2,action:"update",changed_by:admin,title:"Antes"},
      {revision:3,action:"retire",changed_by:admin,title:"Después"},
    ]);
  } finally {
    await db.close();
  }
}, 30000);
