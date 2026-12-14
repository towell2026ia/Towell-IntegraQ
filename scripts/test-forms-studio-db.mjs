// Run in an empty, isolated PostgreSQL database. Each psql invocation opens a new session.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync,readdirSync } from "node:fs";

const migrations="supabase/migrations/";
const original=readFileSync(migrations+"202608230003_documents_forms_indicators_risks.sql","utf8");
const migration=readFileSync(migrations+readdirSync(migrations).find(name=>name.endsWith("_forms_studio_persistence.sql")),"utf8");
const conflicts=readFileSync(migrations+readdirSync(migrations).find(name=>name.endsWith("_forms_studio_conflict.sql")),"utf8");
const admin=randomUUID(), editor=randomUUID(), reader=randomUUID(), capturer=randomUUID(), foreign=randomUUID();
const org=randomUUID(), org2=randomUUID(), fid=randomUUID();
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
async function execute(sql) {
  return await new Promise((resolve,reject)=>{
    const child=spawn("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-v","VERBOSITY=verbose"],{stdio:["pipe","pipe","pipe"]});
    let result="",error="";
    child.stdout.on("data",s=>{result+=s;}); child.stderr.on("data",s=>{error+=s;});
    child.on("error",reject);child.on("close",code=>code ? reject(new Error(error)) : resolve(result.trim()));child.stdin.end(sql);
  });
}
if(process.env.PGDATABASE!=="forms_studio_test") throw Error("Use a dedicated forms_studio_test database.");
await execute(`
create schema auth; create schema integraq_private;
do $$begin if not exists(select from pg_roles where rolname='authenticated') then create role authenticated;end if;
if not exists(select from pg_roles where rolname='anon') then create role anon;end if;end$$;
grant usage on schema auth,integraq_private to authenticated;
create type module_permission_action as enum('view','create','update','manage','approve','export');
create type form_definition_status as enum('draft','active','retired');
create type form_source_type as enum('manual','excel','image');
create table organizations(id uuid primary key,active bool,kind text);
create table processes(id text primary key,organization_id uuid,active bool,name text default 'Proceso');
create table profiles(id uuid primary key,organization_id uuid,status text,user_type text,workspace_mode text);
create table permissions(id uuid,module text,action text);
create table user_permission_overrides(user_id uuid,permission_id uuid,allowed bool);
create table user_module_action_permissions(user_id uuid,module_id text,action module_permission_action);
create table acl_process(user_id uuid,process_id text);
create table controlled_documents(id uuid primary key);create table file_objects(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('test.subject',true),'')::uuid$$;
create function is_administrator() returns bool language sql stable security definer set search_path=public as $$select exists(select from profiles where id=auth.uid() and user_type='administrator')$$;
create function has_process_access(pid text) returns bool language sql stable security definer set search_path=public as $$select is_administrator() or exists(select from acl_process where user_id=auth.uid() and process_id=pid)$$;
create function has_module_permission(mid text,act module_permission_action) returns bool language sql stable security definer set search_path=public as $$select is_administrator() or exists(select from user_module_action_permissions where user_id=auth.uid() and module_id=mid and action=act)$$;
${original.slice(original.indexOf("create table public.form_definitions ("),original.indexOf("create table public.form_dashboard_insights ("))}
create function set_updated_at() returns trigger language plpgsql as $$begin new.updated_at=now();return new;end$$;
create trigger form_defs_clock before update on form_definitions for each row execute function set_updated_at();
create trigger form_records_clock before update on form_records for each row execute function set_updated_at();
insert into organizations values ('${org}',true,'internal'),('${org2}',true,'internal');
insert into processes(id,organization_id,active) values ('P-01','${org}',true),('P-08','${org}',true),('P-16','${org}',true),('OTHER','${org2}',true);
insert into profiles values ${[admin,editor,reader,capturer,foreign].map(id=>"('"+id+"','"+(id===foreign?org2:org)+"','active','"+(id===admin?'administrator':'internal')+"','production')").join(",")};
insert into acl_process values ('${editor}','P-01'),('${reader}','P-01'),('${capturer}','P-01'),('${foreign}','P-01');
insert into user_module_action_permissions values ('${editor}','forms','update'),('${editor}','forms','view'),('${reader}','forms','view'),('${capturer}','forms','create'),('${foreign}','forms','view');
insert into form_definitions(registration_number,name,process_id,status,created_by) values('SYS-METROLOGY-WORKSPACE','Metrología','P-08','active','${admin}');
insert into form_records(form_id,record_number,created_by,values) select id,'METROLOGY-WORKSPACE','${admin}','{"original":true}' from form_definitions;
${migration}
${conflicts}`);
function session(user,sql) { return execute("set test.subject="+quote(user)+"; set role authenticated; "+sql); }
async function read(user,id=null,record=null) {
  const result=await session(user,"select iq_forms_read("+[id,record].map(x=>x?quote(x):"null").join(",")+")");
  return result ? JSON.parse(result) : null;
}
async function write(user,op,id,body) {
  return JSON.parse(await session(user,"select iq_forms_write("+quote(op)+","+quote(id)+","+quote(JSON.stringify(body))+"::jsonb)"));
}
const form=async (who)=> (await read(who,fid)).forms[0];
const seed=(await read(admin)).forms.find(f=>f.registrationNumber==="F-VE-12");
assert.equal((await read(admin)).forms.length,3);
assert.equal((await read(foreign)).forms.length,0);
assert.ok((await read(reader)).forms.every(item=>item.processId==="P-01"));
assert.deepEqual((await read(capturer)).designProcesses,[]);
const fields=[{id:"amount",type:"number",label:"Peso original",required:true}];
const definition={operationId:randomUUID(),status:"Borrador",processId:"P-01",name:"Prueba aislada",registrationNumber:"F-TEST",fields,dashboard:seed.dashboard};
await write(editor,"structure",fid,definition);
const draft=await form(admin);assert.equal(draft.name,definition.name);
assert.equal(await form(reader),undefined);
await assert.rejects(write(reader,"structure",fid,{...definition,operationId:randomUUID(),revision:draft.revision}));
await assert.rejects(write(editor,"structure",fid,{...definition,status:"Activo",operationId:randomUUID(),revision:draft.revision}));
await write(admin,"structure",fid,{...definition,status:"Activo",revision:draft.revision,operationId:randomUUID()});
const beforeDashboard=await form(admin);
const changedDashboard={...beforeDashboard.dashboard,objective:"Criterio de aceptación"};
await assert.rejects(write(editor,"dashboard",fid,{revision:beforeDashboard.revision,dashboard:changedDashboard,operationId:randomUUID()}));
await write(admin,"dashboard",fid,{revision:beforeDashboard.revision,dashboard:changedDashboard,operationId:randomUUID()});
assert.equal((await form(reader)).dashboard.objective,changedDashboard.objective);
const active=await form(reader);assert.equal(active.version,2);assert.equal(active.access.export,false);
assert.equal((await read(reader,seed.id)).forms.length,1);
const mine=await form(capturer);assert.equal(mine.access.read,false);assert.equal(mine.access.design,false);
const rid=randomUUID(), start={version:active.version,recordId:rid,values:{},revision:null};
await write(capturer,"draft",fid,start);
const persisted=await read(capturer,fid,rid);assert.equal(persisted.number,null);
await assert.rejects(write(capturer,"submit",fid,{...start,revision:persisted.updatedAt}));
assert.equal((await read(capturer,fid,rid)).status,"Borrador");
const operation={...definition,fields:[{id:"comment",label:"Nota",type:"text",required:false}],status:"Activo",revision:active.revision,operationId:randomUUID()};
await write(admin,"structure",fid,operation);
assert.equal((await form(admin)).lastOperationId,operation.operationId);
assert.equal((await form(reader)).lastOperationId,null);
await assert.rejects(write(editor,"structure",fid,{...definition,revision:active.revision,operationId:randomUUID()}),/PT409:.*Otra sesión/);
const submission={...start,revision:persisted.updatedAt,values:{amount:12}};
await Promise.all([write(capturer,"submit",fid,submission),write(capturer,"submit",fid,submission)]);
const confirmed=await read(capturer,fid,rid);assert.equal(confirmed.number,"CAP-F-TEST-000001");assert.equal(confirmed.status,"Registrado");assert.equal(confirmed.values,undefined);
const historical=(await form(reader)).records;assert.equal(historical.length,1);assert.equal(historical[0].fields[0].label,"Peso original");assert.equal(historical[0].values.amount,12);assert.equal(historical[0].version,2);
assert.equal((await form(capturer)).records.length,0);assert.equal(await read(foreign,fid,rid),null);
const different=await Promise.all([randomUUID(),randomUUID()].map(async recordId=>{
 await write(capturer,"submit",fid,{recordId,version:3,values:{comment:"Otro"},revision:null});return (await read(capturer,fid,recordId)).number;
}));assert.equal(new Set(different).size,2);
const spare=randomUUID();
await write(capturer,"draft",fid,{recordId:spare,version:3,values:{},revision:null});
const discard={recordId:spare,revision:(await read(capturer,fid,spare)).updatedAt};
await assert.rejects(write(capturer,"discard",fid,discard));await write(admin,"discard",fid,discard);
assert.equal((await read(admin,fid,spare)).status,"Retirado");assert.equal((await form(capturer)).drafts.length,0);
assert.equal((await execute("select values->>'original' from form_records where record_number='METROLOGY-WORKSPACE'")),"true");
console.log("PASS two sessions, optimistic conflict, restricted reader, process/tenant isolation, draft/update/delete, validation failure, concurrent registration and retry, historical fields, protected specialized workspace.");
