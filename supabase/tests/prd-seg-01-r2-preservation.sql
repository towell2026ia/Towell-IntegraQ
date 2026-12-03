-- Representative synthetic identities reproduce the 33 observed exclusions. No production IDs.
begin;
create temp table observed(subject integer,code text,primary key(subject,code));
insert into observed values
(1,'clientes.administrar'),
 (1,'clientes.crear'),
 (1,'clientes.editar'),
 (1,'portal_clientes.acceder'),
 (1,'usuarios.administrar_permisos'),
 (1,'usuarios.crear'),
 (1,'usuarios.desactivar'),
 (1,'usuarios.editar'),
 (7,'clientes.acceder'),
 (7,'clientes.administrar'),
 (7,'clientes.crear'),
 (7,'clientes.editar'),
 (7,'clientes.ver'),
 (7,'evidencias.ver'),
 (7,'portal_clientes.acceder'),
 (7,'usuarios.administrar_permisos'),
 (7,'usuarios.crear'),
 (7,'usuarios.desactivar'),
 (7,'usuarios.editar'),
 (7,'usuarios.ver'),
 (2,'clientes.administrar'),
 (2,'clientes.crear'),
 (2,'clientes.editar'),
 (2,'portal_clientes.acceder'),
 (2,'portal_proveedores.acceder'),
 (2,'proveedores.administrar'),
 (2,'proveedores.crear'),
 (2,'proveedores.editar'),
 (2,'usuarios.administrar_permisos'),
 (2,'usuarios.crear'),
 (2,'usuarios.desactivar'),
 (2,'usuarios.editar'),
 (2,'usuarios.ver');
insert into permissions(code,module,action,description,risk_level)
select distinct code,split_part(code,'.',1),split_part(code,'.',2),code,'LOW'::public.permission_risk_level from observed on conflict(code) do nothing;
insert into user_permission_overrides(user_id,permission_id,allowed)
select p.id,k.id,false from observed o join profiles p on p.external_id='SYNTHETIC-'||o.subject join permissions k on k.code=o.code
on conflict(user_id,permission_id) do update set allowed=false;
create temp table before_install as select
 (select jsonb_agg(to_jsonb(x) order by user_id,permission_id) from user_permission_overrides x) decisions,
 (select jsonb_agg(to_jsonb(x) order by id) from organizations x) companies,
 (select jsonb_agg(to_jsonb(x) order by id) from supplier_rncp_reports x) reports;
-- install R2 here
select test_assert(decisions=(select jsonb_agg(to_jsonb(x) order by user_id,permission_id) from user_permission_overrides x)
 and companies=(select jsonb_agg(to_jsonb(x) order by id) from organizations x)
 and reports=(select jsonb_agg(to_jsonb(x) order by id) from supplier_rncp_reports x),'R2-15 R2-16 full rows preserved') from before_install;
grant select on observed to authenticated;
do $$ declare item record; total integer:=0; begin
 for item in select o.code,p.id from observed o join profiles p on p.external_id='SYNTHETIC-'||o.subject loop
  perform set_config('request.jwt.claim.sub',item.id::text,true);
  set local role authenticated;
  perform test_assert(not has_permission(item.code) and (iq_quality_session_permissions()->>item.code)::boolean=false,'R2-15 denial '||item.code);
  reset role;
  total:=total+1;
 end loop;
 perform test_assert(total=33,'R2-15 all 33 exclusions exercised');
end $$;
rollback;
