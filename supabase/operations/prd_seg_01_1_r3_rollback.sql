begin;

alter policy supplier_audit_settings_read on public.workspace_data using (area <> 'supplierAuditSettings' or (workspace_id=public.iq_supplier_audit_org() and workspace_mode='production'));

create or replace function integraq_private.permission_available(p_user uuid, p_code text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles u join public.organizations org on org.id=u.organization_id and org.kind='internal' and org.active
    join public.permissions k on k.code=p_code and k.status='active'
    where u.id=p_user and u.status='active' and u.workspace_mode='production' and u.user_type in ('administrator','internal')
      and (split_part(p_code,'.',1)='evidencias' or integraq_private.module_action_for(u.id,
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
