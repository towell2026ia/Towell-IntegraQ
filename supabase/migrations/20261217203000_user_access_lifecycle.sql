-- IQ-UX-05. Account state is independent of profile edits and grant inheritance.
begin;

alter table public.profiles
  add column access_blocked boolean not null default false,
  add column access_revoked_at timestamptz,
  add constraint profile_access_state check (not access_blocked or status='inactive');

-- Retain usuarios.desactivar for retirement. No direct grants or role assignments.
insert into public.permissions(code,module,action,description,risk_level) values
 ('usuarios.bloquear','usuarios','bloquear','Bloquear usuarios','CRITICAL'),
 ('usuarios.desbloquear','usuarios','desbloquear','Desbloquear usuarios','CRITICAL'),
 ('usuarios.reactivar','usuarios','reactivar','Reactivar usuarios','CRITICAL');

-- Keep the existing authority guard and cover both new attributes as well.
CREATE OR REPLACE FUNCTION integraq_private.protect_profile_authority()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
 if current_user in ('anon','authenticated') and (old.id,old.position_id,old.organization_id,old.user_type,old.status,old.workspace_mode,old.external_party_kind,old.external_party_id,old.external_site_id,old.access_blocked,old.access_revoked_at)
   is distinct from (new.id,new.position_id,new.organization_id,new.user_type,new.status,new.workspace_mode,new.external_party_kind,new.external_party_id,new.external_site_id,new.access_blocked,new.access_revoked_at)
 then raise insufficient_privilege using message='USE_AUDITED_ACCOUNT_SERVICE'; end if;
 return new;
end $function$;

-- A status-only update must not delete and re-create grants from the position.
-- In particular, reactivation must not restore a revoked module.
create or replace trigger profiles_sync_access after insert or update of position_id,user_type
on public.profiles for each row execute function public.sync_user_access_from_profile();

-- Access tokens may outlive the Auth session. Once suspended, require a new
-- session issued after the last suspension, even if the account is reactivated.
create function integraq_private.account_session_allowed() returns boolean
language sql stable security definer set search_path='' as $$
 select not exists (
  select 1 from public.profiles p where p.id=auth.uid() and
    (p.status<>'active' or (p.access_revoked_at is not null and not exists (
      select 1 from auth.sessions s where s.user_id=p.id and s.created_at>p.access_revoked_at
       and s.id::text=(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'session_id')
    )))
 );
$$;
revoke all on function integraq_private.account_session_allowed() from public,anon,authenticated;
grant execute on function integraq_private.account_session_allowed() to authenticated;

create function public.iq_check_account_session() returns void
language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is not null and not integraq_private.account_session_allowed() then
   raise sqlstate 'PT401' using message='Sesión no disponible.';
 end if;
end $$;
revoke all on function public.iq_check_account_session() from public;
grant execute on function public.iq_check_account_session() to anon,authenticated,service_role;
-- Do not replace any hook installed between review and deployment.
do $$
begin
 if exists(select from pg_db_role_setting s cross join unnest(s.setconfig) cfg
   where cfg like 'pgrst.db_pre_request=%' and cfg<>'pgrst.db_pre_request=') then
   raise exception 'EXISTING_PRE_REQUEST';
 end if;
end $$;
alter role authenticator set pgrst.db_pre_request = 'public.iq_check_account_session';
notify pgrst, 'reload config';
create policy iq_account_session on storage.objects as restrictive for all to authenticated
 using ((select integraq_private.account_session_allowed()))
 with check ((select integraq_private.account_session_allowed()));

-- Serialize access changes across the two administrative operations.
create function public.iq_check_access_admin(p_org uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists (
    select from public.profiles a where a.organization_id=p_org and a.user_type='administrator'
      and a.workspace_mode='production' and a.status='active'
      and exists(select from auth.users u where u.id=a.id and (u.banned_until is null or u.banned_until<=now()))
      and not exists (select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
        where o.user_id=a.id and not o.allowed and k.status='active' and k.code in
         ('usuarios.ver','usuarios.editar','usuarios.administrar_permisos','usuarios.bloquear',
          'usuarios.desbloquear','usuarios.desactivar','usuarios.reactivar'))
 ) then raise exception 'LAST_ACCESS_ADMIN' using errcode='23514'; end if;
end $$;
revoke all on function public.iq_check_access_admin(uuid) from public,anon,authenticated;
grant execute on function public.iq_check_access_admin(uuid) to service_role;

create function public.iq_change_account_state(p_user uuid,p_revision timestamptz,p_action text,p_reason text)
returns timestamptz language plpgsql security definer set search_path='' as $$
declare
 actor public.profiles;
 target public.profiles;
 prior text;
 following text;
 changed timestamptz;
 suspension constant timestamptz := '9999-12-31 00:00:00+00';
begin
 if p_user is null or p_user=auth.uid() or p_action is null or
    p_action not in ('bloquear','desbloquear','desactivar','reactivar') or
    p_reason is null or p_reason !~ '[^[:space:]]' or length(p_reason)>500 or
    not integraq_private.account_session_allowed() then raise insufficient_privilege; end if;
 perform pg_advisory_xact_lock(hashtextextended('integraq:user-access',0));
 select * into actor from public.profiles where id=auth.uid() and user_type='administrator'
   and status='active' and workspace_mode='production' and organization_id is not null for share;
 if not found or (public.has_permission('usuarios.ver',actor.organization_id)
   and public.has_permission('usuarios.administrar_permisos',actor.organization_id)
   and public.has_permission('usuarios.editar',actor.organization_id)
   and public.has_permission('usuarios.'||p_action,actor.organization_id)) is not true then
   raise insufficient_privilege;
 end if;
 select * into target from public.profiles u where u.id=p_user and u.workspace_mode='production'
  and ((u.user_type in ('administrator','internal') and u.organization_id=actor.organization_id)
    or (u.user_type in ('customer','supplier') and exists(select from public.organizations c
     where c.id=u.external_party_id and c.owning_organization_id=actor.organization_id))) for update;
 if not found then raise insufficient_privilege; end if;
 if target.updated_at is distinct from p_revision then raise serialization_failure; end if;
 prior:=case when target.access_blocked then 'blocked' else target.status::text end;
 following:=case
  when prior='active' and p_action='bloquear' then 'blocked'
  when prior in ('active','blocked') and p_action='desactivar' then 'inactive'
  when prior='blocked' and p_action='desbloquear' then 'active'
  when prior='inactive' and p_action='reactivar' then 'active' end;
 if following is null then raise exception 'INVALID_ACCOUNT_TRANSITION' using errcode='23514'; end if;
 update public.profiles set status=case when following='active' then 'active' else 'inactive' end::public.account_status,
    access_blocked=following='blocked',access_revoked_at=clock_timestamp(),updated_at=clock_timestamp()
 where id=p_user returning updated_at into changed;
 perform public.iq_check_access_admin(actor.organization_id);
 -- Only clear the ban set here. Fail closed on an unrelated active Auth ban.
 update auth.users set banned_until=case when following<>'active' then suspension else null end
   where id=p_user and (banned_until is null or banned_until<=now() or
    (banned_until=suspension and target.access_revoked_at is not null));
 if not found then raise exception 'AUTH_ACCOUNT_UNAVAILABLE' using errcode='23514'; end if;
 delete from auth.sessions where user_id=p_user;
 insert into public.audit_log(actor_id,organization_id,action,resource_type,resource_id,metadata)
 values(actor.id,actor.organization_id,'user.'||p_action,'profile',target.id::text,
   jsonb_build_object('previous',prior,'next',following,'reason',btrim(p_reason),'changed_at',changed));
 return changed;
end $$;
revoke all on function public.iq_change_account_state(uuid,timestamptz,text,text) from public,anon,service_role;
grant execute on function public.iq_change_account_state(uuid,timestamptz,text,text) to authenticated;

CREATE OR REPLACE FUNCTION public.iq_save_account_permissions(p_actor uuid, p_user uuid, p_revision timestamp with time zone, p_profile jsonb, p_processes jsonb, p_modules jsonb, p_actions jsonb, p_specific jsonb, p_create boolean)
 RETURNS timestamp with time zone
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare old_profile public.profiles; desired public.profiles; actor public.profiles; revision timestamptz;
 touched jsonb:=p_profile->'changed_modules';
begin
 perform pg_advisory_xact_lock(hashtextextended('integraq:user-access',0));
 select * into strict actor from public.profiles where id=p_actor and status='active' and user_type in ('administrator','internal') and workspace_mode='production' for share;
 select * into strict old_profile from public.profiles where id=p_user for update;
 if p_actor=p_user then raise insufficient_privilege using message='SELF_PERMISSION_CHANGE'; end if;
 if not p_create and (p_revision is null or old_profile.updated_at is distinct from p_revision) then raise exception using errcode='40001',message='ACCOUNT_CHANGED'; end if;
 desired:=jsonb_populate_record(old_profile,p_profile);
 if actor.organization_id is null or old_profile.workspace_mode<>'production'
    or (not p_create and (desired.status is distinct from old_profile.status
       or (old_profile.user_type in ('administrator','internal') and old_profile.organization_id is distinct from actor.organization_id)))
    or (p_create and (desired.status<>'active' or old_profile.access_revoked_at is not null))
    or (desired.user_type in ('administrator','internal') and desired.organization_id is distinct from actor.organization_id)
    or (not p_create and old_profile.user_type in ('customer','supplier') and not exists (
      select from public.organizations c where c.id=old_profile.external_party_id and c.owning_organization_id=actor.organization_id))
    or (desired.user_type in ('customer','supplier') and not exists (
      select from public.organizations c where c.id=desired.external_party_id and c.owning_organization_id=actor.organization_id))
 then raise insufficient_privilege; end if;
 if p_create or desired.user_type is distinct from old_profile.user_type or desired.position_id is distinct from old_profile.position_id then
   touched:=null;
 end if;
 if actor.user_type<>'administrator' or exists (
       select from public.user_permission_overrides o join public.permissions k on k.id=o.permission_id
       where o.user_id=p_actor and not o.allowed and k.status='active' and k.code in
       ('usuarios.administrar_permisos',case when p_create then 'usuarios.crear' else 'usuarios.editar' end,
        case when desired.status is distinct from old_profile.status and desired.status<>'active' then 'usuarios.desactivar' end)
    ) then raise insufficient_privilege; end if;
 if exists(select 1 from jsonb_each(p_specific) e left join public.permissions p on p.code=e.key and p.status='active' where p.id is null or jsonb_typeof(e.value) not in ('boolean','null')) then raise exception 'PERMISSION_CATALOG_CHANGED'; end if;
 -- Only target position and type when reassigned, preserving inherited grants.
 if (old_profile.position_id,old_profile.user_type,old_profile.status) is distinct from (desired.position_id,desired.user_type,desired.status) then
  update public.profiles set position_id=desired.position_id,user_type=desired.user_type,status=desired.status,full_name=desired.full_name,short_name=desired.short_name,initials=desired.initials,organization_id=desired.organization_id,
 position_name=desired.position_name,department=desired.department,company=desired.company,
 continuous_improvement_role=desired.continuous_improvement_role,external_party_kind=desired.external_party_kind,external_party_id=desired.external_party_id,
 external_party_name=desired.external_party_name,external_site_id=desired.external_site_id,site=desired.site,updated_at=clock_timestamp() where id=p_user returning updated_at into revision;
 else
  update public.profiles set full_name=desired.full_name,short_name=desired.short_name,initials=desired.initials,organization_id=desired.organization_id,
 position_name=desired.position_name,department=desired.department,company=desired.company,
 continuous_improvement_role=desired.continuous_improvement_role,external_party_kind=desired.external_party_kind,external_party_id=desired.external_party_id,
 external_party_name=desired.external_party_name,external_site_id=desired.external_site_id,site=desired.site,updated_at=clock_timestamp() where id=p_user returning updated_at into revision;
 end if;
 if desired.user_type='internal' or old_profile.user_type='internal' then
  if p_processes is not null then
  delete from public.user_process_permissions t where t.user_id=p_user and not exists(select 1 from jsonb_array_elements(p_processes) j where j->>'processId'=t.process_id);
  insert into public.user_process_permissions(user_id,process_id,document_role,source)
  select p_user,j->>'processId',(j->>'role')::public.document_access_role,'direct' from jsonb_array_elements(p_processes) j
  on conflict(user_id,process_id) do update set document_role=excluded.document_role,source='direct',inherited_from_position_id=null
  where user_process_permissions.document_role is distinct from excluded.document_role;
  end if;
  if p_actions is not null and p_modules is not null or desired.user_type is distinct from old_profile.user_type then
  delete from public.user_module_action_permissions t where t.user_id=p_user and (touched is null or touched ? t.module_id) and not exists(select 1 from jsonb_array_elements(p_actions) j where j->>'moduleId'=t.module_id and j->>'action'=t.action::text);
  insert into public.user_module_action_permissions(user_id,module_id,action,source)
  select p_user,j->>'moduleId',(j->>'action')::public.module_permission_action,'direct' from jsonb_array_elements(p_actions) j where touched is null or touched ? (j->>'moduleId') on conflict do nothing;
  delete from public.user_module_permissions t where t.user_id=p_user and (touched is null or touched ? t.module_id) and not exists(select 1 from jsonb_array_elements_text(p_modules) m where m=t.module_id);
  insert into public.user_module_permissions(user_id,module_id,can_view,can_manage,source)
  select p_user,m,true,exists(select 1 from jsonb_array_elements(p_actions) j where j->>'moduleId'=m and j->>'action'='manage'),'direct' from jsonb_array_elements_text(p_modules) m where touched is null or touched ? m
  on conflict(user_id,module_id) do update set can_view=true,can_manage=excluded.can_manage,source='direct',inherited_from_position_id=null
  where not user_module_permissions.can_view or user_module_permissions.can_manage is distinct from excluded.can_manage;
  end if;
 end if;
 delete from public.user_permission_overrides o using public.permissions p,jsonb_each(p_specific) e
 where o.user_id=p_user and o.permission_id=p.id and p.code=e.key and e.value='null'::jsonb;
 insert into public.user_permission_overrides(user_id,permission_id,allowed,granted_by)
 select p_user,p.id,e.value::boolean,p_actor from jsonb_each_text(p_specific) e join public.permissions p on p.code=e.key where e.value is not null
 on conflict(user_id,permission_id) do update set allowed=excluded.allowed,granted_by=p_actor,updated_at=clock_timestamp()
 where user_permission_overrides.allowed is distinct from excluded.allowed;
 if not p_create and old_profile.user_type='administrator' then
  perform public.iq_check_access_admin(actor.organization_id);
 end if;
 insert into public.audit_log(actor_id,organization_id,action,resource_type,resource_id,metadata) values
 (p_actor,actor.organization_id,case when p_create then 'user.created' else 'user.access_updated' end,'profile',p_user::text,
 jsonb_build_object('revision',revision,'actions',p_actions,'modules',p_modules,'processes',p_processes,'specific_permissions',p_specific));
 return revision;
end $function$;
commit;
