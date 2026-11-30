-- No data is changed on installation. The existing workspace is the sole source of truth.
create function public.iq_metrology_save_asset(
  p_actor uuid, p_before jsonb, p_asset jsonb, p_report jsonb default null
) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  rec public.form_records%rowtype;
  current_asset jsonb;
  existing_report jsonb;
  pos integer;
  saved_asset jsonb := p_asset;
  equipment_id text := p_asset->>'id';
  editable text[] := array['code','name','location','owner','activity','isReferenceStandard',
    'frequencyMonths','frequencyDays','lastCompletedAt','nextDueDate','schedulePending','standard',
    'measurementCategory','model','serialNumber','measurementRange','resolution','observations',
    'referenceStandardId','referenceStandardIds','externalProvider'];
begin
  if nullif(equipment_id,'') is null or nullif(btrim(p_asset->>'code'),'') is null
      or (p_before is not null and p_before->>'id' is distinct from equipment_id)
      or p_actor is null then
    raise exception 'MET_INVALID';
  end if;
  select * into strict rec from public.form_records where record_number='METROLOGY-WORKSPACE' for update;
  if jsonb_typeof(rec.values->'assets') is distinct from 'array'
     or jsonb_typeof(rec.values->'reports') is distinct from 'array' then
    raise exception 'MET_UNAVAILABLE';
  end if;
  select a.value, (a.n-1)::integer into current_asset,pos
    from jsonb_array_elements(rec.values->'assets') with ordinality a(value,n)
    where a.value->>'id'=equipment_id;
  if p_report is not null then
    if p_before is null or p_report->>'assetId' is distinct from equipment_id
        or p_report->>'assetCode' is distinct from p_before->>'code'
        or nullif(p_report->>'id','') is null or p_report->>'performedByUserId' is distinct from p_actor::text then
      raise exception 'MET_INVALID';
    end if;
    select r into existing_report from jsonb_array_elements(rec.values->'reports') r where r->>'id'=p_report->>'id';
    if existing_report = p_report then
      return jsonb_build_object('workspace', rec.values, 'updatedAt', rec.updated_at);
    elsif existing_report is not null then
      raise exception 'MET_CONFLICT';
    end if;
    editable := array['lastCompletedAt','nextDueDate','schedulePending','calibrationReport','evidenceCount'];
  end if;
  if p_before is null then
    if current_asset is not null and current_asset - 'publicToken' = p_asset then
      return jsonb_build_object('workspace', rec.values, 'updatedAt', rec.updated_at);
    end if;
    if current_asset is not null then raise exception 'MET_CONFLICT'; end if;
    saved_asset := p_asset || jsonb_build_object('publicToken',replace(gen_random_uuid()::text,'-',''));
  else
    if (p_before - editable) is distinct from (p_asset - editable) then raise exception 'MET_INVALID'; end if;
    if current_asset = saved_asset and p_report is null then
      return jsonb_build_object('workspace', rec.values, 'updatedAt', rec.updated_at);
    end if;
    if current_asset is distinct from p_before then raise exception 'MET_CONFLICT'; end if;
  end if;
  if (p_before is null or p_before->>'code' is distinct from saved_asset->>'code') and exists (
    select 1 from jsonb_array_elements(rec.values->'assets') a
    where a->>'id' <> equipment_id and lower(btrim(a->>'code'))=lower(btrim(saved_asset->>'code'))
  ) then raise exception 'MET_DUPLICATE_CODE'; end if;
  if p_before is null then
    rec.values := jsonb_set(rec.values,'{assets}',jsonb_build_array(saved_asset) || (rec.values->'assets'));
  else
    rec.values := jsonb_set(rec.values,array['assets',pos::text],saved_asset,false);
  end if;
  if p_report is not null then
    rec.values := jsonb_set(rec.values,'{reports}',jsonb_build_array(p_report) || (rec.values->'reports'));
  end if;
  update public.form_records set values=rec.values where id=rec.id returning * into rec;
  insert into public.audit_log(actor_id,action,resource_type,resource_id,metadata)
    values(p_actor,'metrology.workspace_updated','metrology_workspace',rec.id::text,
      jsonb_build_object('assetId',equipment_id,'reportId',p_report->>'id','asset_count',jsonb_array_length(rec.values->'assets'),
        'report_count',jsonb_array_length(rec.values->'reports')));
  return jsonb_build_object('workspace', rec.values, 'updatedAt', rec.updated_at);
end;
$$;
revoke all on function public.iq_metrology_save_asset(uuid,jsonb,jsonb,jsonb) from public,anon,authenticated;
grant execute on function public.iq_metrology_save_asset(uuid,jsonb,jsonb,jsonb) to service_role;
