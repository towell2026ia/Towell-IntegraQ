begin;

-- Only function definitions are retained. Refuse to overwrite a subsequently changed function on rollback.
create table integraq_private.seg01_r2_definitions (
  signature regprocedure primary key,
  previous_definition text not null,
  installed_hash text
);
revoke all on integraq_private.seg01_r2_definitions from public, anon, authenticated, service_role;

insert into integraq_private.seg01_r2_definitions (signature, previous_definition)
select signature, pg_get_functiondef(signature)
from unnest(array[
  'public.has_permission(text,uuid,uuid,text,uuid,boolean,uuid)',
  'public.iq_rncp_import_history(jsonb,text)',
  'public.iq_rncp_register_original(jsonb,uuid)',
  'public.iq_rncp_reconcile_original(uuid,uuid)',
  'public.iq_supplier_portal_staff(uuid,text)',
  'public.iq_supplier_portal_access(uuid,uuid,text)',
  'public.set_supplier_rncp_deleted(uuid,boolean,text)',
  'public.iq_supplier_audit_inspector(uuid)',
  'public.iq_rncp_save_workspace(text,jsonb,integer)',
  'public.iq_rncp_faculty(uuid,text)',
  'public.iq_rncp_followup_command(uuid,text,jsonb)',
  'public.iq_quality_session_permissions()',
  'public.iq_customer_invitation_command(uuid,text,uuid,text,text)',
  'public.iq_save_account_permissions(uuid,uuid,timestamp with time zone,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)'
]::regprocedure[]) as definitions(signature);

-- Keep all existing resource scope predicates and the additional controls on mail and AI.
do $migration$
declare change record; definition text;
begin
 for change in select * from (values
  ('public.has_permission(text,uuid,uuid,text,uuid,boolean,uuid)',
   'select public.is_administrator() or (',
   'select case when public.is_administrator() then (split_part(requested_permission,''.'',1) not in
      (''rncp'',''clientes'',''proveedores'',''usuarios'',''portal_clientes'',''portal_proveedores'',''organigrama'',''evidencias'',''revision_direccion'')
      or exists(select from public.permissions k where k.code=requested_permission and k.status=''active'')) and not exists (
      select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
      where o.user_id=auth.uid() and k.code=requested_permission and k.status=''active'' and not o.allowed
    ) else ('),
  ('public.iq_rncp_save_workspace(text,jsonb,integer)',
   'if p_area=''rncpFollowupSettings'' and not public.is_administrator() and coalesce((p_payload->>''semanticAiApproved'')::boolean,false) then raise insufficient_privilege; end if;', ''),
  ('public.iq_rncp_save_workspace(text,jsonb,integer)',
   'previous_payload:=row.payload;',
   'previous_payload:=row.payload;
    if p_area=''rncpFollowupSettings'' and not public.is_administrator() and
      coalesce((p_payload->>''semanticAiApproved'')::boolean,false) <> coalesce((previous_payload->>''semanticAiApproved'')::boolean,false)
    then raise insufficient_privilege; end if;'),
  ('public.iq_rncp_import_history(jsonb,text)',
   'if p_sha256<>',
   'if not (public.iq_rncp_faculty(org,''consultar_historicos'') and public.iq_rncp_faculty(org,''crear_rncp'')) then raise insufficient_privilege; end if;
    if p_sha256<>'),
  ('public.iq_rncp_register_original(jsonb,uuid)',
   'if p_file->>''sha256''',
   'if not (public.iq_rncp_faculty(org,''consultar_historicos'') and public.iq_rncp_faculty(org,''consultar_expedientes'') and public.iq_rncp_faculty(org,''consultar_documentos'') and public.iq_rncp_faculty(org,''editar_rncp'')) then raise insufficient_privilege; end if;
    if p_file->>''sha256'''),
  ('public.iq_rncp_reconcile_original(uuid,uuid)',
   'select * into r from public.supplier_rncp_reports',
   'if not (public.iq_rncp_faculty(org,''consultar_historicos'') and public.iq_rncp_faculty(org,''consultar_expedientes'') and public.iq_rncp_faculty(org,''consultar_documentos'') and public.iq_rncp_faculty(org,''editar_rncp'')) then raise insufficient_privilege; end if;
    select * into r from public.supplier_rncp_reports'),
  ('public.iq_supplier_portal_staff(uuid,text)',
   'if org is null or', 'if org is null or not public.has_module_permission(''suppliers'',''view'') or exists(
      select from public.user_permission_overrides d join public.permissions k on k.id=d.permission_id where d.user_id=auth.uid()
       and not d.allowed and k.status=''active'' and k.code in (''proveedores.ver'',''proveedores.acceder'')) or'),
  ('public.iq_supplier_portal_access(uuid,uuid,text)',
   'elsif p_action in (''revoke'',''reactivate'') then', 'elsif p_action in (''revoke'',''reactivate'') then
    if not public.has_permission(case when p_action=''revoke'' then ''usuarios.desactivar'' else ''usuarios.editar'' end,org)
     then raise insufficient_privilege; end if;'),
  ('public.set_supplier_rncp_deleted(uuid,boolean,text)',
   'if not public.is_administrator() then',
   'if not public.is_administrator() or not public.iq_supplier_read(''editar_rncp'') then'),
  ('public.iq_rncp_followup_command(uuid,text,jsonb)',
   'elsif p_command=''reconcile'' then',
   'elsif p_command=''reconcile'' then
    if not public.iq_supplier_read(''editar_rncp'') then raise insufficient_privilege; end if;'),
  ('public.iq_supplier_audit_inspector(uuid)',
   'and public.has_module_permission(''suppliers'',''view'')',
   'and not exists(select from public.user_permission_overrides d join public.permissions k on k.id=d.permission_id
     where d.user_id=auth.uid() and not d.allowed and k.status=''active'' and k.code in (''proveedores.editar'',''proveedores.ver'',''proveedores.acceder''))
    and public.has_module_permission(''suppliers'',''view'')'),
  ('public.iq_rncp_followup_command(uuid,text,jsonb)',
   '(public.is_administrator() or public.iq_rncp_faculty(org,''enviar_rncp''))',
   'public.iq_rncp_faculty(org,''enviar_rncp'')'),
  ('public.iq_customer_invitation_command(uuid,text,uuid,text,text)',
   ' and actor.user_type<>''administrator''', ''),
  ('public.iq_save_account_permissions(uuid,uuid,timestamp with time zone,jsonb,jsonb,jsonb,jsonb,jsonb,boolean)',
   'if actor.user_type<>''administrator'' then',
   'if actor.user_type<>''administrator'' or exists (
       select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
       where o.user_id=p_actor and not o.allowed and k.status=''active'' and k.code in
       (''usuarios.administrar_permisos'',case when p_create then ''usuarios.crear'' else ''usuarios.editar'' end,
        case when desired.status is distinct from old_profile.status and desired.status<>''active'' then ''usuarios.desactivar'' end)
    ) then')
 ) changes(signature, needle, replacement)
 loop
  definition:=pg_get_functiondef(change.signature::regprocedure);
  if (length(definition)-length(replace(definition,change.needle,''))) <> length(change.needle) then
   raise exception 'Unexpected predecessor for %',change.signature;
  end if;
  definition:=replace(definition,change.needle,change.replacement);
  if change.signature like 'public.has_permission(%' then
   definition:=regexp_replace(definition,'\)\s*;\s*\$function\$',') end; '||'$function$');
  end if;
  execute definition;
 end loop;
end $migration$;

-- Compute grant inheritance separately from the individual's decision. Additional workflow
-- requirements (module membership, verified sender, organization, resource and state) still apply.
create function integraq_private.module_action_for(p_user uuid, p_module text, p_action public.module_permission_action)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles p where p.id=p_user and p.status='active' and (
    p.user_type='administrator'
    or exists(select from public.user_module_permissions m where m.user_id=p.id and m.module_id=p_module
        and ((p_action='view' and m.can_view) or (p_action='manage' and m.can_manage)))
    or exists(select from public.user_module_action_permissions a where a.user_id=p.id and a.module_id=p_module and a.action=p_action)));
$$;
revoke all on function integraq_private.module_action_for(uuid,text,public.module_permission_action) from public,anon,authenticated,service_role;

create function integraq_private.role_grant_for(p_user uuid,p_code text)
returns boolean language sql stable security definer set search_path='' as $$
 select exists(select from public.profiles u join public.user_roles a on a.user_id=u.id
   join public.roles r on r.id=a.role_id and r.status='active'
   join public.role_permissions g on g.role_id=r.id and g.allowed
   join public.permissions k on k.id=g.permission_id and k.status='active' and k.code=p_code
   where u.id=p_user and a.status='active' and a.starts_at<=now() and (a.ends_at is null or a.ends_at>=now())
     and (r.scope_type='global' or (r.scope_type='organization' and a.organization_id=u.organization_id)));
$$;
revoke all on function integraq_private.role_grant_for(uuid,text) from public,anon,authenticated,service_role;

create function integraq_private.permission_basis(p_user uuid, p_code text)
returns table(inherited boolean, individual boolean)
language sql stable security definer set search_path='' as $$
 select
  case when k.code='proveedores.regularizar_titularidad' then u.user_type='administrator'
       when k.code in ('rncp.crear_rncp','rncp.editar_rncp') then
         u.user_type='administrator' or exists(select from public.user_module_action_permissions a
           where a.user_id=u.id and a.module_id='suppliers' and a.action::text=case k.code when 'rncp.crear_rncp' then 'create' else 'update' end)
       when k.code in ('revision_direccion.reabrir_acuerdos','revision_direccion.reabrir_acciones') then
         u.user_type='administrator' or integraq_private.role_grant_for(u.id,k.code)
         or exists(select from public.positions t where t.id=u.position_id and t.id='PU-02'
            and t.organization_id=u.organization_id and t.active and (
            integraq_private.module_action_for(u.id,'management-review','approve') or
            coalesce((select o.allowed from public.user_permission_overrides o join public.permissions k0 on k0.id=o.permission_id
              where o.user_id=u.id and k0.code='management_review.approve' and k0.status='active'),
              integraq_private.role_grant_for(u.id,'management_review.approve'))))
       else
         (u.user_type='administrator' and (k.code not like 'rncp.%'
             or k.code in ('rncp.consultar_rncp','rncp.consultar_expedientes','rncp.consultar_dashboards','rncp.consultar_historicos',
               'rncp.consultar_evidencias','rncp.consultar_documentos','rncp.descargar_documentos','rncp.exportar','rncp.reabrir_rncp','rncp.configurar_modulo')))
         or integraq_private.role_grant_for(u.id,k.code)
  end, o.allowed
 from public.profiles u join public.organizations org on org.id=u.organization_id and org.active and org.kind='internal'
 cross join public.permissions k left join public.user_permission_overrides o on o.user_id=p_user and o.permission_id=k.id
 where u.id=p_user and u.status='active' and u.workspace_mode='production' and u.user_type in ('internal','administrator')
   and k.code=p_code and k.status='active';
$$;
revoke all on function integraq_private.permission_basis(uuid,text) from public, anon, authenticated, service_role;

-- Availability is evaluated in the subject's organization. Foreign resources still require their own scope guard.
create function integraq_private.permission_available(p_user uuid, p_code text)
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
revoke all on function integraq_private.permission_available(uuid,text) from public,anon,authenticated,service_role;

create or replace function public.iq_rncp_faculty(p_organization_id uuid,p_action text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(
   select from public.profiles u cross join lateral integraq_private.permission_basis(u.id,'rncp.'||p_action) b
   where u.id=auth.uid() and u.organization_id=p_organization_id
     and coalesce(b.individual,b.inherited,false)
     and integraq_private.permission_available(u.id,'rncp.'||p_action)
 );
$$;

-- Administrative projection, restricted to the server. Never accept a subject ID in an authorization check for the caller.
create function public.iq_account_permission_inheritance(p_users uuid[], p_codes text[]) returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(user_id,decisions),'{}'::jsonb) from (
  select u.id as user_id,jsonb_object_agg(k.code,jsonb_build_object('inherited',b.inherited,'available',integraq_private.permission_available(u.id,k.code))) as decisions
  from public.profiles u cross join public.permissions k cross join lateral integraq_private.permission_basis(u.id,k.code) b
  where u.id=any(p_users) and k.code=any(p_codes) group by u.id
 ) groups;
$$;
revoke all on function public.iq_account_permission_inheritance(uuid[],text[]) from public,anon,authenticated;
grant execute on function public.iq_account_permission_inheritance(uuid[],text[]) to service_role;

create or replace function public.iq_quality_session_permissions() returns jsonb
language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_object_agg(k.code,integraq_private.permission_available(p.id,k.code)
       and coalesce(b.individual,b.inherited,false)),'{}'::jsonb)
 from public.profiles p join public.organizations o on o.id=p.organization_id and o.active and o.kind='internal'
 cross join public.permissions k cross join lateral integraq_private.permission_basis(p.id,k.code) b where p.id=auth.uid() and p.status='active' and p.workspace_mode='production'
   and p.user_type in ('internal','administrator') and k.status='active'
   and split_part(k.code,'.',1) in ('rncp','proveedores','clientes','portal_proveedores','portal_clientes','usuarios','organigrama','evidencias','revision_direccion');
$$;
do $dispatch$
declare definition text:=pg_get_functiondef('public.has_permission(text,uuid,uuid,text,uuid,boolean,uuid)'::regprocedure);
begin
 execute replace(definition,'select case when public.is_administrator() then',
  'select case when requested_organization_id is not null and split_part(requested_permission,''.'',1) in
      (''rncp'',''proveedores'',''clientes'',''portal_proveedores'',''portal_clientes'',''usuarios'',''organigrama'',''evidencias'',''revision_direccion'')
      and not exists(select from public.profiles p where p.id=auth.uid() and p.status=''active'' and
       (p.organization_id=requested_organization_id or (p.user_type in (''supplier'',''customer'') and p.external_party_id=requested_organization_id)))
     then false when split_part(requested_permission,''.'',1)=''rncp'' then public.iq_rncp_faculty(
      coalesce(requested_organization_id,(select p.organization_id from public.profiles p where p.id=auth.uid())),substr(requested_permission,6))
    when requested_area_id is null and requested_process_id is null and record_owner_id is null and not coalesce(is_assigned,false)
      and requested_company_id is null and exists(select from public.profiles p where p.id=auth.uid() and p.user_type in (''internal'',''administrator''))
      and (split_part(requested_permission,''.'',1) in (''proveedores'',''clientes'',''portal_clientes'',''portal_proveedores'',''usuarios'',''revision_direccion'')
       or requested_permission in (''evidencias.ver'',''organigrama.ver''))
      then exists(select from integraq_private.permission_basis(auth.uid(),requested_permission) b where coalesce(b.individual,b.inherited,false)
        and integraq_private.permission_available(auth.uid(),requested_permission))
    when public.is_administrator() then');
end $dispatch$;
-- Resource lists may have more than one permissive SELECT policy. Restrictive
-- policies make a recorded exception effective even for a global administrator.
create function integraq_private.individual_denial(p_code text) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
   where o.user_id=auth.uid() and not o.allowed and k.status='active' and k.code=p_code);
$$;
revoke all on function integraq_private.individual_denial(text) from public,anon;
grant execute on function integraq_private.individual_denial(text) to authenticated;
create policy seg01_r2_profile_directory on public.profiles as restrictive for select to authenticated
 using(id=(select auth.uid()) or not (select integraq_private.individual_denial('usuarios.ver')));
create policy seg01_r2_chart_directory on public.positions as restrictive for select to authenticated
 using(not (select integraq_private.individual_denial('organigrama.ver')));
create function integraq_private.directory_visible(p_kind text) returns boolean
language sql stable security definer set search_path='' as $$
 select case when not public.is_internal_user() then true
  when p_kind='supplier' then not (integraq_private.individual_denial('proveedores.acceder') or integraq_private.individual_denial('proveedores.ver'))
  when p_kind='customer' then not (integraq_private.individual_denial('clientes.acceder') or integraq_private.individual_denial('clientes.ver'))
  else true end;
$$;
revoke all on function integraq_private.directory_visible(text) from public,anon;
grant execute on function integraq_private.directory_visible(text) to authenticated;
create policy seg01_r2_directory on public.organizations as restrictive for select to authenticated
 using(integraq_private.directory_visible(kind::text));
create policy seg01_r2_sites on public.external_company_sites as restrictive for select to authenticated
 using(exists(select from public.organizations c where c.id=company_id));
-- General organization policies include administrator access. Keep individual write restrictions at the table boundary.
create function integraq_private.protect_directory_write() returns trigger
language plpgsql security invoker set search_path='' as $$
declare family text; before_kind text; after_kind text; old_active boolean; new_active boolean; code text;
begin
 if current_user in ('anon','authenticated') then
  if tg_op<>'INSERT' then
   old_active:=old.active;
   if tg_table_name='organizations' then before_kind:=old.kind::text;
   else select kind::text into before_kind from public.organizations where id=old.company_id;
    if before_kind is null then raise insufficient_privilege; end if;
   end if;
  end if;
  if tg_op<>'DELETE' then
   new_active:=new.active;
   if tg_table_name='organizations' then after_kind:=new.kind::text;
   else select kind::text into after_kind from public.organizations where id=new.company_id;
    if after_kind is null then raise insufficient_privilege; end if;
   end if;
  end if;
  foreach family in array array[before_kind,after_kind] loop
   if family in ('supplier','customer') then
    code:=(case when family='supplier' then 'proveedores.' else 'clientes.' end) ||
      case when tg_op='INSERT' then 'crear' when tg_op='DELETE' or old_active is distinct from new_active then 'administrar' else 'editar' end;
    if not integraq_private.directory_visible(family) or integraq_private.individual_denial(code) then raise insufficient_privilege; end if;
   end if;
  end loop;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
revoke all on function integraq_private.protect_directory_write() from public,anon,authenticated;
create trigger seg01_r2_directory_write before insert or update or delete on public.organizations for each row execute function integraq_private.protect_directory_write();
create trigger seg01_r2_site_write before insert or update or delete on public.external_company_sites for each row execute function integraq_private.protect_directory_write();
-- Global definitions affect the caller's own inherited privileges. The current account
-- editor changes assignments exclusively through its audited, service-only transaction.
do $catalog$
declare relation text;
begin
 foreach relation in array array['roles','role_permissions','permissions'] loop
  execute format('create policy seg01_r2_definition_insert on public.%I as restrictive for insert to authenticated with check(false)',relation);
  execute format('create policy seg01_r2_definition_update on public.%I as restrictive for update to authenticated using(false) with check(false)',relation);
  execute format('create policy seg01_r2_definition_delete on public.%I as restrictive for delete to authenticated using(false)',relation);
 end loop;
end $catalog$;

create function integraq_private.protect_profile_authority() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('anon','authenticated') and (old.id,old.position_id,old.organization_id,old.user_type,old.status,old.workspace_mode,old.external_party_kind,old.external_party_id,old.external_site_id)
   is distinct from (new.id,new.position_id,new.organization_id,new.user_type,new.status,new.workspace_mode,new.external_party_kind,new.external_party_id,new.external_site_id)
 then raise insufficient_privilege using message='USE_AUDITED_ACCOUNT_SERVICE'; end if;
 return new;
end $$;
revoke all on function integraq_private.protect_profile_authority() from public,anon,authenticated;
create trigger seg01_r2_profile_authority before update on public.profiles for each row execute function integraq_private.protect_profile_authority();
update integraq_private.seg01_r2_definitions set installed_hash=md5(pg_get_functiondef(signature));
commit;
