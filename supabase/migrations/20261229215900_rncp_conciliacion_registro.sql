-- No DML on deployment. All number allocations use the lock already taken by the registration trigger.
create schema if not exists integraq_private;
create table integraq_private.rncp_series (
  org uuid primary key references public.organizations(id),
  paused boolean not null default false,
  verified_through bigint not null default 0 check(verified_through >= 0),
  revision bigint not null default 0
);
create table integraq_private.rncp_batches (
  id uuid primary key, org uuid not null, actor uuid not null, plan jsonb not null,
  prepared_at timestamptz not null default now(), result jsonb
);
create table integraq_private.rncp_released (
  report_id uuid primary key references public.supplier_rncp_reports(id),
  batch_id uuid not null references integraq_private.rncp_batches(id),
  previous_folio text not null, kind text not null check(kind in ('draft','test','rectify')),
  xid xid8 not null default pg_current_xact_id()
);
alter table integraq_private.rncp_series enable row level security;
alter table integraq_private.rncp_batches enable row level security;
alter table integraq_private.rncp_released enable row level security;
revoke all on integraq_private.rncp_series, integraq_private.rncp_batches, integraq_private.rncp_released from public,anon,authenticated;

create function integraq_private.rncp_admin() returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid:=public.iq_rncp_actor_org(true);
begin
 if auth.uid() is null or org is null or not coalesce(public.has_module_permission('suppliers','update'),false)
   or exists(select from unnest(array['configurar_modulo','crear_rncp','editar_rncp','consultar_historicos',
      'consultar_documentos','consultar_expedientes']) a where public.iq_rncp_faculty(org,a) is not true)
 then raise insufficient_privilege using message='RNCP_FORBIDDEN'; end if;
 return org;
end $$;

create function integraq_private.rncp_no(f text) returns bigint language sql immutable set search_path='' as $$
 select substring(upper(trim(f)) from '^RNCP([0-9]+)$')::bigint
$$;
create function integraq_private.rncp_label(n bigint) returns text language sql immutable set search_path='' as $$
 select 'RNCP'||lpad(n::text,greatest(4,length(n::text)),'0')
$$;
create function integraq_private.rncp_next() returns bigint language sql volatile security definer set search_path='' as $$
 select 1+greatest(0,(select max(verified_through) from integraq_private.rncp_series),
  (select max(integraq_private.rncp_no(folio)) from public.supplier_rncp_reports
    where status<>'draft' or source_kind is distinct from 'native' or submitted_at is not null or notified_at is not null))
$$;
-- The previous trigger also checks actor, reopen, classification and immutable history.
-- Keep these checks, replacing just its allocation block and adding a transaction-bound exception.
do $patch$
declare src text:=pg_get_functiondef('public.iq_rncp_flow_guard()'::regprocedure); revised text;
begin
 if position('select coalesce(max(substring(number from 5)::bigint),0)+1 into next_number' in src)=0
  or position('if new.folio is distinct from old.folio' in src)=0
  or position('if exists(select 1 from public.supplier_rncp_reports where legacy_draft_folio=new.folio)' in src)=0
 then raise exception 'Unexpected RNCP flow contract'; end if;
 revised:=replace(src,'if new.folio is distinct from old.folio', $guard$
   if exists(select from integraq_private.rncp_released x where x.report_id=old.id and x.kind in ('test','rectify'))
       and (new.deleted_at is null or new.portal_visible) then raise exception 'RNCP_TEST_ISOLATED'; end if;
   if exists(select from integraq_private.rncp_released x join integraq_private.rncp_batches b on b.id=x.batch_id
      where x.report_id=old.id and x.xid=pg_current_xact_id() and b.actor=auth.uid() and b.org=old.organization_id
       and b.result is null and x.previous_folio=coalesce(old.folio,old.legacy_draft_folio)
       and new.legacy_draft_folio is null and new.status=old.status and old.notified_at is null
       and new.deleted_at is not null and not new.portal_visible
       and new.supplier_id is not distinct from old.supplier_id
       and ((x.kind='draft' and old.status='draft' and old.submitted_at is null and new.folio is null)
        or (x.kind='rectify' and old.status='submitted' and old.deleted_at is null and new.folio='ARCH-'||old.id::text)
        or (x.kind='test' and old.deleted_at is not null and new.folio='TEST-'||old.id::text))) then
     return new;
   end if;
   if new.folio is distinct from old.folio$guard$);
 revised:=overlay(revised placing $allocation$
   if exists(select from integraq_private.rncp_series where org=new.organization_id and paused)
     then raise exception 'RNCP_SERIES_PAUSED'; end if;
   next_number:=integraq_private.rncp_next();
   if exists(select from public.supplier_rncp_reports r where r.id<>new.id and
       (integraq_private.rncp_no(r.folio)=next_number or integraq_private.rncp_no(r.legacy_draft_folio)=next_number))
     then raise exception 'RNCP_SERIES_REVIEW'; end if;
   if integraq_private.rncp_no(new.legacy_draft_folio)=next_number then
     raise exception 'RNCP_SERIES_REVIEW';
   end if;
   $allocation$ from position('select coalesce(max(substring(number from 5)::bigint),0)+1 into next_number' in revised)
      for position('new.folio:=''RNCP''||lpad' in revised)-position('select coalesce(max(substring(number from 5)::bigint),0)+1 into next_number' in revised));
 revised:=replace(revised,'if exists(select 1 from public.supplier_rncp_reports where legacy_draft_folio=new.folio)',
   $check$if exists(select 1 from public.supplier_rncp_reports r where r.legacy_draft_folio=new.folio or
    integraq_private.rncp_no(new.folio) in (integraq_private.rncp_no(r.folio),integraq_private.rncp_no(r.legacy_draft_folio)))$check$);
 execute revised;
end $patch$;

-- A direct call to the older PDF RPC cannot attach an original to a draft or a different date.
create function integraq_private.rncp_pdf_guard() returns trigger language plpgsql security definer set search_path='' as $$
declare r public.supplier_rncp_reports%rowtype; identity jsonb;
begin
 if new.resource_type='supplier_rncp_original' and (tg_op='INSERT' or old.resource_type is distinct from new.resource_type
   or old.resource_id is distinct from new.resource_id) then
  select * into r from public.supplier_rncp_reports where id=new.resource_id and organization_id=new.workspace_id for update;
  if r.id is null or r.status='draft' or r.deleted_at is not null or r.folio !~ '^RNCP[0-9]+$'
     then raise exception 'RNCP_PDF_IDENTITY_MISMATCH'; end if;
  if new.object_path like 'rncp-originals/%' and coalesce(new.resource_key,'') not like 'generated:%' then
    identity:=new.observations::jsonb;
    if identity->>'folio' is distinct from r.folio or identity->>'ambiguous' is distinct from 'false'
      or r.report_date is null or identity->>'reportDate' is distinct from r.report_date::text
      then raise exception 'RNCP_PDF_IDENTITY_MISMATCH'; end if;
  end if;
 end if;
 return new;
end $$;
create trigger rncp_original_target before insert or update of resource_type,resource_id on public.file_objects
 for each row execute function integraq_private.rncp_pdf_guard();

create function public.iq_rncp_series_review() returns jsonb language plpgsql security definer set search_path='' as $$
declare tenant uuid:=integraq_private.rncp_admin(); state jsonb;
begin
 select jsonb_build_object('next',integraq_private.rncp_label(integraq_private.rncp_next()),
   'paused',coalesce(s.paused,false),'verified',coalesce(s.verified_through,0),'revision',coalesce(s.revision,0),
   'reports',coalesce((select jsonb_agg(jsonb_build_object(
      'id',r.id,'folio',r.folio,'legacy',r.legacy_draft_folio,'supplierId',r.supplier_id,'supplier',o.name,
      'code',r.historical_supplier_code,'date',r.report_date,'defect',r.finding_type,'status',r.status,
      'retired',r.deleted_at is not null,'version',r.updated_at,'source',r.source_kind,
      'submitted',r.submitted_at is not null,'test',r.deleted_at is not null and r.finding_type ~* '^(prueba|test)\M'
        and r.delete_reason ~* '(prueba|sint[eé]tic|test)' and not r.portal_visible,
      'protected',r.notified_at is not null or r.notification_reference is not null or r.generated_pdf_file_id is not null
        or exists(select from public.supplier_rncp_actions a where a.report_id=r.id)
        or exists(select from public.supplier_rncp_notification_outbox n where n.report_id=r.id),
      'photos',(select count(*) from public.file_objects f where f.resource_id=r.id and f.resource_type='supplier_rncp_initial_photo' and f.deleted_at is null),
      'pdfs',array(select f.sha256 from public.file_objects f where f.resource_id=r.id and f.resource_type='supplier_rncp_original' and f.deleted_at is null order by f.id)
     ) order by r.id) from public.supplier_rncp_reports r left join public.organizations o on r.supplier_id=o.id
     where r.organization_id=tenant),'[]'::jsonb)
 ) into state from (select tenant as id) seed left join integraq_private.rncp_series s on s.org=seed.id;
 return state||jsonb_build_object('version',md5(state::text));
end $$;

create function public.iq_rncp_series_pause(p_version text,p_paused boolean,p_reason text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare tenant uuid:=integraq_private.rncp_admin(); state jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended('integraq:rncp:official-folio',0));
 state:=public.iq_rncp_series_review();
 if state->>'version' is distinct from p_version or p_paused is null or length(trim(coalesce(p_reason,'')))<8
   then raise exception 'RNCP_STALE'; end if;
 insert into integraq_private.rncp_series as s(org,paused,revision) values(tenant,p_paused,1)
  on conflict(org) do update set paused=excluded.paused,revision=s.revision+1;
 insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,previous_value,new_value,reason)
  values(auth.uid(),tenant,'suppliers','rncp.series_pause','rncp_series',tenant::text,state-'reports',jsonb_build_object('paused',p_paused),p_reason);
 return public.iq_rncp_series_review()-'reports';
end $$;

-- Only the backend can attest the bytes, parsed values, selected remedies and reviewed version.
create function public.iq_rncp_prepare_series(p_id uuid,p_org uuid,p_actor uuid,p_plan jsonb)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_id is null or jsonb_typeof(p_plan->'rows') is distinct from 'array'
  or jsonb_array_length(p_plan->'rows') not between 1 and 500 then raise exception 'RNCP_INVALID_PLAN'; end if;
 insert into integraq_private.rncp_batches(id,org,actor,plan) values(p_id,p_org,p_actor,p_plan)
 on conflict(id) do nothing;
 if not exists(select from integraq_private.rncp_batches where id=p_id and org=p_org and actor=p_actor and plan=p_plan)
  then raise exception 'RNCP_STALE'; end if;
end $$;

create function public.iq_rncp_apply_series(p_id uuid,p_confirmed boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
 tenant uuid:=integraq_private.rncp_admin(); batch integraq_private.rncp_batches%rowtype;
 prior public.supplier_rncp_reports%rowtype; item jsonb; target uuid; f public.file_objects%rowtype;
 result_rows jsonb:='[]'; receipt jsonb; reason text; supplier uuid; release_kind text;
 initial bigint; highest bigint; n bigint; state jsonb;
begin
 if p_confirmed is not true then raise exception 'RNCP_CONFIRM_REQUIRED'; end if;
 perform pg_advisory_xact_lock(hashtextextended('integraq:rncp:official-folio',0));
 select * into batch from integraq_private.rncp_batches where id=p_id and org=tenant and actor=auth.uid() for update;
 if batch.id is null then raise insufficient_privilege; end if;
 if batch.result is not null then return batch.result; end if;
 reason:=nullif(trim(batch.plan->>'reason'),'');
 if reason is null or length(reason)<8 or now()-batch.prepared_at>interval '10 minutes' then raise exception 'RNCP_STALE'; end if;
 -- Lock all affected holders, including old drafts, before comparing the snapshot again.
 perform 1 from public.supplier_rncp_reports r where r.organization_id=tenant and r.id in
   (select (v->>'prior')::uuid from jsonb_array_elements(batch.plan->'rows') v) order by r.id for update;
 state:=public.iq_rncp_series_review();
 if state->>'version' is distinct from batch.plan->>'version' then raise exception 'RNCP_STALE'; end if;
 initial:=integraq_private.rncp_next();
 highest:=initial-1;
 for item in select value from jsonb_array_elements(batch.plan->'rows') order by (value->>'sequence')::bigint loop
   n:=(item->>'sequence')::bigint;
   if n is null or n<=0 or n>highest+1 or item->>'folio' is distinct from integraq_private.rncp_label(n)
     or coalesce(item->>'kind','') not in ('insert','attach','draft','test','rectify')
     or coalesce(item->>'source','') !~ '^[a-f0-9]{64}$'
     or coalesce(item->>'historicalStatus','') not in ('Cerrado','En Proceso','Tarde')
     or exists(select from unnest(array['defect','material','supplierName','supplierCode','reportDate','actionType']) k
       where nullif(trim(item->>k),'') is null)
   then raise exception 'RNCP_SERIES_REVIEW'; end if;
   highest:=greatest(highest,n);
   supplier:=(item->>'supplierId')::uuid;
   if not exists(select from public.organizations o where o.id=supplier and o.kind='supplier' and o.active
      and (o.owning_organization_id is null or o.owning_organization_id=tenant) and
       (public.iq_rncp_canonical_supplier_code(o.code)=public.iq_rncp_canonical_supplier_code(item->>'supplierCode')
        or exists(select from public.supplier_rncp_reports h where h.organization_id=tenant and h.supplier_id=o.id
         and h.source_kind='historical' and h.deleted_at is null and
         public.iq_rncp_canonical_supplier_code(h.historical_supplier_code)=public.iq_rncp_canonical_supplier_code(item->>'supplierCode'))))
   then raise exception 'RNCP_SUPPLIER_SCOPE_CONFLICT'; end if;
   if exists(select from public.supplier_rncp_reports r where r.id is distinct from (item->>'prior')::uuid
     and n in (integraq_private.rncp_no(r.folio),integraq_private.rncp_no(r.legacy_draft_folio)))
     then raise exception 'RNCP_SERIES_REVIEW'; end if;
   select * into prior from public.supplier_rncp_reports where id=(item->>'prior')::uuid and organization_id=tenant;
   if item->>'kind' in ('draft','test','rectify') then
     release_kind:=item->>'kind';
     if prior.id is null or prior.source_kind is distinct from 'native' or prior.notified_at is not null
       or prior.notification_reference is not null or coalesce(prior.folio,prior.legacy_draft_folio) is distinct from item->>'folio'
       or item->>'fileId' is null or prior.folio is not null and prior.legacy_draft_folio is not null
       or exists(select from public.supplier_rncp_actions a where a.report_id=prior.id)
       or exists(select from public.supplier_rncp_notification_outbox o where o.report_id=prior.id)
       or (release_kind in ('draft','rectify') and (prior.generated_pdf_file_id is not null or
           exists(select from public.file_objects d where d.resource_id=prior.id and d.resource_type='supplier_rncp_original')))
       or (release_kind='draft' and (prior.status<>'draft' or prior.submitted_at is not null))
       or (release_kind='rectify' and (prior.status<>'submitted' or prior.deleted_at is not null or prior.submitted_at is null
           or prior.supplier_id is null or prior.supplier_id=supplier or prior.folio is distinct from item->>'folio'
           or item->>'ruling' is distinct from prior.folio or prior.closed_at is not null or prior.validated_at is not null))
       or (release_kind='test' and (prior.deleted_at is null or prior.portal_visible or prior.status<>'submitted'
          or coalesce(prior.finding_type,'') !~* '^(prueba|test)\M' or coalesce(prior.delete_reason,'') !~* '(prueba|sint[eé]tic|test)'))
       then raise exception 'RNCP_PROTECTED'; end if;
     insert into integraq_private.rncp_released(report_id,batch_id,previous_folio,kind) values(prior.id,p_id,item->>'folio',release_kind);
     update public.supplier_rncp_reports set folio=case release_kind
         when 'test' then 'TEST-'||prior.id::text when 'rectify' then 'ARCH-'||prior.id::text end,
       legacy_draft_folio=null, portal_visible=false, updated_by=auth.uid(),
       deleted_at=coalesce(prior.deleted_at,now()), deleted_by=coalesce(prior.deleted_by,auth.uid()),
       delete_reason=coalesce(prior.delete_reason,reason) where id=prior.id;
   end if;
   if item->>'kind'='attach' then
     if prior.id is null or prior.supplier_id is distinct from supplier or prior.folio is distinct from item->>'folio'
       or prior.deleted_at is not null or prior.status='draft' or prior.report_date is distinct from (item->>'reportDate')::date
       or item->>'fileId' is null or exists(select from public.file_objects d where d.resource_id=prior.id
         and d.resource_type='supplier_rncp_original' and d.deleted_at is null)
       then raise exception 'RNCP_PROTECTED'; end if;
     target:=prior.id;
   else
     insert into public.supplier_rncp_reports(folio,organization_id,supplier_id,report_date,material_or_service,
       finding_type,description,status,portal_visible,created_by,updated_by,source_kind,source_sha256,source_row,
       historical_values,historical_supplier_name,historical_supplier_code,historical_status,action_type)
     values(item->>'folio',tenant,supplier,(item->>'reportDate')::date,item->>'material',item->>'defect',item->>'defect',
       case item->>'historicalStatus' when 'Cerrado' then 'closed' when 'En Proceso' then 'in_progress' else 'submitted' end,
       false,auth.uid(),auth.uid(),'historical',item->>'source',(item->>'row')::integer,item->'original',
       item->>'supplierName',item->>'supplierCode',item->>'historicalStatus',item->>'actionType') returning id into target;
   end if;
   if item->>'fileId' is not null then
     select * into f from public.file_objects where id=(item->>'fileId')::uuid and workspace_id=tenant
       and resource_type='supplier_rncp_import_pending' and deleted_at is null for update;
     if f.id is null or f.sha256 is distinct from item->>'pdfHash' or f.bucket_id<>'integraq-private'
       or not exists(select from storage.objects o where o.bucket_id=f.bucket_id and o.name=f.object_path)
       then raise exception 'RNCP_PDF_IDENTITY_MISMATCH'; end if;
     -- Re-read bytes were attested by the backend, even for a legacy pending upload.
     update public.file_objects set observations=(item->'identity')::text where id=f.id;
     if public.iq_rncp_reconcile_original(f.id,target) is not true then raise exception 'RNCP_PDF_IDENTITY_MISMATCH'; end if;
   end if;
   if item->>'kind' in ('draft','test','rectify') then
     insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,entity_code_snapshot,previous_value,new_value,metadata,reason)
       select auth.uid(),tenant,'suppliers','rncp.series_archived','supplier_rncp_report',prior.id::text,item->>'folio',
         to_jsonb(prior),to_jsonb(archived),jsonb_build_object('batch',p_id,'replacement',target,'resolution',item->>'kind'),reason
         from public.supplier_rncp_reports archived where archived.id=prior.id;
   end if;
   insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,entity_code_snapshot,previous_value,new_value,metadata,reason)
    values(auth.uid(),tenant,'suppliers','rncp.series_reconciled','supplier_rncp_report',target::text,item->>'folio',
      jsonb_build_object('prior_id',prior.id),jsonb_build_object('id',target,'folio',item->>'folio','file',item->>'fileId'),
      jsonb_build_object('batch',p_id,'source',item->>'source','excel_date',item->>'excelDate','pdf',item->>'pdfHash','resolution',item->>'kind','row',item->'row','notifications',false),reason);
   result_rows:=result_rows||jsonb_build_array(jsonb_build_object('id',target,'folio',item->>'folio','pdf',item->>'pdfHash'));
 end loop;
 insert into integraq_private.rncp_series as s(org,verified_through,revision)
   values(tenant,(select max((x->>'sequence')::bigint) from jsonb_array_elements(batch.plan->'rows') x),1)
   on conflict(org) do update set verified_through=greatest(s.verified_through,excluded.verified_through),revision=s.revision+1;
 receipt:=jsonb_build_object('id',p_id,'rows',result_rows,'next',integraq_private.rncp_label(integraq_private.rncp_next()));
 if receipt->>'next' is distinct from integraq_private.rncp_label(highest+1) then raise exception 'RNCP_SERIES_REVIEW'; end if;
 update integraq_private.rncp_batches set result=receipt where id=p_id;
 insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,previous_value,new_value,reason)
  values(auth.uid(),tenant,'suppliers','rncp.series_applied','rncp_batch',p_id::text,state-'reports',receipt,reason);
 return receipt;
end $$;

revoke all on function integraq_private.rncp_admin(),integraq_private.rncp_no(text),integraq_private.rncp_label(bigint),
 integraq_private.rncp_next(),integraq_private.rncp_pdf_guard(),public.iq_rncp_prepare_series(uuid,uuid,uuid,jsonb),
 public.iq_rncp_series_review(),public.iq_rncp_series_pause(text,boolean,text),public.iq_rncp_apply_series(uuid,boolean)
 from public,anon,authenticated;
grant execute on function public.iq_rncp_prepare_series(uuid,uuid,uuid,jsonb) to service_role;
grant execute on function public.iq_rncp_series_review(),public.iq_rncp_series_pause(text,boolean,text),
 public.iq_rncp_apply_series(uuid,boolean) to authenticated;
