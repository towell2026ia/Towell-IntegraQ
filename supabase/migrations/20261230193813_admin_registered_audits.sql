-- Las correcciones de una auditoría registrada conservan su folio y su autor.
-- La captura de borradores y las iniciativas de mejora siguen en iq_save_intake.
create table public.iq_registered_audit_history (
  intake_id uuid not null references public.iq_module_intake(id),
  revision integer not null,
  changed_by uuid not null references public.profiles(id),
  changed_at timestamptz not null default now(),
  action text not null check (action in ('update', 'retire')),
  previous_payload jsonb not null,
  primary key (intake_id, revision)
);
alter table public.iq_registered_audit_history enable row level security;
revoke all on public.iq_registered_audit_history from public, anon, authenticated, service_role;
grant insert on public.iq_registered_audit_history to service_role;
create index iq_registered_audit_history_actor on public.iq_registered_audit_history(changed_by);

create function public.iq_admin_registered_audit(
  p_org uuid, p_actor uuid, p_id uuid, p_command text, p_revision integer, p_payload jsonb
) returns public.iq_module_intake
language plpgsql security invoker set search_path = '' as $$
declare
  item public.iq_module_intake%rowtype;
begin
  perform 1 from public.profiles
    where id = p_actor and organization_id = p_org and user_type = 'administrator'
      and status = 'active' and not access_blocked and workspace_mode = 'production'
    for share;
  if not found then raise insufficient_privilege; end if;
  if p_command is null or p_command not in ('update', 'retire') then
    raise exception 'INVALID_AUDIT_COMMAND';
  end if;
  select * into item from public.iq_module_intake
    where id = p_id and organization_id = p_org and module = 'audits'
      and code is not null and registered_at is not null and deleted_at is null
    for update;
  if not found or item.revision is distinct from p_revision then
    raise exception 'INTAKE_CHANGED';
  end if;
  if p_command = 'update' and (jsonb_typeof(p_payload) is distinct from 'object'
      or nullif(trim(p_payload->>'title'), '') is null) then
    raise exception 'INVALID_AUDIT';
  end if;
  if p_command = 'update' and p_payload->>'auditType' in ('standard','other_external','recertification')
      and p_payload->>'auditType' is distinct from item.payload->>'auditType' then
    raise exception 'INVALID_AUDIT_TYPE';
  end if;

  insert into public.iq_registered_audit_history(intake_id, revision, changed_by, action, previous_payload)
    values (item.id, item.revision, p_actor, p_command, item.payload);
  update public.iq_module_intake set
    payload = case when p_command = 'update' then p_payload else item.payload end,
    deleted_at = case when p_command = 'retire' then now() end,
    updated_at = now(), revision = item.revision + 1
  where id = item.id returning * into item;
  return item;
end $$;
revoke all on function public.iq_admin_registered_audit(uuid,uuid,uuid,text,integer,jsonb)
  from public, anon, authenticated;
grant execute on function public.iq_admin_registered_audit(uuid,uuid,uuid,text,integer,jsonb)
  to service_role;
