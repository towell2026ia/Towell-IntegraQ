-- PDF registration runs as service_role after the request's case access check.
-- Use the validated production profile for the same administrator / assigned-process decision.
do $migration$
declare
  definition text := pg_get_functiondef('public.iq_root2cause_register_official_pdf(uuid,uuid,jsonb)'::regprocedure);
  original constant text := 'item.process_id is not null and not public.has_process_access(item.process_id)';
  corrected constant text := $guard$item.process_id is not null and actor.user_type <> 'administrator' and not exists (
    select 1 from public.user_process_permissions permission
    where permission.user_id=actor.id and permission.process_id=item.process_id
  )$guard$;
begin
  if strpos(definition, original) > 0 then
    execute replace(definition, original, corrected);
  elsif strpos(definition, corrected) = 0 then
    raise exception 'Unexpected Root2Cause PDF function definition';
  end if;
end
$migration$;
