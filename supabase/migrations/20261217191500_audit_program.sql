-- IQ-AUD-01. Aplicar una sola vez antes de la liberación. Sin cambios en auditorías históricas.
begin;

-- Todos los procesos ya disponibles continúan disponibles. Se mantienen las políticas de processes.
alter table public.processes add column include_in_audit_program boolean not null default true;

-- La administración actual del catálogo exige administrador. Limitar también
-- los cambios directos del nuevo indicador a la organización de la sesión.
create function integraq_private.audit_process_scope() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.organization_id is distinct from old.organization_id or not exists (
    select 1 from public.profiles where id = auth.uid() and organization_id = old.organization_id
      and status = 'active' and user_type = 'administrator' and workspace_mode = 'production'
  ) then raise insufficient_privilege; end if;
  return new;
end $$;
revoke all on function integraq_private.audit_process_scope() from public, anon, authenticated;
create trigger audit_process_scope_guard before update of include_in_audit_program on public.processes
for each row when (new.include_in_audit_program is distinct from old.include_in_audit_program)
execute function integraq_private.audit_process_scope();

-- El calendario anual agrupa todos los tipos. audit_programs exige un código y
-- un tipo concreto. Estos datos comunes no emiten un programa ni un folio.
create table public.audit_program_year_details (
  organization_id uuid not null references public.organizations(id) on delete restrict,
  year integer not null check (year between 2020 and 2200),
  risks jsonb not null default '[]'::jsonb check (
    jsonb_typeof(risks) = 'array' and jsonb_array_length(risks) <= 200
    and octet_length(risks::text) <= 1000000
  ),
  resources text not null default '' check (char_length(resources) <= 20000),
  revision integer not null default 1 check (revision > 0),
  updated_by uuid not null references public.profiles(id) on delete restrict,
  updated_at timestamptz not null default now(),
  primary key (organization_id, year)
);

alter table public.audit_program_year_details enable row level security;
revoke all on public.audit_program_year_details from public, anon, authenticated;
grant select, insert (organization_id, year, risks, resources, revision, updated_by),
  update (risks, resources, revision, updated_by)
  on public.audit_program_year_details to authenticated;

create policy audit_year_org on public.audit_program_year_details as restrictive
  for all to authenticated using (
    organization_id = (select p.organization_id from public.profiles p where p.id = (select auth.uid())
      and p.status = 'active' and p.user_type in ('administrator','internal') and p.workspace_mode = 'production')
  ) with check (
    updated_by = (select auth.uid()) and
    organization_id = (select p.organization_id from public.profiles p where p.id = (select auth.uid())
      and p.status = 'active' and p.user_type in ('administrator','internal') and p.workspace_mode = 'production')
  );
create policy audit_year_read on public.audit_program_year_details for select to authenticated
  using ((select public.has_module_permission('audits','view')) or (select public.has_module_permission('audits','manage')));
create policy audit_year_insert on public.audit_program_year_details for insert to authenticated
  with check (revision = 1 and (select public.has_module_permission('audits','manage')));
create policy audit_year_edit on public.audit_program_year_details for update to authenticated
  using ((select public.has_module_permission('audits','manage')))
  with check ((select public.has_module_permission('audits','manage')));

create function integraq_private.audit_year_revision() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if tg_op = 'UPDATE' and new.revision <> old.revision + 1 then
    raise exception 'AUDIT_YEAR_CHANGED' using errcode='40001';
  end if;
  if exists (
    select 1 from jsonb_array_elements(new.risks) as r(item)
    where jsonb_typeof(item->'risk') is distinct from 'string'
       or jsonb_typeof(item->'action') is distinct from 'string'
       or char_length(item->>'risk') > 10000 or char_length(item->>'action') > 10000
       or item <> jsonb_build_object('risk', item->'risk', 'action', item->'action')
  ) then raise exception 'AUDIT_YEAR_ROW' using errcode='23514'; end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function integraq_private.audit_year_revision() from public, anon, authenticated;
create trigger audit_year_update before insert or update on public.audit_program_year_details
for each row execute function integraq_private.audit_year_revision();

-- Impedir que un cambio concurrente reactive por accidente una opción excluida.
-- El proceso ya vinculado se puede conservar en el mismo borrador.
create function integraq_private.audit_intake_processes() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  previous_ids jsonb := '[]'::jsonb;
  pid text;
  available boolean;
begin
  if tg_op = 'UPDATE' then previous_ids := coalesce(old.payload->'processIds','[]'::jsonb); end if;
  for pid in select distinct value from jsonb_array_elements_text(new.payload->'processIds') order by value loop
    select active and include_in_audit_program into available
      from public.processes where id = pid and organization_id = new.organization_id for share;
    if not found or (not available and not (previous_ids ? pid)) then
      raise exception 'AUDIT_PROCESS_UNAVAILABLE' using errcode='23514';
    end if;
  end loop;
  return new;
end $$;
revoke all on function integraq_private.audit_intake_processes() from public, anon, authenticated;
create trigger audit_intake_process_guard before insert or update of payload on public.iq_module_intake
for each row when (new.module = 'audits' and new.deleted_at is null)
execute function integraq_private.audit_intake_processes();
commit;
