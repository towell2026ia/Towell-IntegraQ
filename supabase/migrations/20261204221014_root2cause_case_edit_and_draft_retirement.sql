-- Update the existing case and its plans under one lock, retaining follow-up and external links.
create or replace function public.iq_root2cause_edit_registered(p_id uuid,p_expected timestamptz,p_values jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.profiles%rowtype;
  item public.corrective_actions%rowtype;
  analysis public.corrective_action_a3%rowtype;
  old_plan public.corrective_action_plans%rowtype;
  responsible public.profiles%rowtype;
  a3 jsonb := p_values->'a3';
  plan jsonb;
  simplified boolean;
  process_value text;
  changed_at timestamptz;
begin
  select * into actor from public.profiles where id=auth.uid() and status='active' and user_type='administrator' and workspace_mode='production';
  if actor.id is null or not public.has_module_permission('corrective-actions','update') then
    raise exception using errcode='42501',message='No tienes permiso para editar este A3';
  end if;
  select * into item from public.corrective_actions where id=p_id and organization_id=actor.organization_id
    and source<>'supplier' and deleted_at is null for update;
  if item.id is null or not public.iq_u08_read_case(p_id) then raise exception using errcode='42501',message='Expediente fuera de alcance'; end if;
  if item.status='closed' or item.updated_at is distinct from p_expected then
    raise exception using errcode='40001',message='El expediente cambió. Abre la revisión actual antes de guardar';
  end if;
  select * into analysis from public.corrective_action_a3 where corrective_action_id=p_id for update;
  if analysis.corrective_action_id is null then raise exception using errcode='22023',message='Falta el análisis registrado'; end if;
  process_value:=item.process_id;
  if item.source::text is distinct from p_values->>'source' or item.process_id is distinct from nullif(p_values->>'processId','')
    or item.external_organization_id is distinct from nullif(p_values->>'relatedPartyId','')::uuid or item.quality_case_id is distinct from nullif(p_values->>'qualityCaseId','')::uuid
    or coalesce(analysis.workflow_metadata->>'evidenceId',p_id::text) is distinct from a3->>'evidenceId'
    or length(trim(coalesce(p_values->>'problem','')))<15 or nullif(trim(p_values->>'owner'),'') is null
    or nullif(p_values->>'dueDate','') is null or jsonb_typeof(a3->'plans') is distinct from 'array' or jsonb_typeof(a3->'fiveW2H') is distinct from 'object'
    or jsonb_typeof(a3->'brainstorm') is distinct from 'array' or jsonb_typeof(a3->'ishikawa') is distinct from 'object'
    or jsonb_typeof(a3->'nonDetectionWhys') is distinct from 'array' or jsonb_typeof(a3->'rootCauseWhys') is distinct from 'array' then
    raise exception using errcode='22023',message='Revisa la identidad y los campos del expediente';
  end if;
  if exists(select 1 from public.corrective_action_plans p where p.corrective_action_id=p_id
    and not exists(select from jsonb_array_elements(a3->'plans') x where x->>'id'=p.id::text))
    or exists(select 1 from jsonb_array_elements(a3->'plans') x group by x->>'id' having count(*)>1) then
    raise exception using errcode='22023',message='Cada acción registrada debe conservar su identificador';
  end if;
  for plan in select value from jsonb_array_elements(a3->'plans') loop
    select * into old_plan from public.corrective_action_plans where id=(plan->>'id')::uuid for update;
    if old_plan.id is not null and old_plan.corrective_action_id<>p_id then raise exception using errcode='42501',message='Identificador de acción no disponible'; end if;
    simplified := plan ? 'causeCategory' or plan ? 'ownerUserId';
    if nullif(trim(plan->>'description'),'') is null or nullif(plan->>'id','') is null
      or coalesce(plan->>'dueDate','') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception using errcode='22023', message='La acción requiere identificador, descripción y fecha';
    end if;
    if simplified and (old_plan.id is null or old_plan.owner_id is distinct from nullif(plan->>'ownerUserId','')::uuid or old_plan.cause_category is distinct from plan->>'causeCategory' or old_plan.cause_reference_id is distinct from nullif(plan->>'causeId','')::uuid or old_plan.cause_text is distinct from plan->>'cause') then
      if coalesce(plan->>'causeCategory','') not in ('workforce','machinery','method','material','environment','measurement')
        or (nullif(plan->>'causeId','') is not null and not exists (
          select 1 from jsonb_array_elements(a3->'causeItems') c where c->>'id'=plan->>'causeId'
            and c->>'category'=plan->>'causeCategory'
            and (nullif(trim(plan->>'cause'),'') is null or trim(c->>'text')=trim(plan->>'cause'))
        )) then raise exception using errcode='22023', message='Revisa la M y la causa vinculada'; end if;
      select p.* into responsible from public.profiles p
        where p.id=nullif(plan->>'ownerUserId','')::uuid and p.organization_id=actor.organization_id
          and p.status='active' and p.workspace_mode='production' and p.user_type in ('administrator','internal')
          and (process_value is null or p.user_type='administrator' or exists (
            select 1 from public.processes pr where pr.id=process_value and pr.organization_id=actor.organization_id
            and (pr.process_owner_user_id=p.id or exists (
              select 1 from public.user_process_permissions up where up.process_id=pr.id and up.user_id=p.id))
          )) for share of p;
      if responsible.id is null then raise exception using errcode='42501', message='Responsable no disponible para este proceso'; end if;
    elsif simplified then
      responsible.id := old_plan.owner_id;
      responsible.full_name := old_plan.owner_name;
    elsif old_plan.id is null and (nullif(trim(plan->>'owner'),'') is null or nullif(trim(plan->>'cause'),'') is null
      or nullif(trim(plan->>'expectedResult'),'') is null or nullif(trim(plan->>'completionEvidence'),'') is null
      or nullif(trim(plan->>'effectivenessMethod'),'') is null) then
      raise exception using errcode='22023', message='Faltan datos del plan histórico';
    end if;

    insert into public.corrective_action_plans as p (id,corrective_action_id,description,owner_name,owner_id,cause_category,due_date,status,cause_text,cause_reference_id,expected_result,completion_evidence,effectiveness_method)
    values ((plan->>'id')::uuid,p_id,trim(plan->>'description'),case when simplified then responsible.full_name else trim(plan->>'owner') end,
      case when simplified then responsible.id end,plan->>'causeCategory',(plan->>'dueDate')::date,'pending',trim(plan->>'cause'),nullif(plan->>'causeId','')::uuid,
      trim(plan->>'expectedResult'),trim(plan->>'completionEvidence'),trim(plan->>'effectivenessMethod'))
    on conflict (id) do update set description=excluded.description,owner_name=excluded.owner_name,owner_id=excluded.owner_id,
      cause_category=excluded.cause_category,due_date=excluded.due_date,cause_text=excluded.cause_text,cause_reference_id=excluded.cause_reference_id,
      expected_result=excluded.expected_result,completion_evidence=excluded.completion_evidence,effectiveness_method=excluded.effectiveness_method
    where p.corrective_action_id=p_id;
    if not found then raise exception using errcode='40001',message='La acción cambió durante el guardado'; end if;
  end loop;
  update public.corrective_action_a3 set event_type=a3->>'eventType', severity_justification=a3->>'severityJustification',
    five_w_two_h=a3->'fiveW2H',brainstorm=a3->'brainstorm',ishikawa=a3->'ishikawa',non_detection_cause=a3->>'nonDetectionCause',
    non_detection_whys=a3->'nonDetectionWhys',root_cause=a3->>'rootCause',root_cause_whys=a3->'rootCauseWhys',
    workflow_metadata=(coalesce(workflow_metadata,'{}')-'portalEvidence')||jsonb_build_object('descriptiveTitle',a3->>'descriptiveTitle','brainstormIds',a3->'brainstormIds','causeItems',a3->'causeItems','rootCauseCauseId',a3->'rootCauseCauseId','planOrder',(select jsonb_agg(x->>'id' order by n) from jsonb_array_elements(a3->'plans') with ordinality e(x,n))),
    ai_draft=coalesce(p_values->'aiDraft',ai_draft),updated_by=actor.id,updated_at=now() where corrective_action_id=p_id;
  update public.corrective_actions set problem=trim(p_values->>'problem'),severity=(p_values->>'severity')::public.corrective_action_severity,
    area=p_values->>'area',owner_name=trim(p_values->>'owner'),due_date=(p_values->>'dueDate')::date,external_reference=nullif(p_values->>'externalClaimReference',''),
    root_cause=a3->>'rootCause',portal_visible=false,updated_at=now() where id=p_id returning updated_at into changed_at;
  insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,previous_value,new_value,reason)
    values(actor.id,actor.organization_id,'corrective-actions','root2cause.edited','corrective_action',p_id::text,jsonb_build_object('folio',item.folio,'updatedAt',p_expected),p_values,'Edición del expediente A3');
  return jsonb_build_object('updatedAt',changed_at);
end $$;
revoke all on function public.iq_root2cause_edit_registered(uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.iq_root2cause_edit_registered(uuid,timestamptz,jsonb) to authenticated;

create or replace function public.iq_root2cause_delete_draft(p_id uuid,p_revision integer)
returns boolean language plpgsql security definer set search_path='' as $$
declare item public.root2cause_drafts%rowtype; actor public.profiles%rowtype;
begin
  select * into actor from public.profiles where id=auth.uid() and status='active' and user_type='administrator' and workspace_mode='production';
  if actor.id is null or not public.has_module_permission('corrective-actions','view') then raise exception using errcode='42501',message='No tienes permiso para eliminar borradores'; end if;
  delete from public.root2cause_drafts where id=p_id and organization_id=actor.organization_id and revision=p_revision
    and status='draft' and finalized_action_id is null returning * into item;
  if item.id is null then raise exception using errcode='40001',message='El borrador cambió o ya se registró'; end if;
  insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,previous_value,reason)
    values(actor.id,actor.organization_id,'corrective-actions','root2cause.draft.deleted','root2cause_draft',p_id::text,to_jsonb(item),'Eliminación confirmada del borrador A3');
  return true;
end $$;
revoke all on function public.iq_root2cause_delete_draft(uuid,integer) from public,anon;
grant execute on function public.iq_root2cause_delete_draft(uuid,integer) to authenticated;

-- When an edit restores previously issued content, reuse the corresponding official file.
do $migration$
declare
  def text:=pg_get_functiondef('public.iq_root2cause_register_official_pdf(uuid,uuid,jsonb)'::regprocedure);
  marker text:='    return jsonb_build_object(''fileId'',existing.id';
begin
  if strpos(def,marker)=0 then raise exception 'Unrecognized PDF registration function'; end if;
  execute replace(def,marker,$restore$    if not existing.is_current and existing.deleted_at is null then
      update public.file_objects set is_current=false,updated_by=actor.id where workspace_id=actor.organization_id and resource_type='root2cause_official_pdf' and resource_id=item.id and is_current and deleted_at is null;
      update public.file_objects set is_current=true,updated_by=actor.id where id=existing.id;
    end if;
$restore$||marker);
end $migration$;
