-- PRD-IQ-AUD-PROV-01. Migración posterior a MEJORAS-02 y AUDITORIAS-MANUALES.
begin;
set local lock_timeout='5s';

alter table public.supplier_audit_events
  add column audit_control jsonb not null default '{}',
  add column portal_copy jsonb generated always as
    (case when audit_control ? 'publication' then nullif(audit_control->'publication','null'::jsonb) else manual_record end) stored,
  drop constraint supplier_audit_events_state_check,
  add constraint supplier_audit_events_state_check check (
    (state in ('scheduled','confirmed','rescheduled','pending','cancelled','performed','completed') and not audit_control ? 'refusal')
    or (state='rejected' and supplier_id is not null and actual_date is null and withdrawn_at is null
      and audit_control ? 'refusal' and (audit_control->'refusal') @> jsonb_build_object('score',0,'supplier',supplier_id,'year',calendar_year,'month',calendar_month))
  );

-- Only the supplier audit entry points consume this permission. No contact, RNCP or account grants.
create function public.iq_audit_operator(org uuid) returns boolean language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles p
   where p.id=auth.uid() and p.organization_id=org and p.status='active'
   and p.user_type in ('administrator','internal') and p.workspace_mode='production'
   and public.has_module_permission('suppliers','view') and public.has_module_permission('supplier-portal','view')
   and public.has_permission('portal_proveedores.acceder',org)
   and not exists(select from public.user_permission_overrides d join public.permissions k on k.id=d.permission_id
     where d.user_id=p.id and not d.allowed and k.status='active' and k.code in ('proveedores.acceder','proveedores.ver','portal_proveedores.acceder')))
$$;
create function public.iq_audit_editor(org uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.iq_supplier_audit_inspector(org) or public.iq_audit_operator(org)
$$;
revoke all on function public.iq_audit_operator(uuid), public.iq_audit_editor(uuid) from public,anon,authenticated;
create or replace function public.iq_supplier_audit_context() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid:=public.iq_supplier_audit_org();
begin
 return jsonb_build_object('withdrawalVersion',1,'managementVersion',1,'organizationId',org,
 'canManage',public.iq_supplier_audit_inspector(org),'canOperate',public.iq_audit_operator(org),
 'administrator',exists(select 1 from public.profiles where id=auth.uid() and user_type='administrator'));
end $$;

-- Preserve validation, scoped locks and uploaded-object checks in the installed RPCs.
-- Limit substitutions to named functions. Stop if a required contract changed.
do $adapt$
declare sig text; body text; original text;
begin
 original:=pg_get_functiondef('public.iq_supplier_audit_manual_validate(jsonb)'::regprocedure);
 -- JSONB operators have equal precedence. Group the right operand before containment.
 execute replace(original,'@> a->''evidenceFileIds''','@> (a->''evidenceFileIds'')');
 foreach sig in array array['iq_supplier_audit_save(uuid,integer,jsonb,text)','iq_supplier_audit_file(uuid,integer,jsonb)',
 'iq_supplier_audit_result(uuid,integer,jsonb,boolean,text)','iq_supplier_audit_manual_assessment_guard()'] loop
   original:=pg_get_functiondef(('public.'||sig)::regprocedure);
   body:=replace(original,'public.iq_supplier_audit_inspector(','public.iq_audit_editor(');
   if body=original then raise exception 'Inspeccionar contrato %',sig; end if;
   if sig like 'iq_supplier_audit_save(%' then
     -- Existing single-access editor retains the legacy form. Dual-access edits use the versioned command.
     body:=regexp_replace(body,'\mbegin\M','begin
       if p_id is not null and public.iq_audit_operator(selected_org) then raise exception ''AUDIT_USE_CONTROL''; end if;','i');
     body:=replace(body,'selected_state:=coalesce(p_payload', $patch$
       if p_id is null and p_payload->>'precision'='date' then
         perform 1 from public.organizations where id=selected_supplier for update;
         if p_payload->'allowDuplicate' is distinct from 'true'::jsonb and exists(
          select from public.supplier_audit_events x where x.organization_id=selected_org and x.supplier_id=selected_supplier
          and x.planned_date=(p_payload->>'plannedDate')::date and x.withdrawn_at is null and x.state<>'cancelled'
         ) then raise exception 'AUDIT_SAME_DATE'; end if;
       end if;
       selected_state:=coalesce(p_payload$patch$);
     if position('AUDIT_SAME_DATE' in body)=0 then raise exception 'Revisar contrato de agenda'; end if;
   elsif sig like 'iq_supplier_audit_file(%' then
     -- Each plan may be independent. Lock and supersede only the explicitly selected series.
     body:=replace(body,'select id into previous_file from public.file_objects where resource_id=p_event and resource_type=selected_type and is_current order by version desc limit 1;',
       $patch$if selected_type='supplier_audit_report' or p_file->>'replaceId' is not null then
         select id into previous_file from public.file_objects where resource_id=p_event and resource_type=selected_type
           and workspace_id=selected_org and external_organization_id=event_row.supplier_id
           and is_current and deleted_at is null and (p_file->>'replaceId' is null or id=(p_file->>'replaceId')::uuid) order by version desc limit 1;
         if p_file->>'replaceId' is not null and previous_file is null then raise exception 'AUDIT_CONFLICT'; end if;
       end if;$patch$);
     body:=replace(body,'where resource_id=p_event and resource_type=selected_type and is_current;',
       'where resource_id=p_event and resource_type=selected_type and id=previous_file and is_current;');
     body:=replace(body,'selected_type,p_event,p_event::text,next_version', $patch$selected_type,p_event,
       case when selected_type='supplier_audit_report' then p_event::text else coalesce(
        (select coalesce(resource_key,resource_id::text) from public.file_objects where id=previous_file),gen_random_uuid()::text) end,next_version$patch$);
     if position('id=previous_file and is_current' in body)=0 or position('replaceId' in body)=0 or position('gen_random_uuid()::text' in body)=0 then raise exception 'Revisar series de archivos'; end if;
   elsif sig like 'iq_supplier_audit_result(%' then
     body:=replace(body,'(e.source_sha256 is not null and e.actual_date','(not public.iq_audit_operator(selected_org) and e.source_sha256 is not null and e.actual_date');
     body:=replace(body,'select * into previous from public.supplier_assessments','if exists(select from public.supplier_assessments a where a.audit_event_id=e.id and a.questionnaire is distinct from p_result->>''questionnaire'')
       or e.manual_record#>>''{record,score,value}'' is not null then raise exception ''AUDIT_METHOD_LOCKED''; end if;
       if plan_id is not null and not exists(select from public.file_objects where id=plan_id and is_current and workspace_id=selected_org and external_organization_id=e.supplier_id) then raise exception ''AUDIT_PLAN_INVALID''; end if;
       select * into previous from public.supplier_assessments');
     if position('AUDIT_METHOD_LOCKED' in body)=0 then raise exception 'Revisar contrato F-CO-05'; end if;
   elsif sig like '%assessment_guard%' then
     body:=replace(body,'IF e.manual_record IS NOT NULL AND (TG_OP','IF NOT public.iq_audit_operator(org) AND e.manual_record IS NOT NULL AND (TG_OP');
   end if;
   execute body;
 end loop;

 -- Read only the expressly published revision in the existing portal, including optional evidence operations.
 for sig,original in select p.oid::regprocedure::text,pg_get_functiondef(p.oid)
   from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in
    ('iq_supplier_audit_manual_portal_scope','iq_supplier_audit_portal_list','iq_supplier_audit_portal_file',
     'iq_supplier_portal_evidence_scope','iq_supplier_portal_evidence_index','iq_supplier_portal_prepare_upload')
 loop
   body:=replace(original,'e.manual_record','e.portal_copy');
   body:=replace(body,'e.manual_classification','(e.portal_copy#>>''{record,classification}'')');
   body:=replace(body,'e.actual_date','(e.portal_copy#>>''{record,auditDate}'')::date');
   if sig like '%iq_supplier_audit_portal_list%' then
     body:=replace(body,'IF FOUND THEN score:=assessment.score;', 'IF e.portal_copy ? ''assessment'' THEN
       score:=(e.portal_copy#>>''{assessment,score}'')::numeric; source_id:=(e.portal_copy#>>''{assessment,report}'')::uuid;
       ELSIF FOUND THEN score:=assessment.score;');
     if position('assessment,score' in body)=0 then raise exception 'Revisar contrato del portal'; end if;
   end if;
   if body=original then raise exception 'Inspeccionar publicación %',sig; end if;
   execute body;
 end loop;
end $adapt$;

-- Capture the old public assessment BEFORE the upsert. Old links still expire in 60 seconds.
create function public.iq_audit_freeze_publication() returns trigger language plpgsql set search_path='' as $$
begin
 if new.audit_event_id is not null and current_user='postgres' then
   update public.supplier_audit_events e set audit_control=jsonb_set(e.audit_control,'{publication}',e.portal_copy||
    jsonb_build_object('assessment',case when tg_op='UPDATE' then jsonb_build_object('score',old.score,'report',old.audit_report_file_id) else 'null'::jsonb end,'revision',e.revision))
   where e.id=new.audit_event_id and e.portal_copy#>>'{record,portalVisible}'='true' and not e.audit_control ? 'publication'
     and (tg_op='UPDATE' or not exists(select from public.supplier_assessments a where a.audit_event_id=e.id));
 end if;
 return new;
end $$;
create trigger zz_iq_audit_freeze before insert or update on public.supplier_assessments
 for each row execute function public.iq_audit_freeze_publication();

-- Guard old RPCs too. Only a confirmed control operation may change a refusal or a withdrawal.
create function public.iq_audit_transition_guard() returns trigger language plpgsql set search_path='' as $$
declare controlled boolean:=current_user='postgres' and current_setting('integraq.audit_control',true) is not distinct from old.id::text;
begin
 if not controlled then
   if old.state='rejected' then raise exception 'AUDIT_RECTIFY_FIRST'; end if;
   if old.withdrawn_at is distinct from new.withdrawn_at then
     if public.iq_audit_operator(old.organization_id) or old.portal_copy#>>'{record,portalVisible}'='true' then raise exception 'AUDIT_USE_CONTROL'; end if;
   end if;
   if old.actual_date is not null and (new.calendar_year,new.calendar_month,new.planned_date,new.week_start,new.state='cancelled')
     is distinct from (old.calendar_year,old.calendar_month,old.planned_date,old.week_start,old.state='cancelled') then raise exception 'AUDIT_VISITED'; end if;
   if new.manual_record is distinct from old.manual_record and (new.supplier_id is null or public.iq_audit_operator(old.organization_id)
     or old.audit_control ? 'publication') then raise exception 'AUDIT_USE_CONTROL'; end if;
   if new.actual_date is distinct from old.actual_date and old.manual_record is not null and new.manual_record is not distinct from old.manual_record
     and public.iq_audit_operator(old.organization_id) then
     perform set_config('integraq.audit_manual_event',old.id::text,true);
     new.manual_record:=jsonb_set(old.manual_record,'{record,auditDate}',to_jsonb(new.actual_date));
   end if;
 end if;
 return new;
end $$;
create trigger iq_audit_transition before update on public.supplier_audit_events
 for each row execute function public.iq_audit_transition_guard();
revoke all on function public.iq_audit_freeze_publication(),public.iq_audit_transition_guard() from public,anon,authenticated;

-- One event, one lock and one revision. The persisted refusal is also the sole source of its score and alert.
create function public.iq_supplier_audit_manage(p_event uuid,p_revision integer,p_action text,p_input jsonb,p_reason text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
 org uuid:=public.iq_supplier_audit_org(); actor uuid:=auth.uid();
 old public.supplier_audit_events%rowtype; e public.supplier_audit_events%rowtype;
 assessment public.supplier_assessments%rowtype; f public.file_objects%rowtype;
 c jsonb; r jsonb; prev jsonb; pub jsonb; fid uuid; target uuid; d date;
 reason text:=btrim(p_reason); action text:=p_action; note text:=btrim(p_input->>'note');
 confirmed boolean:=coalesce(p_input->'confirmed'='true'::jsonb,false); history jsonb; receipt jsonb;
 today date:=(now() at time zone 'America/Mexico_City')::date;
begin
 if not public.iq_audit_operator(org) then raise exception using errcode='42501',message='AUDIT_BOTH_REQUIRED'; end if;
 if coalesce(length(reason),0) not between 5 and 2000 or jsonb_typeof(p_input) is distinct from 'object' or length(p_input::text)>300000
    then raise exception 'AUDIT_REASON_REQUIRED'; end if;
 select * into old from public.supplier_audit_events where id=p_event and organization_id=org for update;
 if not found or (old.supplier_id is not null and not public.iq_supplier_audit_supplier_allowed(old.supplier_id,org))
   then raise exception using errcode='42501',message='AUDIT_SUPPLIER_SCOPE_UNVERIFIED'; end if;
 e:=old; c:=e.audit_control;
 if e.revision is distinct from p_revision then
   if e.revision=p_revision+1 and c->>'lastRequest'=md5(jsonb_build_array(actor,p_action,p_input,reason,p_revision)::text)
     then return jsonb_build_object('id',e.id,'revision',e.revision,'action',c->>'lastAction'); end if;
   raise exception 'AUDIT_CONFLICT';
 end if;
 if (e.withdrawn_at is not null) is distinct from (action='restore') then raise exception 'AUDIT_WITHDRAWN'; end if;
 if e.state='rejected' and action not in ('rectify','withdraw','edit') then raise exception 'AUDIT_RECTIFY_FIRST'; end if;
 if action in ('link','withdraw','restore','rectify','cancel','manual','retireFile','restoreFile','unpublish','publish') and not confirmed then raise exception 'AUDIT_CONFIRM'; end if;
 if action in ('move','correct','response','propose','decline','cancel','refuse') and
   (e.actual_date is not null or e.state in ('completed','performed','cancelled')) then raise exception 'AUDIT_VISITED'; end if;
 select * into assessment from public.supplier_assessments where audit_event_id=e.id;
 prev:=coalesce(e.manual_record->'record',public.iq_supplier_audit_manual_empty(e.actual_date));
 pub:=e.portal_copy;
 if pub#>>'{record,portalVisible}'='true' and not c ? 'publication' then
   pub:=pub||jsonb_build_object('revision',e.revision,'assessment',jsonb_build_object('score',assessment.score,'report',assessment.audit_report_file_id));
   c:=c||jsonb_build_object('publication',pub);
 end if;
 if not c ? 'initial' then
   select new_value into history from public.audit_log l where organization_id=org and resource_type='supplier_audit_event'
     and resource_id=e.id::text and l.action in ('audit.created','audit.history.imported') order by created_at,id limit 1;
   c:=c||jsonb_build_object('initial',coalesce(history->>'planned_date',history->>'plannedDate',history->>'week_start',
    case when history is not null then concat(coalesce(history->>'calendar_year',history->>'year'),'-',lpad(coalesce(history->>'calendar_month',history->>'month'),2,'0')) end,
    e.planned_date::text,e.week_start::text,to_char(make_date(e.calendar_year,e.calendar_month,1),'YYYY-MM')));
 end if;
 if action in ('manual','publish','restoreFile','retireFile') and (e.supplier_id is null or e.state='cancelled') then raise exception 'AUDIT_SUPPLIER_SCOPE_UNVERIFIED'; end if;

 if action='edit' then
   e.criteria:=coalesce(p_input->>'criteria',e.criteria); e.audit_method:=coalesce(p_input->>'method',e.audit_method);
   e.responsible_names:=coalesce(p_input->>'responsible',e.responsible_names); e.observations:=coalesce(note,e.observations);
   c:=c||jsonb_build_object('place',coalesce(p_input->>'place',c->>'place'),'mode',coalesce(p_input->>'mode',c->>'mode'));
 elsif action='link' then
   target:=(p_input->>'supplierId')::uuid;
   if e.supplier_id is not null or exists(select from public.file_objects where resource_id=e.id and resource_type in ('supplier_audit_report','supplier_audit_action_plan'))
     or not public.iq_supplier_audit_supplier_allowed(target,org)
     or not exists(select from public.organizations where id=target and active and deleted_at is null) then raise exception 'AUDIT_SUPPLIER_SCOPE_UNVERIFIED'; end if;
   e.supplier_id:=target;
 elsif action in ('move','correct','propose') then
   d:=(p_input->>'date')::date;
   if d is null or d is not distinct from e.planned_date or extract(year from d) not between 2000 and 2200 then raise exception 'AUDIT_NEW_DATE'; end if;
   if action<>'correct' and coalesce(p_input->>'requester','') not in ('Towell','Proveedor') then raise exception 'AUDIT_REQUESTER'; end if;
   if action='propose' then
     c:=c||jsonb_build_object('proposal',jsonb_build_object('date',d,'requester',p_input->>'requester','note',note,'reason',reason));
   else
     c:=c||jsonb_build_object('programmedAt',clock_timestamp());
     if action='move' then
       if not confirmed then raise exception 'AUDIT_CONFIRM'; end if;
       e.state:='rescheduled'; c:=(c-'proposal')||jsonb_build_object('moves',coalesce((c->>'moves')::integer,0)+1);
     end if;
     e.calendar_year:=extract(year from d); e.calendar_month:=extract(month from d);
     e.date_precision:='date'; e.week_start:=null; e.planned_date:=d;
   end if;
 elsif action='decline' and c ? 'proposal' then c:=c-'proposal';
 elsif action in ('response','refuse') then
   d:=(p_input->>'when')::date;
   if d is null or d>today or coalesce(length(trim(p_input->>'channel')),0)=0 then raise exception 'AUDIT_RESPONSE_FIELDS'; end if;
   if action='response' then
     if p_input->>'answer'='accepted' then e.state:='confirmed';
     elsif p_input->>'answer'='silent' then
       if coalesce((p_input->>'attempts')::integer,0)<1 or coalesce((p_input->>'next')::date,d)<=d then raise exception 'AUDIT_FOLLOWUP'; end if;
     else raise exception 'AUDIT_RESPONSE_FIELDS'; end if;
   else
     if not confirmed or e.supplier_id is null or coalesce(length(note),0)<5
       or coalesce(p_input->>'kind','') not in ('Correo','Carta','Minuta')
       or coalesce(length(trim(p_input->>'reference')),0)<5 or trim(p_input->>'reference')=note
       or d<(coalesce((c->>'programmedAt')::timestamptz,e.created_at) at time zone 'America/Mexico_City')::date then
       action:='incident';
     else
       if assessment.id is not null or prev->>'score' is not null or pub#>>'{record,portalVisible}'='true' then raise exception 'AUDIT_VISITED'; end if;
       e.state:='rejected';
       c:=(c-'proposal')||jsonb_build_object('refusal',jsonb_build_object('date',d,'score',0,'supplier',e.supplier_id,
         'year',e.calendar_year,'month',e.calendar_month,'actor',actor,'reason',reason,'reference',p_input->>'reference',
         'kind',p_input->>'kind','channel',p_input->>'channel','note',note,'confirmedAt',clock_timestamp()));
     end if;
   end if;
   c:=c||jsonb_build_object('response',jsonb_build_object('type',action,'date',d,'answer',p_input->>'answer',
    'channel',p_input->>'channel','note',note,'attempts',p_input->>'attempts','next',p_input->>'next','reason',reason));
 elsif action='rectify' and e.state='rejected' then
   if coalesce(length(trim(p_input->>'reference')),0)<5 then raise exception 'AUDIT_SUPPORT'; end if;
   c:=c-'refusal'-'response'; e.state:='pending';
 elsif action='cancel' then
   if assessment.id is not null or prev->>'score' is not null then raise exception 'AUDIT_VISITED'; end if;
   e.state:='cancelled'; c:=(c-'proposal')||jsonb_build_object('publication',null);
 elsif action='withdraw' then
   if exists(select from jsonb_array_elements(prev->'actions') a where a->>'status'<>'closed' and not coalesce(c->'retiredActions','[]') ? (a->>'id')) then raise exception 'AUDIT_OPEN_ACTIONS'; end if;
   if p_input->>'cause'='duplicate' then
     target:=(p_input->>'duplicate')::uuid;
     if not exists(select from public.supplier_audit_events x where x.id=target and x.id<>e.id and x.organization_id=org
       and x.supplier_id is not distinct from e.supplier_id and (x.supplier_id is not null or x.historical_supplier_name=e.historical_supplier_name)
       and x.withdrawn_at is null and x.state<>'cancelled' for share) then raise exception 'AUDIT_DUPLICATE_REQUIRED'; end if;
     c:=c||jsonb_build_object('duplicate',target);
   elsif coalesce(p_input->>'cause','') not in ('mistake','supplier') then raise exception 'AUDIT_REASON_REQUIRED'; end if;
   e.withdrawn_at:=now(); e.withdrawn_by:=actor; e.withdrawal_reason:=reason;
   if e.state='rejected' then e.state:='pending'; c:=c-'refusal'-'response'; end if;
   c:=(c-'proposal')||jsonb_build_object('publication',null);
 elsif action='restore' then
   e.withdrawn_at:=null; e.withdrawn_by:=null; e.withdrawal_reason:=null;
   c:=(c-'duplicate')||jsonb_build_object('publication',null,'programmedAt',clock_timestamp());
 elsif action='follow' then
   target:=(p_input->>'parent')::uuid;
   if e.supplier_id is null or c ? 'parent' or e.actual_date is not null or not exists(
     select from public.supplier_audit_events x where x.id=target and x.organization_id=org and x.actual_date is not null
      and x.supplier_id=e.supplier_id and x.withdrawn_at is null and x.id<>e.id) then raise exception 'AUDIT_VISITED'; end if;
   c:=c||jsonb_build_object('parent',target);

 elsif action in ('manual','publish') then
   r:=case when action='manual' then p_input->'record' else prev end;
   if jsonb_typeof(r) is distinct from 'object' then raise exception 'MANUAL_INPUT_INVALID'; end if;
   r:=jsonb_set(r,'{portalVisible}',to_jsonb(action='publish'));
   if action='publish' then
     r:=jsonb_set(r,'{actions}',coalesce((select jsonb_agg(a) from jsonb_array_elements(r->'actions') a
       where not coalesce(c->'retiredActions','[]') ? (a->>'id')),'[]'));
   end if;
   perform public.iq_supplier_audit_manual_validate(r);
   if (r->>'auditDate')::date>today or ((e.actual_date is not null or r->>'score' is not null or action='publish') and r->>'auditDate' is null)
     or exists(select from jsonb_array_elements(r->'actions') a where (a->>'completedDate')::date>today) then raise exception 'AUDIT_ACTUAL_DATE_INVALID'; end if;
   if (prev->>'methodology' is not null and prev->'methodology' is distinct from r->'methodology')
     or (prev->>'score' is not null and r->>'score' is null)
     or (assessment.id is not null and (r->>'score' is not null or (r->>'auditDate')::date is distinct from e.actual_date))
     then raise exception 'AUDIT_METHOD_LOCKED'; end if;
   if action='manual' and exists(select from jsonb_array_elements(prev->'actions') a where not exists(
       select from jsonb_array_elements(r->'actions') b where b->>'id'=a->>'id')) then raise exception 'AUDIT_ACTION_PRESERVE'; end if;
   for fid in select distinct value::uuid from (
      select jsonb_array_elements_text(r->'approvedFileIds') as value
      union all select jsonb_array_elements_text(a->'evidenceFileIds') from jsonb_array_elements(r->'actions') a
        where not coalesce(c->'retiredActions','[]') ? (a->>'id')
      union all select r#>>'{score,sourceFileId}' where r->>'score' is not null
   ) refs loop
     if not public.iq_supplier_audit_manual_file_valid(e.id,fid)
       or (not exists(select from public.file_objects where id=fid and is_current)
         and (action='publish' or fid::text is distinct from prev#>>'{score,sourceFileId}')) then raise exception 'MANUAL_DOCUMENT_SCOPE'; end if;
   end loop;
   if r->>'score' is not null and not exists(select from public.file_objects where id=(r#>>'{score,sourceFileId}')::uuid
     and resource_type='supplier_audit_report') then raise exception 'AUDIT_PDF_REQUIRED'; end if;
   if exists(select from jsonb_array_elements(r->'actions') a where a->>'status'='closed'
      and (a->>'completedDate' is null or jsonb_array_length(a->'evidenceFileIds')=0)
      and not prev->'actions' @> jsonb_build_array(a)) then raise exception 'AUDIT_SUPPORT'; end if;
   receipt:=jsonb_build_object('actorId',actor,'revision',e.revision+1,'at',clock_timestamp(),'requestId',p_input->>'requestId');
   if action='manual' then
     e.manual_record:=jsonb_build_object('record',r,'receipt',receipt);
     e.actual_date:=(r->>'auditDate')::date;
     if e.actual_date is not null and e.state<>'completed' then e.state:='performed'; end if;
   else
     if assessment.score is not null and (assessment.audit_report_file_id is null or not r->'approvedFileIds' ? assessment.audit_report_file_id::text) then raise exception 'AUDIT_PDF_REQUIRED'; end if;
     c:=c||jsonb_build_object('publication',jsonb_build_object('record',r,'receipt',receipt,'revision',e.revision+1,'publicationSupplierId',e.supplier_id,
       'assessment',jsonb_build_object('score',assessment.score,'report',assessment.audit_report_file_id)));
   end if;
 elsif action='unpublish' then
   c:=c||jsonb_build_object('publication',null);
 elsif action='retireAction' and confirmed and e.supplier_id is not null then
   if not exists(select from jsonb_array_elements(prev->'actions') a where a->>'id'=p_input->>'id') or coalesce(c->'retiredActions','[]') ? (p_input->>'id') then raise exception 'AUDIT_ACTION_PRESERVE'; end if;
   c:=c||jsonb_build_object('retiredActions',coalesce(c->'retiredActions','[]')||jsonb_build_array(p_input->>'id'));
 elsif action in ('retireFile','restoreFile') then
   fid:=(p_input->>'id')::uuid;
   select * into f from public.file_objects where id=fid and workspace_id=org and external_organization_id=e.supplier_id and resource_id=e.id for update;
   if not found or not public.iq_supplier_audit_manual_file_valid(e.id,fid) or (action='restoreFile' and f.is_current) or (action='retireFile' and not f.is_current and not coalesce(pub#>'{record,approvedFileIds}' ? fid::text,false)) then raise exception 'MANUAL_DOCUMENT_SCOPE'; end if;
   if action='retireFile' then
     if exists(select from jsonb_array_elements(prev->'actions') a where a->'evidenceFileIds' ? fid::text and not coalesce(c->'retiredActions','[]') ? (a->>'id')) then raise exception 'AUDIT_FILE_SUPPORT'; end if;
     if pub#>'{record,approvedFileIds}' ? fid::text then
       c:=jsonb_set(c,'{publication,record,approvedFileIds}',(pub#>'{record,approvedFileIds}')-fid::text);
     end if;
     if prev->'approvedFileIds' ? fid::text then
       e.manual_record:=jsonb_set(e.manual_record,'{record,approvedFileIds}',(prev->'approvedFileIds')-fid::text);
     end if;
   else
     if pub#>'{record,approvedFileIds}' ? fid::text then raise exception 'AUDIT_UNPUBLISH_FIRST'; end if;
     if exists(select from public.file_objects where resource_id=e.id and resource_type=f.resource_type and coalesce(resource_key,resource_id::text)=coalesce(f.resource_key,f.resource_id::text) and is_current) then raise exception 'AUDIT_FILE_CURRENT'; end if;
   end if;
   update public.file_objects set is_current=(action='restoreFile'),updated_at=now() where id=fid;
 else raise exception 'AUDIT_COMMAND_INVALID';
 end if;

 if action in ('move','correct','link','restore') and e.supplier_id is not null and e.planned_date is not null then
   perform 1 from public.organizations where id=e.supplier_id for update;
   if p_input->'allowDuplicate' is distinct from 'true'::jsonb and exists(select from public.supplier_audit_events x
      where x.organization_id=org and x.supplier_id=e.supplier_id and x.id<>e.id and x.planned_date=e.planned_date
       and x.withdrawn_at is null and x.state<>'cancelled') then raise exception 'AUDIT_SAME_DATE'; end if;
 end if;
 c:=c||jsonb_build_object('lastRequest',md5(jsonb_build_array(actor,p_action,p_input,reason,p_revision)::text),'lastAction',action);
 perform set_config('integraq.audit_control',e.id::text,true);
 perform set_config('integraq.audit_manual_event',e.id::text,true);
 update public.supplier_audit_events set
  calendar_year=e.calendar_year,calendar_month=e.calendar_month,date_precision=e.date_precision,planned_date=e.planned_date,
  week_start=e.week_start,actual_date=e.actual_date,state=e.state,supplier_id=e.supplier_id,criteria=e.criteria,
  audit_method=e.audit_method,responsible_names=e.responsible_names,observations=e.observations,
  withdrawn_at=e.withdrawn_at,withdrawn_by=e.withdrawn_by,withdrawal_reason=e.withdrawal_reason,
  manual_record=e.manual_record,audit_control=c,revision=e.revision+1,updated_at=clock_timestamp(),updated_by=actor
 where id=e.id and organization_id=org returning * into e;
 perform public.iq_supplier_audit_log(case action when 'manual' then 'audit.manual.saved' when 'move' then 'audit.rescheduled'
    when 'withdraw' then 'audit.withdrawn' when 'restore' then 'audit.restored' else 'audit.'||action end,e.id,
    to_jsonb(old)||jsonb_build_object('record',prev,'file',f.id,'active',f.is_current),
    to_jsonb(e)||jsonb_build_object('input',p_input,'record',e.manual_record->'record','receipt',receipt,'active',case when f.id is not null then not f.is_current end),reason);
 perform set_config('integraq.audit_control','',true);
 perform set_config('integraq.audit_manual_event','',true);
 return jsonb_build_object('id',e.id,'revision',e.revision,'action',action);
end $$;
revoke all on function public.iq_supplier_audit_manage(uuid,integer,text,jsonb,text) from public,anon,authenticated;
grant execute on function public.iq_supplier_audit_manage(uuid,integer,text,jsonb,text) to authenticated;
commit;
