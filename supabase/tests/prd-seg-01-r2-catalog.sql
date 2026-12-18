-- Use disposable identities, the real permission tables and role inheritance. Roll back every decision.
begin;
create temp table r2_keys(code text primary key);
insert into r2_keys values /* editable catalogue */;
insert into permissions(code,module,action,description,risk_level)
select code,case split_part(code,'.',1) when 'revision_direccion' then 'management-review' when 'rncp' then 'suppliers'
 else split_part(code,'.',1) end,split_part(code,'.',2),code,'LOW' from r2_keys on conflict(code) do nothing;
insert into workspace_modules values ('management-review'),('organization'),('access'),('customers'),('customer-portal') on conflict do nothing;
insert into user_module_permissions(user_id,module_id,can_view)
select p.id,m.id,true from profiles p cross join workspace_modules m where p.external_id='SYNTHETIC-7'
on conflict(user_id,module_id) do update set can_view=true;
insert into user_module_action_permissions(user_id,module_id,action)
select id,'suppliers','create' from profiles where external_id='SYNTHETIC-7' on conflict do nothing;
create temp table r2_subjects as select id,user_type from profiles where external_id in ('SYNTHETIC-1','SYNTHETIC-7','SYNTHETIC-4');
create temp table r2_snapshot as select (select count(*) from audit_log) events,(select count(*) from supplier_rncp_notification_outbox) outbox,
 (select jsonb_agg(to_jsonb(r) order by id) from supplier_rncp_reports r) reports;
insert into roles(code,name,scope_type) values('R2-CATALOGUE','Synthetic catalogue','organization');
insert into user_roles(user_id,role_id,organization_id)
select p.id,r.id,p.organization_id from profiles p cross join roles r where r.code='R2-CATALOGUE' and p.external_id='SYNTHETIC-7';
-- Execute under authenticated for access checks; only the harness can set up each permission state.
grant select on r2_keys,r2_subjects to authenticated;
do $matrix$
declare subject record; item record; decision boolean; expected boolean; effective boolean; stage text; k uuid;
 parents text[]:=array['proveedores.acceder','proveedores.ver','clientes.acceder','clientes.ver','portal_proveedores.acceder','portal_clientes.acceder'];
begin
 for subject in select * from r2_subjects loop
  perform set_config('request.jwt.claim.sub',subject.id::text,true);
  for item in select * from r2_keys order by code loop
   insert into user_permission_overrides(user_id,permission_id,allowed)
    select subject.id,id,true from permissions where code=any(parents) on conflict(user_id,permission_id) do update set allowed=true;
   select id into strict k from permissions where code=item.code;
   foreach stage in array array['absent','role','allow','revoke','inherit'] loop
    if stage in ('absent','inherit') then
     delete from user_permission_overrides where user_id=subject.id and permission_id=k;
    elsif stage='role' then
     insert into role_permissions(role_id,permission_id,allowed) select id,k,true from roles where code='R2-CATALOGUE' on conflict do nothing;
    else
     insert into user_permission_overrides(user_id,permission_id,allowed) values(subject.id,k,stage='allow')
      on conflict(user_id,permission_id) do update set allowed=excluded.allowed;
    end if;
    if subject.user_type='administrator' then
     expected:=item.code not like 'rncp.%' or split_part(item.code,'.',2) in ('consultar_rncp','consultar_expedientes','consultar_dashboards','consultar_historicos','consultar_evidencias','consultar_documentos','descargar_documentos','exportar','crear_rncp','editar_rncp','reabrir_rncp','configurar_modulo');
    else expected:=item.code in ('rncp.crear_rncp','rncp.editar_rncp') or stage in ('role','inherit'); end if;
    if stage in ('allow','revoke') then expected:=stage='allow'; end if;
    if subject.user_type not in ('administrator','internal') or item.code='proveedores.regularizar_titularidad' and subject.user_type<>'administrator' then expected:=false; end if;
    -- Unlike role-based privileges, this capability always requires an individual administrator grant.
    if item.code='integraciones.administrar' then
     expected:=subject.user_type='administrator' and stage='allow';
    end if;
    set local role authenticated;
    effective:=coalesce((iq_quality_session_permissions()->>item.code)::boolean,false);
    perform test_assert(effective=expected,format('R2-18 %s %s %s expected %s',subject.user_type,item.code,stage,expected));
    perform test_assert(not has_permission(item.code,'00000000-0000-4000-8000-000000000002'),'R2-11 foreign organization '||item.code);
    if subject.user_type in ('administrator','internal') then
     perform test_assert(has_permission(item.code,'00000000-0000-4000-8000-000000000001')=expected,'R2-18 generic decision '||item.code);
    end if;
    if item.code='integraciones.administrar' then
     perform test_assert(not has_permission(item.code),'Reporting requires an explicit organization');
     perform test_assert(not has_permission(item.code,'00000000-0000-4000-8000-000000000002',null,null,subject.id,true),
                         'Reporting assignment must not bypass foreign organization denial');
    end if;
    if item.code like 'rncp.%' then
     perform test_assert(has_permission(item.code,'00000000-0000-4000-8000-000000000001')=expected,'R2-18 generic RNCP parity');
     perform test_assert(not iq_rncp_faculty('00000000-0000-4000-8000-000000000002',split_part(item.code,'.',2)),'R2-11 resource organization');
    end if;
    reset role;
   end loop;
   delete from role_permissions where role_id=(select id from roles where code='R2-CATALOGUE') and permission_id=k;
  end loop;
 end loop;
end $matrix$;
select test_assert(events=(select count(*) from audit_log) and outbox=(select count(*) from supplier_rncp_notification_outbox)
 and reports=(select jsonb_agg(to_jsonb(r) order by id) from supplier_rncp_reports r),'R2-18 no report, mail or audit changes') from r2_snapshot;
-- The bulk account editor must match the authorization primitives, including
-- missing subjects, explicit denials, and dependent permissions requested alone.
do $parity$
declare
  users uuid[] := array(select id from profiles);
  requested text[];
  all_codes text[] := array(select code from permissions);
  expected jsonb;
begin
  for requested in select all_codes union all select array['rncp.consultar_evidencias']
    union all select array['portal_clientes.emitir_invitaciones'] union all select '{}'::text[]
  loop
    select coalesce(jsonb_object_agg(id, permissions), '{}'::jsonb) into expected
    from (
      select p.id, jsonb_object_agg(k.code, jsonb_build_object(
        'inherited', b.inherited, 'available', integraq_private.permission_available(p.id,k.code))) permissions
      from profiles p cross join permissions k cross join lateral integraq_private.permission_basis(p.id,k.code) b
      where p.id = any(users) and k.code = any(requested) group by p.id
    ) reference;
    perform test_assert(public.iq_account_permission_inheritance(users, requested) = expected,
      'Account permission inheritance matches scalar decisions');
  end loop;
end $parity$;
rollback;
