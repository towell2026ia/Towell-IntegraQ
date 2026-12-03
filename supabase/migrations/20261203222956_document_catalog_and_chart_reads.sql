-- Hosted Storage checks authenticated object metadata before transferring bytes.
-- Both operations must pass the same document scope check.
create or replace function integraq_private.chart_object_visible(p_bucket text, p_path text)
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
  return registered and authorized and storage.allow_any_operation(array['storage.object.get_authenticated_info','storage.object.get_authenticated']);
end
$$;

-- One RLS-filtered snapshot includes the state of legacy registrations without
-- a lifecycle row. A scalar array is independent of PostgREST's row page limit.
create function public.iq_document_catalog_index(p_process_ids text[])
returns jsonb language sql stable security invoker set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', d.id, 'process_id', d.process_id, 'document_type_id', d.document_type_id,
    'code', d.code, 'title', d.title, 'description', d.description,
    'obsolete', coalesce(l.lifecycle_status = 'obsolete', false),
    'deleted', d.deleted_at is not null or coalesce(l.is_deleted, false)
      or coalesce(l.lifecycle_status = 'deleted', false)
  ) order by d.id), '[]'::jsonb)
  from public.controlled_documents d
  left join public.document_lifecycle l on l.document_id = d.id
  where d.process_id = any(p_process_ids)
$$;
revoke all on function public.iq_document_catalog_index(text[]) from public, anon;
grant execute on function public.iq_document_catalog_index(text[]) to authenticated;
