-- Keep the original retirement and record its reversal in the same transaction.
create or replace function integraq_private.guard_metrology_obsolescence()
returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare
  equipment record;
  note text;
  actor uuid;
  retirement jsonb;
  state_path text[];
begin
  for equipment in
    select a.item as previous, b.item as proposed, b.pos,
           coalesce(a.item->>'id', b.item->>'id') as asset_id
    from jsonb_array_elements(old.values->'assets') a(item)
    full join jsonb_array_elements(new.values->'assets') with ordinality b(item, pos)
      on a.item->>'id' = b.item->>'id'
    where a.item ? 'obsolescence' or b.item ? 'obsolescence'
  loop
    if equipment.previous is null or equipment.proposed is null
       or (select count(*) from jsonb_array_elements(new.values->'assets') x where x->>'id' = equipment.asset_id) <> 1
       or equipment.previous - 'obsolescence' <> equipment.proposed - 'obsolescence' then
      raise exception 'Conserva el expediente del equipo obsoleto.' using errcode = '23514';
    end if;

    if (select jsonb_agg(r order by r) from jsonb_array_elements(old.values->'reports') r where r->>'assetId' = equipment.asset_id)
       is distinct from
       (select jsonb_agg(r order by r) from jsonb_array_elements(new.values->'reports') r where r->>'assetId' = equipment.asset_id) then
      raise exception 'El historial del equipo obsoleto es de solo lectura.' using errcode = '23514';
    end if;

    -- Only this transient request is allowed to remove an existing retirement.
    -- Require an exact match of the entire prior workspace, including the retirement timestamp.
    if equipment.proposed->'obsolescence' ? 'reactivate' then
      state_path := array['assets', (equipment.pos - 1)::text, 'obsolescence'];
      retirement := equipment.previous->'obsolescence';
      note := btrim(equipment.proposed->'obsolescence'->>'reactivate');
      if jsonb_typeof(retirement) is distinct from 'object'
         or jsonb_typeof(equipment.proposed->'obsolescence'->'reactivate') is distinct from 'string'
         or note !~ '[^[:space:]]' or length(note) > 500
         or new.values is distinct from jsonb_set(old.values, state_path,
              retirement || jsonb_build_object('reactivate', equipment.proposed->'obsolescence'->>'reactivate')) then
        raise exception 'Reactivación inválida o expediente modificado.' using errcode = '23514';
      end if;
      actor := auth.uid();
      if actor is null or public.is_administrator() is not true or public.has_permission('metrology.equipment.status.change') is not true then
        raise exception 'Se requiere un administrador autorizado para reactivar el equipo.' using errcode = '42501';
      end if;
      new.values := old.values #- state_path;
      insert into public.audit_log(actor_id, action, resource_type, resource_id, metadata)
      values (actor, 'metrology.equipment_reactivated', 'metrology_workspace', old.id,
              jsonb_build_object('asset_id', equipment.asset_id, 'code', equipment.previous->>'code',
                                 'at', statement_timestamp(), 'by', actor, 'reason', note,
                                 'previous_obsolescence', retirement));
      return new;
    end if;

    if equipment.previous ? 'obsolescence' and equipment.previous <> equipment.proposed then
      raise exception 'Conserva el expediente del equipo obsoleto.' using errcode = '23514';
    end if;
    if not (equipment.previous ? 'obsolescence') then
      actor := auth.uid();
      if actor is null or public.is_administrator() is not true or public.has_permission('metrology.equipment.status.change') is not true then
        raise exception 'Se requiere un administrador autorizado para dar de baja el equipo.' using errcode = '42501';
      end if;
      note := btrim(coalesce(equipment.proposed->'obsolescence'->>'reason', ''));
      if jsonb_typeof(equipment.proposed->'obsolescence') <> 'object' or length(note) > 500 then
        raise exception 'El motivo de la baja no es válido.' using errcode = '23514';
      end if;
      retirement := jsonb_build_object('at', statement_timestamp(), 'by', actor, 'reason', note);
      new.values := jsonb_set(new.values, array['assets', (equipment.pos - 1)::text, 'obsolescence'], retirement);
      insert into public.audit_log(actor_id, action, resource_type, resource_id, metadata)
      values (actor, 'metrology.equipment_obsoleted', 'metrology_workspace', old.id,
              retirement || jsonb_build_object('asset_id', equipment.asset_id, 'code', equipment.previous->>'code'));
    end if;
  end loop;
  return new;
end;
$$;
