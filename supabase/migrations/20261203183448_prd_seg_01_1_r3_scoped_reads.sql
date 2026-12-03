begin;

-- A SELECT policy must evaluate each candidate row without raising an audit RPC error.
-- Keep the same account, organization, workspace and supplier-module conditions.
alter policy supplier_audit_settings_read on public.workspace_data using (
  case when area = 'supplierAuditSettings' then
    workspace_mode = 'production' and workspace_id in (
      select p.organization_id from public.profiles p
      join public.organizations o on o.id=p.organization_id
      where p.id=(select auth.uid()) and p.status='active' and p.user_type in ('administrator','internal')
        and p.workspace_mode='production' and o.kind='internal' and o.active
        and (select public.has_module_permission('suppliers','view'))
    )
  else area is not null end
);

-- Explicit read grants remain effective for the positions directory even if the module is hidden.
create or replace function integraq_private.permission_available(p_user uuid, p_code text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles u join public.organizations org on org.id=u.organization_id and org.kind='internal' and org.active
    join public.permissions k on k.code=p_code and k.status='active'
    where u.id=p_user and u.status='active' and u.workspace_mode='production' and u.user_type in ('administrator','internal')
      and (split_part(p_code,'.',1)='evidencias'
        or (p_code='organigrama.ver' and exists (
          select 1 from public.user_permission_overrides explicit_grant
          where explicit_grant.user_id=u.id and explicit_grant.permission_id=k.id and explicit_grant.allowed))
        or integraq_private.module_action_for(u.id,
        case split_part(p_code,'.',1) when 'usuarios' then 'access' when 'organigrama' then 'organization'
         when 'clientes' then 'customers' when 'proveedores' then 'suppliers'
         when 'portal_clientes' then 'customer-portal' when 'portal_proveedores' then 'supplier-portal' else k.module end,'view'))
      and (split_part(p_code,'.',1) not in ('portal_clientes','portal_proveedores') or p_code like '%.acceder' or (
         integraq_private.module_action_for(u.id,case when k.code like 'portal_clientes.%' then 'customers' else 'suppliers' end,'view')
         and (select coalesce(individual,inherited,false) from integraq_private.permission_basis(u.id,split_part(p_code,'.',1)||'.acceder'))
         and not exists(select from public.user_permission_overrides d join public.permissions parent on parent.id=d.permission_id
           where d.user_id=u.id and not d.allowed and parent.status='active' and parent.code in
             (case when p_code like 'portal_clientes.%' then 'clientes.ver' else 'proveedores.ver' end,
              case when p_code like 'portal_clientes.%' then 'clientes.acceder' else 'proveedores.acceder' end))))
      and (p_code <> 'rncp.consultar_evidencias' or not exists(select from public.user_permission_overrides d
         join public.permissions parent on parent.id=d.permission_id where d.user_id=u.id and not d.allowed and parent.status='active' and parent.code='evidencias.ver'))
      and (p_code <> 'proveedores.regularizar_titularidad' or u.user_type='administrator')
      and (p_code not like 'rncp.%' or (
        (select coalesce(individual,inherited,false) from integraq_private.permission_basis(u.id,'proveedores.acceder'))
        and (select coalesce(individual,inherited,false) from integraq_private.permission_basis(u.id,'proveedores.ver'))
        and case when k.action in ('consultar_rncp','consultar_expedientes','consultar_dashboards','consultar_historicos','consultar_evidencias',
            'consultar_documentos','descargar_documentos','exportar','reabrir_rncp') then true
          when k.action='crear_rncp' then integraq_private.module_action_for(u.id,'suppliers','create')
          when k.action='editar_rncp' then integraq_private.module_action_for(u.id,'suppliers','update')
          when k.action='configurar_modulo' and u.user_type='administrator' then true
          else integraq_private.module_action_for(u.id,'suppliers','update')
            and exists(select from auth.users a where a.id=u.id and a.email_confirmed_at is not null) end
      )));
$$;

commit;
