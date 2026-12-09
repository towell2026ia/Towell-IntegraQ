-- Set-based counterpart to permission_basis and permission_available used by the
-- account editor. Authorization of operations remains with the existing checks.
create or replace function public.iq_account_permission_inheritance(p_users uuid[], p_codes text[])
returns jsonb
language sql stable security definer
set search_path = ''
as $function$
with subjects as materialized (
  select u.id, u.organization_id, u.position_id, u.user_type, a.email_confirmed_at is not null as confirmed
  from public.profiles u
  join public.organizations org on org.id = u.organization_id and org.active and org.kind = 'internal'
  left join auth.users a on a.id = u.id
  where u.id = any(p_users) and u.status = 'active' and u.workspace_mode = 'production'
    and u.user_type in ('administrator', 'internal')
), catalog as materialized (
  select k.id as permission_id, k.code, k.action, split_part(k.code, '.', 1) as family,
    case split_part(k.code, '.', 1)
      when 'usuarios' then 'access' when 'organigrama' then 'organization'
      when 'clientes' then 'customers' when 'proveedores' then 'suppliers'
      when 'portal_clientes' then 'customer-portal' when 'portal_proveedores' then 'supplier-portal'
      else k.module end as module_id
  from public.permissions k where k.status = 'active'
    and (k.code = any(p_codes) or k.code in (
      'portal_clientes.acceder', 'portal_proveedores.acceder', 'clientes.ver', 'clientes.acceder',
      'proveedores.ver', 'proveedores.acceder', 'evidencias.ver'))
), role_grants as materialized (
  select distinct s.id, g.permission_id
  from subjects s join public.user_roles a on a.user_id = s.id
  join public.roles r on r.id = a.role_id and r.status = 'active'
  join public.role_permissions g on g.role_id = r.id and g.allowed
  where a.status = 'active' and a.starts_at <= now() and (a.ends_at is null or a.ends_at >= now())
    and (r.scope_type = 'global' or (r.scope_type = 'organization' and a.organization_id = s.organization_id))
), module_actions as materialized (
  select a.user_id, a.module_id, a.action
  from public.user_module_action_permissions a join subjects s on s.id = a.user_id
), managers as (
  select s.id
  from subjects s join public.positions t on t.id = s.position_id and t.id = 'PU-02'
    and t.organization_id = s.organization_id and t.active
  left join public.permissions k on k.code = 'management_review.approve' and k.status = 'active'
  left join role_grants g on g.id = s.id and g.permission_id = k.id
  left join public.user_permission_overrides o on o.user_id = s.id and o.permission_id = k.id
  where exists (select from module_actions m where m.user_id = s.id
    and m.module_id = 'management-review' and m.action = 'approve') or coalesce(o.allowed, g.id is not null)
), basis as materialized (
  select s.id, k.code, o.allowed as individual,
    case when k.code = 'proveedores.regularizar_titularidad' then s.user_type = 'administrator'
      when k.code in ('rncp.crear_rncp','rncp.editar_rncp') then s.user_type = 'administrator'
        or exists (select from module_actions m where m.user_id = s.id and m.module_id = 'suppliers'
          and m.action::text = case k.code when 'rncp.crear_rncp' then 'create' else 'update' end)
      when k.code in ('revision_direccion.reabrir_acuerdos','revision_direccion.reabrir_acciones')
        then s.user_type = 'administrator' or g.id is not null or mgr.id is not null
      else g.id is not null or (s.user_type = 'administrator' and (k.code not like 'rncp.%'
        or k.code in ('rncp.consultar_rncp','rncp.consultar_expedientes','rncp.consultar_dashboards',
          'rncp.consultar_historicos','rncp.consultar_evidencias','rncp.consultar_documentos',
          'rncp.descargar_documentos','rncp.exportar','rncp.reabrir_rncp','rncp.configurar_modulo'))) end as inherited
  from subjects s cross join catalog k
  left join role_grants g on g.id = s.id and g.permission_id = k.permission_id
  left join public.user_permission_overrides o on o.user_id = s.id and o.permission_id = k.permission_id
  left join managers mgr on mgr.id = s.id
), dependencies as (
  select id,
    array_agg(code) filter (where coalesce(individual, inherited, false)) as effective,
    array_agg(code) filter (where individual is false) as denied
  from basis group by id
), modules as materialized (
  select s.id, m.module_id, (s.user_type = 'administrator' or exists (select from public.user_module_permissions v
    where v.user_id = s.id and v.module_id = m.module_id and v.can_view) or exists (
      select from module_actions a where a.user_id = s.id and a.module_id = m.module_id and a.action = 'view')) as can_view
  from subjects s cross join (select module_id from catalog union select 'customers' union select 'suppliers') m
), supplier_actions as materialized (
  select s.id, (s.user_type = 'administrator' or exists (select from module_actions m where
    m.user_id = s.id and m.module_id = 'suppliers' and m.action = 'create')) as can_create,
    (s.user_type = 'administrator' or exists (select from module_actions m where
    m.user_id = s.id and m.module_id = 'suppliers' and m.action = 'update')) as can_update
  from subjects s
), decisions as (
  select b.id, b.code, b.inherited, (
    (k.family = 'evidencias' or (k.code = 'organigrama.ver' and b.individual is true) or m.can_view)
    and (k.family not in ('portal_clientes', 'portal_proveedores') or k.code like '%.acceder' or (
      parent_module.can_view and (k.family || '.acceder') = any(d.effective)
      and not (coalesce(d.denied, '{}'::text[]) && case when k.family = 'portal_clientes'
        then array['clientes.ver','clientes.acceder'] else array['proveedores.ver','proveedores.acceder'] end)))
    and (k.code <> 'rncp.consultar_evidencias' or not ('evidencias.ver' = any(coalesce(d.denied, '{}'::text[]))))
    and (k.code <> 'proveedores.regularizar_titularidad' or s.user_type = 'administrator')
    and (k.code not like 'rncp.%' or (
      array['proveedores.acceder','proveedores.ver'] <@ d.effective
      and case when k.action in ('consultar_rncp','consultar_expedientes','consultar_dashboards',
        'consultar_historicos','consultar_evidencias','consultar_documentos','descargar_documentos',
        'exportar','reabrir_rncp') then true
        when k.action = 'crear_rncp' then sa.can_create
        when k.action = 'editar_rncp' then sa.can_update
        when k.action = 'configurar_modulo' and s.user_type = 'administrator' then true
        else sa.can_update and s.confirmed end))
  ) is true as available
  from basis b join subjects s using (id) join catalog k using (code)
  join dependencies d on d.id = b.id
  join supplier_actions sa on sa.id = b.id
  left join modules m on m.id = b.id and m.module_id is not distinct from k.module_id
  left join modules parent_module on parent_module.id = b.id and parent_module.module_id =
    case when k.family = 'portal_clientes' then 'customers' when k.family = 'portal_proveedores' then 'suppliers' end
  where b.code = any(p_codes)
), accounts as (
  select id, jsonb_object_agg(code, jsonb_build_object('inherited', inherited, 'available', available)) as permissions
  from decisions group by id
)
select coalesce(jsonb_object_agg(id, permissions), '{}'::jsonb) from accounts;
$function$;
