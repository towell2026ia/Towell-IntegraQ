-- Patch the installed V2 functions in place, preserving their ownership, ACLs and
-- the record/organization checks added by subsequent permission migrations.
do $hotfix$
declare
  stage_definition text := pg_get_functiondef('public.iq_rncp_initial_photo_stage(uuid,jsonb)'::regprocedure);
  draft_definition text := pg_get_functiondef('public.iq_rncp_initial_photo_draft(uuid,jsonb)'::regprocedure);
  broken_lookup constant text := 'a.file_id=iq_rncp_initial_photo_stage.file_id';
  fixed_lookup constant text := 'a.file_id=(p_file->>''id'')::uuid';
  inserted_key constant text := 'values(org,auth.uid(),p_request,p_payload,r.id);';
  created_status constant text := 'perform pg_catalog.set_config(''response.status'', ''201'', true);';
begin
  if strpos(stage_definition, broken_lookup) > 0 then
    execute replace(stage_definition, broken_lookup, fixed_lookup);
  elsif strpos(stage_definition, fixed_lookup) = 0 then
    raise exception 'Unexpected RNCP stage reservation lookup';
  end if;

  -- Only a newly inserted request key is a creation. A replay returns the
  -- current report with HTTP 200 and requires the editor to reload its data.
  if strpos(draft_definition, created_status) = 0 then
    if strpos(draft_definition, inserted_key) = 0 then
      raise exception 'Unexpected RNCP draft creation path';
    end if;
    execute replace(draft_definition, inserted_key, inserted_key || chr(10) || ' ' || created_status);
  end if;
end
$hotfix$;
