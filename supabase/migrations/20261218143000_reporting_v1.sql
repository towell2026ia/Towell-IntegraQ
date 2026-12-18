-- IQ-API-01. Backend authorization is provisioned separately after approval.
-- No password, role membership for users, business DML or changes to their RLS.
begin;
create role iq_reporting_reader nologin noinherit nobypassrls;
create schema iq_reporting;
revoke all on schema iq_reporting from public, anon, authenticated, service_role;
grant usage on schema iq_reporting to iq_reporting_reader;

insert into public.permissions(id,code,module,action,description,risk_level)
values ('de168d64-f2a7-4ab2-9e37-914b3080631a','integraciones.administrar','integraciones','administrar','Administrar integraciones y claves de lectura','CRITICAL');

-- Intercept this one grant before R2's administrator and role fallbacks.
-- Keep the installed R2 bodies, owners, signatures and EXECUTE privileges.
do $reporting_authorization$
declare
  permission_def text := pg_get_functiondef('public.has_permission(text,uuid,uuid,text,uuid,boolean,uuid)'::regprocedure);
  session_def text := pg_get_functiondef('public.iq_quality_session_permissions()'::regprocedure);
  permission_anchor constant text := 'select case when requested_organization_id is not null';
  session_anchor constant text := 'select coalesce(jsonb_object_agg(';
begin
  if cardinality(string_to_array(permission_def,permission_anchor)) <> 2
     or cardinality(string_to_array(session_def,session_anchor)) <> 2 then
    raise exception 'IQ-API-01 requires the R2 permission and session functions';
  end if;

  execute replace(permission_def,permission_anchor,$guard$select case
    when requested_permission='integraciones.administrar' then exists (
      select 1 from public.profiles p
      join public.organizations o on o.id=p.organization_id
      join public.user_permission_overrides u on u.user_id=p.id
      join public.permissions k on k.id=u.permission_id
      where p.id=auth.uid() and p.user_type='administrator' and p.status='active'
        and p.workspace_mode='production' and o.active and o.kind='internal' and o.deleted_at is null
        and p.organization_id=requested_organization_id
        and requested_area_id is null and requested_process_id is null and record_owner_id is null
        and not coalesce(is_assigned,false) and requested_company_id is null
        and k.id='de168d64-f2a7-4ab2-9e37-914b3080631a' and k.code=requested_permission
        and k.status='active' and u.allowed
    )
    when requested_organization_id is not null$guard$);

  -- The session derives its target exclusively from the authenticated profile.
  execute replace(session_def,session_anchor,$session$select jsonb_build_object(
    'integraciones.administrar',public.has_permission('integraciones.administrar',
      (select me.organization_id from public.profiles me where me.id=auth.uid()))
  ) || coalesce(jsonb_object_agg($session$);
end $reporting_authorization$;

-- Only the existing protected Users backend may assign this specific permission.
-- Ordinary administrator JWTs must not be able to grant it through REST tables.
create policy reporting_grant_insert on public.user_permission_overrides as restrictive
 for insert to authenticated,anon with check(permission_id<>'de168d64-f2a7-4ab2-9e37-914b3080631a');
create policy reporting_grant_update on public.user_permission_overrides as restrictive
 for update to authenticated,anon using(permission_id<>'de168d64-f2a7-4ab2-9e37-914b3080631a')
 with check(permission_id<>'de168d64-f2a7-4ab2-9e37-914b3080631a');
create policy reporting_grant_delete on public.user_permission_overrides as restrictive
 for delete to authenticated,anon using(permission_id<>'de168d64-f2a7-4ab2-9e37-914b3080631a');

-- A missing verifier disables all reporting calls. Never provision the secret itself.
create table iq_reporting.gateway (
 singleton boolean primary key default true check(singleton),
 fingerprint bytea not null check(octet_length(fingerprint)=32)
);
alter table iq_reporting.gateway enable row level security;
create policy check_gateway on iq_reporting.gateway for select to iq_reporting_reader using(true);
grant select on iq_reporting.gateway to iq_reporting_reader;

create table iq_reporting.clients (
 id uuid primary key default gen_random_uuid(),
 org uuid not null references public.organizations(id),
 name text not null check(length(name) between 1 and 100),
 description text not null check(length(description)<=500),
 fingerprint bytea not null check(octet_length(fingerprint)=32),
 scope jsonb not null,
 created_by uuid not null references public.profiles(id),
 created_at timestamptz not null default clock_timestamp(),
 expires_at timestamptz not null,
 last_used_at timestamptz,
 revoked_at timestamptz,
 revision integer not null default 1,
 bucket timestamptz,
 hits integer not null default 0
);
create table iq_reporting.activity (
 id uuid primary key default gen_random_uuid(),
 client_id uuid references iq_reporting.clients(id),
 at timestamptz not null default clock_timestamp(),
 actor uuid references public.profiles(id),
 endpoint text not null,
 status int not null,
 delivered int not null,
 elapsed_ms integer not null,
 result text not null
);
create index reporting_events_by_client on iq_reporting.activity(client_id,at desc);
create index reporting_retention on iq_reporting.activity(at);
create table iq_reporting.throttle (bucket timestamptz primary key,hits integer not null);
alter table iq_reporting.clients enable row level security;
alter table iq_reporting.activity enable row level security;
alter table iq_reporting.throttle enable row level security;
revoke all on all tables in schema iq_reporting from public,anon,authenticated,service_role;
grant select,update(last_used_at,bucket,hits) on iq_reporting.clients to iq_reporting_reader;
grant insert,delete,select(at,id) on iq_reporting.activity to iq_reporting_reader;
grant select,insert,update,delete on iq_reporting.throttle to iq_reporting_reader;
create policy client_internal on iq_reporting.clients to iq_reporting_reader using (true) with check(true);
create policy event_internal on iq_reporting.activity to iq_reporting_reader using (true) with check(true);
create policy quota_internal on iq_reporting.throttle to iq_reporting_reader using (true) with check(true);

create function iq_reporting.modules() returns text[] language sql immutable set search_path='' as $$
 select array['indicators','indicator-results','audits','external-audits','audit-programs','supplier-audits','corrective-actions','action-plans','rncp','suppliers','supplier-assessments','supplier-evaluations','customer-claims','metrology-assets','calibrations','risks','documents','processes','departments','positions','improvements']::text[];
$$;

-- Match the legacy single-owner rule of iq_supplier_dashboard_directory.
-- A second internal organization makes the fallback fail closed immediately.
create view iq_reporting.parties with (security_barrier=true) as
select o.id,o.name,o.code,o.kind,o.active,o.created_at,o.updated_at,
 coalesce(o.owning_organization_id,case when o.kind='supplier' then
 (select (array_agg(i.id))[1] from public.organizations i where i.kind='internal' having count(*)=1) end) org
from public.organizations o where o.kind in ('customer','supplier') and o.deleted_at is null;

create function public.iq_reporting_admin(op text, config jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 uid uuid:=auth.uid(); tenant uuid; client iq_reporting.clients; result jsonb;
 token text; expiry timestamptz; scope jsonb; k text; target uuid; start_at timestamptz:=clock_timestamp();
begin
 select p.organization_id into tenant from public.profiles p join public.organizations o on o.id=p.organization_id
 where p.id=uid and p.status='active' and p.workspace_mode='production' and p.user_type='administrator'
   and o.active and o.kind='internal' and o.deleted_at is null and not p.access_blocked
   and exists(select from public.user_permission_overrides u join public.permissions v on v.id=u.permission_id
     where u.user_id=p.id and u.permission_id='de168d64-f2a7-4ab2-9e37-914b3080631a' and u.allowed and v.status='active' and v.code='integraciones.administrar');
 if tenant is null or (integraq_private.account_session_allowed()
    and public.has_permission('integraciones.administrar',tenant)
    and public.has_permission('usuarios.ver',tenant)
    and public.has_permission('usuarios.administrar_permisos',tenant)) is not true then
    raise insufficient_privilege; end if;
 if op is null or config is null or jsonb_typeof(config)<>'object' or octet_length(config::text)>24000 then
   raise invalid_parameter_value; end if;
 if op='list' then
   select jsonb_build_object(
    'organization', (select jsonb_build_object('id',id,'name',name) from public.organizations where id=tenant),
    'clients',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'name',c.name,'description',c.description,
      'createdAt',c.created_at,'expiresAt',c.expires_at,'lastUsedAt',c.last_used_at,'scope',c.scope,'revision',c.revision,
      'state',case when c.revoked_at is not null then 'Revocada' when c.expires_at<=now() then 'Vencida' else 'Activa' end)
      order by c.created_at desc) from iq_reporting.clients c where c.org=tenant),'[]'),
    'companies',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name,'code',p.code) order by p.name)
      from iq_reporting.parties p where p.org=tenant and p.active),'[]'),
    'sites',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'name',s.name,'company',s.company_id) order by s.name)
      from public.external_company_sites s join iq_reporting.parties p on p.id=s.company_id where p.org=tenant and p.active and s.active),'[]'),
    'processes',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.name) order by p.id) from public.processes p
      where p.organization_id=tenant and p.active),'[]'),
    'departments',coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'name',a.name) order by a.name) from public.areas a
      where a.organization_id=tenant and a.status='active'),'[]')) into result;
   return result;
 end if;
 if op in ('history','rotate','revoke') then
   target:=(config->>'id')::uuid;
   if op='history' then
     if not exists(select from iq_reporting.clients where id=target and org=tenant) then raise insufficient_privilege; end if;
     return coalesce((select jsonb_agg(to_jsonb(v) order by v.at desc) from (
       select at,endpoint,status,delivered,elapsed_ms,h.result,actor from iq_reporting.activity h
       where client_id=target and at>=now()-interval '90 days' order by at desc limit 100) v),'[]');
   end if;
   select * into client from iq_reporting.clients where id=target and org=tenant for update;
   if not found then raise insufficient_privilege; end if;
   if client.revoked_at is not null or client.revision is distinct from (config->>'revision')::integer
     then raise exception 'STALE' using errcode='PT409'; end if;
 end if;
 if op in ('create','rotate') then
   expiry:=(config->>'expiresAt')::timestamptz;
   if expiry is null or not isfinite(expiry) or expiry<=clock_timestamp() then raise invalid_parameter_value; end if;
   target:=coalesce(target,gen_random_uuid());
   token:='iq_live_'||target::text||'.'||encode(extensions.gen_random_bytes(32),'hex');
 end if;
 if op='create' then
   scope:=config->'scope';
   if (jsonb_typeof(scope)='object' and jsonb_typeof(config->'name')='string'
    and length(btrim(config->>'name')) between 1 and 100 and length(coalesce(config->>'description',''))<=500
    and jsonb_typeof(scope->'internal')='boolean' and jsonb_typeof(scope->'companyWide')='boolean'
    and jsonb_typeof(scope->'allDepartments')='boolean' and jsonb_typeof(scope->'allProcesses')='boolean') is not true
    or (config->>'organization')::uuid is distinct from tenant then raise invalid_parameter_value; end if;
   if scope - array['internal','companies','companyWide','sites','departments','allDepartments','processes','allProcesses','modules'] <> '{}' then raise invalid_parameter_value; end if;
   foreach k in array array['modules','processes','companies','departments','sites'] loop
     if jsonb_typeof(scope->k) is distinct from 'array' or jsonb_array_length(scope->k)>300 or
       exists(select from jsonb_array_elements(scope->k) e where jsonb_typeof(e)<>'string') then raise invalid_parameter_value; end if;
   end loop;
   if jsonb_array_length(scope->'modules')=0 or
     exists(select from jsonb_array_elements_text(scope->'modules') m where not (m=any(iq_reporting.modules())))
     or ((scope->>'allProcesses')::boolean <> (jsonb_array_length(scope->'processes')=0))
     or ((scope->>'allDepartments')::boolean <> (jsonb_array_length(scope->'departments')=0))
     or (not (scope->>'internal')::boolean and jsonb_array_length(scope->'companies')=0)
     or exists(select from jsonb_array_elements_text(scope->'companies') x where not exists
         (select from iq_reporting.parties p where p.org=tenant and p.id::text=x and p.active))
     or exists(select from jsonb_array_elements_text(scope->'sites') x where not exists
         (select from public.external_company_sites s where s.id::text=x and s.active and scope->'companies' ? s.company_id::text))
     or (not (scope->>'companyWide')::boolean and exists(select from jsonb_array_elements_text(scope->'companies') x where not exists
         (select from public.external_company_sites s where s.company_id::text=x and scope->'sites' ? s.id::text)))
     or exists(select from jsonb_array_elements_text(scope->'processes') x where not exists
         (select from public.processes p where p.organization_id=tenant and p.id=x and p.active))
     or exists(select from jsonb_array_elements_text(scope->'departments') x where not exists
         (select from public.areas a where a.organization_id=tenant and a.id::text=x and a.status='active'))
     then raise invalid_parameter_value; end if;
   insert into iq_reporting.clients(id,org,name,description,fingerprint,scope,created_by,expires_at)
    values(target,tenant,btrim(config->>'name'),coalesce(config->>'description',''),sha256(convert_to(token,'UTF8')),scope,uid,expiry);
 elsif op='rotate' then
   update iq_reporting.clients set fingerprint=sha256(convert_to(token,'UTF8')),expires_at=expiry,revision=revision+1 where id=target;
 elsif op='revoke' then
   update iq_reporting.clients set revoked_at=clock_timestamp(),revision=revision+1 where id=target;
 else raise invalid_parameter_value;
 end if;
 insert into iq_reporting.activity(client_id,actor,endpoint,status,delivered,elapsed_ms,result)
 values(target,uid,'admin/'||op,200,0,extract(epoch from clock_timestamp()-start_at)*1000,'ok');
 return jsonb_strip_nulls(jsonb_build_object('id',target,'key',token));
end $$;
revoke all on function public.iq_reporting_admin(text,jsonb) from public,anon,service_role;
grant execute on function public.iq_reporting_admin(text,jsonb) to authenticated;


-- Each projection is an allowlist. No public links, personal contacts, signatures or whole payloads.
create view iq_reporting.records(module,id,org,company,site,processes,department,status,occurred,created_at,evaluated,closed,updated_at,code,source,data) with (security_barrier=true) as
select 'indicators'::text,(d.id)::text,(d.organization_id)::uuid,(null)::text,(null)::text,
  array(select distinct x from (select d.process_id x union all select z.process_id from public.indicator_definition_processes z where z.indicator_id=d.id) ids where x is not null order by x),(d.area_id)::uuid,(d.active)::text,
  (null)::date,(d.created_at)::timestamptz,(null)::date,(null)::date,
  (greatest(d.updated_at,r.updated_at))::timestamptz,(d.code)::text,'indicator_definitions'::text,
  jsonb_build_object('name',d.name,
    'qualityObjective',d.quality_objective,
    'directionObjective',d.direction_objective,
    'metric',d.metric_label,
    'directionMetric',d.direction_metric,
    'periodicity',d.periodicity,
    'unit',r.unit,
    'rule',r.rule_type,
    'target',r.target_value,
    'minimum',r.target_min,
    'maximum',r.target_max,
    'tolerancePercent',r.marginal_tolerance_percent,
    'compliant',r.compliant_rule,
    'marginal',r.marginal_rule,
    'noncompliant',r.noncompliant_rule)
from public.indicator_definitions d
left join public.indicator_evaluation_rules r on r.indicator_id=d.id
where d.workspace_mode='production'
union all
select 'indicator-results'::text,(t.id)::text,(d.organization_id)::uuid,(null)::text,(null)::text,
  array(select distinct x from (select d.process_id x union all select z.process_id from public.indicator_definition_processes z where z.indicator_id=d.id) ids where x is not null order by x),(d.area_id)::uuid,(t.evaluation_status)::text,
  (p.scheduled_date)::date,(t.submitted_at)::timestamptz,((t.submitted_at at time zone 'America/Mexico_City')::date)::date,(null)::date,
  (greatest(t.updated_at,p.updated_at,d.updated_at,r.updated_at))::timestamptz,(d.code)::text,'indicator_results'::text,
  jsonb_build_object('indicatorId',d.id,
    'periodId',p.id,
    'year',p.year,
    'quarter',p.quarter,
    'value',t.value,
    'unit',r.unit,
    'submittedAt',t.submitted_at)
from public.indicator_results t
join public.indicator_periods p on p.id=t.period_id join public.indicator_definitions d on d.id=p.indicator_id left join public.indicator_evaluation_rules r on r.indicator_id=d.id
where d.workspace_mode='production' and t.submitted_at is not null
union all
select 'audits'::text,(t.id)::text,(t.organization_id)::uuid,(nullif(t.payload->>'customerId',''))::text,(null)::text,
  array(select jsonb_array_elements_text(t.payload->'processIds')),(null)::uuid,('registered')::text,
  (case when pg_input_is_valid(coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'),'date') then (coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'))::date end)::date,(null)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'iq_module_intake'::text,
  jsonb_build_object('type',t.payload->>'auditType',
    'title',t.payload->>'title',
    'start',t.payload->>'startDate',
    'end',t.payload->>'endDate',
    'windowStart',t.payload->>'windowStart',
    'windowEnd',t.payload->>'windowEnd',
    'registeredAt',t.registered_at)
from public.iq_module_intake t
where t.deleted_at is null and t.registered_at is not null and t.code is not null and t.module='audits' and t.payload->>'auditType' ='internal' and (t.payload->>'auditType'<>'customer' or nullif(t.payload->>'customerId','') is not null)
union all
select 'audits'::text,(t.id)::text,(t.organization_id)::uuid,(t.external_organization_id)::text,(t.external_site_id)::text,
  array(select distinct x from (select t.process_id x union all select z.process_id from public.audit_processes z where z.audit_id=t.id) ids where x is not null order by x),(t.area_id)::uuid,(t.status)::text,
  (coalesce(t.start_date,t.scheduled_date,t.window_start))::date,(t.created_at)::timestamptz,(null)::date,((t.completed_at at time zone 'America/Mexico_City')::date)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'audits'::text,
  jsonb_build_object('type',t.audit_type,
    'title',t.title,
    'score',t.score,
    'start',t.start_date,
    'end',t.end_date,
    'windowStart',t.window_start,
    'windowEnd',t.window_end)
from public.audits t
where t.deleted_at is null and t.status::text<>'draft' and t.audit_type::text ='internal' and (t.audit_type::text<>'customer' or t.external_organization_id is not null) and not exists(select from public.iq_module_intake i where i.module='audits' and i.organization_id=t.organization_id and (i.code=t.code or i.id=t.id))
union all
select 'external-audits'::text,(t.id)::text,(t.organization_id)::uuid,(nullif(t.payload->>'customerId',''))::text,(null)::text,
  array(select jsonb_array_elements_text(t.payload->'processIds')),(null)::uuid,('registered')::text,
  (case when pg_input_is_valid(coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'),'date') then (coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'))::date end)::date,(null)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'iq_module_intake'::text,
  jsonb_build_object('type',t.payload->>'auditType',
    'title',t.payload->>'title',
    'start',t.payload->>'startDate',
    'end',t.payload->>'endDate',
    'windowStart',t.payload->>'windowStart',
    'windowEnd',t.payload->>'windowEnd',
    'registeredAt',t.registered_at)
from public.iq_module_intake t
where t.deleted_at is null and t.registered_at is not null and t.code is not null and t.module='audits' and t.payload->>'auditType' in ('customer','certification','standard','follow_up','recertification','other_external','other') and (t.payload->>'auditType'<>'customer' or nullif(t.payload->>'customerId','') is not null)
union all
select 'external-audits'::text,(t.id)::text,(t.organization_id)::uuid,(t.external_organization_id)::text,(t.external_site_id)::text,
  array(select distinct x from (select t.process_id x union all select z.process_id from public.audit_processes z where z.audit_id=t.id) ids where x is not null order by x),(t.area_id)::uuid,(t.status)::text,
  (coalesce(t.start_date,t.scheduled_date,t.window_start))::date,(t.created_at)::timestamptz,(null)::date,((t.completed_at at time zone 'America/Mexico_City')::date)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'audits'::text,
  jsonb_build_object('type',t.audit_type,
    'title',t.title,
    'score',t.score,
    'start',t.start_date,
    'end',t.end_date,
    'windowStart',t.window_start,
    'windowEnd',t.window_end)
from public.audits t
where t.deleted_at is null and t.status::text<>'draft' and t.audit_type::text not in ('internal','supplier') and (t.audit_type::text<>'customer' or t.external_organization_id is not null) and not exists(select from public.iq_module_intake i where i.module='audits' and i.organization_id=t.organization_id and (i.code=t.code or i.id=t.id))
union all
select 'improvements'::text,(t.id)::text,(t.organization_id)::uuid,(null)::text,(null)::text,
  array_remove(array[nullif(t.payload->>'processId','')]::text[],null),(null)::uuid,('registered')::text,
  (case when pg_input_is_valid(coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'),'date') then (coalesce(nullif(t.payload->>'startDate',''),t.payload->>'windowStart'))::date end)::date,(null)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'iq_module_intake'::text,
  jsonb_build_object('title',t.payload->>'title',
    'type',t.payload->>'type',
    'metric',t.payload->>'metric',
    'baseline',t.payload->>'baseline',
    'target',t.payload->>'target',
    'targetDate',t.payload->>'targetDate',
    'registeredAt',t.registered_at)
from public.iq_module_intake t
where t.deleted_at is null and t.registered_at is not null and t.code is not null and t.module='continuous-improvement'
union all
select 'audit-programs'::text,(t.organization_id::text||':'||t.year)::text,(t.organization_id)::uuid,(null)::text,(null)::text,
  array[]::text[],(null)::uuid,(null)::text,
  (null)::date,(null)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(null)::text,'audit_program_year_details'::text,
  jsonb_build_object('year',t.year,
    'revision',t.revision,
    'resources',t.resources,
    'risks',(select coalesce(jsonb_agg(jsonb_build_object('risk',e->>'risk','action',e->>'action')),'[]') from jsonb_array_elements(t.risks) e))
from public.audit_program_year_details t
union all
select 'supplier-audits'::text,(t.id)::text,(p.org)::uuid,(p.id)::text,(null)::text,
  array[]::text[],(null)::uuid,(t.state)::text,
  (coalesce(t.actual_date,t.planned_date))::date,(t.created_at)::timestamptz,(t.actual_date)::date,(null)::date,
  (t.updated_at)::timestamptz,(null)::text,'supplier_audit_events'::text,
  jsonb_build_object('year',t.calendar_year,
    'month',t.calendar_month,
    'precision',t.date_precision,
    'plannedDate',t.planned_date,
    'actualDate',t.actual_date,
    'method',t.audit_method)
from public.supplier_audit_events t
join iq_reporting.parties p on p.id=t.supplier_id and p.kind='supplier'
where t.withdrawn_at is null and p.org=t.organization_id
union all
select 'supplier-assessments'::text,(t.id)::text,(p.org)::uuid,(p.id)::text,(t.site_id)::text,
  array[]::text[],(null)::uuid,(null)::text,
  (t.assessment_date)::date,(t.created_at)::timestamptz,(t.assessment_date)::date,(null)::date,
  (t.updated_at)::timestamptz,(null)::text,'supplier_assessments'::text,
  jsonb_build_object('type',t.assessment_type,
    'score',t.score,
    'classification',t.classification,
    'auditEventId',t.audit_event_id)
from public.supplier_assessments t
join iq_reporting.parties p on p.id=t.supplier_id and p.kind='supplier'
where t.audit_event_id is null or exists(select from public.supplier_audit_events e where e.id=t.audit_event_id and e.supplier_id=p.id and e.organization_id=p.org)
union all
select 'supplier-evaluations'::text,(t.id)::text,(p.org)::uuid,(p.id)::text,(t.site_id)::text,
  array[]::text[],(null)::uuid,(null)::text,
  (t.period_end)::date,(t.created_at)::timestamptz,(t.period_end)::date,(null)::date,
  (t.created_at)::timestamptz,(null)::text,'supplier_quality_evaluations'::text,
  jsonb_build_object('periodStart',t.period_start,
    'periodEnd',t.period_end,
    'purchases',t.purchases_total,
    'nonQuality',t.non_quality_total,
    'effectiveness',t.effectiveness,
    'level',t.quality_level)
from public.supplier_quality_evaluations t
join iq_reporting.parties p on p.id=t.supplier_id and p.kind='supplier'
union all
select 'suppliers'::text,(t.id)::text,(p.org)::uuid,(t.id)::text,(null)::text,
  array[]::text[],(null)::uuid,(t.active)::text,
  (null)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (greatest(t.updated_at,q.updated_at))::timestamptz,(t.code)::text,'organizations'::text,
  jsonb_build_object('name',t.name,
    'category',q.category,
    'effectiveness',q.effectiveness,
    'level',q.current_quality_level,
    'auditRequired',q.audit_required)
from public.organizations t
join iq_reporting.parties p on p.id=t.id and p.kind='supplier' left join public.supplier_quality_profiles q on q.organization_id=t.id
union all
select 'rncp'::text,(t.id)::text,(p.org)::uuid,(p.id)::text,(t.site_id)::text,
  array[]::text[],(null)::uuid,(t.status)::text,
  (t.report_date)::date,(t.created_at)::timestamptz,(null)::date,((t.closed_at at time zone 'America/Mexico_City')::date)::date,
  (t.updated_at)::timestamptz,(t.folio)::text,'supplier_rncp_reports'::text,
  jsonb_build_object('finding',t.finding_type,
    'quantity',t.rejected_quantity,
    'classification',t.classification,
    'responseDueDate',t.response_due_date,
    'submittedAt',t.submitted_at)
from public.supplier_rncp_reports t
join iq_reporting.parties p on p.id=t.supplier_id and p.kind='supplier'
where t.organization_id=p.org and t.status<>'draft' and t.deleted_at is null and t.folio is not null
union all
select 'customer-claims'::text,(t.id)::text,(p.org)::uuid,(p.id)::text,(t.external_site_id)::text,
  array_remove(array[t.process_id]::text[],null),(null)::uuid,(t.status)::text,
  (t.received_at)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.folio)::text,'quality_cases'::text,
  jsonb_build_object('type',t.kind,
    'cancelledAt',t.cancelled_at)
from public.quality_cases t
join iq_reporting.parties p on p.id=t.external_organization_id and p.kind='customer'
where t.kind='claim' and t.folio is not null and t.status::text<>'draft'
union all
select 'corrective-actions'::text,(c.id)::text,(c.organization_id)::uuid,(c.external_organization_id)::text,(c.external_site_id)::text,
  array_remove(array[c.process_id]::text[],null),(c.area_id)::uuid,(c.status)::text,
  ((c.created_at at time zone 'America/Mexico_City')::date)::date,(c.created_at)::timestamptz,(null)::date,((c.closed_at at time zone 'America/Mexico_City')::date)::date,
  (greatest(c.updated_at,b.updated_at))::timestamptz,(c.folio)::text,'corrective_actions'::text,
  jsonb_build_object('source',c.source,
    'severity',c.severity,
    'dueDate',c.due_date,
    'verifiedProgress',case when jsonb_typeof(b.task->'verifiedProgress')='number' and b.task->'verifiedProgress' between '0'::jsonb and '100'::jsonb then b.task->'verifiedProgress' end,
    'verifiedAt',case when jsonb_typeof(b.task->'verifiedProgress')='number' and b.task->'verifiedProgress' between '0'::jsonb and '100'::jsonb then coalesce(b.task->>'verifiedAt',to_jsonb(b.updated_at)#>>'{}') end,
    'progressUnavailable',case when b.task is not null then coalesce(b.task->'progressUnavailable'='true'::jsonb,false) end)
from public.corrective_actions c
left join public.root2cause_redbooth_reservations b on b.correlation=c.organization_id::text||':'||c.id::text||':principal:2233821:6673813' and b.state='done' and b.task->>'projectId'='2233821' and b.task->>'listId'='6673813' and jsonb_typeof(b.task->'id')='number' and b.task->>'id' ~ '^[1-9][0-9]*$'
where c.deleted_at is null and c.folio is not null and c.status::text<>'draft' and (c.source::text not in ('customer','supplier') or c.external_organization_id is not null)
union all
select 'action-plans'::text,(t.id)::text,(c.organization_id)::uuid,(c.external_organization_id)::text,(c.external_site_id)::text,
  array_remove(array[c.process_id]::text[],null),(c.area_id)::uuid,(t.status)::text,
  (t.due_date)::date,(t.created_at)::timestamptz,(null)::date,((t.completed_at at time zone 'America/Mexico_City')::date)::date,
  (greatest(t.updated_at,c.updated_at))::timestamptz,(c.folio)::text,'corrective_action_plans'::text,
  jsonb_build_object('actionId',c.id,
    'category',t.cause_category,
    'dueDate',t.due_date,
    'effectiveness',t.effectiveness_result)
from public.corrective_action_plans t
join public.corrective_actions c on c.id=t.corrective_action_id
where c.deleted_at is null and c.folio is not null and c.status::text<>'draft' and (c.source::text not in ('customer','supplier') or c.external_organization_id is not null)
union all
select 'metrology-assets'::text,(v->>'id')::text,(p.organization_id)::uuid,(null)::text,(null)::text,
  array_remove(array[p.id]::text[],null),(null)::uuid,(case when v#>>'{obsolescence,at}' is not null then 'obsolete' else 'active' end)::text,
  (case when pg_input_is_valid(v->>'lastCompletedAt','date') then (v->>'lastCompletedAt')::date end)::date,(null)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(v->>'code')::text,'form_records'::text,
  jsonb_build_object('name',v->>'name',
    'activity',v->>'activity',
    'model',v->>'model',
    'measurementRange',v->>'measurementRange',
    'resolution',v->>'resolution',
    'frequencyMonths',v->>'frequencyMonths',
    'frequencyDays',v->>'frequencyDays',
    'nextDueDate',v->>'nextDueDate',
    'lastCompletedAt',v->>'lastCompletedAt',
    'isReferenceStandard',v->>'isReferenceStandard')
from public.form_records t
join public.form_definitions d on d.id=t.form_id join public.processes p on p.id=d.process_id cross join lateral jsonb_array_elements(t.values->'assets') v
where not d.studio and t.status='active' and d.registration_number='SYS-METROLOGY-WORKSPACE' and t.record_number='METROLOGY-WORKSPACE' and nullif(v->>'id','') is not null and nullif(v->>'deletedAt','') is null
union all
select 'calibrations'::text,(v->>'id')::text,(p.organization_id)::uuid,(null)::text,(null)::text,
  array_remove(array[p.id]::text[],null),(null)::uuid,(v->>'result')::text,
  (case when pg_input_is_valid(left(v->>'completedAt',10),'date') then (left(v->>'completedAt',10))::date end)::date,(case when pg_input_is_valid(v->>'createdAt','timestamptz') then (v->>'createdAt')::timestamptz end)::timestamptz,(case when pg_input_is_valid(left(v->>'completedAt',10),'date') then (left(v->>'completedAt',10))::date end)::date,(null)::date,
  (t.updated_at)::timestamptz,(v->>'assetCode')::text,'form_records'::text,
  jsonb_build_object('assetId',v->>'assetId',
    'template',v->>'template',
    'result',v->>'result',
    'nextDueDate',v->>'nextDueDate')
from public.form_records t
join public.form_definitions d on d.id=t.form_id join public.processes p on p.id=d.process_id cross join lateral jsonb_array_elements(t.values->'reports') v
where not d.studio and t.status='active' and d.registration_number='SYS-METROLOGY-WORKSPACE' and t.record_number='METROLOGY-WORKSPACE' and nullif(v->>'id','') is not null and nullif(v->>'deletedAt','') is null and nullif(v->>'completedAt','') is not null and nullif(v->>'result','') is not null
union all
select 'risks'::text,(v->>'id')::text,(p.organization_id)::uuid,(null)::text,(null)::text,
  array_remove(array[nullif(v->>'processId','')]::text[],null),(null)::uuid,(v->>'status')::text,
  (case when pg_input_is_valid(left(v#>>'{initial,evaluatedAt}',10),'date') then (left(v#>>'{initial,evaluatedAt}',10))::date end)::date,(null)::timestamptz,(case when pg_input_is_valid(left(v#>>'{initial,evaluatedAt}',10),'date') then (left(v#>>'{initial,evaluatedAt}',10))::date end)::date,(null)::date,
  (t.updated_at)::timestamptz,(v->>'code')::text,'form_records'::text,
  jsonb_build_object('kind',v->>'kind',
    'cycle',v->>'cycle',
    'title',v->>'title',
    'severity',v#>>'{initial,severity}',
    'occurrence',v#>>'{initial,occurrence}',
    'detection',v#>>'{initial,detection}',
    'so',v#>>'{initial,so}',
    'sod',v#>>'{initial,sod}',
    'level',v#>>'{initial,level}')
from public.form_records t
join public.form_definitions d on d.id=t.form_id join public.processes p on p.id=d.process_id cross join lateral jsonb_array_elements(t.values->'risks') v
where not d.studio and t.status='active' and d.registration_number='SYS-RYO-WORKSPACE-2025' and t.record_number='RYO-WORKSPACE-2025' and nullif(v->>'id','') is not null and nullif(v->>'deletedAt','') is null and v->>'status'<>'draft' and nullif(v->>'code','') is not null
union all
select 'documents'::text,(t.id)::text,(p.organization_id)::uuid,(null)::text,(null)::text,
  array(select distinct x from (select d.process_id x union all select z.process_id from public.document_processes z where z.document_id=d.id) ids where x is not null order by x),(d.area_id)::uuid,(t.status)::text,
  ((t.authorized_at at time zone 'America/Mexico_City')::date)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (greatest(t.updated_at,d.updated_at))::timestamptz,(d.code)::text,'controlled_document_versions'::text,
  jsonb_build_object('documentId',d.id,
    'title',d.title,
    'revision',t.revision,
    'version',t.version_number,
    'authorizedAt',t.authorized_at)
from public.controlled_document_versions t
join public.controlled_documents d on d.id=t.document_id join public.processes p on p.id=d.process_id
where d.active and d.deleted_at is null and t.status='current' and (d.organization_id is null or d.organization_id=p.organization_id)
union all
select 'processes'::text,(t.id)::text,(t.organization_id)::uuid,(null)::text,(null)::text,
  array_remove(array[t.id]::text[],null),(t.area_id)::uuid,(t.active)::text,
  (null)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'processes'::text,
  jsonb_build_object('name',t.name,
    'parentId',t.parent_id,
    'level',t.level,
    'validation',t.validation_status,
    'auditable',t.include_in_audit_program)
from public.processes t
union all
select 'departments'::text,(t.id)::text,(t.organization_id)::uuid,(null)::text,(null)::text,
  array[]::text[],(t.id)::uuid,(t.status)::text,
  (null)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(t.code)::text,'areas'::text,
  jsonb_build_object('name',t.name)
from public.areas t
union all
select 'positions'::text,(t.id)::text,(t.organization_id)::uuid,(null)::text,(null)::text,
  array[]::text[],(null)::uuid,(t.active)::text,
  (null)::date,(t.created_at)::timestamptz,(null)::date,(null)::date,
  (t.updated_at)::timestamptz,(null)::text,'positions'::text,
  jsonb_build_object('name',t.name,
    'parentId',t.parent_id,
    'level',t.level)
from public.positions t;

-- Scope metadata, exposed only to the execution role.
create view iq_reporting.tenants with (security_barrier=true) as
 select id from public.organizations where kind='internal' and active and deleted_at is null;
create view iq_reporting.locations with (security_barrier=true) as
 select id,company_id from public.external_company_sites where active;
create view iq_reporting.units with (security_barrier=true) as
 select id,organization_id,area_id,active from public.processes;
create view iq_reporting.areas with (security_barrier=true) as
 select id,organization_id,status='active' active from public.areas;

revoke all on all tables in schema iq_reporting from public,anon,authenticated,service_role;
grant select on iq_reporting.tenants,iq_reporting.locations,iq_reporting.units,
 iq_reporting.areas,iq_reporting.parties,iq_reporting.records to iq_reporting_reader;
revoke all on function iq_reporting.modules() from public,anon,authenticated,service_role;
grant execute on function iq_reporting.modules() to iq_reporting_reader;

-- Only the backend can prove possession of the gateway secret. No JWT identity
-- delegated by the caller, no string-built SQL. Row locking serializes rotation.
create function public.iq_reporting_page(gateway_secret text, client uuid, proof text,
 resource text, filters jsonb, failure int)
returns jsonb language plpgsql security definer set search_path='' set timezone='UTC' as $$
declare
 c iq_reporting.clients; sc jsonb; ts timestamptz:=clock_timestamp(); minute_key timestamptz:=date_trunc('minute',ts);
 rc int:=200; rows_json jsonb:='[]'; output jsonb; n int; quota int; batch int;
 cut timestamptz; since_at timestamptz; cursor_at timestamptz; first_day date; last_day date;
 result_code text:='ok'; known boolean:=coalesce(resource=any(iq_reporting.modules()),false);
begin
 if octet_length(gateway_secret) is distinct from 64 or not exists(select from iq_reporting.gateway g
     where g.fingerprint=sha256(convert_to(gateway_secret,'UTF8'))) then
    raise insufficient_privilege; end if;

 if client is not null and octet_length(proof)=64 then
   select * into c from iq_reporting.clients k where k.id=client and encode(k.fingerprint,'hex')=proof for update;
 end if;
 if c.id is null then
   insert into iq_reporting.throttle as q values(minute_key,1)
    on conflict(bucket) do update set hits=q.hits+1 returning hits into quota;
   if quota>600 then return jsonb_build_object('status',429); end if;
   rc:=401;
 else
   update iq_reporting.clients k set hits=case when bucket=minute_key then least(hits+1,62) else 1 end,
     bucket=minute_key where k.id=c.id returning hits into quota;
   sc:=c.scope;
   if quota>61 then return jsonb_build_object('status',429);
   elsif quota>60 then rc:=429;
   elsif c.revoked_at is not null or c.expires_at<=clock_timestamp()
      or not exists(select from iq_reporting.tenants where id=c.org) then rc:=401;
   elsif failure in (400,405,414) then rc:=failure;
   elsif not known then rc:=404;
   elsif not (sc->'modules' ? resource)
      or (filters ? 'organization' and filters->>'organization' is distinct from c.org::text)
      or (filters ? 'company' and not (sc->'companies' ? (filters->>'company')))
      or (filters ? 'site' and not (sc->'sites' ? (filters->>'site')))
      or (filters ? 'department' and not (sc->>'allDepartments')::boolean and not (sc->'departments' ? (filters->>'department')))
      or (filters ? 'process' and not (sc->>'allProcesses')::boolean and not (sc->'processes' ? (filters->>'process')))
     then rc:=403;
   end if;
 end if;
 if rc=200 then
 begin
   batch:=coalesce((filters->>'limit')::int,50);
   cut:=coalesce((filters->>'cut')::timestamptz,ts);
   cursor_at:=(filters->>'after')::timestamptz;
   since_at:=(filters->>'updatedSince')::timestamptz;
   first_day:=(filters->>'from')::date; last_day:=(filters->>'to')::date;
   if filters is null or jsonb_typeof(filters)<>'object' or octet_length(filters::text)>4096
     or batch not between 1 and 100 or cut>ts or first_day>last_day or not isfinite(cut)
     or coalesce(filters->>'date','occurred') not in ('occurred','evaluated','closed','created','updated') then
     raise invalid_parameter_value; end if;

   select coalesce(jsonb_agg(jsonb_build_object('id',r.id,'code',r.code,'organization',r.org,
      'company',r.company,'site',r.site,'processes',r.processes,'departments',r.depts,'status',r.status,
      'occurred',r.occurred,'evaluated',r.evaluated,'closed',r.closed,'createdAt',r.created_at,
      'updatedAt',r.updated_at,'source',r.source,'data',r.data) order by r.updated_at,r.id),'[]')
   into rows_json from (
    select t.*,u.depts from iq_reporting.records t
    cross join lateral (
      select array(select distinct a from (
        select t.department a union all
        select p.area_id from iq_reporting.units p where p.organization_id=t.org and p.id=any(t.processes)
      ) z where a is not null order by a) depts
    ) u
    cross join lateral (
     select case filters->>'date' when 'created' then (t.created_at at time zone 'America/Mexico_City')::date
      when 'updated' then (t.updated_at at time zone 'America/Mexico_City')::date
      when 'evaluated' then t.evaluated when 'closed' then t.closed else t.occurred end dt
    ) period
    where t.module=resource and t.org=c.org and t.id is not null
    and t.updated_at<=cut and (since_at is null or t.updated_at>=since_at)
    and (cursor_at is null or (t.updated_at,t.id)>(cursor_at,filters->>'lastId'))
    and (first_day is null or dt>=first_day) and (last_day is null or dt<=last_day)
    and (not filters?'id' or t.id=filters->>'id')
    and (not filters?'status' or t.status=filters->>'status')
    and (not filters?'company' or t.company=filters->>'company')
    and (not filters?'site' or t.site=filters->>'site')
    and (not filters?'process' or filters->>'process'=any(t.processes))
    and (not filters?'department' or filters->>'department'=any(u.depts::text[]))
    and ((t.company is null and t.site is null and (sc->>'internal')::boolean)
      or (t.company is not null and sc->'companies' ? t.company
       and exists(select from iq_reporting.parties e where e.id::text=t.company and e.org=c.org and e.active)
       and ((t.site is null and (sc->>'companyWide')::boolean)
        or (t.site is not null and sc->'sites' ? t.site and exists(select from iq_reporting.locations l
                where l.id::text=t.site and l.company_id::text=t.company)))))
    and not exists(select from unnest(t.processes) x where not exists(select from iq_reporting.units p
      where p.id=x and p.organization_id=c.org and ((sc->>'allProcesses')::boolean or
      (p.active and sc->'processes' ? x)) and ((sc->>'allDepartments')::boolean or p.area_id is not null)))
    and not exists(select from unnest(u.depts) x where not exists(select from iq_reporting.areas d
      where d.id=x and d.organization_id=c.org and ((sc->>'allDepartments')::boolean or
      (d.active and sc->'departments' ? x::text))))
    and ((sc->>'allProcesses')::boolean or cardinality(t.processes)>0)
    and ((sc->>'allDepartments')::boolean or cardinality(u.depts)>0)
    order by t.updated_at,t.id limit batch+1
   ) r;
   if jsonb_array_length(rows_json)>batch then
      rows_json:=rows_json-batch;
      output:=jsonb_build_object('after',rows_json->-1->>'updatedAt','lastId',rows_json->-1->>'id');
   end if;
   if octet_length(rows_json::text)>3000000 then rc:=413;
   else update iq_reporting.clients set last_used_at=clock_timestamp() where id=c.id; end if;
 exception when data_exception then rc:=400;
   when others then rc:=503;
 end;
 end if;
 n:=case when rc=200 then jsonb_array_length(rows_json) else 0 end;
 result_code:=case rc when 200 then 'ok' when 401 then 'unauthorized' when 403 then 'forbidden'
   when 429 then 'rate_limit' when 503 then 'unavailable' else 'invalid_request' end;
 if quota=1 then
   delete from iq_reporting.activity where id in (select id from iq_reporting.activity
     where at<ts-interval '90 days' order by at limit 500);
   delete from iq_reporting.throttle where bucket<minute_key-interval '2 minutes';
 end if;
 insert into iq_reporting.activity(client_id,endpoint,status,delivered,elapsed_ms,result)
 values(c.id,case when known then resource else 'unknown' end,rc,n,
   extract(epoch from clock_timestamp()-ts)*1000,result_code);
 if rc<>200 then return jsonb_build_object('status',rc); end if;
 return jsonb_build_object('status',200,'items',rows_json,'cut',cut,'next',output);
end $$;

-- The definer can only read the fixed projections and maintain technical metadata.
revoke all on function public.iq_reporting_page(text,uuid,text,text,jsonb,int) from public,authenticated,service_role;
grant execute on function public.iq_reporting_page(text,uuid,text,text,jsonb,int) to anon;
grant iq_reporting_reader to postgres with set true, inherit false;
grant usage,create on schema public to iq_reporting_reader;
alter function public.iq_reporting_page(text,uuid,text,text,jsonb,int) owner to iq_reporting_reader;
revoke create on schema public from iq_reporting_reader;
revoke iq_reporting_reader from postgres;
notify pgrst,'reload schema';
commit;
