-- Extend only the private supplier assessment source policy, keeping its existing limit and formats.
update public.file_upload_policies
set allowed_mime_types = array_append(allowed_mime_types, 'application/pdf'),
    updated_at = now()
where resource_type = 'supplier_assessment_source'
  and not ('application/pdf' = any(allowed_mime_types));
