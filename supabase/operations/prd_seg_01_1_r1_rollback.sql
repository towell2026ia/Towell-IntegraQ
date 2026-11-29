begin;
drop trigger seg01_verified_owner on public.organizations;
drop function integraq_private.supplier_owner_guard(), public.iq_supplier_edit_verified(uuid,jsonb,text), public.iq_supplier_regularize_owner(uuid,text,text);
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
   if position(anchor in ddl)=0 then raise exception 'Missing R1 guard on %',signature; end if;
   patched:=replace(ddl,anchor,'');
   if patched=ddl then raise exception 'Unexpected contract for %',signature; end if;
   execute patched;
 end loop;
end $patch$;
drop function integraq_private.require_supplier_reads(text),integraq_private.require_supplier_record(uuid);
CREATE OR REPLACE FUNCTION public.iq_rncp_missing_requirements(p_report_id uuid, p_action_id uuid)
 RETURNS text[]
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare r public.supplier_rncp_reports%rowtype; a public.supplier_rncp_actions%rowtype; missing text[]:='{}'; evidence_count integer; unique_count integer; requirement text;
begin
  if not public.iq_rncp_read_scope(p_report_id) then raise exception using errcode='42501',message='RNCP_FORBIDDEN'; end if;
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
drop policy seg01_read on public.supplier_audit_events;
drop policy seg01_read on public.supplier_assessments;
drop policy seg01_read on public.supplier_quality_evaluations;
drop policy seg01_read on public.supplier_rncp_initial_photo_sets;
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
        and (r.deleted_at is null or p.user_type='administrator')
        and coalesce(p.workspace_mode,'production')='production' and public.has_module_permission('suppliers','view') and public.can_access_supplier_report(r.id))
      or (p.user_type='supplier' and p.external_party_id=r.supplier_id and r.portal_visible
        and (r.source_kind is distinct from 'native' or r.notified_at is not null)
        and exists(select 1 from public.organizations s where s.id=r.supplier_id and s.kind='supplier' and s.active)
        and r.deleted_at is null and public.can_access_supplier_report(r.id))));
$function$
;
drop policy seg01_supplier_profile on public.supplier_quality_profiles;
drop policy seg01_supplier_raw on public.organizations;
drop function integraq_private.supplier_dossier(uuid);
drop policy seg01_dossier on public.supplier_rncp_reports;
drop policy seg01_action on public.supplier_rncp_actions;
drop policy seg01_evidence on public.supplier_rncp_action_evidence;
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
where organization.kind = 'supplier' and organization.active;
drop policy seg01_outbox on public.supplier_rncp_notification_outbox;
drop policy seg01_history on public.audit_log;
drop policy seg01_file on public.file_objects;
drop policy seg01_storage on storage.objects;
drop function integraq_private.supplier_storage_read(text,text),integraq_private.supplier_file_read(text,boolean,uuid,uuid);
drop function public.iq_supplier_rncp_summary(uuid,uuid),public.iq_supplier_read(text);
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
     and case
       when p_action in ('consultar_rncp','consultar_dashboards','consultar_expedientes') then u.user_type='administrator' or coalesce(o.allowed,true)
       when p_action in ('crear_rncp','editar_rncp') then coalesce(o.allowed,true) and public.has_module_permission('suppliers',(case when p_action='crear_rncp' then 'create' else 'update' end)::public.module_permission_action)
       when p_action='reabrir_rncp' then integraq_private.may_reopen(k.code,u.organization_id)
       when p_action='configurar_modulo' and u.user_type='administrator' then true
       else exists(select 1 from auth.users au where au.id=u.id and au.email_confirmed_at is not null) and public.has_module_permission('suppliers','update') and integraq_private.rncp_grant(u.id,u.organization_id,p_action)
     end);
$$;
drop function integraq_private.supplier_complete(uuid),integraq_private.supplier_checklist(uuid,uuid);
-- Undo only grants created by this release that still have the same revision. Keep every subsequent administrative decision.
delete from public.user_permission_overrides o using public.audit_log l
where l.action='supplier.read_access_preserved' and l.metadata->>'release'='PRD-SEG-01.1-R1'
  and l.resource_id=o.user_id::text and o.allowed and o.granted_by=l.actor_id
  and (l.metadata->'permissions'->>o.permission_id::text)::timestamptz=o.updated_at;
-- Retain override history. Existing verified owners and business events survive rollback.
update public.permissions set status='inactive' where code in ('rncp.consultar_historicos','rncp.consultar_evidencias','rncp.consultar_documentos','rncp.descargar_documentos','rncp.exportar','proveedores.regularizar_titularidad');
commit;
