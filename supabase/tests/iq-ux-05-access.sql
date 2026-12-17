-- Only in the disposable SEG-01 harness. Auth tables are synthetic.
do $$ begin
 if not exists(select from pg_roles where rolname='authenticator') then create role authenticator nologin; end if;
end $$;
alter table auth.users add column banned_until timestamptz;
insert into auth.users(id,email,email_confirmed_at)
 select id,external_id||'@example.invalid',now() from profiles on conflict do nothing;
create table auth.sessions(id uuid primary key,user_id uuid references auth.users,created_at timestamptz default clock_timestamp());
insert into auth.sessions(id,user_id) values
 ('20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000007');
insert into permissions(code,module,action,description,risk_level)
select 'usuarios.'||k,'access',k,k,'CRITICAL' from unnest(array['ver','administrar_permisos','editar','desactivar']) k on conflict do nothing;

-- Deliberately permissive fixture bucket to test the restrictive guard.
insert into storage.objects(bucket_id,name) values('ux-05','session-test');
create policy ux_fixture_access on storage.objects for select to authenticated using(bucket_id='ux-05');

-- install UX-05 here
select test_assert(not has_function_privilege('anon','public.iq_change_account_state(uuid,timestamptz,text,text)','EXECUTE')
  and not has_function_privilege('authenticated','public.iq_save_account_permissions(uuid,uuid,timestamptz,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)','EXECUTE'),'no anonymous or direct privilege writes');
select set_config('test.revision',updated_at::text,true) from profiles where external_id='SYNTHETIC-7';
create temp table ux_snapshot as
 select 'actions' as kind,to_jsonb(a) as item from user_module_action_permissions a
 union all select 'modules',to_jsonb(m) from user_module_permissions m
 union all select 'processes',to_jsonb(p) from user_process_permissions p
 union all select 'overrides',to_jsonb(o) from user_permission_overrides o;
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000002';
do $$
declare
 recipient uuid:='10000000-0000-4000-8000-000000000007';
 admin_id uuid:='10000000-0000-4000-8000-000000000001';
 rev timestamptz:=current_setting('test.revision');
begin
 begin
  perform iq_change_account_state(recipient,rev,'bloquear','No autorizado');
  raise exception 'Non-admin changed state';
 exception when insufficient_privilege then null; end;
 perform set_config('request.jwt.claim.sub',admin_id::text,true);
 begin
  perform iq_change_account_state(admin_id,rev,'bloquear','Prueba');
  raise exception 'Self block';
 exception when insufficient_privilege then null; end;
 begin
  perform iq_change_account_state('10000000-0000-4000-8000-000000000005',rev,'bloquear','Prueba');
  raise exception 'Cross-org block';
 exception when insufficient_privilege then null; end;
 begin
  perform iq_change_account_state(recipient,rev,'bloquear','   ');
  raise exception 'Empty reason';
 exception when insufficient_privilege then null; end;
 perform set_config('test.blocked',iq_change_account_state(recipient,rev,'bloquear','Revisión')::text,true);
 begin
  perform iq_change_account_state(recipient,rev,'desbloquear','Prueba');
  raise exception 'Stale request';
 exception when serialization_failure then null; end;
end $$;
reset role;
select test_assert((select access_blocked and status='inactive' from profiles where external_id='SYNTHETIC-7')
 and (select banned_until>now() from auth.users where id='10000000-0000-4000-8000-000000000007')
 and not exists(select from auth.sessions where user_id='10000000-0000-4000-8000-000000000007'),'suspension and session revocation');
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000007';
set local request.jwt.claims='{"session_id":"20000000-0000-4000-8000-000000000001"}';
do $$
declare
 recipient uuid:='10000000-0000-4000-8000-000000000007';
 rev timestamptz:=current_setting('test.blocked');
 op text;
begin
 begin
  perform iq_check_account_session();
  raise exception 'Suspended JWT';
 exception when sqlstate 'PT401' then null; end;
 perform test_assert(not exists(select from storage.objects where bucket_id='ux-05'),'no files during suspension');
 perform set_config('request.jwt.claim.sub','10000000-0000-4000-8000-000000000001',true);
 foreach op in array array['desbloquear','desactivar','reactivar'] loop
  rev:=iq_change_account_state(recipient,rev,op,'Revisión');
 end loop;
 perform set_config('request.jwt.claim.sub',recipient::text,true);
 begin
  perform iq_check_account_session();
  raise exception 'Revoked JWT recovered access';
 exception when sqlstate 'PT401' then null; end;
 perform test_assert(not exists(select from storage.objects where bucket_id='ux-05'),'no files via old session after reactivation');
end $$;
reset role;
select test_assert((select count(*)=4 from audit_log where resource_id='10000000-0000-4000-8000-000000000007'
 and actor_id='10000000-0000-4000-8000-000000000001' and metadata->>'reason'='Revisión'
 and metadata ?& array['previous','next','changed_at']),'four audited transitions');
select test_assert((select banned_until is null from auth.users where id='10000000-0000-4000-8000-000000000007'),'sign-in restored');
insert into auth.sessions(id,user_id) values('20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000007');
set local request.jwt.claims='{"session_id":"20000000-0000-4000-8000-000000000002"}';
set local role authenticated;
select iq_check_account_session();
select test_assert(exists(select from storage.objects where bucket_id='ux-05'),'new session may use existing file access');
reset role;
create temp view ux_current as
 select 'actions' as kind,to_jsonb(a) as item from user_module_action_permissions a
 union all select 'modules',to_jsonb(m) from user_module_permissions m
 union all select 'processes',to_jsonb(p) from user_process_permissions p
 union all select 'overrides',to_jsonb(o) from user_permission_overrides o;
select test_assert(not exists((table ux_snapshot except table ux_current) union all (table ux_current except table ux_snapshot)),'all access rows preserved');
set local role service_role;
select iq_save_account_permissions('10000000-0000-4000-8000-000000000001',id,updated_at,'{"changed_modules":[]}',null,null,null,'{"usuarios.ver":false}',false)
 from profiles where external_id='SYNTHETIC-7';
reset role;
select test_assert(not exists(table ux_snapshot except table ux_current) and
 (select count(*)=1 from (table ux_current except table ux_snapshot) d where kind='overrides'),'isolated individual denial');
set local role service_role;
select iq_save_account_permissions('10000000-0000-4000-8000-000000000001',id,updated_at,'{"changed_modules":[]}',null,null,null,'{"usuarios.ver":null}',false)
 from profiles where external_id='SYNTHETIC-7';
reset role;
select test_assert(not exists((table ux_snapshot except table ux_current) union all (table ux_current except table ux_snapshot)),'return to base role');
-- A module edit is scoped even if the client omits every other assignment.
set local role service_role;
select iq_save_account_permissions('10000000-0000-4000-8000-000000000001',id,updated_at,
 '{"changed_modules":["home"]}',null,'["home"]','[{"moduleId":"home","action":"view"}]','{}',false)
 from profiles where external_id='SYNTHETIC-7';
reset role;
select test_assert(not exists(table ux_snapshot except table ux_current)
 and exists(select from user_module_action_permissions where user_id='10000000-0000-4000-8000-000000000007'
   and module_id='home' and action='view'),'unrelated module grants preserved');
-- Two administrators but only one can restore access. The other must
-- not be able to suspend the last administrator with all faculties.
update profiles set status='active' where external_id='SYNTHETIC-6';
select set_config('test.latest',updated_at::text,true) from profiles where external_id='SYNTHETIC-6';
insert into user_permission_overrides(user_id,permission_id,allowed)
 select '10000000-0000-4000-8000-000000000001',id,false from permissions where code='usuarios.desbloquear';
set local role authenticated;
set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000001';
do $$
begin
 begin
  perform iq_change_account_state('10000000-0000-4000-8000-000000000007',null,'desbloquear','Prueba');
  raise exception 'Denied administrator action';
 exception when insufficient_privilege then null; end;
 begin
  perform iq_check_account_session();
  perform iq_change_account_state('10000000-0000-4000-8000-000000000006',
   current_setting('test.latest')::timestamptz,'bloquear','Prueba');
  raise exception 'Last qualified admin not protected';
 exception when check_violation then
   if sqlerrm<>'LAST_ACCESS_ADMIN' then raise; end if;
 end;
end $$;
reset role;
select test_assert((select status='active' and not access_blocked from profiles where external_id='SYNTHETIC-6'),
 'last qualified administrator protected');
do $$ begin raise notice 'PASS: IQ-UX-05 lifecycle, stale sessions, grants, role reset and scope'; end $$;
