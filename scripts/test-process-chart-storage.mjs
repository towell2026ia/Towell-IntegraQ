// Run only against a disposable Supabase CLI project on the dedicated CI ports.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

const env = process.env;
const url = "http://127.0.0.1:16321";
assert.equal(env.API_URL, url);
assert.ok(env.ANON_KEY && env.SERVICE_ROLE_KEY);
const database = "postgresql://postgres:postgres@127.0.0.1:16322/postgres";
const sql = input => execFileSync("psql", [database, "-X", "-q", "-v", "ON_ERROR_STOP=1"], { input });
const api = (endpoint, token, init = {}) => fetch(url + endpoint, {
  ...init, headers: { apikey: env.ANON_KEY, Authorization: "Bearer " + token, ...init.headers }
});
const json = (payload, method = "POST") => ({
  method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload)
});
const migration = readFileSync(new URL("../supabase/migrations/20261203192217_prd_seg_01_1_r31_chart_scope.sql", import.meta.url), "utf8");
const hotfix = readFileSync(new URL("../supabase/migrations/20261203222956_document_catalog_and_chart_reads.sql", import.meta.url), "utf8");
sql(`
create schema integraq_private;
create table public.positions(id text, name text, level integer, branch text, organization_id uuid);
create table public.position_process_permissions(position_id text);
create table public.profiles(id uuid, organization_id uuid);
create function public.has_permission(text,uuid) returns boolean language sql as $$select false$$;
create function public.has_module_permission(text,text) returns boolean language sql as $$select false$$;
create function public.has_process_document_role(text,text) returns boolean language sql as $$select false$$;
create table public.chart_fixture_access(actor uuid, process text);
create table public.user_process_permissions(user_id uuid, process_id text, document_role text);
create table public.file_objects(id uuid primary key, resource_type text, bucket_id text, object_path text,
 preview_path text, resource_key text, process_id text, workspace_id uuid, deleted_at timestamptz);
create function public.iq_document_scope_values(p text, w uuid) returns boolean language sql stable security definer
 set search_path='' as $$ select exists(select from public.chart_fixture_access where actor=auth.uid() and process=p) $$;
create function public.is_administrator() returns boolean language sql stable as $$select false$$;
create function integraq_private.individual_denial(text) returns boolean language sql stable as $$select false$$;
alter table public.file_objects enable row level security;
grant usage on schema integraq_private to authenticated;
grant select on public.file_objects to authenticated;
create policy fixture_metadata on public.file_objects for select to authenticated using(true);
create policy fixture_bytes on storage.objects for select to authenticated using(bucket_id='integraq-private');
insert into storage.buckets(id,name,public) values ('integraq-private','integraq-private',false);
create table public.controlled_documents(id uuid primary key, process_id text, document_type_id text, code text, title text, description text, deleted_at timestamptz);
create table public.document_lifecycle(document_id uuid primary key, lifecycle_status text, is_deleted boolean);
alter table public.controlled_documents enable row level security;
create policy fixture_docs on public.controlled_documents for select to authenticated
  using (public.iq_document_scope_values(process_id,null));
alter table public.document_lifecycle enable row level security;
create policy fixture_states on public.document_lifecycle for select to authenticated
  using (exists(select from public.controlled_documents d where d.id=document_id));
grant select on public.controlled_documents,public.document_lifecycle to authenticated;
` + migration + hotfix + "\nNOTIFY pgrst, 'reload schema';");
const email = randomUUID() + "@example.invalid", password = randomUUID() + randomUUID();
const account = await api("/auth/v1/admin/users", env.SERVICE_ROLE_KEY, json({ email, password, email_confirm: true }));
assert.ok(account.ok, "create test user " + account.status);
const session = await api("/auth/v1/token?grant_type=password", env.ANON_KEY, json({ email,password }));
assert.equal(session.status,200);
const { access_token: token, user } = await session.json();
assert.match(user.id,/^[a-f0-9-]{36}$/);
const bucket = "integraq-private";
const files = [];
for (const process of ["P-22","P-05"]) {
  const id = randomUUID(), path = user.id + "/organization/" + process + "/" + id;
  const preview = "previews/" + id + ".png";
  for (const key of [path,preview]) {
    const upload = await api("/storage/v1/object/" + bucket + "/" + key, env.SERVICE_ROLE_KEY,
      { method:"POST", body: "fixture " + id, headers:{"Content-Type":"application/octet-stream"} });
    assert.ok(upload.ok,"upload fixture " + upload.status);
  }
  sql(`insert into public.file_objects values ('${id}','process_organization_chart','${bucket}','${path}','${preview}','${process}','${process}',null,null)`);
  files.push({id,path,preview});
}
sql(`insert into public.chart_fixture_access values ('${user.id}','P-22')`);
const read = path => api("/storage/v1/object/authenticated/" + bucket + "/" + path,token);
const metadata = async () => {
  const res = await api("/rest/v1/file_objects?select=id",token);
  assert.equal(res.status,200); return res.json();
};
assert.deepEqual(await metadata(),[{id:files[0].id}]);
sql(`insert into public.controlled_documents(id,process_id) values ('${files[0].id}','P-22'),('${files[1].id}','P-05')`);
const index = await api("/rest/v1/rpc/iq_document_catalog_index",token,json({p_process_ids:["P-22","P-05"]}));
assert.equal(index.status,200);
assert.deepEqual((await index.json()).map(row=>[row.id,row.deleted,row.obsolete]),[[files[0].id,false,false]]);
// Hosted Storage reads metadata before streaming bytes; the local gateway can skip this step.
const info = key => api("/storage/v1/object/info/authenticated/" + bucket + "/" + key,token);
for (const field of ["path","preview"]) {
  assert.equal((await info(files[0][field])).status,200,"authorized metadata " + field);
  assert.equal((await info(files[1][field])).ok,false,"outside metadata " + field);
  const res = await read(files[0][field]);
  assert.equal(res.status,200,"authorized Storage GET " + field);
  assert.equal(await res.text(),"fixture " + files[0].id);
  assert.equal((await read(files[1][field])).ok,false,"outside process " + field);
  const sign = await api("/storage/v1/object/sign/" + bucket + "/" + files[0][field],token,json({expiresIn:120}));
  assert.equal(sign.ok,false,"portable link");
}
sql(`delete from public.chart_fixture_access where actor='${user.id}'`);
assert.deepEqual(await metadata(),[]);
for (const field of ["path","preview"]) assert.equal((await read(files[0][field])).ok,false,"revoked " + field);
console.log("GoTrue session, scoped metadata, original/preview bytes, signing and same-session revocation passed.");
