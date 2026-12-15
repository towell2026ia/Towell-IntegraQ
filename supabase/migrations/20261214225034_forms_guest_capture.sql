-- Link generations are immutable except for revocation. No grant is issued by publication.
create table integraq_private.form_links (
  id uuid primary key default gen_random_uuid(),
  form_id uuid not null references public.form_definitions(id),
  organization_id uuid not null references public.organizations(id),
  seed text not null default (gen_random_uuid()::text || gen_random_uuid()::text),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  revoked_at timestamptz, revoked_by uuid references public.profiles(id),
  unique (id,form_id)
);
create unique index form_one_link on integraq_private.form_links(form_id) where revoked_at is null;
create table integraq_private.form_request_limits (
  bucket integer primary key, minute timestamptz not null, hits integer not null
);
alter table integraq_private.form_links enable row level security;
alter table integraq_private.form_request_limits enable row level security;
revoke all on integraq_private.form_links,integraq_private.form_request_limits from public,anon,authenticated;

-- The only exception to the internal author requirement is a versioned guest capture.
alter table public.form_records
  add column studio_link uuid,
  add column studio_proof text,
  add column studio_receipt uuid,
  alter column created_by drop not null,
  add constraint form_record_guest_link foreign key(studio_link,form_id)
    references integraq_private.form_links(id,form_id),
  add constraint form_record_actor check (
    (created_by is not null and studio_link is null and studio_proof is null and studio_receipt is null)
    or (created_by is null and studio_link is not null and studio_version is not null
      and studio_proof is not null and studio_proof ~ '^[0-9a-f]{64}$' and studio_receipt is not null)
  );

-- These objects already have authenticated-only RLS policies. Remove legacy anon
-- privileges (including TRUNCATE, which is not covered by RLS).
revoke all on public.form_definitions,public.form_fields,public.form_records,public.form_dashboard_definitions from anon;
revoke execute on function public.iq_forms_read(uuid,uuid),public.iq_forms_write(text,uuid,jsonb) from anon;

create function integraq_private.form_link(fid uuid, op text, expected uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  f public.form_definitions; l integraq_private.form_links; org uuid; eligible boolean;
begin
  perform pg_advisory_xact_lock(hashtextextended(fid::text,9415));
  select * into f from public.form_definitions where id=fid and studio and status <> 'retired'
    and studio_template is distinct from 'FORM-CA-25';
  if not found or not integraq_private.forms_can(f.process_id,'manage') then
    raise exception 'Administración no autorizada.' using errcode='42501';
  end if;
  select organization_id into strict org from public.processes where id=f.process_id;
  eligible:=f.status='active' and f.version=f.studio_published_version and exists(
    select 1 from public.form_dashboard_definitions where form_id=fid and version=f.version and active);
  select * into l from integraq_private.form_links where form_id=fid and revoked_at is null;
  if op in ('enable','renew','disable') then
    if expected is distinct from l.id or (op='enable') is distinct from (l.id is null) then
      raise exception 'El acceso cambió. Vuelve a consultarlo.' using errcode='PT409';
    end if;
    if op<>'disable' and eligible is not true then
      raise exception 'Se requiere una versión activa.' using errcode='22023';
    end if;
    if l.id is not null then
      update integraq_private.form_links set revoked_at=clock_timestamp(),revoked_by=auth.uid() where id=l.id;
      l:=null;
    end if;
    if op<>'disable' then
      insert into integraq_private.form_links(form_id,organization_id,created_by) values(fid,org,auth.uid()) returning * into l;
    end if;
  elsif op is distinct from 'status' then raise exception 'Operación inválida.' using errcode='22023';
  end if;
  return jsonb_build_object('generation',l.id,'eligible',eligible is true,
    'key',case when l.organization_id=org then encode(sha256(convert_to(l.seed,'UTF8')),'hex') end);
end $$;

create function public.iq_form_link(fid uuid, op text, expected uuid default null)
returns jsonb language sql security invoker set search_path=''
as $$ select integraq_private.form_link(fid,op,expected) $$;
revoke all on function public.iq_form_link(uuid,text,uuid),integraq_private.form_link(uuid,text,uuid) from public,anon;
grant execute on function public.iq_form_link(uuid,text,uuid),integraq_private.form_link(uuid,text,uuid) to authenticated;

-- Extract the installed validation and per-form numbering block without
-- replacing the existing writer's permission, retry, locking or revision logic.
do $change$
declare
  writer text:=pg_get_functiondef('integraq_private.write_form(text,uuid,jsonb)'::regprocedure);
  reader text:=pg_get_functiondef('integraq_private.read_forms(uuid,uuid)'::regprocedure);
  start_pos int:=strpos(writer,'if jsonb_typeof(body->''values'')');
  end_pos int:=strpos(writer,'if r.id is null then');
  checks text;
begin
  if start_pos=0 or end_pos<=start_pos or strpos(writer,'r.id is not null and r.created_by<>actor and not public.is_administrator()')=0 or
     strpos(reader,'where form_id=f.id and studio_version is not null')=0 or strpos(reader,'''createdAt'',coalesce(r.submitted_at,r.created_at)')=0 then
    raise exception 'Contrato de Formularios inesperado.';
  end if;
  checks:=substr(writer,start_pos,end_pos-start_pos);
  if strpos(checks,'max(studio_number)')=0 or strpos(checks,'note:=case')=0 then raise exception 'Numeración no reconocida.'; end if;
  execute $fn$
    create function integraq_private.capture_values(op text, body jsonb, f public.form_definitions, v public.form_dashboard_definitions,
      out number bigint, out note text) language plpgsql set search_path='' as $check$
      declare field jsonb; val jsonb; fid uuid:=f.id;
      begin
  $fn$ || checks || $fn$ end $check$ $fn$;
  execute replace(replace(writer,checks,
    'select c.number,c.note into number,note from integraq_private.capture_values(op,body,f,v) c; '),
    'r.id is not null and r.created_by<>actor and not public.is_administrator()',
    'r.id is not null and (r.studio_link is not null or (r.created_by<>actor and not public.is_administrator()))');
  -- Guest drafts are private even when an administrator opens the catalog.
  execute replace(replace(reader,'where form_id=f.id and studio_version is not null',
    'where form_id=f.id and studio_version is not null and (studio_link is null or (status=''submitted'' and can_read))'),
    '''createdAt'',coalesce(r.submitted_at,r.created_at)',
    '''origin'',case when r.studio_link is not null then ''Captura por enlace'' end,''createdAt'',coalesce(r.submitted_at,r.created_at)');
end $change$;
revoke all on function integraq_private.capture_values(text,jsonb,public.form_definitions,public.form_dashboard_definitions) from public,anon,authenticated;

-- Only the site's server may call this RPC. It supplies hashes, a bounded
-- address bucket, and a version bound to this response by the server.
create function public.iq_form_guest(op text, generation uuid, key_hash text, rid uuid,
  proof_hash text, bucket_id int, body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  fid uuid; f public.form_definitions; v public.form_dashboard_definitions; r public.form_records;
  vid int; seq bigint; label text; operation uuid; result jsonb; total integer;
  denied constant jsonb:='{"error":"access"}'; invalid constant jsonb:='{"error":"invalid"}';
begin
  if bucket_id not between 0 and 65535 or bucket_id is null then return denied; end if;
  insert into integraq_private.form_request_limits as rate(bucket,minute,hits)
    values(bucket_id,date_trunc('minute',clock_timestamp()),1)
    on conflict(bucket) do update set minute=excluded.minute,
      hits=case when rate.minute=excluded.minute then rate.hits+1 else 1 end returning hits into total;
  if total>120 then return '{"error":"limit"}'; end if;
  if op is null or op not in ('open','read','draft','submit') or generation is null or rid is null
     or coalesce(proof_hash,'') !~ '^[0-9a-f]{64}$' or coalesce(key_hash,'') !~ '^[0-9a-f]{64}$'
     or jsonb_typeof(body) is distinct from 'object' or octet_length(body::text)>131072 then return invalid; end if;
  select form_id into fid from integraq_private.form_links where id=generation and revoked_at is null
    and encode(sha256(convert_to(encode(sha256(convert_to(seed,'UTF8')),'hex'),'UTF8')),'hex')=key_hash;
  if not found then return denied; end if;
  -- Lock in the same order as structure changes, authenticated captures and revocation.
  perform pg_advisory_xact_lock(hashtextextended(fid::text,9415));
  select d.* into f from public.form_definitions d
    join public.processes p on p.id=d.process_id and p.active
    join public.organizations o on o.id=p.organization_id and o.active and o.kind='internal'
    join integraq_private.form_links l on l.form_id=d.id and l.organization_id=o.id
    where d.id=fid and d.studio and d.status<>'retired' and d.studio_published_version is not null
      and d.studio_template is distinct from 'FORM-CA-25' and l.id=generation and l.revoked_at is null;
  if not found then return denied; end if;
  if op<>'open' then
    select * into r from public.form_records where id=rid;
    if found and (r.form_id<>fid or r.studio_link is distinct from generation or r.studio_proof is distinct from proof_hash
        or r.status not in ('draft','submitted')) then return denied; end if;
    if op='read' and r.id is null then return '{"missing":true}'; end if;
    if r.status='submitted' then
      if op='read' or (op='submit' and r.studio_receipt::text=body->>'operation' and r.values=body->'values') then
        return jsonb_build_object('id',rid,'number',r.record_number,'operation',r.studio_receipt,'version',r.studio_version);
      end if;
      return '{"error":"registered"}';
    end if;
  end if;
  begin
    vid:=case when op='open' then f.studio_published_version when op='read' then r.studio_version else (body->>'version')::int end;
    if vid is null or (r.id is not null and r.studio_version<>vid) then return invalid; end if;
    select * into v from public.form_dashboard_definitions where form_id=fid and version=vid and active for share;
    if not found then return '{"error":"retired"}'; end if;
    if op in ('read','open') then
      select jsonb_build_object('id',rid,'name',v.studio_title,'code',f.registration_number,'version',vid,
        'fields',jsonb_agg(jsonb_strip_nulls(jsonb_build_object('id',x->>'id','label',x->>'label','type',x->>'type',
          'required',x->'required','unit',x->>'unit','options',case when x->>'type'='select' then x->'options' end)) order by pos),
        'revision',r.updated_at,'operation',r.studio_receipt,'values',coalesce(r.values,'{}'::jsonb)) into result
        from jsonb_array_elements(v.studio_fields) with ordinality a(x,pos);
      return result;
    end if;
    operation:=(body->>'operation')::uuid;
    if operation is null then return invalid; end if;
    if r.id is not null and r.studio_receipt=operation then
      if op='draft' and r.values=body->'values' then return jsonb_build_object('id',rid,'operation',operation); end if;
      return '{"error":"conflict"}';
    end if;
    if (body->>'revision')::timestamptz is distinct from r.updated_at then return '{"error":"conflict"}'; end if;
    if jsonb_typeof(body->'values') is distinct from 'object' or
      exists(select 1 from jsonb_each(body->'values') a where jsonb_typeof(a.value) not in ('string','number')
        or length(a.value#>>'{}')>12000) or
      exists(select 1 from jsonb_array_elements(v.studio_fields) a where
        (op='submit' and (a->>'required')::boolean and coalesce(body->'values'->>(a->>'id'),'') ~ '^[[:space:]]*$')
        or (a->>'type'='date' and length(body->'values'->>(a->>'id'))>0 and
          (body->'values'->>(a->>'id')) !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
        or (a->>'type'='number' and length(body->'values'->>(a->>'id'))>0 and
          jsonb_typeof(body->'values'->(a->>'id'))<>'number')
        or (a->>'type'='select' and length(body->'values'->>(a->>'id'))>0 and
          not (a->'options' ? (body->'values'->>(a->>'id'))))) then return invalid; end if;
    select c.number,c.note into seq,label from integraq_private.capture_values(op,body,f,v) c;
    if r.id is null then
      insert into public.form_records(id,form_id,values,status,created_by,studio_version,studio_number,record_number,submitted_at,
        studio_link,studio_proof,studio_receipt)
      values(rid,fid,body->'values',case when op='submit' then 'submitted' else 'draft' end,null,vid,seq,label,
        case when op='submit' then now() end,generation,proof_hash,operation);
    else
      update public.form_records set values=body->'values',status=case when op='submit' then 'submitted' else 'draft' end,
        studio_number=seq,record_number=label,submitted_at=case when op='submit' then now() end,
        studio_receipt=operation where id=rid and studio_link=generation and status='draft';
      if not found then return denied; end if;
    end if;
    return jsonb_build_object('id',rid,'operation',operation);
  exception when data_exception then return invalid;
  end;
end $$;
revoke all on function public.iq_form_guest(text,uuid,text,uuid,text,int,jsonb) from public,anon,authenticated;
grant execute on function public.iq_form_guest(text,uuid,text,uuid,text,int,jsonb) to service_role;
