-- PostgREST 14 retries SQLSTATE 40001 internally. These three explicit
-- revision checks are permanent business conflicts, not serialization errors.
-- Preserve the deployed functions, their ownership, ACLs and other checks.
do $change$
declare
  writer text := pg_get_functiondef('integraq_private.write_form(text,uuid,jsonb)'::regprocedure);
  reader text := pg_get_functiondef('integraq_private.read_forms(uuid,uuid)'::regprocedure);
begin
  if regexp_count(writer, 'errcode=''40001''') <> 3
     or regexp_count(reader, '''revision'',f.updated_at') <> 2 then
    raise exception 'Definición de Formularios inesperada. Revisar la versión instalada.';
  end if;
  execute replace(writer, 'errcode=''40001''', 'errcode=''PT409''');

  -- Allow an editor to recognize a committed operation after losing the
  -- HTTP response. Only return its identifier on an authorized detail read.
  execute replace(reader, '''revision'',f.updated_at',
    '''revision'',f.updated_at,''lastOperationId'',case when fid=f.id and (design or configure) then f.studio_write_id end');
end
$change$;
