-- Synthetic data in the isolated SEG CI transaction; exercise the actual
-- draft, reservation, attestation, stage, commit and manifest functions.
alter table supplier_rncp_initial_photo_sets add column organization_id uuid,
  add column file_ids uuid[], add column revision integer, add column updated_by uuid,
  add column updated_at timestamptz default now();
alter table supplier_rncp_reports alter column source_kind set default 'native',
  alter column organization_id set default '00000000-0000-4000-8000-000000000001';
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select current_setting('request.jwt.claims',true)::jsonb
$$;

set local request.jwt.claim.sub='10000000-0000-4000-8000-000000000007';
set local role authenticated;
select test_assert(not is_administrator(), 'photo fixture uses a non-administrator');
create temp table photo_input as select gen_random_uuid() as request_key,
  jsonb_build_object('supplierId','20000000-0000-4000-8000-000000000001','classification','Hilo',
    'reportDate',current_date,'responseDueDate',current_date+7,'description','Synthetic defect',
    'materialOrService','Synthetic yarn','findingType','Other','responsibleName','QA',
    'portalVisible',false) as payload;
create temp table photo_draft as select r.id from photo_input i
  cross join lateral iq_rncp_initial_photo_draft(i.request_key,i.payload) r;
select test_assert(current_setting('response.status',true)='201','new draft can continue in the same editor');
select set_config('response.status','',true);
select test_assert((iq_rncp_initial_photo_draft(i.request_key,i.payload)).id=d.id
  and coalesce(current_setting('response.status',true),'')='', 'retry recovers same draft')
  from photo_input i cross join photo_draft d;
create temp table photo_batch as
  with hashes as (
    select n, d.id as report, iq_rncp_actor_org(false) as org,
      encode(sha256(convert_to('synthetic-'||n,'UTF8')),'hex') as sha
    from generate_series(1,6) n cross join photo_draft d
  ), identities as (
    select *, encode(sha256(convert_to(org||':'||report||':'||sha,'UTF8')),'hex') as h from hashes
  )
  select n,report,jsonb_build_object('id',(substr(h,1,8)||'-'||substr(h,9,4)||'-5'||substr(h,14,3)||
    '-a'||substr(h,18,3)||'-'||substr(h,21,12))::uuid,'name','photo-'||n||'.png','mime','image/png',
    'size',128,'width',8,'height',6,'sha256',sha,'path','rncp-initial/'||org||'/'||report||'/'||sha||'.png') as file
  from identities;
select iq_rncp_initial_photo_reserve(report,file) from photo_batch;
select test_denied('select iq_rncp_initial_photo_stage(report,file) from photo_batch limit 1',
  'PHOTO_BACKEND_VERIFICATION_REQUIRED','reservation alone cannot stage a photo');
reset role;
insert into storage.objects(bucket_id,name,metadata)
  select 'integraq-private',file->>'path','{"size":128,"mimetype":"image/png"}'::jsonb from photo_batch;
grant select on photo_batch to service_role;
set local role service_role;
set local request.jwt.claims='{"role":"service_role"}';
select iq_rncp_initial_photo_attest((file->>'id')::uuid,file) from photo_batch;
reset role;
set local request.jwt.claims='{"role":"authenticated"}';
set local role authenticated;
select test_assert(iq_rncp_initial_photo_stage(report,file)=(file->>'id')::uuid,'stage verified photo') from photo_batch;
select test_assert(iq_rncp_initial_photo_stage(report,file)=(file->>'id')::uuid,'retry same identity') from photo_batch;
select test_assert(jsonb_array_length(iq_rncp_initial_photo_commit(report,array[(file->>'id')::uuid],0,'Single photo')->'files')=1,
  'commit one photo') from photo_batch where n=1;
select iq_rncp_initial_photo_commit(report,array_agg((file->>'id')::uuid order by n desc),1,'Six photos in chosen order')
  from photo_batch group by report;
select test_assert((save_supplier_rncp(d.id,'submit',i.payload,null)).status='submitted','register the populated draft')
  from photo_input i cross join photo_draft d;
select test_assert((select jsonb_agg(f->>'id' order by pos) from
  jsonb_array_elements(iq_rncp_initial_photo_manifest(report)->'files') with ordinality x(f,pos))
  = jsonb_agg(file->>'id' order by n desc),'registered dossier returns six ordered photos') from photo_batch group by report;
reset role;
select test_assert((select count(*) from file_objects where resource_id=d.id and resource_type='supplier_rncp_initial_photo')=6,
  'one file per selection after retry') from photo_draft d;
