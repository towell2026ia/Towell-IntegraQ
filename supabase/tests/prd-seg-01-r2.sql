-- The entire acceptance scenario is rolled back; mail and Graph are never connected.
begin;
create schema if not exists extensions;
create function extensions.digest(text,text) returns bytea language sql immutable as $$
 select case when $2='sha256' then sha256(convert_to($1,'UTF8')) end;
$$;
alter table supplier_rncp_initial_photo_sets add column organization_id uuid, add column file_ids uuid[],add column revision integer;
insert into supplier_rncp_reports(id,folio,organization_id,supplier_id,created_by,source_kind,status,classification,report_date)
values ('30000000-0000-4000-8000-000000000095','RNCP99995','00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007','native','submitted','QAC',current_date-1);

set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
select test_assert(iq_supplier_read('configurar_modulo'),'R2-01 inherited administration');
reset role;
insert into user_permission_overrides(user_id,permission_id,allowed)
select '10000000-0000-4000-8000-000000000001',id,false from permissions where code in ('rncp.configurar_modulo','rncp.enviar_rncp','rncp.enviar_recordatorios');
insert into user_permission_overrides(user_id,permission_id,allowed)
select '10000000-0000-4000-8000-000000000001',id,false from permissions where code='rncp.editar_rncp';
create temp table r2_before as select
 (select count(*) from audit_log) events,
 (select count(*) from workspace_data) settings,
 (select count(*) from supplier_rncp_notification_outbox) outbox,
 (select to_jsonb(r) from supplier_rncp_reports r where folio='RNCP99995') report;
set local role authenticated;
select test_assert(not iq_supplier_read('configurar_modulo'),'R2-02 denied in effective session');
do $$ begin
 begin perform iq_rncp_save_workspace('rncpFollowupSettings','{}',0); raise exception 'R2-04 accepted denied settings'; exception when insufficient_privilege then null; end;
end $$;
select test_denied($q$select set_supplier_rncp_deleted('30000000-0000-4000-8000-000000000095',true,'Synthetic denial')$q$,'RNCP_DELETE_ADMIN_ONLY','R2-12 denied edit cannot retire');
do $$ begin
 begin perform iq_rncp_followup_command('30000000-0000-4000-8000-000000000095','reconcile','{}');
   raise exception 'denied reconciliation committed'; exception when insufficient_privilege then null; end;
end $$;
select test_denied($q$select iq_rncp_followup_command('30000000-0000-4000-8000-000000000095','record_manual_notification','{}')$q$,'RNCP_FORBIDDEN','R2-05 denied initial communication');
do $$ begin
 begin perform iq_rncp_manual_mail('30000000-0000-4000-8000-000000000095','enviar_recordatorios','90000000-0000-4000-8000-000000000095',null);raise exception 'denied preparation';exception when insufficient_privilege then null;end;
 begin perform iq_rncp_manual_mail('30000000-0000-4000-8000-000000000095','enviar_recordatorios','90000000-0000-4000-8000-000000000095','R2 confirmation');raise exception 'denied confirmation';exception when insufficient_privilege then null;end;
end $$;
reset role;
select test_assert(events=(select count(*) from audit_log) and settings=(select count(*) from workspace_data)
 and outbox=(select count(*) from supplier_rncp_notification_outbox) and report=(select to_jsonb(r) from supplier_rncp_reports r where folio='RNCP99995'),'R2-07 R2-12 denied commands leave report dates, settings, outbox and audit intact') from r2_before;
delete from user_permission_overrides o using permissions k where o.permission_id=k.id and o.user_id='10000000-0000-4000-8000-000000000001' and k.code='rncp.configurar_modulo';
set local role authenticated;
select test_assert(iq_supplier_read('configurar_modulo'),'R2-09 restored inheritance');
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000007';
select test_assert(iq_supplier_read('enviar_rncp') and iq_supplier_read('cerrar_rncp') and not iq_supplier_read('reabrir_rncp') and not has_permission('portal_clientes.acceder'),'R2-10 R2-14 approved incumbent');
select test_assert(not iq_rncp_faculty('00000000-0000-4000-8000-000000000002','enviar_rncp'),'R2-11 foreign organization');
select set_config('integraq.r2_test_fingerprint',iq_rncp_pdf_snapshot('30000000-0000-4000-8000-000000000095')->>'fingerprint',true);
reset role;
insert into file_objects(id,bucket_id,object_path,original_name,size_bytes,sha256,resource_type,resource_id,resource_key,workspace_id,external_organization_id,uploaded_by)
values('50000000-0000-4000-8000-000000000095','integraq-private','synthetic/r2-official.pdf','R2.pdf',32,repeat('a',64),'supplier_rncp_original','30000000-0000-4000-8000-000000000095','generated:'||current_setting('integraq.r2_test_fingerprint'),'00000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007');
insert into storage.objects(bucket_id,name) values('integraq-private','synthetic/r2-official.pdf');
set local role authenticated;
select iq_rncp_followup_command('30000000-0000-4000-8000-000000000095','record_manual_notification',jsonb_build_object('reference','Synthetic operator confirmation','notifiedAt',now(),'officialFileId','50000000-0000-4000-8000-000000000095','officialVersion',1));
reset role;
select test_assert((select notified_at=now() and response_deadline=now()+interval '7 days' from supplier_rncp_reports where folio='RNCP99995'),'R2-06 initial manual notification with verified official file');
-- Exercise an authenticated table write through its real policy/trigger. The harness
-- grants only the disposable privileges needed to reach the individual decision.
insert into permissions(code,module,action,description,risk_level) values
 ('clientes.editar','clientes','editar','Fixture','LOW'),('usuarios.ver','usuarios','ver','Fixture','LOW') on conflict do nothing;
insert into user_permission_overrides(user_id,permission_id,allowed)
 select '10000000-0000-4000-8000-000000000001',id,false from permissions where code in ('clientes.editar','usuarios.ver') on conflict(user_id,permission_id) do update set allowed=false;
grant update on organizations,profiles to authenticated;
alter table profiles enable row level security;
create policy r2_profile_fixture_read on profiles for select to authenticated using(true);
create policy r2_profile_fixture_write on profiles for update to authenticated using(true) with check(true);
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
select test_assert(not exists(select from profiles where external_id='SYNTHETIC-7') and exists(select from profiles where id=auth.uid()),'R2-15 directory excludes other users while identity remains visible');
do $$ begin
 begin update profiles set position_id='PU-02' where id=auth.uid(); raise exception 'accepted direct change of own authority';
 exception when insufficient_privilege then null; end;
 begin update organizations set name='R2 denied write' where id='21000000-0000-4000-8000-000000000001';
  if found then raise exception 'accepted denied directory change'; end if;
 exception when insufficient_privilege then null; end;
end $$;
reset role;
select test_assert(not exists(select from organizations where name='R2 denied write'),'R2-12 denied directory write had no effect');
set local role service_role;
select test_denied($q$select iq_save_account_permissions('10000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001',now(),'{}','[]',null,null,'{"rncp.enviar_rncp":true}',false)$q$,'SELF_PERMISSION_CHANGE','R2-13 cannot change own permissions');
reset role;
rollback;
