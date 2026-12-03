-- Skip the more expensive organization/module check on processes outside the
-- actor's assignment. Administrators still pass has_process_access for all.
alter policy iq_document_organization_scope on public.controlled_documents using (
  process_id in (
    select p.id from public.processes p
    where case when public.has_process_access(p.id)
      then public.iq_document_scope_values(p.id,p.organization_id) else false end
  )
  and (organization_id is null or organization_id = (
    select actor.organization_id from public.profiles actor where actor.id = (select auth.uid())
  ))
);

-- The restrictive lifecycle policy already requires membership in the visible
-- parent document set. That set enforces process access, including for admins
-- with individual restrictions. Avoid constructing the same set a second time.
alter policy document_lifecycle_read on public.document_lifecycle using (
  (select public.is_administrator()) or (select public.has_module_permission('documents','view'))
);
