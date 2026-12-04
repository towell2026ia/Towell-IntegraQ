create table public.general_information_uploads (
  id uuid primary key,
  batch_id uuid not null references public.document_upload_batches(id),
  ordinal integer not null check(ordinal >= 0),
  actor_id uuid not null references public.profiles(id),
  workspace_id uuid not null references public.organizations(id),
  folder_id uuid not null references public.document_folders(id),
  object_path text not null unique,
  original_name text not null,
  mime_type text not null,
  size_bytes bigint not null check(size_bytes > 0),
  sha256 text not null check(sha256 ~ '^[0-9a-f]{64}$'),
  replaces_id uuid references public.file_objects(id),
  registered boolean not null default false,
  failure text,
  unique(batch_id, ordinal)
);
alter table public.general_information_uploads enable row level security;
revoke all on public.general_information_uploads from public,anon,authenticated;
grant select,insert,update on public.general_information_uploads to service_role;

create function public.finish_general_information_upload(p_id uuid,p_actor uuid,p_workspace uuid,p_meta jsonb,p_failure text)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
 u public.general_information_uploads%rowtype;
 batch public.document_upload_batches%rowtype;
 prior public.file_objects%rowtype;
 obj jsonb;
 duplicate_id uuid;
 successes integer;
 errors jsonb;
begin
 select * into strict u from public.general_information_uploads where id=p_id and actor_id=p_actor and workspace_id=p_workspace for update;
 perform 1 from public.profiles where id=p_actor and organization_id=p_workspace and user_type='administrator' and status='active' for share;
 if not found then raise exception 'El administrador ya no tiene acceso.'; end if;
 perform 1 from public.document_folders where id=u.folder_id and workspace_id=p_workspace and archived_at is null and deleted_at is null for update;
 if not found then raise exception 'La carpeta ya no admite cargas.'; end if;
 select * into strict batch from public.document_upload_batches where id=u.batch_id and workspace_id=p_workspace and created_by=p_actor for update;
 if u.registered then return jsonb_build_object('ok',true); end if;
 if p_failure is null then
   select metadata into obj from storage.objects where bucket_id='integraq-private' and name=u.object_path;
   if (obj->>'size')::bigint is distinct from u.size_bytes then raise exception 'Storage no ha confirmado el tamaño del archivo original.'; end if;
   select id into duplicate_id from public.file_objects
     where folder_id=u.folder_id and workspace_id=p_workspace and is_current and deleted_at is null
       and resource_type='general_information_document' and id is distinct from u.replaces_id
       and (sha256=u.sha256 or (original_name=u.original_name and size_bytes=u.size_bytes)) limit 1;
   if duplicate_id is not null and not coalesce((p_meta->>'allowDuplicate')::boolean,false) then p_failure:='DUPLICATE'; end if;
 end if;
 if p_failure is null then
   if u.replaces_id is not null then
     select * into prior from public.file_objects where id=u.replaces_id and is_current and deleted_at is null
       and folder_id=u.folder_id and workspace_id=p_workspace and resource_type='general_information_document' for update;
     if not found then raise exception 'El documento a reemplazar cambió. Revisa su versión vigente.'; end if;
     update public.file_objects set is_current=false,updated_by=p_actor where id=prior.id;
   end if;
   insert into public.file_objects(id,bucket_id,object_path,original_name,mime_type,size_bytes,sha256,module_id,audience,resource_type,
      resource_id,resource_key,category,uploaded_by,workspace_id,batch_id,version,is_current,replaces_file_id,preview_status,
      folder_id,display_name,reference_type,external_origin,validity_status,valid_from,valid_until,description,observations,updated_by)
   values(u.id,'integraq-private',u.object_path,u.original_name,u.mime_type,u.size_bytes,u.sha256,'documents','internal','general_information_document',
      u.id,u.id::text,'information-general',p_actor,p_workspace,u.batch_id,coalesce(prior.version,0)+1,true,prior.id,
      case when u.mime_type='application/pdf' or u.mime_type like 'image/%' then 'not_required' else 'pending' end,
      u.folder_id,p_meta->>'name',p_meta->>'referenceType',p_meta->>'externalOrigin',p_meta->>'validityStatus',
      nullif(p_meta->>'validFrom','')::date,nullif(p_meta->>'validUntil','')::date,p_meta->>'description',p_meta->>'observations',p_actor);
 end if;
 update public.general_information_uploads set registered=p_failure is null,failure=p_failure where id=u.id;
 select count(*) filter(where registered),coalesce(jsonb_agg(jsonb_build_object('index',ordinal,'error',failure) order by ordinal)
     filter(where failure is not null),'[]') into successes,errors from public.general_information_uploads where batch_id=u.batch_id;
 update public.document_upload_batches set success_count=successes,failure_count=jsonb_array_length(errors),failures=errors,
   status=case when successes+jsonb_array_length(errors)<total_count then 'processing' when successes=total_count then 'completed'
     when successes=0 then 'failed' else 'partial' end,
   completed_at=case when successes+jsonb_array_length(errors)=total_count then now() end where id=batch.id;
 if batch.total_count>1 and successes=batch.total_count then
   insert into public.audit_log(actor_id,action,resource_type,resource_id,metadata) values
   (p_actor,'BULK_UPLOAD','document_upload_batch',batch.id,jsonb_build_object('workspace_id',p_workspace,'batch_code',batch.batch_code,'total',successes,'success',successes,'failed',0));
 end if;
 return jsonb_build_object('ok',p_failure is null,'error',p_failure,'existingDocumentId',duplicate_id);
end $$;
revoke all on function public.finish_general_information_upload(uuid,uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.finish_general_information_upload(uuid,uuid,uuid,jsonb,text) to service_role;

create function public.general_information_upload_size(p_id uuid,p_actor uuid,p_workspace uuid)
returns bigint language sql stable security invoker set search_path='' as $$
  select (o.metadata->>'size')::bigint
  from public.general_information_uploads u join storage.objects o
    on o.bucket_id='integraq-private' and o.name=u.object_path
  where u.id=p_id and u.actor_id=p_actor and u.workspace_id=p_workspace
$$;
revoke all on function public.general_information_upload_size(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.general_information_upload_size(uuid,uuid,uuid) to service_role;
