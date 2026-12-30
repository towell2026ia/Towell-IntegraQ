-- One read of the canonical workspace. Neither asset identities nor claim details leave SQL.
create or replace function public.iq_live_quality_indicators(p_organization_id uuid, p_day date)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
with workspace as materialized (
  select t.values as contents
  from public.form_records t
  join public.form_definitions d on d.id = t.form_id
  join public.processes p on p.id = d.process_id
  where p.organization_id = p_organization_id and not d.studio and t.status = 'active'
    and d.registration_number = 'SYS-METROLOGY-WORKSPACE'
    and t.record_number = 'METROLOGY-WORKSPACE'
), assets as (
  select a->>'id' as id, a->>'activity' as activity, a->>'nextDueDate' as due,
         a->>'schedulePending' = 'true' as pending
  from workspace w cross join lateral jsonb_array_elements(w.contents->'assets') a
  where nullif(a->>'id','') is not null and nullif(a->>'deletedAt','') is null
    and nullif(a#>>'{obsolescence,at}','') is null
    and a->>'activity' in ('calibration','verification')
), latest as (
  select distinct on (r->>'assetId') r->>'assetId' as id, r->>'template' as template,
    r->>'result' as result, r->>'nextDueDate' as due
  from workspace w cross join lateral jsonb_array_elements(w.contents->'reports') r
  where nullif(r->>'id','') is not null and nullif(r->>'deletedAt','') is null
    and case when pg_input_is_valid(r->>'completedAt','date') then (r->>'completedAt')::date <= p_day else false end
  order by r->>'assetId', r->>'completedAt' desc, r->>'createdAt' desc nulls last, r->>'id' desc
), checked as (
  select a.activity, l.result = 'accepted' and a.pending is not true
    and (l.template = 'CALIBRATION') = (a.activity = 'calibration')
    and case when pg_input_is_valid(a.due,'date') then a.due::date >= p_day else false end
    and case when pg_input_is_valid(l.due,'date') then l.due::date >= p_day else false end as ok
  from assets a left join latest l using(id)
), metrology as (
  select count(*) filter (where activity = 'calibration') as calibrations,
    count(*) filter (where activity = 'calibration' and ok) as calibrated,
    count(*) filter (where activity = 'verification') as verifications,
    count(*) filter (where activity = 'verification' and ok) as verified
  from checked
)
select jsonb_build_object(
  'metrology', case when (select count(*) = 1 and bool_and(jsonb_typeof(contents->'assets') = 'array'
    and jsonb_typeof(contents->'reports') = 'array') from workspace) then to_jsonb(m) end,
  'claims', (select count(*) from public.quality_cases q
    join public.organizations c on c.id = q.external_organization_id
    where c.owning_organization_id = p_organization_id and c.kind = 'customer'
      and q.kind = 'claim' and q.cancelled_at is null
      and q.received_at between date_trunc('quarter',p_day::timestamp)::date and p_day),
  -- A linked action is represented only by its claim, even if cancelled or in a different period.
  'standaloneActions', (select count(*) from public.corrective_actions a
    join public.organizations c on c.id = a.external_organization_id
    where a.organization_id = p_organization_id and c.owning_organization_id = p_organization_id
      and c.kind = 'customer' and a.source = 'customer' and a.quality_case_id is null
      and a.deleted_at is null and a.status::text <> 'draft' and nullif(btrim(a.folio),'') is not null
      and a.created_at >= (date_trunc('quarter',p_day::timestamp) at time zone 'America/Mexico_City')
      and a.created_at < ((p_day + 1)::timestamp at time zone 'America/Mexico_City')
      and exists (select 1 from public.corrective_action_a3 b
        where b.corrective_action_id = a.id and b.event_type = 'Reclamo de cliente'))
) from metrology m;
$$;
revoke all on function public.iq_live_quality_indicators(uuid,date) from public, anon, authenticated;
grant execute on function public.iq_live_quality_indicators(uuid,date) to service_role;
