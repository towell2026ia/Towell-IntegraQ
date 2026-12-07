-- Restrict DELETE only. Existing grants, scopes, approvals and any stricter
-- policies remain in effect. FOR ALL policies can otherwise also grant DELETE.
do $policy$
declare
  relation_name text;
begin
  foreach relation_name in array array[
    'audit_documents', 'audit_finding_actions', 'audit_findings',
    'audit_participants', 'audit_programs', 'audit_responses',
    'audit_series', 'audit_standard_links', 'audit_template_items',
    'audit_templates', 'corrective_action_a3', 'corrective_action_effectiveness_reviews',
    'corrective_action_participants', 'corrective_action_plans', 'form_dashboard_definitions',
    'form_dashboard_insights', 'form_definitions', 'form_fields',
    'improvement_actions', 'improvement_phases', 'improvement_project_members',
    'improvement_score_criteria', 'improvement_tools', 'indicator_capture_settings',
    'indicator_definition_processes', 'indicator_definitions', 'indicator_evaluation_rules',
    'indicator_periods', 'kaizen_reports', 'management_review_decisions',
    'measurement_asset_standards', 'measurement_assets', 'measurement_events',
    'quality_cases', 'risk_actions', 'risk_assessments',
    'risk_effectiveness_reviews', 'risk_item_indicators', 'risk_item_processes',
    'risk_item_swot_sources', 'risk_items', 'risk_registers',
    'supplier_quality_evaluations', 'supplier_quality_profiles', 'supplier_rncp_actions',
    'swot_items', 'swot_registers'
  ] loop
    execute format('create policy iq_admin_only_delete on public.%I as restrictive for delete to authenticated using ((select public.is_administrator()))', relation_name);
  end loop;
end $policy$;

-- Owner-scoped service RPC. Check the active actor again in the transaction.
CREATE OR REPLACE FUNCTION public.iq_save_intake(p_org uuid, p_actor uuid, p_module text, p_id uuid, p_command text, p_revision integer, p_payload jsonb)
 RETURNS iq_module_intake
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  item public.iq_module_intake%rowtype;
  prefix text;
  digits int;
  next_number int;
  yr int;
begin
  if p_command not in ('save','register','delete') or p_module not in ('audits','continuous-improvement') or
    not exists(select 1 from public.profiles where id=p_actor and organization_id=p_org and status='active'
      and workspace_mode='production' and user_type in ('administrator','internal')
      and (p_command <> 'delete' or user_type = 'administrator')) then raise insufficient_privilege; end if;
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
end $function$;

-- The photo RPC already locks the report and the manifest and checks its revision.
-- Adding or reordering IDs keeps all previously committed photographs.
CREATE OR REPLACE FUNCTION public.iq_rncp_initial_photo_commit(p_report uuid, p_ids uuid[], p_revision integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare org uuid; r public.supplier_rncp_reports%rowtype; previous public.supplier_rncp_initial_photo_sets%rowtype; found_count integer; total bigint;
begin
 org:=public.iq_rncp_initial_photo_guard(p_report,true);
 select * into r from public.supplier_rncp_reports where id=p_report and organization_id=org
  and source_kind='native' and deleted_at is null and status='draft' and notified_at is null for update;
 if not found then raise exception 'PHOTO_DRAFT_LOCKED'; end if;
 if p_revision is null or p_revision<0 or p_ids is null
  or coalesce(array_ndims(p_ids),1)<>1 or (cardinality(p_ids)>0 and array_lower(p_ids,1)<>1)
  or cardinality(p_ids)>12 or cardinality(p_ids)<>(select count(distinct id) from unnest(p_ids) id)
  or coalesce(length(trim(p_reason)),0) not between 5 and 1000 then raise exception 'PHOTO_INVALID'; end if;
 select * into previous from public.supplier_rncp_initial_photo_sets where report_id=p_report and organization_id=org for update;
 if coalesce(previous.revision,0) is distinct from p_revision then
  -- Every stale revision is a conflict, even same actor/files. Recover with GET only.
  raise exception 'PHOTO_CONFLICT';
 end if;
 if not (coalesce(previous.file_ids,'{}'::uuid[]) <@ p_ids) and not public.is_administrator() then
  raise exception using errcode='42501', message='PHOTO_REMOVE_ADMIN_ONLY';
 end if;
 select count(*),coalesce(sum(f.size_bytes),0) into found_count,total from public.file_objects f
 where f.id=any(p_ids) and f.workspace_id=org and f.resource_id=p_report and f.resource_type='supplier_rncp_initial_photo' and f.deleted_at is null
  and f.bucket_id='integraq-private' and exists(select 1 from storage.objects o where o.bucket_id=f.bucket_id and o.name=f.object_path);
 if found_count<>cardinality(p_ids) or total>25165824 then raise exception 'PHOTO_INVALID'; end if;
 insert into public.supplier_rncp_initial_photo_sets(report_id,organization_id,file_ids,revision,updated_by)
 values(p_report,org,p_ids,coalesce(previous.revision,0)+1,auth.uid())
 on conflict(report_id) do update set file_ids=excluded.file_ids,revision=excluded.revision,updated_by=excluded.updated_by,updated_at=now();
 insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,entity_code_snapshot,previous_value,new_value,reason)
 values(auth.uid(),org,'suppliers','rncp.initial_photos.saved','supplier_rncp_report',p_report::text,r.folio,
  jsonb_build_object('ids',coalesce(previous.file_ids,'{}'::uuid[]),'revision',coalesce(previous.revision,0)),
  jsonb_build_object('ids',p_ids,'revision',coalesce(previous.revision,0)+1),trim(p_reason));
 -- Removed photos remain private and intact; the audit preserves their earlier order.
 return public.iq_rncp_initial_photo_manifest(p_report);
end $function$;

-- Protect retirement by UPDATE even when an editor has table write access.
create function public.iq_require_admin_removal() returns trigger
language plpgsql set search_path = '' as $guard$
begin
  if (auth.uid() is not null or current_user in ('anon','authenticated')) and not public.is_administrator() then
    raise exception using errcode='42501', message='ADMIN_REMOVAL_REQUIRED';
  end if;
  return new;
end $guard$;
revoke execute on function public.iq_require_admin_removal() from public, anon, authenticated;

do $soft$
declare relation_name text;
begin
  foreach relation_name in array array['audits','corrective_actions','file_objects','improvement_projects','risk_items','workspace_data'] loop
    execute format('create trigger iq_admin_only_retirement before insert on public.%I
      for each row when (new.deleted_at is not null) execute function public.iq_require_admin_removal()',relation_name);
    execute format('create trigger iq_admin_only_retirement_change before update on public.%I
      for each row when (old.deleted_at is distinct from new.deleted_at) execute function public.iq_require_admin_removal()',relation_name);
  end loop;
end $soft$;

-- Only the API uses service_role. For direct calls also protect subrecords
-- embedded in JSON. Other changes (including sorting) remain possible.
create function public.iq_preserve_editor_rows() returns trigger
language plpgsql set search_path = '' as $guard$
declare
  source jsonb;
  target jsonb;
  collection text;
  collections text[];
begin
  if (auth.uid() is null and current_user not in ('anon','authenticated')) or public.is_administrator() then return new; end if;
  if tg_table_name = 'form_records' then
    if new.record_number is distinct from old.record_number then raise insufficient_privilege; end if;
    source := old.values;
    target := new.values;
    collections := array['axes','directionCandidates','risks','swotItems','actions','contributions','importIssues'];
  elsif tg_table_name = 'root2cause_drafts' then
    source := old.payload->'draft';
    target := new.payload->'draft';
    collections := array['plans','causeItems'];
  else
    if old.area is distinct from new.area then raise insufficient_privilege; end if;
    source := jsonb_build_object('records',old.payload);
    target := jsonb_build_object('records',new.payload);
    collections := array['records'];
    if old.area='forms' and exists (
      select 1 from jsonb_array_elements(old.payload) f
      cross join lateral jsonb_array_elements(f->'fields') field
      where not exists (select from jsonb_array_elements(new.payload) n
        cross join lateral jsonb_array_elements(n->'fields') nf
        where n->>'id'=f->>'id' and nf->>'id'=field->>'id')
    ) then raise insufficient_privilege; end if;
  end if;
  foreach collection in array collections loop
    if source->collection is not distinct from target->collection then continue; end if;
    if exists (
      select 1 from jsonb_array_elements(source->collection) prior
      full join jsonb_array_elements(target->collection) proposed on prior->>'id'=proposed->>'id'
      where proposed is null or prior->>'withdrawnAt' is distinct from proposed->>'withdrawnAt'
        or prior->>'deletedAt' is distinct from proposed->>'deletedAt'
    ) then raise exception using errcode='42501',message='ADMIN_REMOVAL_REQUIRED'; end if;
  end loop;
  return new;
end $guard$;
revoke execute on function public.iq_preserve_editor_rows() from public, anon, authenticated;
create trigger iq_protect_risk_rows before update on public.form_records
  for each row when (old.record_number='RYO-WORKSPACE-2025') execute function public.iq_preserve_editor_rows();
create trigger iq_protect_analysis_rows before update of payload on public.root2cause_drafts
  for each row when (old.status='draft' and new.status='draft') execute function public.iq_preserve_editor_rows();
create trigger iq_protect_workspace_rows before update on public.workspace_data
  for each row when (old.area in ('forms','correctiveActions','auditOccurrences','improvementProjects','managementReviews','measurementAssets','controlledDocuments','customers','suppliers')
    and jsonb_typeof(old.payload)='array') execute function public.iq_preserve_editor_rows();
