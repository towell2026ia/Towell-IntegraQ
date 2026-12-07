-- Existing numbered drafts keep their original reference until first save or retirement.
-- Do not rewrite historical rows or trigger a synthetic user audit.
alter table public.supplier_rncp_reports
  alter column folio drop not null,
  add column legacy_draft_folio text,
  add column submission_fingerprint text,
  add constraint rncp_registered_folio_required check (folio is not null or
    (source_kind is not distinct from 'native' and status='draft' and submitted_at is null and notified_at is null));
create unique index rncp_legacy_draft_number on public.supplier_rncp_reports(legacy_draft_folio) where legacy_draft_folio is not null;

CREATE OR REPLACE FUNCTION public.iq_rncp_flow_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor_org uuid; next_number bigint; reason text:=nullif(trim(current_setting('integraq.rncp.change_reason',true)),'');
begin
 if tg_op='UPDATE' then
   if old.status='closed' and new.status<>'closed' then
     if not public.iq_rncp_faculty(old.organization_id,'reabrir_rncp') then raise insufficient_privilege using message='RNCP_REOPEN_FORBIDDEN'; end if;
     if reason is null then raise exception 'RNCP_REOPEN_REASON_REQUIRED'; end if;
     if new.status<>'in_progress' or new.closed_at is not null or new.validation_outcome is not null
       or new.complete_submitted_at is not null or new.validated_at is not null or new.validated_by is not null then raise exception 'RNCP_TRANSITION_INVALID'; end if;
     insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,entity_code_snapshot,previous_value,new_value,reason)
     values(auth.uid(),old.organization_id,'suppliers','rncp.reopened','supplier_rncp_report',old.id::text,old.folio,to_jsonb(old),to_jsonb(new),reason);
   end if;
   if new.source_kind='native' and (new.closed_at is distinct from old.closed_at and new.closed_at is not null or new.status='closed' and old.status<>'closed')
     and (new.validation_outcome is distinct from 'accepted' or new.validated_at is null or not public.iq_rncp_faculty(new.organization_id,'cerrar_rncp'))
     then raise exception 'RNCP_INSPECTOR_VALIDATION_REQUIRED'; end if;
   if new.folio is distinct from old.folio then raise exception 'RNCP_FOLIO_IMMUTABLE'; end if;
   if old.status='draft' and new.status<>'draft' and new.source_kind='native' and new.classification is null then raise exception 'RNCP_CLASSIFICATION_REQUIRED'; end if;
   if new.legacy_draft_folio is distinct from old.legacy_draft_folio then raise exception 'RNCP_FOLIO_IMMUTABLE'; end if;
   if old.source_kind='native' and old.status='draft' then
     if old.submitted_at is not null or old.notified_at is not null then raise exception 'RNCP_DRAFT_LOCKED'; end if;
     -- Old numbers remain searchable for traceability even after later registration.
     new.legacy_draft_folio:=coalesce(old.legacy_draft_folio,old.folio);
     new.folio:=null;
     if new.status not in ('draft','submitted') or (new.status='submitted' and new.submitted_at is null) then
       raise exception 'RNCP_TRANSITION_INVALID';
     end if;
   elsif new.status='draft' and old.status<>'draft' then
     raise exception 'RNCP_TRANSITION_INVALID';
   end if;
   if new.classification is not distinct from old.classification and not (old.status='draft' and new.status='submitted') then return new; end if;
   if old.source_kind='historical' then raise exception 'RNCP_HISTORICAL_IMMUTABLE'; end if;
 end if;
 if new.source_kind='native' or (tg_op='UPDATE' and new.classification is distinct from old.classification) then
   actor_org:=public.iq_rncp_actor_org(false);
   if actor_org is distinct from new.organization_id or not public.has_module_permission('suppliers','update') then raise exception using errcode='42501',message='RNCP_FORBIDDEN'; end if;
   if new.classification is null and new.status <> 'draft' then raise exception 'RNCP_CLASSIFICATION_REQUIRED'; end if;
   if tg_op='INSERT' then
     if new.status <> 'draft' then raise exception 'RNCP_DRAFT_REQUIRED'; end if;
     new.folio:=null;
     new.legacy_draft_folio:=null;
   elsif new.classification is distinct from old.classification then
     if old.status<>'draft' and (reason is null or public.iq_rncp_actor_org(true) is distinct from actor_org) then raise exception 'RNCP_ADMIN_REASON_REQUIRED'; end if;
     insert into public.audit_log(actor_id,module,action,resource_type,resource_id,previous_value,new_value,reason)
       values(auth.uid(),'suppliers','rncp.classification_changed','supplier_rncp_report',new.id::text,
       jsonb_build_object('classification',old.classification),jsonb_build_object('classification',new.classification),reason);
   end if;
 end if;
 if tg_op='UPDATE' and old.status='draft' and new.status='submitted' and new.source_kind='native' then
   perform pg_advisory_xact_lock(hashtextextended('integraq:rncp:official-folio',0));
   select coalesce(max(substring(number from 5)::bigint),0)+1 into next_number
   from (
     select folio as number from public.supplier_rncp_reports
     union all select legacy_draft_folio from public.supplier_rncp_reports
   ) history where number ~ '^RNCP[0-9]+$';
   new.folio:='RNCP'||lpad(next_number::text,greatest(4,length(next_number::text)),'0');
 elsif tg_op='INSERT' and new.source_kind is distinct from 'native' and new.folio is not null then
   perform pg_advisory_xact_lock(hashtextextended('integraq:rncp:official-folio',0));
   if exists(select 1 from public.supplier_rncp_reports where legacy_draft_folio=new.folio) then
     raise exception 'RNCP_FOLIO_IMMUTABLE';
   end if;
 end if;
 return new;
end $function$;


-- Keep all deployed classification, site, actor, evidence and process checks.
do $patch$
declare original text; revised text;
begin
  original:=pg_get_functiondef('public.save_supplier_rncp(uuid,text,jsonb,text)'::regprocedure);
  revised:=replace(original, 'if requested_action in (''draft'',''submit'',''correct'') then', $fragment$
  if requested_action='submit' then
    if requested_report_id is null then raise exception 'RNCP_DRAFT_REQUIRED'; end if;
    if current_report.status <> 'draft' and current_report.source_kind='native'
       and current_report.submission_fingerprint=md5(requested_payload::text) then
      return current_report;
    end if;
  end if;
  if requested_action in ('draft','submit','correct') then$fragment$);
  revised:=replace(revised, 'submitted_at = case when requested_action = ''submit'' then now() else submitted_at end,',
    $fragment$portal_visible = case when requested_action in ('draft','submit') then coalesce((requested_payload->>'portalVisible')::boolean,portal_visible) else portal_visible end,
      submission_fingerprint = case when requested_action='submit' then md5(requested_payload::text) else submission_fingerprint end,
      submitted_at = case when requested_action = 'submit' then now() else submitted_at end,$fragment$);
  revised:=replace(revised, 'report_folio := ''ASSIGNED_BY_TRIGGER'';', 'report_folio := null;');
  if revised not like '%return current_report;%' or revised not like '%submission_fingerprint = case%' then raise exception 'Unexpected RNCP contract'; end if;
  execute revised;

  -- The old sequence is a floor only. The counter update rolls back with failed plan inserts.
  original:=pg_get_functiondef('public.iq_root2cause_create_action(jsonb)'::regprocedure);
  revised:=replace(original, 'fingerprint := md5(p_action::text);',
    'perform pg_catalog.pg_advisory_xact_lock(77342,91007); fingerprint := md5(p_action::text);');
  revised:=replace(revised, $old$new_folio := 'AC-' || lpad(nextval('public.root2cause_ac_seq')::text, 6, '0');$old$,
  $fragment$
    insert into public.root2cause_action_folio_counter as c(singleton,last_number)
    select true, greatest((select case when is_called then last_value else last_value-1 end from public.root2cause_ac_seq),
      coalesce(max(substring(code from '([0-9]+)$')::bigint),0))+1
    from (
      select folio as code from public.corrective_actions
      union all select action_folio from public.root2cause_hard_delete_operations
      union all select folio from public.root2cause_action_folio_reservations
      union all select entity_code_snapshot from public.audit_log where action='root2cause.action_deleted'
    ) history where code ~ '^AC-([0-9]{4}-)?[0-9]+$'
    on conflict(singleton) do update set last_number=greatest(c.last_number+1,excluded.last_number),updated_at=now()
    returning 'AC-'||lpad(last_number::text,greatest(6,length(last_number::text)),'0') into new_folio;$fragment$);
  revised:=replace(revised,'''action_plan'', 55,','''action_plan'', 0,');
  if revised like '%nextval(%' or revised not like '%advisory_xact_lock%' or revised not like '%''action_plan'', 0,%' then raise exception 'Unexpected A3 contract'; end if;
  execute revised;
end $patch$;

-- Old callers can consult an existing reservation, never reserve a number on draft save.
CREATE OR REPLACE FUNCTION public.iq_root2cause_allocate_action_folio(p_process_id text, p_action_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare actor public.profiles%rowtype; prior public.root2cause_action_folio_reservations%rowtype;
begin
  select * into actor from public.profiles p where p.id=auth.uid() and p.status='active' and p.user_type in ('administrator','internal') and p.organization_id is not null;
  if actor.id is null or not public.has_module_permission('corrective-actions','create') then raise exception using errcode='42501',message='ACTION_CREATE_FORBIDDEN'; end if;
  if p_process_id is null or not exists(select 1 from public.processes p where p.id=p_process_id and p.organization_id=actor.organization_id) or not public.has_process_access(p_process_id) then
    raise exception using errcode='42501',message='OUTSIDE_PROCESS_SCOPE';
  end if;
  if p_action_id is null then raise exception using errcode='22023',message='ACTION_ID_REQUIRED'; end if;
  select * into prior from public.root2cause_action_folio_reservations r where r.action_id=p_action_id;
  if prior.action_id is not null then
    if prior.organization_id is distinct from actor.organization_id or prior.process_id is distinct from p_process_id then raise exception using errcode='42501',message='FOLIO_RESERVATION_SCOPE_MISMATCH'; end if;
    return prior.folio;
  end if;
  raise exception 'ROOT2CAUSE_FINALIZATION_REQUIRED';
end $function$;


-- The internal revision column is a unique technical row index. Business labels are issued on release.
do $document$
declare original text; revised text;
begin
  original:=pg_get_functiondef('public.register_controlled_document_upload(text,text,text,text,uuid,text,text,uuid,uuid)'::regprocedure);
  revised:=replace(original,'business_version:=0; correction:=0; next_revision:=0;', 'next_revision:=0;');
  revised:=regexp_replace(revised, 'if p_kind=''version'' then\s+-- Reserve historical identifiers.*?-- Superseded drafts', '-- Superseded drafts','s');
  if revised like '%correction:=%' or revised not like '%next_revision:=0;%' then raise exception 'Unexpected document numbering contract'; end if;
  execute revised;
end $document$;

CREATE OR REPLACE FUNCTION public.iq_guard_document_replacement()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare source public.controlled_document_versions%rowtype;
begin
  if current_user in ('authenticated','anon') and
    (new.replacement_kind is not null or (tg_op='UPDATE' and old.replacement_kind is not null)) then
    raise exception using errcode='42501',message='USE_DOCUMENT_WORKFLOW';
  end if;
  if tg_op='INSERT' and new.replacement_kind is null and exists(select 1 from public.controlled_document_versions
    where document_id=new.document_id and replacement_kind is not null) then
    raise exception using errcode='42501',message='USE_DOCUMENT_WORKFLOW';
  end if;
  if tg_op='UPDATE' and old.replacement_kind is not null and
    (new.document_id,new.revision,new.version_number,new.revision_sequence,new.legacy_revision,new.file_id,new.replaces_version_id,new.replacement_kind)
    is distinct from
    (old.document_id,old.revision,old.version_number,old.revision_sequence,old.legacy_revision,old.file_id,old.replaces_version_id,old.replacement_kind) then
    raise exception using errcode='42501',message='IMMUTABLE_DOCUMENT_VERSION';
  end if;
  -- The workflow holds the document lock. Only this transition issues the business number.
  if tg_op='UPDATE' and old.status='pending' and new.status='current' and old.revision_sequence is null
    and old.replacement_kind in ('initial','version','revision') then
    if old.replacement_kind='initial' then
      new.version_number:=0;
      new.revision_sequence:=0;
    elsif old.replacement_kind='revision' then
      select * into strict source from public.controlled_document_versions
        where document_id=old.document_id and id=old.replaces_version_id;
      new.version_number:=source.version_number;
      new.legacy_revision:=case when source.version_number is null then coalesce(source.legacy_revision,source.revision) end;
      new.revision_sequence:=coalesce(source.revision_sequence,0)+1;
    else
      select coalesce(max(coalesce(version_number,legacy_revision,revision)),-1)+1 into new.version_number
      from public.controlled_document_versions where document_id=old.document_id and id<>old.id
        and (replacement_kind is null or revision_sequence is not null) and status not in ('draft','pending','rejected');
      new.revision_sequence:=0;
    end if;
  end if;
  return new;
end $function$
;

-- Audits and initiatives previously existed only in browser storage. Each intake keeps its UUID.
create table public.iq_module_intake(
  id uuid primary key,
  organization_id uuid not null references public.organizations(id),
  actor_id uuid not null references public.profiles(id),
  module text not null check(module in ('audits','continuous-improvement')),
  payload jsonb not null check(jsonb_typeof(payload)='object'),
  code text,
  revision integer not null default 1,
  deleted_at timestamptz,
  registered_at timestamptz,
  updated_at timestamptz not null default now(),
  check((registered_at is null)=(code is null)),
  unique(module,code)
);
alter table public.iq_module_intake enable row level security;
revoke all on public.iq_module_intake from public,anon,authenticated;
grant select,insert,update on public.iq_module_intake to service_role;
create index iq_intake_owner on public.iq_module_intake(organization_id,module,actor_id);
create index iq_intake_actor on public.iq_module_intake(actor_id);

create function public.iq_save_intake(p_org uuid,p_actor uuid,p_module text,p_id uuid,p_command text,p_revision int,p_payload jsonb)
returns public.iq_module_intake language plpgsql security invoker set search_path='' as $body$
declare
  item public.iq_module_intake%rowtype;
  prefix text;
  digits int;
  next_number int;
  yr int;
begin
  if p_command not in ('save','register','delete') or p_module not in ('audits','continuous-improvement') or
    not exists(select 1 from public.profiles where id=p_actor and organization_id=p_org and status='active'
      and workspace_mode='production' and user_type in ('administrator','internal')) then raise insufficient_privilege; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into item from public.iq_module_intake where id=p_id for update;
  if found then
    if item.actor_id<>p_actor or item.organization_id<>p_org or item.module<>p_module then raise insufficient_privilege; end if;
    if item.code is not null then
      if p_command='register' and item.payload=p_payload then return item; end if;
      raise exception 'INTAKE_REGISTERED';
    end if;
    if item.deleted_at is not null or item.revision<>p_revision then raise exception 'INTAKE_CHANGED'; end if;
  else
    if p_revision<>0 or p_command='delete' then raise exception 'INTAKE_CHANGED'; end if;
    insert into public.iq_module_intake(id,organization_id,actor_id,module,payload)
      values(p_id,p_org,p_actor,p_module,p_payload) returning * into item;
  end if;
  if p_command='register' then
    if nullif(trim(p_payload->>'title'),'') is null then raise exception 'TITLE_REQUIRED'; end if;
    yr:=case when p_module='audits' then extract(year from now() at time zone 'America/Mexico_City')::int
             else extract(year from (p_payload->>'startDate')::date)::int end;
    if yr is null or yr not between 1900 and 9999 then raise exception 'INVALID_YEAR'; end if;
    prefix:=(case when p_module='audits' then 'AUD-' else 'MC-' end)||yr||'-';
    digits:=case when p_module='audits' then 4 else 3 end;
    perform pg_advisory_xact_lock(hashtextextended(prefix,0));
    select coalesce(max(substring(old_code from '([0-9]+)$')::int),0)+1 into next_number from (
      select code old_code from public.iq_module_intake where module=p_module
      union all select code from public.audits where p_module='audits'
      union all select code from public.improvement_projects where p_module='continuous-improvement'
    ) records where old_code ~ ('^'||prefix||'[0-9]+$');
    if p_module='audits' then
      insert into public.audit_code_sequences as a(year,last_value) values(yr,next_number)
       on conflict(year) do update set last_value=greatest(a.last_value+1,excluded.last_value),updated_at=now()
       returning last_value into next_number;
    end if;
    item.code:=prefix||lpad(next_number::text,greatest(digits,length(next_number::text)),'0');
  end if;
  update public.iq_module_intake set payload=case when p_command='delete' then payload else p_payload end,
    revision=revision+1,updated_at=now(),code=item.code,registered_at=case when p_command='register' then now() end,
    deleted_at=case when p_command='delete' then now() end where id=p_id returning * into item;
  return item;
end $body$;
revoke all on function public.iq_save_intake(uuid,uuid,text,uuid,text,int,jsonb) from public,anon,authenticated;
grant execute on function public.iq_save_intake(uuid,uuid,text,uuid,text,int,jsonb) to service_role;


-- The form row lock serializes issuance, including simultaneous updates from two sessions.
create function public.iq_number_risk_workspace() returns trigger
language plpgsql security invoker set search_path='' as $body$
declare
  collection text;
  prior jsonb;
  entry jsonb;
  result jsonb;
  prefix text;
  seq bigint;
begin
  foreach collection in array array['risks','swotItems'] loop
    if old.values->collection is not distinct from new.values->collection then continue; end if;
    result:='[]';
    if exists(select 1 from jsonb_array_elements(new.values->collection) x group by x->>'id' having count(*)>1)
       or exists(select 1 from jsonb_array_elements(old.values->collection) x
         where not (new.values->collection @> jsonb_build_array(jsonb_build_object('id',x->>'id'))))
       then raise exception 'RISK_HISTORY_REQUIRED'; end if;
    for entry in select * from jsonb_array_elements(new.values->collection) loop
      select x into prior from jsonb_array_elements(old.values->collection) x where x->>'id'=entry->>'id';
      if prior is null and coalesce(entry->>'id','') !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then raise exception 'RISK_UUID_REQUIRED'; end if;
      entry:=entry-'code';
      if prior->>'status'<>'draft' then
        if entry->>'status'='draft' then raise exception 'RISK_ALREADY_REGISTERED'; end if;
        if prior->>'code' is not null then entry:=entry||jsonb_build_object('code',prior->>'code'); end if;
      elsif entry->>'status' is distinct from 'draft' then
        if entry->>'status' is distinct from 'review' or prior->>'withdrawnAt' is not null or prior->>'deletedAt' is not null
          or coalesce(entry->>'processId','') !~ '^P-?[0-9]+$' then raise exception 'RISK_INVALID_REGISTRATION'; end if;
        if collection='risks' then
          if exists(select 1 from unnest(array['title','event','consequence','owner','currentControls','treatment']) f
              where nullif(trim(entry->>f),'') is null) or coalesce(entry->>'cycle','') !~ '^[0-9]{4}$'
            or not exists(select 1 from jsonb_array_elements(new.values->'actions') a where a->>'riskId'=entry->>'id'
              and nullif(trim(a->>'title'),'') is not null and (a->>'dueDate')::date is not null)
            then raise exception 'INCOMPLETE_RISK'; end if;
          prefix:='RYO-'||(entry->>'cycle')||'-';
        else
          if nullif(trim(entry->>'description'),'') is null then raise exception 'INCOMPLETE_SWOT'; end if;
          prefix:='FODA-'||(entry->>'processId')||'-';
        end if;
        select coalesce(max(substring(label from '([0-9]+)$')::bigint),0)+1 into seq
          from jsonb_array_elements((old.values->collection)||result) x
          cross join lateral (values(x->>'id'),(x->>'code')) refs(label)
          where label ~ ('^'||prefix||'[0-9]+$');
        entry:=entry||jsonb_build_object('code',prefix||lpad(seq::text,greatest(3,length(seq::text)),'0'));
      end if;
      result:=result||jsonb_build_array(entry);
    end loop;
    new.values:=jsonb_set(new.values,array[collection],result);
  end loop;
  return new;
end $body$;
revoke all on function public.iq_number_risk_workspace() from public,anon,authenticated;
create trigger iq_number_risk_workspace before update of values on public.form_records
for each row when (old.record_number='RYO-WORKSPACE-2025') execute function public.iq_number_risk_workspace();

-- Standalone allocation could consume a number without registering an audit.
CREATE OR REPLACE FUNCTION public.next_audit_code(requested_year integer DEFAULT (EXTRACT(year FROM CURRENT_DATE))::integer)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$

begin
  if requested_year not between 2020 and 2200 then
    raise exception 'Invalid audit year';
  end if;
  if not (public.is_administrator() or (public.is_internal_user() and public.has_module_permission('audits', 'manage'))) then
    raise exception 'Insufficient permission to generate an audit code';
  end if;
  raise exception 'AUDIT_REGISTRATION_REQUIRED';
end;
$function$
;
