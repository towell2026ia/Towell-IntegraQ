-- Production migrations receive no test rows. Exercise the ordinary readers in an isolated transaction.
begin;
insert into permissions(code,module,action,description,risk_level) values
 ('organigrama.ver','organization','view','Positions','LOW') on conflict(code) do nothing;
insert into user_permission_overrides(user_id,permission_id,allowed)
select p.id,k.id,true from profiles p cross join permissions k
where p.external_id='SYNTHETIC-7' and k.code='organigrama.ver'
on conflict(user_id,permission_id) do update set allowed=excluded.allowed;
delete from user_module_permissions where user_id='10000000-0000-4000-8000-000000000007' and module_id='organization';
delete from user_module_action_permissions where user_id='10000000-0000-4000-8000-000000000007' and module_id='organization';
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000007';
insert into workspace_data(workspace_id,area)
select id,area from organizations cross join (values('homeAppearance'),('supplierAuditSettings')) settings(area)
where id='00000000-0000-4000-8000-000000000001' on conflict do nothing;
set local role authenticated;
select test_assert(has_permission('organigrama.ver','00000000-0000-4000-8000-000000000001'),'explicit positions read');
select test_assert(exists(select from workspace_data where area='supplierAuditSettings' and workspace_id='00000000-0000-4000-8000-000000000001'),'supplier settings for authorized reader');
reset role;
update user_permission_overrides set allowed=false where user_id='10000000-0000-4000-8000-000000000007'
 and permission_id=(select id from permissions where code='organigrama.ver');
delete from user_module_permissions where module_id='suppliers' and user_id='10000000-0000-4000-8000-000000000007';
delete from user_module_action_permissions where module_id='suppliers' and user_id='10000000-0000-4000-8000-000000000007';
set local role authenticated;
select test_assert(not has_permission('organigrama.ver','00000000-0000-4000-8000-000000000001'),'explicit positions denial');
select test_assert(exists(select from workspace_data where area='homeAppearance'),'workspace appearance for reader without supplier module');
select test_assert(not exists(select from workspace_data where area='supplierAuditSettings'),'supplier settings remain restricted');
rollback;
