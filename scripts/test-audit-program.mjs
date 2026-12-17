import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

// Use the existing empty CI service, undo the entire fixture before the next test.
assert.equal(process.env.CI, "true");
assert.equal(process.env.PGHOST, "127.0.0.1");
assert.equal(process.env.PGDATABASE, "supplier_audit_test");
const source = readFileSync("supabase/migrations/20261217191500_audit_program.sql", "utf8");
assert.match(source, /^begin;\s*$/m);
assert.match(source, /commit;\s*$/);
const sql = `
begin;
create role authenticated nologin;
create role anon nologin;
create schema auth;
create schema integraq_private;
create function auth.uid() returns uuid language sql stable as $$ select current_setting('test.actor')::uuid $$;
create function public.has_module_permission(text,text) returns boolean language sql stable as $$
  select $1='audits' and ($2='view' or current_setting('test.access')='manage')
$$;
create table public.organizations(id uuid primary key);
create table public.profiles(id uuid primary key,organization_id uuid,status text,user_type text,workspace_mode text);
create table public.processes(id text primary key,organization_id uuid,active boolean);
create table public.iq_module_intake(id integer primary key,organization_id uuid,module text,payload jsonb,deleted_at timestamptz);
grant usage on schema auth to authenticated;
grant select on public.profiles to authenticated;
insert into public.organizations values ('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into public.profiles select id,id,'active','internal','production' from public.organizations;
set local test.actor = '10000000-0000-0000-0000-000000000001';
set local test.access = 'manage';
insert into public.processes values ('P1',auth.uid(),true),('P2','10000000-0000-0000-0000-000000000002',true);
insert into public.iq_module_intake values(1,auth.uid(),'audits','{"processIds":["P1"]}',null);
${source.replace(/^begin;/m,"").replace(/commit;\s*$/,"")}
do $$ begin
  if exists(select 1 from public.processes where not include_in_audit_program) then raise exception 'initial availability'; end if;
  if has_table_privilege('anon','public.audit_program_year_details','select') then raise exception 'anon'; end if;
  begin
    update public.processes set include_in_audit_program=false where id='P1';
    raise exception 'unauthorized process edit';
  exception when insufficient_privilege then null; end;
end $$;
update public.profiles set user_type='administrator' where id=auth.uid();
do $$ begin
  begin
    update public.processes set include_in_audit_program=false where id='P2';
    raise exception 'organization process scope';
  exception when insufficient_privilege then null; end;
end $$;
update public.processes set include_in_audit_program=false where id='P1';
update public.iq_module_intake set payload=payload || '{"title":"Preservado"}' where id=1;
insert into public.iq_module_intake values(2,auth.uid(),'continuous-improvement','{}',null);
do $$ declare pid text; begin
  foreach pid in array array['P1','P2','unknown'] loop
    begin
      insert into public.iq_module_intake values(3,auth.uid(),'audits',jsonb_build_object('processIds',array[pid]),null);
      raise exception 'unexpected process';
    exception when check_violation then null; end;
  end loop;
end $$;
update public.processes set include_in_audit_program=true where id='P1';
insert into public.iq_module_intake values(3,auth.uid(),'audits','{"processIds":["P1"]}',null);
set local role authenticated;
insert into public.audit_program_year_details(organization_id,year,risks,resources,updated_by)
 values(auth.uid(),2026,'[{"risk":"Uno","action":"Dos"}]','Equipo',auth.uid());
insert into public.audit_program_year_details(organization_id,year,updated_by) values(auth.uid(),2027,auth.uid());
update public.audit_program_year_details set resources='Tiempo',revision=2 where year=2026 and revision=1;
do $$ begin
  if (select count(*) from public.audit_program_year_details)<>2 or not exists(
    select from public.audit_program_year_details where year=2026 and resources='Tiempo' and revision=2 and risks->0->>'action'='Dos'
  ) then raise exception 'persistence'; end if;
  begin
    update public.audit_program_year_details set revision=2 where year=2026;
    raise exception 'stale revision';
  exception when serialization_failure then null; end;
  begin
    insert into public.audit_program_year_details(organization_id,year,updated_by) values(auth.uid(),2026,auth.uid());
    raise exception 'duplicate';
  exception when unique_violation then null; end;
  begin
    insert into public.audit_program_year_details(organization_id,year,risks,updated_by) values(auth.uid(),2028,'[{}]',auth.uid());
    raise exception 'invalid risk';
  exception when check_violation then null; end;
end $$;
set local test.access='view';
do $$ begin
  update public.audit_program_year_details set revision=3 where year=2026;
  if found then raise exception 'reader updated'; end if;
  if (select count(*) from public.audit_program_year_details)<>2 then raise exception 'reader failed'; end if;
end $$;
set local test.actor='10000000-0000-0000-0000-000000000002';
set local test.access='manage';
do $$ begin
  if exists(select from public.audit_program_year_details) then raise exception 'cross-org'; end if;
  begin
    insert into public.audit_program_year_details(organization_id,year,updated_by)
    values('10000000-0000-0000-0000-000000000001',2029,auth.uid());
    raise exception 'cross write';
  exception when insufficient_privilege then null; end;
end $$;
insert into public.audit_program_year_details(organization_id,year,updated_by) values(auth.uid(),2026,auth.uid());
rollback;
`;
execFileSync("psql",["-X","-v","ON_ERROR_STOP=1","-q"],{ input:sql,stdio:["pipe","inherit","inherit"] });
console.log("IQ-AUD-01: annual plan, RLS, revision, process exclusions and preserved links passed.");
