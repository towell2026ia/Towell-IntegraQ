-- A structure revision must not rewrite a saved dashboard. Snapshot only
-- calculation types/units on first dependency loss. No historical row updates.
do $migration$
declare
  definition text := pg_get_functiondef('integraq_private.write_form(text,uuid,jsonb)'::regprocedure);
  prior text := $prior$      if v.id is not null then
        if not exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=dash->>'categoryField' and x->>'type'='select') then dash:=jsonb_set(dash,'{categoryField}','""'); end if;
        if not exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=dash->>'metricField' and x->>'type'='number') then dash:=dash-'metricField'; end if;
        dash:=jsonb_set(dash,'{insights}',coalesce((select jsonb_agg(i order by pos) from jsonb_array_elements(dash->'insights') with ordinality a(i,pos)
          where exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=i->>'fieldId')),'[]'));
      end if;$prior$;
  replacement text := $replacement$      if v.id is not null and not (dash ? 'calculationFields') then
        select dash || case when bool_or(not exists (
          select 1 from jsonb_array_elements(body->'fields') x
          where x->>'id'=dep->>'id' and x->>'type'=dep->>'type'
            and coalesce(x->>'unit','')=coalesce(dep->>'unit','')
        )) then jsonb_build_object('calculationFields',jsonb_agg(dep)) else '{}'::jsonb end
        into dash
        from jsonb_array_elements(v.studio_fields) dep
        where dep->>'id' in (dash->>'categoryField', dash->>'metricField')
          or exists(select 1 from jsonb_array_elements(dash->'insights') i where i->>'fieldId'=dep->>'id');
      end if;$replacement$;
begin
  definition:=replace(definition,chr(13),'');
  if position(prior in definition)=0 then
    raise exception 'Unexpected forms dashboard logic. Review write_form before applying.';
  end if;
  execute replace(definition,prior,replacement);
end
$migration$;
