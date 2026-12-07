-- Correspondencias privadas, sin ampliar permisos ni cambiar participantes del A3.
create table public.root2cause_redbooth_owners (
  organization_id uuid not null references public.organizations(id),
  profile_id uuid not null references public.profiles(id),
  project_id bigint not null check (project_id=2233821),
  member_id bigint not null check (member_id>0),
  confirmed_by uuid not null references public.profiles(id),
  confirmed_at timestamptz not null default now(),
  primary key (organization_id,project_id,profile_id)
);
alter table public.root2cause_redbooth_owners enable row level security;
revoke all on public.root2cause_redbooth_owners from public, anon, authenticated;
grant select,insert,update on public.root2cause_redbooth_owners to service_role;

-- Attach the selected identity (not a participant grant) to the existing metadata.
-- Abort on schema drift instead of replacing unrelated registration logic.
do $change$
declare spec record; original text; patched text;
begin
  for spec in select * from (values
    ('public.iq_root2cause_finalize_draft(uuid,integer)', $a$'owner',v->>'owner',$a$, $b$'ownerId',v->'ownerId','owner',v->>'owner',$b$),
    ('public.iq_root2cause_create_action(jsonb)', $a$'evidenceId', a3->'evidenceId',$a$,
      $b$'evidenceId', a3->'evidenceId', 'analysisOwnerId',p_action->'ownerId',
      'planOrder',(select jsonb_agg(x->>'id' order by n) from jsonb_array_elements(a3->'plans') with ordinality e(x,n)),$b$),
    ('public.iq_root2cause_edit_registered(uuid,timestamptz,jsonb)', $a$'descriptiveTitle',a3->>'descriptiveTitle',$a$,
      $b$'analysisOwnerId',p_values->'ownerId','descriptiveTitle',a3->>'descriptiveTitle',$b$)
  ) x(signature,anchor,replacement) loop
    original:=pg_get_functiondef(spec.signature::regprocedure);
    patched:=replace(original,spec.anchor,spec.replacement);
    if original=patched or array_length(string_to_array(original,spec.anchor),1)<>2 then raise exception 'A3_OWNER_CONTRACT_CHANGED'; end if;
    execute patched;
  end loop;
end $change$;

-- Publish a single saved version. No rewriting the client-supplied A3 or its plans.
create function public.iq_a3_publish_version(p_actor uuid,p_org uuid,p_action uuid,p_company uuid,
  p_file uuid,p_evidence uuid[],p_updated timestamptz) returns boolean
language plpgsql set search_path='' as $publish$
declare a public.corrective_actions%rowtype;
begin
  if not exists(select from public.profiles where id=p_actor and organization_id=p_org and status='active'
    and workspace_mode='production' and user_type='administrator') then raise insufficient_privilege; end if;
  select * into a from public.corrective_actions where id=p_action and organization_id=p_org and source='customer'
    and external_organization_id=p_company and deleted_at is null and updated_at=p_updated for update;
  if not found or not exists(select from public.organizations where id=p_company and owning_organization_id=p_org
    and kind='customer' and active) then raise exception 'A3_PUBLICATION_CHANGED'; end if;
  perform 1 from public.file_objects where id=p_file and resource_id=p_action and workspace_id=p_org
    and resource_type='root2cause_official_pdf' and is_current and deleted_at is null and bucket_id='integraq-private' for share;
  if not found then raise exception 'A3_PDF_CHANGED'; end if;
  update public.corrective_action_a3 set workflow_metadata=coalesce(workflow_metadata,'{}'::jsonb)||
    jsonb_build_object('portalPdf',jsonb_build_object('actionId',p_action,'customerId',p_company,'fileId',p_file),
      'portalEvidence',jsonb_build_object('actionId',p_action,'customerId',p_company,'ids',p_evidence))
    where corrective_action_id=p_action;
  if not found then raise exception 'A3_ANALYSIS_REQUIRED'; end if;
  update public.corrective_actions set portal_visible=true where id=p_action;
  insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,metadata)
    values(p_actor,p_org,'corrective-actions','corrective_action.portal_published','corrective_action',p_action::text,
      jsonb_build_object('customer_id',p_company,'pdf_id',p_file,'evidence_ids',p_evidence));
  return true;
end $publish$;
revoke all on function public.iq_a3_publish_version(uuid,uuid,uuid,uuid,uuid,uuid[],timestamptz) from public,anon,authenticated;
grant execute on function public.iq_a3_publish_version(uuid,uuid,uuid,uuid,uuid,uuid[],timestamptz) to service_role;
