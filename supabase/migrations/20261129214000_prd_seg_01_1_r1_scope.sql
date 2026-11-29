begin;

insert into public.permissions(code,module,action,description,risk_level) values
 ('rncp.consultar_historicos','suppliers','consultar_historicos','Consultar históricos de proveedores','MEDIUM'),
 ('rncp.consultar_evidencias','suppliers','consultar_evidencias','Consultar evidencias de proveedores','MEDIUM'),
 ('rncp.consultar_documentos','suppliers','consultar_documentos','Consultar documentos de proveedores','MEDIUM'),
 ('rncp.descargar_documentos','suppliers','descargar_documentos','Descargar archivos de proveedores','HIGH'),
 ('rncp.exportar','suppliers','exportar','Exportar resultados autorizados','HIGH'),
 ('proveedores.regularizar_titularidad','suppliers','regularizar_titularidad','Regularizar titularidad histórica','HIGH')
on conflict(code) do update set status='active' where permissions.status='inactive' and permissions.module=excluded.module and permissions.action=excluded.action;

-- Materialize only readers eligible under the approved predecessor. A future RNCP-only grant never implies a dossier grant.
do $legacy$
declare administrator uuid;
begin
 select id into strict administrator from public.profiles where id=nullif(current_setting('integraq.seg01_administrator',true),'')::uuid
   and status='active' and user_type='administrator' and workspace_mode='production';
 with eligible as (select p.id from public.profiles p join public.organizations org on org.id=p.organization_id and org.active and org.kind='internal'
 where p.status='active' and p.workspace_mode='production' and p.user_type='internal'
   and (exists(select from public.user_module_permissions m where m.user_id=p.id and m.module_id='suppliers' and m.can_view)
    or exists(select from public.user_module_action_permissions m where m.user_id=p.id and m.module_id='suppliers' and m.action='view'))
   and not exists(select from (values('proveedores.acceder'),('proveedores.ver')) req(code)
     where not exists(select from public.permissions k where k.code=req.code and k.status='active' and coalesce(
       (select o.allowed from public.user_permission_overrides o where o.user_id=p.id and o.permission_id=k.id),
       exists(select from public.user_roles a join public.roles role on role.id=a.role_id and role.status='active' and role.scope_type='global'
         join public.role_permissions rp on rp.role_id=role.id and rp.allowed and rp.permission_id=k.id
         where a.user_id=p.id and a.status='active' and a.starts_at<=now() and (a.ends_at is null or a.ends_at>=now())))))), retained as (
   insert into public.user_permission_overrides(user_id,permission_id,allowed,granted_by)
   select e.id,k.id,true,administrator from eligible e cross join public.permissions k
   where k.code in ('rncp.consultar_rncp','rncp.consultar_dashboards','rncp.consultar_expedientes','rncp.consultar_historicos','rncp.consultar_evidencias','rncp.consultar_documentos','rncp.descargar_documentos')
   on conflict do nothing returning user_id,permission_id,updated_at)
 insert into public.audit_log(actor_id,module,action,resource_type,resource_id,metadata)
 select administrator,'access','supplier.read_access_preserved','profile',user_id::text,
   jsonb_build_object('release','PRD-SEG-01.1-R1','permissions',jsonb_object_agg(permission_id::text,updated_at))
 from retained group by user_id;
end $legacy$;

create or replace function public.iq_rncp_faculty(p_organization_id uuid,p_action text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.profiles u
   join public.organizations org on org.id=u.organization_id and org.kind='internal' and org.active
   join public.permissions k on k.code='rncp.'||p_action and k.status='active'
   left join public.user_permission_overrides o on o.user_id=u.id and o.permission_id=k.id
   where u.id=auth.uid() and u.status='active' and u.workspace_mode='production'
     and u.organization_id=p_organization_id and u.user_type in ('internal','administrator')
     and public.has_module_permission('suppliers','view') and public.has_permission('proveedores.acceder')
     and public.has_permission('proveedores.ver')
     and not exists(select 1 from public.user_permission_overrides d join public.permissions k0 on k0.id=d.permission_id where d.user_id=u.id and not d.allowed and k0.code in ('proveedores.acceder','proveedores.ver') and k0.status='active')
     and case
       when p_action in ('consultar_rncp','consultar_dashboards','consultar_expedientes','consultar_historicos','consultar_evidencias','consultar_documentos','descargar_documentos')
         then coalesce(o.allowed,u.user_type='administrator' or integraq_private.rncp_grant(u.id,u.organization_id,p_action))
       when p_action='exportar' then coalesce(o.allowed,u.user_type='administrator' or integraq_private.rncp_grant(u.id,u.organization_id,p_action))
       when p_action in ('crear_rncp','editar_rncp') then coalesce(o.allowed,true) and public.has_module_permission('suppliers',(case when p_action='crear_rncp' then 'create' else 'update' end)::public.module_permission_action)
       when p_action='reabrir_rncp' then integraq_private.may_reopen(k.code,u.organization_id)
       when p_action='configurar_modulo' and u.user_type='administrator' then true
       else exists(select 1 from auth.users au where au.id=u.id and au.email_confirmed_at is not null) and public.has_module_permission('suppliers','update') and integraq_private.rncp_grant(u.id,u.organization_id,p_action)
     end);
$$;

-- The application and SQL policies use the same live faculty lookup.
create function public.iq_supplier_read(p_action text) returns boolean
language sql stable security definer set search_path='' as $$
 select coalesce((select public.iq_rncp_faculty(p.organization_id,p_action)
   from public.profiles p where p.id=auth.uid()),false);
$$;
revoke all on function public.iq_supplier_read(text) from public,anon;
grant execute on function public.iq_supplier_read(text) to authenticated;

CREATE OR REPLACE FUNCTION integraq_private.supplier_checklist(p_report_id uuid, p_action_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.supplier_rncp_reports%rowtype; a public.supplier_rncp_actions%rowtype; missing text[]:='{}'; evidence_count integer; unique_count integer; requirement text;
begin

  select * into r from public.supplier_rncp_reports where id=p_report_id;
  select * into a from public.supplier_rncp_actions where id=p_action_id and report_id=r.id;
  if a.id is null then return array['Análisis de causa','Plan de acciones','Observaciones y compromisos','Evidencias documentales']; end if;
  if length(trim(coalesce(a.root_cause,'')))<10 then missing:=array_append(missing,'Análisis de causa'); end if;
  if length(trim(coalesce(a.action_plan,'')))<10 then missing:=array_append(missing,'Plan de acciones'); end if;
  if coalesce((r.response_requirements->>'containment')::boolean,false) and length(trim(coalesce(a.containment,'')))<10 then missing:=array_append(missing,'Contención'); end if;
  if length(trim(coalesce(a.commitments,'')))<5 then missing:=array_append(missing,'Observaciones y compromisos'); end if;
  select count(*),count(distinct f.sha256) into evidence_count,unique_count from public.supplier_rncp_action_evidence e
    join public.file_objects f on f.id=e.file_id join storage.objects o on o.bucket_id=f.bucket_id and o.name=f.object_path
    where e.action_id=a.id and f.resource_id=a.id and f.resource_type='supplier_rncp_action_evidence'
      and f.external_organization_id=r.supplier_id and f.deleted_at is null and f.size_bytes>0 and f.sha256 ~ '^[a-f0-9]{64}$';
  if evidence_count=0 then missing:=array_append(missing,'Evidencias documentales'); end if;
  if evidence_count<>unique_count then missing:=array_append(missing,'Evidencias duplicadas'); end if;
  for requirement in select jsonb_array_elements_text(coalesce(r.response_requirements->'documents','[]')) loop
    if not exists(select 1 from public.supplier_rncp_action_evidence e join public.file_objects f on f.id=e.file_id
      where e.action_id=a.id and f.id::text=a.document_types->>requirement and f.resource_id=a.id
        and f.deleted_at is null and f.size_bytes>0 and f.sha256 ~ '^[a-f0-9]{64}$') then
      missing:=array_append(missing,'Documento obligatorio: '||requirement);
    end if;
  end loop;
  return missing;
end $function$
;
revoke all on function integraq_private.supplier_checklist(uuid,uuid) from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.iq_rncp_missing_requirements(p_report_id uuid, p_action_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
 if not public.iq_rncp_read_scope(p_report_id) then raise insufficient_privilege using message='RNCP_FORBIDDEN'; end if;
 return integraq_private.supplier_checklist(p_report_id,p_action_id);
end $function$;
create function integraq_private.supplier_complete(p_report uuid) returns boolean language sql stable security definer set search_path='' as $$
 select cardinality(integraq_private.supplier_checklist(p_report,
   (select a.id from public.supplier_rncp_actions a where a.report_id=p_report order by (a.status in ('submitted','accepted')) desc,a.updated_at desc limit 1)))=0;
$$;
revoke all on function integraq_private.supplier_complete(uuid) from public,anon,authenticated;

-- General readers use this explicit projection. No grant on the raw report table
-- can return the protected fields to an internal reader with a denied dossier.
create function public.iq_supplier_rncp_summary(p_after uuid default null,p_supplier uuid default null)
returns setof jsonb language plpgsql stable security definer set search_path='' as $$
declare org uuid:=public.iq_rncp_actor_org(false);
  history_allowed boolean:=public.iq_supplier_read('consultar_historicos');
begin
 if not public.iq_supplier_read('consultar_rncp') then raise insufficient_privilege using message='RNCP_READ_DENIED'; end if;
 return query select jsonb_build_object(
   'id',r.id,'folio',r.folio,'organization_id',org,'supplier_id',r.supplier_id,'site_id',r.site_id,
   'supplier',jsonb_build_object('name',coalesce(s.name,r.historical_supplier_name),'code',coalesce(s.code,r.historical_supplier_code)),
   'report_date',r.report_date,'status',r.status,'source_kind',r.source_kind,'historical_status',r.historical_status,
   'classification',r.classification,'notified_at',r.notified_at,'response_deadline',r.response_deadline,
   'closed_at',r.closed_at,'submitted_at',r.submitted_at,'response_due_date',r.response_due_date,
   'first_valid_progress_at',r.first_valid_progress_at,'complete_submitted_at',r.complete_submitted_at,
   'validation_outcome',r.validation_outcome,'validated_at',r.validated_at,'created_at',r.created_at,'updated_at',r.updated_at,
   'requirements_complete',case when r.source_kind='native' and r.complete_submitted_at is not null and r.validation_outcome is distinct from 'rejected' then integraq_private.supplier_complete(r.id) else false end,
   'open_actions',(select count(*) from public.supplier_rncp_actions a where a.report_id=r.id and a.status in ('pending','in_progress','submitted','rejected')))
 from public.supplier_rncp_reports r left join public.organizations s on s.id=r.supplier_id
 where (r.organization_id=org or (r.organization_id is null and exists(select from public.profiles author where author.id=r.created_by and author.organization_id=org) and (r.supplier_id is null or s.owning_organization_id=org))) and r.deleted_at is null and (p_supplier is null or r.supplier_id=p_supplier)
   and (r.source_kind is distinct from 'historical' or history_allowed)
   and (p_after is null or r.id>p_after) order by r.id limit 200;
end $$;
revoke all on function public.iq_supplier_rncp_summary(uuid,uuid) from public,anon;
grant execute on function public.iq_supplier_rncp_summary(uuid,uuid) to authenticated;

create policy seg01_dossier on public.supplier_rncp_reports as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_expedientes'))
 and (source_kind is distinct from 'historical' or (select public.iq_supplier_read('consultar_historicos')))));

create function integraq_private.supplier_dossier(p_supplier uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select public.iq_supplier_read('consultar_expedientes') and (public.is_administrator() or
 public.iq_supplier_audit_supplier_allowed(p_supplier,(select p.organization_id from public.profiles p where p.id=auth.uid())));
$$;
revoke all on function integraq_private.supplier_dossier(uuid) from public,anon;
grant execute on function integraq_private.supplier_dossier(uuid) to authenticated;
create policy seg01_supplier_raw on public.organizations as restrictive for select to authenticated
using(kind<>'supplier' or not (select public.is_internal_user()) or integraq_private.supplier_dossier(id));
create policy seg01_supplier_profile on public.supplier_quality_profiles as restrictive for select to authenticated
using(not (select public.is_internal_user()) or integraq_private.supplier_dossier(organization_id));

create policy seg01_action on public.supplier_rncp_actions as restrictive for select to authenticated
using(not (select public.is_internal_user()) or exists(select from public.supplier_rncp_reports r where r.id=report_id));
create policy seg01_evidence on public.supplier_rncp_action_evidence as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_evidencias'))
 and exists(select from public.supplier_rncp_actions a where a.id=action_id)));
create policy seg01_outbox on public.supplier_rncp_notification_outbox as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_historicos')) and exists(select from public.supplier_rncp_reports r where r.id=report_id)));
create or replace view public.supplier_quality_summary
with (security_invoker = true)
as
select
  organization.id,
  organization.code,
  organization.name,
  profile.category,
  profile.audit_required,
  profile.effectiveness,
  profile.current_quality_level,
  (select count(*) from public.supplier_rncp_reports report
    where report.supplier_id = organization.id and report.deleted_at is null) as rncp_total,
  (select count(*) from public.supplier_rncp_reports report
    where report.supplier_id = organization.id and report.deleted_at is null and report.status = 'closed') as rncp_closed,
  (select count(*) from public.supplier_rncp_reports report
    where report.supplier_id = organization.id and report.deleted_at is null
      and report.status in ('submitted', 'in_progress') and report.response_due_date < current_date) as rncp_late,
  (select count(*) from public.supplier_rncp_reports report
    where report.supplier_id = organization.id and report.deleted_at is null
      and report.status in ('submitted', 'in_progress')) as rncp_open,
  (select min(audit.scheduled_date) from public.audits audit
    where audit.external_organization_id = organization.id and audit.audit_type = 'supplier'
      and audit.status = 'scheduled' and audit.scheduled_date >= current_date) as next_audit
from public.organizations organization
left join public.supplier_quality_profiles profile on profile.organization_id = organization.id
where organization.kind = 'supplier' and organization.active
  and (not public.is_internal_user() or public.iq_supplier_read('consultar_dashboards'));

create policy seg01_history on public.audit_log as restrictive for select to authenticated
using(not (select public.is_internal_user()) or (module is distinct from 'suppliers' and coalesce(resource_type,'') !~ '^(supplier_|rncp_)')
 or ((select public.iq_supplier_read('consultar_historicos')) and (select public.iq_supplier_read('consultar_expedientes'))
 and (resource_type is distinct from 'supplier_rncp_report' or exists(select from public.supplier_rncp_reports r where r.id::text=resource_id))));

create function integraq_private.supplier_file_read(p_type text,p_download boolean,p_resource uuid,p_org uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select case when p_type ~ '^(supplier_|rncp_)' then public.iq_supplier_read('consultar_expedientes')
 and public.iq_supplier_read(case when p_type ~ '(evidence|photo)' then 'consultar_evidencias' else 'consultar_documentos' end)
 and (not p_download or public.iq_supplier_read('descargar_documentos'))
 and (p_org is null or p_org=(select p.organization_id from public.profiles p where p.id=auth.uid()))
 and case when p_type='supplier_rncp_import_pending' then public.is_administrator() and public.iq_supplier_read('consultar_historicos')
   when p_type='supplier_rncp_action_evidence' then exists(select from public.supplier_rncp_actions a where a.id=p_resource and public.iq_rncp_read_scope(a.report_id))
   when p_type like 'supplier_rncp_%' then public.iq_rncp_read_scope(p_resource)
   else true end else true end;
$$;
revoke all on function integraq_private.supplier_file_read(text,boolean,uuid,uuid) from public,anon;
grant execute on function integraq_private.supplier_file_read(text,boolean,uuid,uuid) to authenticated;
create policy seg01_file on public.file_objects as restrictive for select to authenticated
using(not (select public.is_internal_user()) or integraq_private.supplier_file_read(resource_type,false,resource_id,workspace_id));

create function integraq_private.supplier_storage_read(p_bucket text,p_path text) returns boolean
language sql stable security definer set search_path='' as $$
 select not exists(select from public.file_objects f where f.bucket_id=p_bucket and f.object_path=p_path
  and not integraq_private.supplier_file_read(f.resource_type,true,f.resource_id,f.workspace_id));
$$;
revoke all on function integraq_private.supplier_storage_read(text,text) from public,anon;
grant execute on function integraq_private.supplier_storage_read(text,text) to authenticated;
create policy seg01_storage on storage.objects as restrictive for select to authenticated
using(not (select public.is_internal_user()) or integraq_private.supplier_storage_read(bucket_id,name));

-- Only verified, scoped evidence can establish ownership. No supplier is changed on installation.
create function public.iq_supplier_regularize_owner(p_supplier uuid,p_reference text,p_reason text)
returns uuid language plpgsql security definer set search_path='' as $$
declare org uuid:=public.iq_rncp_actor_org(false); supplier public.organizations; reference text:=btrim(p_reference);
begin
 if not public.is_administrator() or exists(select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
     where o.user_id=auth.uid() and k.code='proveedores.regularizar_titularidad' and not o.allowed)
 then raise insufficient_privilege using message='OWNERSHIP_ADMIN_REQUIRED'; end if;
 if coalesce(length(btrim(p_reason)),0) not between 10 and 1500 or coalesce(length(reference),0) not between 2 and 200 then raise exception 'OWNERSHIP_REASON_REQUIRED'; end if;
 select * into strict supplier from public.organizations where id=p_supplier and kind='supplier' and active and deleted_at is null for update;
 if supplier.owning_organization_id is not null then raise exception 'OWNERSHIP_ALREADY_SET'; end if;
 if exists(select from public.supplier_rncp_reports r where r.supplier_id=p_supplier and r.organization_id<>org)
   or exists(select from public.supplier_audit_events a where a.supplier_id=p_supplier and a.organization_id<>org)
   or exists(select from public.supplier_portal_invitations i where i.supplier_id=p_supplier and i.organization_id<>org)
 then raise insufficient_privilege using message='OWNERSHIP_CONFLICT'; end if;
 if not (exists(select from public.supplier_rncp_reports r where r.supplier_id=p_supplier and r.organization_id=org
        and r.deleted_at is null and r.folio=reference)
   or exists(select from public.supplier_audit_events a where a.supplier_id=p_supplier and a.organization_id=org and a.id::text=reference)
   or exists(select from public.file_objects f where f.id::text=reference and f.external_organization_id=p_supplier
        and f.workspace_id=org and f.deleted_at is null and f.is_current and f.resource_type='supplier_rncp_original'
        and exists(select from public.supplier_rncp_reports r where r.id=f.resource_id and r.supplier_id=p_supplier and r.organization_id=org and r.deleted_at is null) and f.uploaded_by in
          (select p.id from public.profiles p where p.organization_id=org and p.user_type in ('internal','administrator'))))
 then raise exception 'OWNERSHIP_EVIDENCE_REQUIRED'; end if;
 update public.organizations set owning_organization_id=org,updated_at=clock_timestamp() where id=p_supplier;
 insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,reason,previous_value,new_value,metadata)
 values(auth.uid(),org,'suppliers','supplier.ownership_verified','organization',p_supplier::text,btrim(p_reason),
 jsonb_build_object('owning_organization_id',null),jsonb_build_object('owning_organization_id',org),jsonb_build_object('reference',reference));
 return org;
end $$;
revoke all on function public.iq_supplier_regularize_owner(uuid,text,text) from public,anon;
grant execute on function public.iq_supplier_regularize_owner(uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.iq_rncp_read_scope(p_report_id uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select exists(select 1 from public.supplier_rncp_reports r join public.profiles p on p.id=auth.uid()
    where r.id=p_report_id and p.status='active' and coalesce(p.workspace_mode,'production')='production'
      and exists(select 1 from public.organizations o where o.id=r.organization_id and o.kind='internal' and o.active) and (
      (p.user_type in ('administrator','internal') and p.organization_id=r.organization_id
        and public.iq_supplier_read('consultar_rncp') and public.iq_supplier_read('consultar_expedientes')
        and (r.source_kind is distinct from 'historical' or public.iq_supplier_read('consultar_historicos'))
        and (r.deleted_at is null or p.user_type='administrator')
        and coalesce(p.workspace_mode,'production')='production' and public.has_module_permission('suppliers','view') and public.can_access_supplier_report(r.id))
      or (p.user_type='supplier' and p.external_party_id=r.supplier_id and r.portal_visible
        and (r.source_kind is distinct from 'native' or r.notified_at is not null)
        and exists(select 1 from public.organizations s where s.id=r.supplier_id and s.kind='supplier' and s.active)
        and r.deleted_at is null and public.can_access_supplier_report(r.id))));
$function$
;

create policy seg01_read on public.supplier_audit_events as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_expedientes')) and (select public.iq_supplier_read('consultar_historicos')) and (select public.iq_supplier_read('consultar_evidencias'))));
create policy seg01_read on public.supplier_assessments as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_expedientes')) and (select public.iq_supplier_read('consultar_historicos'))));
create policy seg01_read on public.supplier_quality_evaluations as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_expedientes')) and (select public.iq_supplier_read('consultar_historicos'))));
create policy seg01_read on public.supplier_rncp_initial_photo_sets as restrictive for select to authenticated
using(not (select public.is_internal_user()) or ((select public.iq_supplier_read('consultar_expedientes')) and (select public.iq_supplier_read('consultar_evidencias'))));

create function integraq_private.require_supplier_reads(p_actions text) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if public.is_internal_user() and exists(select from unnest(string_to_array(p_actions,',')) a where not public.iq_supplier_read(a))
 then raise insufficient_privilege using message='SUPPLIER_READ_DENIED'; end if;
end $$;
revoke all on function integraq_private.require_supplier_reads(text) from public,anon,authenticated;

create function integraq_private.require_supplier_record(p_report uuid) returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if p_report is not null and public.is_internal_user() and not public.iq_rncp_read_scope(p_report)
 then raise insufficient_privilege using message='RNCP_FORBIDDEN'; end if;
end $$;
revoke all on function integraq_private.require_supplier_record(uuid) from public,anon,authenticated;

-- Preserve existing bodies, owners, grants and signatures. Match a single PL/pgSQL entry point.
do $patch$
declare spec record; signature regprocedure; ddl text; anchor text; patched text;
begin
 for spec in select * from (values
 ('public.iq_supplier_dashboard_directory()','consultar_dashboards'),
 ('public.iq_supplier_audit_manual_read(uuid)','consultar_expedientes,consultar_historicos,consultar_evidencias'),
 ('public.iq_rncp_initial_photo_guard(uuid,boolean)','consultar_expedientes,consultar_evidencias'),
 ('public.iq_rncp_initial_photo_draft(uuid,jsonb)','consultar_expedientes,consultar_evidencias'),
 ('public.iq_rncp_pdf_snapshot(uuid)','consultar_expedientes,consultar_documentos,consultar_evidencias'),
 ('public.iq_rncp_missing_requirements(uuid,uuid)','consultar_expedientes,consultar_evidencias'),
 ('public.set_supplier_rncp_deleted(uuid,boolean,text)','consultar_expedientes'),
 ('public.save_supplier_rncp(uuid,text,jsonb,text)','consultar_expedientes'),
 ('public.review_supplier_rncp_action(uuid,text,text)','consultar_expedientes'),
 ('public.iq_rncp_followup_command(uuid,text,jsonb)','consultar_expedientes')) as rules(signature,actions)
 loop
   signature:=spec.signature::regprocedure;
   ddl:=pg_get_functiondef(signature);
   anchor:=format(E'\n perform integraq_private.require_supplier_reads(%L); -- PRD-SEG-01.1-R1',spec.actions);
   anchor:=anchor||case split_part(spec.signature,'(',1)
     when 'public.iq_rncp_initial_photo_guard' then E'\n perform integraq_private.require_supplier_record(p_report);'
     when 'public.iq_rncp_pdf_snapshot' then E'\n perform integraq_private.require_supplier_record(p_report);'
     when 'public.set_supplier_rncp_deleted' then E'\n perform integraq_private.require_supplier_record(requested_report_id);'
     when 'public.save_supplier_rncp' then E'\n perform integraq_private.require_supplier_record(requested_report_id);'
     else '' end;
   if position(anchor in ddl)>0 then raise exception 'Guard already installed on %',signature; end if;
   patched:=regexp_replace(ddl,'(\mBEGIN\M)',E'\\1'||anchor,'i');
   if patched=ddl then raise exception 'Unexpected contract for %',signature; end if;
   execute patched;
 end loop;
end $patch$;

-- The verified-owner RPC runs as its owner. API roles cannot change ownership directly.
create function integraq_private.supplier_owner_guard() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if old.kind='supplier' and old.owning_organization_id is distinct from new.owning_organization_id
   and current_user in ('authenticated','anon','service_role') then raise insufficient_privilege using message='OWNERSHIP_ADMIN_REQUIRED'; end if;
 return new;
end $$;
create trigger seg01_verified_owner before update of owning_organization_id on public.organizations
for each row execute function integraq_private.supplier_owner_guard();

create function public.iq_supplier_edit_verified(p_supplier uuid,p_values jsonb,p_category text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare org uuid:=public.iq_rncp_actor_org(false); original public.organizations; saved public.organizations;
begin
 if not public.has_module_permission('suppliers','update') or not (public.has_permission('proveedores.acceder',org)
   and public.has_permission('proveedores.ver',org) and public.has_permission('proveedores.editar',org))
 then raise insufficient_privilege using message='SUPPLIER_EDIT_DENIED'; end if;
 select * into original from public.organizations where id=p_supplier and kind='supplier' and active and deleted_at is null for update;
 if not found then raise insufficient_privilege using message='SUPPLIER_EDIT_DENIED'; end if;
 if original.owning_organization_id is null and public.iq_supplier_audit_supplier_allowed(p_supplier,org) then raise exception 'OWNERSHIP_UNVERIFIED'; end if;
 if original.owning_organization_id is distinct from org then raise insufficient_privilege using message='SUPPLIER_EDIT_DENIED'; end if;
 if jsonb_typeof(p_values) is distinct from 'object' or p_values - array['code','name','legal_name','tax_id','address','contact_name','contact_email'] <> '{}'::jsonb
   or coalesce(length(btrim(p_values->>'name')),0)=0 or coalesce(length(btrim(p_values->>'code')),0)=0
 then raise exception 'INVALID_SUPPLIER_FIELDS'; end if;
 saved:=jsonb_populate_record(original,p_values);
 update public.organizations set name=btrim(saved.name),code=upper(btrim(saved.code)),legal_name=saved.legal_name,tax_id=saved.tax_id,address=saved.address,
   contact_name=saved.contact_name,contact_email=saved.contact_email,updated_at=clock_timestamp() where id=p_supplier returning * into saved;
 insert into public.supplier_quality_profiles(organization_id,category,active,updated_by) values(p_supplier,p_category,true,auth.uid())
   on conflict(organization_id) do update set category=excluded.category,updated_by=excluded.updated_by;
 insert into public.audit_log(actor_id,organization_id,module,action,resource_type,resource_id,metadata)
 values(auth.uid(),org,'suppliers','external_company.updated','organization',p_supplier::text,p_values);
 return jsonb_build_object('id',saved.id,'kind',saved.kind,'name',saved.name,'code',saved.code,'active',saved.active,'created_at',saved.created_at,'updated_at',saved.updated_at,'owning_organization_id',org);
end $$;
revoke all on function public.iq_supplier_edit_verified(uuid,jsonb,text) from public,anon;
grant execute on function public.iq_supplier_edit_verified(uuid,jsonb,text) to authenticated;

commit;
