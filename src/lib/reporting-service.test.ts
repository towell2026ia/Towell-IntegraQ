import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AccessModule } from "@/components/modules/access-module";
import { activeSession } from "./session-data";
import { accountPermissionGroups } from "./user-access-data";
import { GET as loadIntegrations, POST as saveIntegration } from "@/app/api/admin/integrations/route";
const auth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/auth-session", () => ({ getVerifiedSessionContext: auth }));
import { readFileSync } from "node:fs";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { readReport } from "./reporting-service";
import { reportingModules } from "./reporting-catalog";

vi.mock("server-only", () => ({}));

// The only transport substitute is PostgREST -> a parameterized invocation of
// the exact migration in a fresh, in-memory PostgreSQL with restricted roles.
const db = new PGlite({ extensions: { pgcrypto } });
const gateway = randomBytes(32).toString("hex");
const [org, other, admin, member, area, areaB, supplier, second, site, otherSite, foreign, customer] =
  Array.from({ length: 12 }, () => randomUUID());
const expiresAt = new Date(Date.now() + 86400000).toISOString();
const base = {
  organization: org,
  name: "IQ Test",
  description: "",
  expiresAt,
  scope: {
    internal: true,
    companies: [supplier, customer],
    sites: [site],
    companyWide: true,
    processes: [],
    departments: [],
    allProcesses: true,
    allDepartments: true,
    modules: Object.keys(reportingModules),
  },
};
const migration = readFileSync("supabase/migrations/20261218143000_reporting_v1.sql", "utf8");
type Credential = { id: string; key: string };
let cred: Credential;

async function sql<T>(statement: string, params: unknown[] = []) {
  try {
    return (await db.query<{ result: T }>(statement, params)).rows[0]?.result;
  } catch (e) {
    const err = e as { code: string; message: string; where: string };
    throw new Error(err.code + " " + err.message + " " + (err.where ?? "").split("\n")[0]);
  }
}
async function manage<T = Credential>(op: string, config: object = {}, uid = admin) {
  await db.exec("set role authenticated; set test.uid='" + uid + "'");
  try {
    return await sql<T>("select public.iq_reporting_admin($1,$2::jsonb) as result", [
      op,
      JSON.stringify(config),
    ]);
  } finally {
    await db.exec("reset role");
  }
}
async function request(mod: string, params = "", key = cred.key, method = "GET") {
  const req = new Request("https://integraq.invalid/api/v1/reporting/" + mod + "?" + params, {
    method,
    headers: { Authorization: "Bearer " + key },
  });
  const res = await readReport(req, mod);
  const body = await res.json();
  return { ...body, status: res.status };
}
async function contents() {
  return sql<string>("select md5(string_agg(t::text,'' order by t.id)) result from supplier_assessments t");
}
let before: string;

beforeAll(async () => {
  await db.exec(readFileSync("scripts/reporting-fixture.sql", "utf8"));
  await db.exec(`
    insert into organizations(id,kind,active,owning_organization_id,updated_at) values
    ('${org}','internal',true,null,now()),('${other}','internal',true,null,now()),
    ('${supplier}','supplier',true,'${org}',now()),('${second}','supplier',true,'${org}',now()),
    ('${foreign}','supplier',true,'${other}',now()),('${customer}','customer',true,'${org}',now());
    insert into external_company_sites(id,company_id,active) values
      ('${site}','${supplier}',true),('${otherSite}','${supplier}',true);
    insert into profiles(id,organization_id,user_type,workspace_mode,status,access_blocked) values
      ('${admin}','${org}','administrator','production','active',false),
      ('${member}','${org}','internal','production','active',false);
    insert into areas(id,organization_id,status,updated_at) values
      ('${area}','${org}','active',now()),('${areaB}','${org}','active',now());
    insert into processes(id,organization_id,active,area_id,updated_at) values
      ('P1','${org}',true,'${area}',now()),('P2','${org}',true,'${areaB}',now()),
      ('P3','${other}',true,null,now());
    insert into supplier_assessments(supplier_id,site_id,assessment_date,score,updated_at)
      select '${supplier}','${site}',d::date,95,'2026-04-01T00:00:00Z'
      from unnest(array['2026-01-01','2026-01-08','2026-01-31','2026-02-01','2026-03-31','2026-04-01']) d;
    insert into supplier_assessments(supplier_id,site_id,score,updated_at) values
      ('${supplier}','${otherSite}',11,now()),('${second}',null,22,now()),
      ('${foreign}',null,33,now()),('${supplier}',null,44,now()),('${second}','${site}',55,now());
    insert into iq_module_intake(organization_id,module,payload,code,registered_at,updated_at) values
      ('${org}','audits','{"auditType":"internal","processIds":["P1"]}','A1',now(),now()),
      ('${org}','audits','{"auditType":"internal","processIds":["P1","P2"]}','A2',now(),now()),
      ('${org}','audits','{"auditType":"internal","processIds":["P1"]}',null,null,now()),
      ('${org}','audits','{"auditType":"customer","customerId":"${customer}","processIds":["P1"]}','A3',now(),now()),
      ('${org}','audits','{"auditType":"surveillance","processIds":["P1"]}','A4',now(),now()),
      ('${org}','audits','{"auditType":"surveillance","processIds":["P1"]}',null,null,now()),
      ('${org}','audits','{"auditType":"standard","processIds":["P1"]}','A5',now(),now()),
      ('${org}','audits','{"auditType":"recertification","processIds":["P1"]}','A6',now(),now()),
      ('${org}','audits','{"auditType":"other_external","processIds":["P1"]}','A7',now(),now()),
      ('${org}','continuous-improvement','{"processId":"P1","target":"85"}','M',now(),now());
    insert into indicator_definitions(organization_id,workspace_mode,process_id,active,code,updated_at)
      values ('${org}','production','P1',true,'I1',now()),('${org}','demo','P1',true,'DEMO',now());
    insert into indicator_periods(indicator_id,year,quarter,scheduled_date,updated_at)
      select id,2026,'Q1','2026-01-01',now() from indicator_definitions;
    insert into indicator_evaluation_rules(indicator_id,target_value,unit,updated_at)
      select id,93,'%',now() from indicator_definitions;
    insert into indicator_results(period_id,value,evaluation_status,submitted_at,updated_at)
      select id,94,'compliant',now(),now() from indicator_periods;
    insert into audit_program_year_details(organization_id,year,risks,resources,revision,updated_at)
      values ('${org}',2026,'[{"risk":"R","action":"A"}]','X',1,now());
    insert into supplier_audit_events(supplier_id,organization_id,calendar_year,updated_at)
      values ('${supplier}','${org}',2026,now());
    insert into supplier_quality_evaluations(supplier_id,site_id,period_end,effectiveness,created_at)
      values ('${supplier}','${site}','2026-03-31',84,now());
    insert into supplier_rncp_reports(organization_id,supplier_id,status,folio,updated_at)
      values ('${org}','${supplier}','closed','R1',now()),('${org}','${supplier}','draft','R2',now());
    insert into quality_cases(external_organization_id,kind,folio,status,updated_at)
      values ('${customer}','claim','C1','open',now());
    insert into corrective_actions(organization_id,source,folio,status,updated_at)
      values ('${org}','internal','AC1','action_plan',now());
    insert into corrective_action_plans(corrective_action_id,status,updated_at)
      select id,'open',now() from corrective_actions;
    insert into controlled_documents(process_id,code,title,active,updated_at) values ('P1','D1','Test',true,now());
    insert into controlled_document_versions(document_id,status,revision,updated_at)
      select id,'current',2,now() from controlled_documents;
    insert into controlled_document_versions(document_id,status,revision,updated_at)
      select id,'pending',3,now() from controlled_documents;
    insert into positions(id,organization_id,name,level,active,updated_at) values ('JOB1','${org}','Job',2,true,now());
    insert into form_definitions(registration_number,process_id,studio) values
      ('SYS-METROLOGY-WORKSPACE','P1',false),('SYS-RYO-WORKSPACE-2025','P1',false);
    insert into form_records(form_id,status,record_number,values,updated_at)
      select id,'active','METROLOGY-WORKSPACE',
        '{"assets":[{"id":"1","name":"instrument","publicToken":"private-test"}],"reports":[{"id":"x","assetId":"1","result":"accepted","completedAt":"2026-02-01","signatureDataUrl":"private-test"}]}',now()
      from form_definitions where registration_number='SYS-METROLOGY-WORKSPACE';
    insert into form_records(form_id,status,record_number,values,updated_at)
      select id,'active','RYO-WORKSPACE-2025',
        '{"risks":[{"id":"r","code":"R1","processId":"P1","status":"review","initial":{"sod":30}},{"id":"d","code":"R2","processId":"P1","status":"draft"}]}',now()
      from form_definitions where registration_number='SYS-RYO-WORKSPACE-2025';
  `);
  before = await contents();
  await db.exec(migration);
  await db.exec(readFileSync("supabase/migrations/20261230191858_audit_surveillance_reporting.sql", "utf8"));
  expect(await sql("select count(*)::int result from user_permission_overrides")).toBe(0);
  await expect(manage("list")).rejects.toThrow("42501");
  await db.query("insert into iq_reporting.gateway(fingerprint) values ($1)", [
    createHash("sha256").update(gateway).digest(),
  ]);
  await db.query(
    "insert into user_permission_overrides(user_id,permission_id,allowed) select $1,id,true from permissions where code='integraciones.administrar'",
    [admin],
  );
  cred = await manage("create", base);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://test.invalid");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "isolated");
  vi.stubEnv("INTEGRAQ_REPORTING_GATEWAY_SECRET", gateway);
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    if (url.hostname !== "test.invalid") throw new Error("Unexpected network");
    const { gateway_secret, client, proof, resource, filters, failure } = JSON.parse(String(init.body));
    await db.exec("set role anon");
    try {
      const result = await sql("select public.iq_reporting_page($1,$2,$3,$4,$5,$6) result", [
        gateway_secret,
        client,
        proof,
        resource,
        JSON.stringify(filters),
        failure,
      ]);
      return Response.json(result);
    } finally {
      await db.exec("reset role");
    }
  });
}, 30000);
afterAll(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await db.close();
});
describe("Reporting V1 · HTTP + PostgreSQL aislado", () => {
  it("integra la facultad individual, la pestaña y el control de sesión sin herencia automática", async () => {
    const permissions = { "usuarios.ver": true, "usuarios.administrar_permisos": true };
    const session = {
      ...activeSession,
      userType: "Administrador" as const,
      workspaceMode: "production" as const,
      specificPermissions: permissions,
    };
    const allowed = {
      ...session,
      specificPermissions: { ...permissions, "integraciones.administrar": true },
    };
    expect(renderToStaticMarkup(createElement(AccessModule, { session }))).not.toContain(
      "Integraciones y API",
    );
    expect(renderToStaticMarkup(createElement(AccessModule, { session: allowed }))).toContain(
      "Integraciones y API",
    );
    const groups = accountPermissionGroups(null, "Administrador", [], permissions);
    expect(
      groups.flatMap((g) => g.rows).find((r) => r.specific === "integraciones.administrar")?.enabled,
    ).toBe(false);
    const endpoint = "https://integraq.invalid/api/admin/integrations";
    auth.mockResolvedValueOnce(null).mockResolvedValueOnce({ session });
    expect((await loadIntegrations(new Request(endpoint))).status).toBe(403);
    expect((await loadIntegrations(new Request(endpoint))).status).toBe(403);
    auth.mockResolvedValue({
      session: allowed,
      supabase: {
        rpc: async (name: string, args: { op: string; config: object }) => {
          if (name !== "iq_reporting_admin") throw Error();
          return { data: await manage(args.op, args.config) };
        },
      },
    });
    const create = (origin: string) =>
      saveIntegration(
        new Request(endpoint, {
          method: "POST",
          headers: { origin, "Content-Type": "application/json" },
          body: JSON.stringify({ op: "create", config: base }),
        }),
      );
    expect((await create("https://other.invalid")).status).toBe(403);
    const response = await create("https://integraq.invalid");
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    const { key } = await response.json();
    expect(typeof key === "string" && key.length === 109).toBe(true);
    const list = await loadIntegrations(new Request(endpoint));
    expect(list.status).toBe(200);
    expect((await list.text()).includes(key)).toBe(false);
  });
  it("deniega la administración sin facultad, con sesión revocada o empresa ajena", async () => {
    await expect(manage("list", {}, member)).rejects.toThrow("42501");
    await db.exec("set test.revoked='true'");
    await expect(manage("list")).rejects.toThrow("42501");
    await db.exec("reset test.revoked; set test.denied='true'");
    await expect(manage("create", base)).rejects.toThrow("42501");
    await db.exec("reset test.denied");
    await expect(manage("create", { ...base, organization: other })).rejects.toThrow("22023");
    await expect(
      manage("create", { ...base, scope: { ...base.scope, companies: [foreign] } }),
    ).rejects.toThrow("22023");
    expect(
      await sql("select has_table_privilege('iq_reporting_reader','supplier_assessments','UPDATE') result"),
    ).toBe(false);
    await db.exec("set role authenticated");
    try {
      await expect(
        sql(
          "insert into user_permission_overrides(user_id,permission_id,allowed) values ($1,'de168d64-f2a7-4ab2-9e37-914b3080631a',true)",
          [member],
        ),
      ).rejects.toThrow("42501");
    } finally {
      await db.exec("reset role");
    }
    await db.exec("set role anon");
    try {
      await expect(sql("select public.iq_reporting_admin('list') result")).rejects.toThrow("42501");
      await expect(sql("select public.iq_reporting_page('',null,null,'rncp','{}',0) result")).rejects.toThrow(
        "42501",
      );
      await expect(sql("select id from iq_reporting.clients")).rejects.toThrow("42501");
    } finally {
      await db.exec("reset role");
    }
  });
  it("R2-11 limita la concesión explícita al administrador y a su organización", async () => {
    const otherAdmin = randomUUID();
    const decision = async (uid: string, tenant: string | null) => {
      await db.exec("set role authenticated; set test.uid='" + uid + "'");
      try {
        return await sql<boolean>(
          "select public.has_permission('integraciones.administrar',$1::uuid) result",
          [tenant],
        );
      } finally {
        await db.exec("reset role");
      }
    };
    await db.query(
      "insert into profiles(id,organization_id,user_type,workspace_mode,status,access_blocked) values ($1,$2,'administrator','production','active',false)",
      [otherAdmin, other],
    );
    expect(await decision(admin, org)).toBe(true);
    expect(await decision(admin, other)).toBe(false);
    expect(await decision(admin, null)).toBe(false);
    expect(await decision(otherAdmin, other)).toBe(false);
    await expect(manage("list", {}, otherAdmin)).rejects.toThrow("42501");

    // Grants to an internal member or a second administrator cannot transfer ownership.
    await db.query(
      "insert into user_permission_overrides(user_id,permission_id,allowed) select p.id,k.id,true from profiles p cross join permissions k where p.id in ($1,$2) and k.code='integraciones.administrar'",
      [otherAdmin, member],
    );
    expect(await decision(member, org)).toBe(false);
    await expect(manage("list", {}, member)).rejects.toThrow("42501");
    expect(await decision(otherAdmin, other)).toBe(true);
    expect(await decision(otherAdmin, org)).toBe(false);
    const catalog = await manage<{ clients: unknown[] }>("list", {}, otherAdmin);
    expect(catalog.clients).toHaveLength(0);
    for (const op of ["history", "rotate", "revoke"]) {
      await expect(manage(op, { id: cred.id, revision: 1, expiresAt }, otherAdmin)).rejects.toThrow("42501");
    }
    expect((await request("indicators")).status).toBe(200);
    await db.query("update user_permission_overrides set allowed=false where user_id=$1", [otherAdmin]);
    expect(await decision(otherAdmin, other)).toBe(false);
    await expect(manage("list", {}, otherAdmin)).rejects.toThrow("42501");
  });
  it("consulta los 21 recursos con la misma migración y excluye borradores y secretos", async () => {
    const spec = JSON.parse(readFileSync("docs/reporting-v1.openapi.json", "utf8"));
    expect(Object.keys(spec.paths)).toEqual(Object.keys(reportingModules).map((s) => "/" + s));
    for (const slug of Object.keys(reportingModules)) {
      const res = await request(slug);
      expect(res.status, slug).toBe(200);
      expect(res.items.length, slug).toBeGreaterThan(0);
      const defs = spec.components.schemas;
      const schema = defs[slug].properties.items.items.allOf[1];
      for (const item of res.items) {
        const templates = schema.oneOf ?? [schema];
        const template = templates.find(
          (v: { properties: { source: { const: string } } }) => v.properties.source.const === item.source,
        );
        expect(Object.keys(item).sort()).toEqual([...defs.Record.required, "data"].sort());
        expect(Object.keys(item.data).sort()).toEqual([...template.properties.data.required].sort());
        for (const [field, value] of Object.entries(item.data)) {
          const prop = template.properties.data.properties[field];
          const kind = value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
          expect(
            [prop.type].flat().some((t) => t === kind || (t === "integer" && Number.isInteger(value))),
            slug + "." + field,
          ).toBe(true);
        }
      }
      expect(JSON.stringify(res).includes("private-test")).toBe(false);
    }
    expect((await request("audits")).items).toHaveLength(2);
    const external = (await request("external-audits")).items;
    expect(external.map((item: { data: { type: string } }) => item.data.type).sort()).toEqual(
      ["customer", "other_external", "recertification", "standard", "surveillance"],
    );
    expect((await request("risks")).items).toHaveLength(1);
    expect((await request("rncp")).items).toHaveLength(1);
    expect((await request("indicators")).items.map((x: { code: string }) => x.code)).toEqual(["I1"]);
    expect(
      (await request("documents")).items.map((x: { data: { revision: number } }) => x.data.revision),
    ).toEqual([2]);
    expect((await request("calibrations")).items[0].data.result).toBe("accepted");
  }, 15000);
  it("restricción por módulo, organización, proveedor y sucursal", async () => {
    const { key } = await manage("create", {
      ...base,
      scope: {
        ...base.scope,
        modules: ["supplier-assessments"],
        companyWide: false,
        companies: [supplier],
        internal: false,
      },
    });
    const run = (p: string) => request("supplier-assessments", p, key);
    expect((await run("")).items.map((x: { data: { score: number } }) => x.data.score)).toEqual([
      95, 95, 95, 95, 95, 95,
    ]);
    for (const q of ["organization=" + other, "company=" + foreign, "site=" + otherSite, "company=" + second])
      expect((await run(q)).status).toBe(403);
    expect((await request("audits", "", key)).status).toBe(403);
  });
  it("exige todos los procesos y departamentos y evita recortes a múltiples procesos", async () => {
    for (const choice of [
      { processes: ["P1"], allProcesses: false },
      { departments: [area], allDepartments: false },
    ]) {
      const { key } = await manage("create", { ...base, scope: { ...base.scope, ...choice } });
      const result = await request("audits", "", key);
      expect(result.items.map((x: { code: string }) => x.code)).toEqual(["A1"]);
      expect((await request("suppliers", "", key)).items).toHaveLength(0);
    }
  });
  it("semanas, meses y trimestres inclusivos, fecha alternativa y errores de consulta", async () => {
    const read = (q: string) => request("supplier-assessments", q);
    for (const [end, n] of [
      ["01-07", 1],
      ["01-31", 3],
      ["03-31", 5],
    ] as const) {
      const res = await read("date=evaluated&from=2026-01-01&to=2026-" + end);
      expect(res.items).toHaveLength(n);
    }
    for (const q of [
      "limit=101",
      "foo=1",
      "id=a&id=b",
      "from=2026-02-30",
      "from=2026-02-01&to=2026-01-01",
      "date=unknown",
    ])
      expect((await read(q)).status).toBe(400);
  });
  it("mantiene el orden ante empates, valida el cursor y detecta cambios posteriores", async () => {
    const read = (q: string) => request("supplier-assessments", "limit=2&site=" + site + q);
    const first = await read("");
    const cursor = first.page.nextCursor;
    expect((await read("&cursor=" + cursor + "1")).status).toBe(400);
    expect((await read("&status=active&cursor=" + cursor)).status).toBe(400);
    const ids: string[] = [];
    let page = first;
    for (let i = 0; i < 5; i++) {
      ids.push(...page.items.map((x: { id: string }) => x.id));
      if (!page.page.nextCursor) break;
      page = await read("&cursor=" + page.page.nextCursor);
    }
    expect(ids).toHaveLength(6);
    expect(new Set(ids).size).toBe(6);
    expect((await contents()) === before).toBe(true);
    const t = await sql("select updated_at result from supplier_assessments where id=$1", [ids[0]]);
    await db.query("update supplier_assessments set updated_at=clock_timestamp() where id=$1", [ids[0]]);
    const changes = await read("&updatedSince=" + encodeURIComponent(first.page.watermark));
    expect(changes.items.map((x: { id: string }) => x.id)).toEqual([ids[0]]);
    await db.query("update supplier_assessments set updated_at=$2 where id=$1", [ids[0], t]);
  });
  it("deniega escrituras y transporte inseguro", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"])
      expect((await request("audits", "", cred.key, method)).status).toBe(405);
    expect((await readReport(new Request("http://test.invalid"), "audits")).status).toBe(403);
    expect((await contents()) === before).toBe(true);
  });
  it("rechaza claves inválidas, vencidas, rotadas y revocadas; registra sin guardar el secreto", async () => {
    const { key, id } = await manage("create", base);
    const run = async (k: string) => (await request("audits", "", k)).status;
    expect(await run("invalid")).toBe(401);
    expect(await run(key)).toBe(200);
    const next = await manage("rotate", { id, revision: 1, expiresAt });
    expect(await run(key)).toBe(401);
    expect(await run(next.key)).toBe(200);
    await expect(manage("rotate", { id, revision: 1, expiresAt })).rejects.toThrow("PT409");
    await db.query("update iq_reporting.clients set expires_at=now() where id=$1", [id]);
    expect(await run(next.key)).toBe(401);
    const fresh = await manage("rotate", { id, revision: 2, expiresAt });
    await manage("revoke", { id, revision: 3 });
    expect(await run(fresh.key)).toBe(401);
    const history = await manage<{ status: number; delivered: number }[]>("history", { id });
    expect(history.some((h) => h.status === 200 && h.delivered === 2)).toBe(true);
    const stored = await sql<string>("select jsonb_agg(c)::text result from iq_reporting.clients c");
    const publicData = JSON.stringify([stored, history, await manage("list")]);
    expect([key, next.key, fresh.key, gateway].some((v) => publicData.includes(v))).toBe(false);
  });
  it("no expone encabezados ni claves al fallar el transporte interno", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const original = global.fetch;
    try {
      vi.stubGlobal("fetch", async () => {
        throw new Error("Fallo controlado");
      });
      const result = await request("indicators");
      expect(result.status).toBe(503);
      const out = JSON.stringify([log.mock.calls, result]);
      expect([cred.key, gateway, "Fallo controlado"].some((value) => out.includes(value))).toBe(false);
    } finally {
      vi.stubGlobal("fetch", original);
      log.mockRestore();
    }
  });
  it("limita las solicitudes y limpia actividad antigua", async () => {
    const { key, id } = await manage("create", base);
    await db.query("update iq_reporting.activity set at=now()-interval '91 days' where client_id=$1", [id]);
    expect((await request("audits", "", key)).status).toBe(200);
    expect(
      await sql("select count(*)::int result from iq_reporting.activity where at<now()-interval '90 days'"),
    ).toBe(0);
    await db.query(
      "update iq_reporting.clients set hits=60,bucket=date_trunc('minute',clock_timestamp()) where id=$1",
      [id],
    );
    expect((await request("audits", "", key)).status).toBe(429);
  });
});
