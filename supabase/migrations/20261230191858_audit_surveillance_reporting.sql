-- Ampliar solo la lista de tipos externos de la captura de auditorías.
-- La vista también combina los demás módulos de reportes.
do $migration$
declare
  previous_filter constant text := $filter$(t.payload ->> 'auditType'::text) = ANY (ARRAY['customer'::text, 'certification'::text, 'standard'::text, 'follow_up'::text, 'recertification'::text, 'other_external'::text, 'other'::text])$filter$;
  next_filter constant text := replace(previous_filter, '''certification''::text', '''certification''::text, ''surveillance''::text');
  definition text;
begin
  perform set_config('search_path', 'pg_catalog', true);
  definition := pg_get_viewdef('iq_reporting.records'::regclass, false);
  if strpos(definition, next_filter) > 0 then
    return;
  end if;
  if cardinality(string_to_array(definition, previous_filter)) <> 2 then
    raise exception 'No se encontró un único filtro de tipos de auditoría en iq_reporting.records';
  end if;
  execute 'create or replace view iq_reporting.records
    (module,id,org,company,site,processes,department,status,occurred,created_at,evaluated,closed,updated_at,code,source,data)
    with (security_barrier=true) as ' || replace(definition, previous_filter, next_filter);
end
$migration$;
