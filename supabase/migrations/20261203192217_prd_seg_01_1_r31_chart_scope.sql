begin;

-- The directory permission and the documented process assignment are independent.
-- A denied administrator may still read a process chart via an actual document assignment.
create function integraq_private.document_chart_scope(p_process text, p_workspace uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select public.iq_document_scope_values(p_process, p_workspace)
    and (not public.is_administrator()
      or not integraq_private.individual_denial('organigrama.ver')
      or exists (select 1 from public.user_process_permissions a
        where a.user_id = auth.uid() and a.process_id = p_process
        and a.document_role is not null))
$$;

-- The full directory includes the reporting hierarchy. Editors of a process document
-- can obtain the fields needed to select a position without reading this directory.
create policy seg01_r31_position_directory on public.positions as restrictive for select to authenticated
  using (organization_id in (select a.organization_id from public.profiles a where a.id = (select auth.uid()))
    and public.has_permission('organigrama.ver',organization_id));
create policy seg01_r31_position_links on public.position_process_permissions as restrictive for select to authenticated
  using (exists (select 1 from public.positions p where p.id = position_id));

create function public.iq_chart_editor_positions(p_process text)
returns table(id text, name text, level integer, branch text)
language sql stable security definer set search_path = '' as $$
  select p.id::text,p.name::text,p.level::integer,p.branch::text
  from public.positions p
  join public.profiles actor on actor.id=auth.uid() and actor.organization_id=p.organization_id
  where integraq_private.document_chart_scope(p_process,p.organization_id)
    and public.has_module_permission('documents','update')
    and public.has_process_document_role(p_process,'modifier')
  order by p.id
$$;
revoke all on function public.iq_chart_editor_positions(text) from public,anon;
grant execute on function public.iq_chart_editor_positions(text) to authenticated;

create policy seg01_r31_chart_metadata on public.file_objects as restrictive for all to authenticated
using (
  case when resource_type = 'process_organization_chart' or split_part(object_path,'/',2) = 'organization'
  then resource_type = 'process_organization_chart' and bucket_id = 'integraq-private'
    and resource_key = process_id and split_part(object_path,'/',2) = 'organization'
    and split_part(object_path,'/',3) = process_id
    and integraq_private.document_chart_scope(process_id,workspace_id)
  else true end
)
with check (
  case when resource_type = 'process_organization_chart' or split_part(object_path,'/',2) = 'organization'
  then resource_type = 'process_organization_chart' and bucket_id = 'integraq-private'
    and resource_key = process_id and split_part(object_path,'/',2) = 'organization'
    and split_part(object_path,'/',3) = process_id
    and integraq_private.document_chart_scope(process_id,workspace_id)
  else true end
);

create index seg01_r31_chart_original on public.file_objects(bucket_id,object_path)
  where resource_type = 'process_organization_chart';
create index seg01_r31_chart_preview on public.file_objects(bucket_id,preview_path)
  where resource_type = 'process_organization_chart' and preview_path is not null;

-- Storage reads must consult the current session for every transfer. Signing and listing
-- never qualify as authenticated downloads, including bulk signing and image rendering.
create function integraq_private.chart_object_visible(p_bucket text, p_path text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  registered boolean;
  authorized boolean;
begin
  if p_bucket <> 'integraq-private' then return true; end if;
  select count(*) > 0, bool_and(coalesce(f.deleted_at is null and f.resource_key = f.process_id
      and split_part(f.object_path,'/',2) = 'organization'
      and split_part(f.object_path,'/',3) = f.process_id
      and integraq_private.document_chart_scope(f.process_id,f.workspace_id),false))
    into registered, authorized
    from public.file_objects f where f.resource_type = 'process_organization_chart'
      and f.bucket_id = p_bucket and (f.object_path = p_path or f.preview_path = p_path);
  if not registered and split_part(p_path,'/',2) <> 'organization' then return true; end if;
  if storage.allow_any_operation(array['storage.object.delete','storage.object.delete_many']) then
    return split_part(p_path,'/',1) = auth.uid()::text
      and integraq_private.document_chart_scope(split_part(p_path,'/',3),null)
      and (not registered or authorized);
  end if;
  return registered and authorized and storage.allow_only_operation('storage.object.get_authenticated');
end
$$;

revoke all on function integraq_private.document_chart_scope(text,uuid),
  integraq_private.chart_object_visible(text,text) from public,anon;
grant execute on function integraq_private.document_chart_scope(text,uuid),
  integraq_private.chart_object_visible(text,text) to authenticated;
create policy seg01_r31_chart_bytes on storage.objects as restrictive for select to authenticated
  using (integraq_private.chart_object_visible(bucket_id,name));

commit;
