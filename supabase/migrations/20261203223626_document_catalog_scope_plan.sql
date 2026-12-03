-- Compute process permissions once per statement. Keep all write checks verbatim.
alter policy controlled_documents_select_process on public.controlled_documents using (
  (select public.is_administrator()) or (
    deleted_at is null and (select public.has_module_permission('documents','view'))
    and process_id in (select p.id from public.processes p where public.has_process_access(p.id))
  )
);

drop policy iq_document_organization_scope on public.controlled_documents;
create policy iq_document_organization_scope on public.controlled_documents as restrictive for select to authenticated using (
  process_id in (
    select p.id from public.processes p
    where public.iq_document_scope_values(p.id,p.organization_id)
  )
  and (organization_id is null or organization_id = (
    select actor.organization_id from public.profiles actor where actor.id = (select auth.uid())
  ))
);
create policy iq_document_insert_organization_scope on public.controlled_documents as restrictive for insert to authenticated
  with check (public.iq_document_scope_values(process_id,organization_id));
create policy iq_document_update_organization_scope on public.controlled_documents as restrictive for update to authenticated
  using (public.iq_document_scope_values(process_id,organization_id))
  with check (public.iq_document_scope_values(process_id,organization_id));
create policy iq_document_delete_organization_scope on public.controlled_documents as restrictive for delete to authenticated
  using (public.iq_document_scope_values(process_id,organization_id));

-- Parent SELECT already enforces both the organization and the process. Hash the
-- visible parent set once instead of re-evaluating its RLS for every lifecycle row.
alter policy document_lifecycle_read on public.document_lifecycle using (
  (select public.is_administrator()) or document_id in (
    select d.id from public.controlled_documents d where d.process_id in (
      select p.id from public.processes p where public.has_process_access(p.id)
    )
  )
);
alter policy iq_document_lifecycle_organization_scope on public.document_lifecycle using (
  document_id in (select d.id from public.controlled_documents d)
);
