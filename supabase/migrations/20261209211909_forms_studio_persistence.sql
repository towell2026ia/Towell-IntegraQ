-- Only studio-managed forms use versioned captures. Existing module workspaces retain their contracts.
alter table public.form_definitions
  add column studio boolean not null default false,
  add column studio_template text,
  add column studio_published_version integer,
  add column studio_write_id uuid,
  alter column created_by drop not null,
  add constraint form_definition_creator check (created_by is not null or (studio and studio_template is not null));
alter table public.form_dashboard_definitions add column studio_fields jsonb, add column studio_title text;
alter table public.form_records
  add column studio_version integer,
  add column studio_number bigint,
  alter column record_number drop not null,
  add constraint form_record_number_required check (record_number is not null or (studio_version is not null and status in ('draft','withdrawn'))),
  add constraint form_record_studio_version_fk foreign key(form_id,studio_version) references public.form_dashboard_definitions(form_id,version),
  add constraint form_record_studio_sequence unique(form_id,studio_number);

create function integraq_private.studio_managed(fid uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.form_definitions where id=fid and studio)
$$;
revoke all on function integraq_private.studio_managed(uuid) from public;
grant execute on function integraq_private.studio_managed(uuid) to authenticated;

-- Studio access goes through its checked operations. Older forms use their existing policies.
create policy studio_definitions_api on public.form_definitions as restrictive for all to authenticated using(not studio) with check(not studio);
create policy studio_fields_api on public.form_fields as restrictive for all to authenticated using(not integraq_private.studio_managed(form_id)) with check(not integraq_private.studio_managed(form_id));
create policy studio_records_api on public.form_records as restrictive for all to authenticated using(not integraq_private.studio_managed(form_id)) with check(not integraq_private.studio_managed(form_id) and studio_version is null and studio_number is null);
create policy studio_dashboards_api on public.form_dashboard_definitions as restrictive for all to authenticated using(not integraq_private.studio_managed(form_id)) with check(not integraq_private.studio_managed(form_id));

create function integraq_private.forms_can(pid text, act public.module_permission_action) returns boolean
language sql stable security definer set search_path='' as $$
  select exists (
    select 1 from public.profiles u
    join public.organizations o on o.id=u.organization_id and o.active and o.kind='internal'
    join public.processes p on p.id=pid and p.organization_id=o.id and p.active
    where u.id=auth.uid() and u.user_type in ('administrator','internal') and u.status='active' and u.workspace_mode='production'
      and public.has_process_access(pid) and public.has_module_permission('forms',act)
      and (act <> 'view' or public.is_administrator()
        or exists(select 1 from public.user_module_action_permissions a where a.user_id=u.id and a.module_id='forms' and a.action='view')
        or not exists(select 1 from public.user_module_action_permissions a where a.user_id=u.id and a.module_id='forms'))
      and not exists(select 1 from public.user_permission_overrides v join public.permissions k on k.id=v.permission_id
        where v.user_id=u.id and not v.allowed and k.module='forms' and k.action in (act::text,'access'))
  )
$$;
revoke all on function integraq_private.forms_can(text,public.module_permission_action) from public;

create function integraq_private.store_form_version(fid uuid, ver int, fields jsonb, dash jsonb, actor uuid)
returns void language plpgsql set search_path='' as $$
begin
  if jsonb_typeof(fields) is distinct from 'array' or jsonb_array_length(fields) not between 1 and 200
     or jsonb_typeof(dash) is distinct from 'object' or jsonb_typeof(dash->'insights') is distinct from 'array'
     or nullif(dash->>'agentName','') is null then raise exception 'Estructura o dashboard inválidos.' using errcode='22023'; end if;
  if exists(select 1 from jsonb_array_elements(fields) f where coalesce(f->>'id','') !~ '^[a-zA-Z0-9_-]{1,100}$'
    or nullif(trim(f->>'label'),'') is null or coalesce(f->>'type','') not in ('text','textarea','number','select','date')
    or jsonb_typeof(f->'required') is distinct from 'boolean'
    or (f->>'type'='select' and (jsonb_typeof(f->'options') is distinct from 'array' or f->'options'='[]'::jsonb)))
    or (select count(distinct f->>'id') from jsonb_array_elements(fields) f) <> jsonb_array_length(fields)
    then raise exception 'Revisa las etiquetas, los tipos y las opciones de los campos.' using errcode='22023'; end if;
  delete from public.form_fields where form_id=fid;
  insert into public.form_fields(form_id,field_key,label,field_type,required,unit,options,sort_order)
    select fid,f->>'id',f->>'label',f->>'type',(f->>'required')::bool,f->>'unit',coalesce(f->'options','[]'::jsonb),pos
    from jsonb_array_elements(fields) with ordinality a(f,pos);
  insert into public.form_dashboard_definitions(form_id,version,agent_name,objective,category_field_key,metric_field_key,layout,studio_fields,studio_title,created_by)
    values(fid,ver,dash->>'agentName',coalesce(dash->>'objective',''),dash->>'categoryField',dash->>'metricField',dash,fields,(select name from public.form_definitions where id=fid),actor);
end;
$$;
revoke all on function integraq_private.store_form_version(uuid,int,jsonb,jsonb,uuid) from public;

-- Install only the three controlled template structures already shipped by the application.
-- Responses from examples or browsers have no authority here.
do $seed$
declare t jsonb; fid uuid;
begin
  for t in select value from jsonb_array_elements($catalog$[{"id":"FORM-VE-01","registrationNumber":"F-VE-12","name":"Registro de visita y seguimiento comercial","processId":"P-01","version":1,"status":"Activo","fields":[{"id":"visitDate","label":"Fecha de visita","type":"date","required":true},{"id":"customer","label":"Cliente","type":"text","required":true},{"id":"channel","label":"Canal","type":"select","required":true,"options":["Presencial","Videollamada","Teléfono"]},{"id":"result","label":"Resultado","type":"select","required":true,"options":["Acuerdo","Seguimiento","Sin avance"]},{"id":"satisfaction","label":"Calificación","type":"number","required":true,"unit":"/ 100"},{"id":"notes","label":"Observaciones","type":"textarea","required":false}],"dashboard":{"id":"AG-DASH-F-VE-12","agentName":"Agente de análisis documental","generatedAt":"2026-05-12T15:00:00.000Z","version":1,"objective":"Identificar avance comercial, calidad de las visitas y cuentas que requieren seguimiento.","categoryField":"result","metricField":"satisfaction","trendInsightId":"agreement-rate","insights":[{"id":"agreement-rate","label":"Acuerdos logrados","kind":"rate","fieldId":"result","matchValue":"Acuerdo","attentionBelow":60},{"id":"satisfaction-average","label":"Calificación promedio","kind":"average","fieldId":"satisfaction","attentionBelow":80},{"id":"follow-up","label":"Visitas en seguimiento","kind":"count","fieldId":"result","matchValue":"Seguimiento","attentionAbove":2},{"id":"top-customer","label":"Cliente con más visitas","kind":"top","fieldId":"customer"}]}},{"id":"FORM-CA-25","registrationNumber":"F-CA-25","name":"Reporte de No Calidad Proveedores","processId":"P-08","version":2,"status":"Activo","fields":[{"id":"reportDate","label":"Fecha del reporte","type":"date","required":true},{"id":"supplier","label":"Proveedor","type":"text","required":true},{"id":"findingType","label":"Tipo de hallazgo","type":"select","required":true,"options":["Materia prima","Empaque","Documentación","Entrega"]},{"id":"rejectedQuantity","label":"Cantidad rechazada","type":"number","required":true,"unit":"pzas"},{"id":"description","label":"Descripción","type":"textarea","required":true},{"id":"classification","label":"Clasificación","type":"select","required":true,"options":["QAC","Hilo","Avíos"]}],"dashboard":{"id":"AG-DASH-F-CA-25","agentName":"Agente de calidad de proveedores","generatedAt":"2026-06-18T14:20:00.000Z","version":1,"objective":"Priorizar el impacto de no calidad, los hallazgos recurrentes y los casos que exigen seguimiento.","categoryField":"findingType","metricField":"rejectedQuantity","trendInsightId":"rejected-total","insights":[{"id":"rejected-total","label":"Cantidad rechazada","kind":"sum","fieldId":"rejectedQuantity","attentionAbove":40},{"id":"open-cases","label":"Casos abiertos","kind":"count","fieldId":"$status","matchValue":"Abierto","attentionAbove":0},{"id":"follow-up-cases","label":"En seguimiento","kind":"count","fieldId":"$status","matchValue":"En seguimiento","attentionAbove":0},{"id":"main-finding","label":"Hallazgo dominante","kind":"top","fieldId":"findingType"}]}},{"id":"FORM-TE-01","registrationNumber":"F-TE-01","name":"Verificación de arranque de tejido","processId":"P-16","version":1,"status":"Activo","fields":[{"id":"inspectionDate","label":"Fecha de verificación","type":"date","required":true},{"id":"loom","label":"Telar","type":"text","required":true},{"id":"style","label":"Estilo","type":"text","required":true},{"id":"result","label":"Resultado","type":"select","required":true,"options":["Liberado","Ajuste requerido","Detenido"]},{"id":"meters","label":"Metros verificados","type":"number","required":true,"unit":"m"},{"id":"observations","label":"Observaciones","type":"textarea","required":false}],"dashboard":{"id":"AG-DASH-F-TE-01","agentName":"Agente de manufactura","generatedAt":"2026-07-29T12:40:00.000Z","version":1,"objective":"Vigilar la liberación de arranques, los ajustes requeridos y el volumen realmente verificado.","categoryField":"result","metricField":"meters","trendInsightId":"release-rate","insights":[{"id":"release-rate","label":"Arranques liberados","kind":"rate","fieldId":"result","matchValue":"Liberado","attentionBelow":80},{"id":"verified-meters","label":"Metros verificados","kind":"sum","fieldId":"meters"},{"id":"adjustments","label":"Ajustes requeridos","kind":"count","fieldId":"result","matchValue":"Ajuste requerido","attentionAbove":0},{"id":"most-reviewed-loom","label":"Telar más revisado","kind":"top","fieldId":"loom"}]}}]$catalog$::jsonb) loop
    insert into public.form_definitions(registration_number,name,process_id,version,status,source_type,created_by,studio,studio_template,studio_published_version)
      values(t->>'registrationNumber',t->>'name',t->>'processId',(t->>'version')::int,'active','manual',null,true,t->>'id',(t->>'version')::int)
      returning id into fid;
    perform integraq_private.store_form_version(fid,(t->>'version')::int,t->'fields',t->'dashboard',null);
  end loop;
end
$seed$;

create function integraq_private.read_forms(fid uuid, rid uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  f public.form_definitions; v public.form_dashboard_definitions; released public.form_dashboard_definitions;
  r public.form_records; result jsonb:='[]'; scopes jsonb; process_names jsonb; submitted jsonb; drafts jsonb; detail jsonb;
  can_read boolean; design boolean; configure boolean; capture boolean; approve boolean; admin boolean:=public.is_administrator();
begin
  select coalesce(jsonb_agg(id order by id),'[]'),coalesce(jsonb_object_agg(id,name),'{}') into scopes,process_names from public.processes where integraq_private.forms_can(id,'update');
  for f in select * from public.form_definitions where studio and (fid is null or id=fid) order by registration_number loop
    can_read:=integraq_private.forms_can(f.process_id,'view');
    design:=integraq_private.forms_can(f.process_id,'update') and f.studio_template is distinct from 'FORM-CA-25';
    configure:=integraq_private.forms_can(f.process_id,'manage') and f.studio_template is distinct from 'FORM-CA-25';
    capture:=integraq_private.forms_can(f.process_id,'create') and f.studio_template is distinct from 'FORM-CA-25' and f.studio_published_version is not null;
    approve:=integraq_private.forms_can(f.process_id,'approve');
    if not (can_read or design or configure or capture) then continue; end if;
    if f.status='retired' then
      if fid=f.id and admin and design then result:=result||jsonb_build_array(jsonb_build_object('id',f.id,'retired',true,'revision',f.updated_at)); end if;
      continue;
    end if;
    select * into released from public.form_dashboard_definitions where form_id=f.id and version=f.studio_published_version;
    if not (design or configure) and released.id is null then continue; end if;
    select * into strict v from public.form_dashboard_definitions where form_id=f.id and version=case when design or configure then f.version else f.studio_published_version end;
    submitted:='[]'; drafts:='[]';
    for r in select * from public.form_records where form_id=f.id and studio_version is not null
        and ((status='submitted' and can_read) or (status='draft' and ((created_by=auth.uid() and capture) or (admin and design)))
          or (fid=f.id and id=rid and (created_by=auth.uid() or admin) and (capture or design)))
        order by created_at desc,id loop
      select jsonb_build_object('id',r.id,'number',r.record_number,'version',r.studio_version,'fields',x.studio_fields,
        'createdAt',coalesce(r.submitted_at,r.created_at),'updatedAt',r.updated_at,'status',case r.status when 'draft' then 'Borrador' when 'submitted' then 'Registrado' else 'Retirado' end,'values',r.values)
        into detail from public.form_dashboard_definitions x where x.form_id=f.id and x.version=r.studio_version;
      if rid=r.id then
        if not can_read and r.status='submitted' then return detail - 'values' - 'fields'; end if;
        return detail;
      end if;
      if r.status='draft' then drafts:=drafts||jsonb_build_array(detail);
      elsif r.status='submitted' then submitted:=submitted||jsonb_build_array(detail); end if;
    end loop;
    result:=result||jsonb_build_array(jsonb_build_object('id',f.id,'templateId',f.studio_template,'registrationNumber',f.registration_number,'name',v.studio_title,
      'processId',f.process_id,'processName',(select name from public.processes where id=f.process_id),'version',v.version,'revision',f.updated_at,'status',case when v.version=f.studio_published_version then 'Activo' else 'Borrador' end,
      'fields',v.studio_fields,'dashboard',case when can_read or design or configure then v.layout else jsonb_build_object('id','','agentName','','generatedAt','','version',0,'objective','','categoryField','','trendInsightId','','insights','[]'::jsonb) end,
      'records',submitted,'drafts',drafts,'captureVersion',released.version,'captureFields',case when capture then released.studio_fields end,
      'access',jsonb_build_object('read',can_read,'design',design,'configure',configure,'capture',capture,'approve',approve,
        'export',can_read and integraq_private.forms_can(f.process_id,'export'),'remove',admin and design and f.studio_published_version is null,
        'removeDraft',admin and (design or capture))));
  end loop;
  if rid is not null then return null; end if;
  return jsonb_build_object('forms',result,'designProcesses',scopes,'processNames',process_names);
end;
$$;

create function integraq_private.write_form(op text, fid uuid, body jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  f public.form_definitions; r public.form_records; v public.form_dashboard_definitions; field jsonb; val jsonb;
  actor uuid:=auth.uid(); pid text; code text; note text; new_version int; vid int; number bigint;
  dash jsonb;
  request_id uuid:=(body->>'operationId')::uuid; rid uuid:=(body->>'recordId')::uuid;
  rev timestamptz:=(body->>'revision')::timestamptz; published boolean; result jsonb;
begin
  if actor is null or fid is null or jsonb_typeof(body) is distinct from 'object' then raise exception 'Solicitud no autorizada.' using errcode='42501'; end if;
  -- Serializes creation too, including retries before a row exists.
  perform pg_advisory_xact_lock(hashtextextended(fid::text,9415));
  select * into f from public.form_definitions where id=fid and studio for update;
  if op in ('structure','dashboard','retire') then
    pid:=coalesce(f.process_id,body->>'processId');
    if not integraq_private.forms_can(pid,case when op='dashboard' then 'manage' else 'update' end::public.module_permission_action)
       or f.studio_template='FORM-CA-25' then raise exception 'Operación no autorizada.' using errcode='42501'; end if;
    if request_id is null then raise exception 'Operación sin identificar.' using errcode='22023'; end if;
    if f.studio_write_id=request_id then return jsonb_build_object('id',fid,'revision',f.updated_at); end if;
    if f.updated_at is distinct from rev then raise exception 'Otra sesión cambió este formulario. Revisa la versión guardada.' using errcode='40001'; end if;
    if f.status='retired' then raise exception 'Formulario retirado.' using errcode='22023'; end if;
    if op='retire' then
      if not public.is_administrator() or f.id is null or f.studio_published_version is not null then raise exception 'Baja no autorizada.' using errcode='42501'; end if;
      update public.form_definitions set status='retired',studio_write_id=request_id where id=fid returning * into f;
    elsif op='dashboard' then
      if f.id is null or jsonb_typeof(body->'dashboard'->'insights') is distinct from 'array' or nullif(body->'dashboard'->>'agentName','') is null then raise exception 'Dashboard inválido.' using errcode='22023'; end if;
      update public.form_dashboard_definitions set layout=body->'dashboard',agent_name=body->'dashboard'->>'agentName',
        objective=coalesce(body->'dashboard'->>'objective',''),category_field_key=body->'dashboard'->>'categoryField',metric_field_key=body->'dashboard'->>'metricField' where form_id=fid and version=f.version;
      update public.form_definitions set studio_write_id=request_id where id=fid returning * into f;
    else
      code:=upper(trim(body->>'registrationNumber'));
      if body->>'processId' is distinct from pid or (f.id is not null and f.registration_number is distinct from code)
        or coalesce(code,'') !~ '^[[:alnum:]][[:alnum:]_.-]{0,79}$' or code like 'SYS-%' or code in ('F-CA-25','F-CA-37')
        or nullif(trim(body->>'name'),'') is null or coalesce(body->>'status','') not in ('Activo','Borrador') then
        raise exception 'Revisa el código, nombre, proceso y estado del formato.' using errcode='22023'; end if;
      published:=body->>'status'='Activo';
      if published and not integraq_private.forms_can(pid,'approve') then raise exception 'Activar una versión requiere autorización.' using errcode='42501'; end if;
      select * into v from public.form_dashboard_definitions where form_id=fid and version=f.version;
      if f.id is not null and not public.is_administrator() and exists(select 1 from jsonb_array_elements(v.studio_fields) old_field
        where not exists(select 1 from jsonb_array_elements(body->'fields') field_value where field_value->>'id'=old_field->>'id')) then
        raise exception 'La baja de campos requiere un administrador.' using errcode='42501'; end if;
      new_version:=coalesce(f.version,0)+1;
      if f.id is null then
        insert into public.form_definitions(id,registration_number,name,process_id,version,status,source_type,created_by,studio,studio_write_id,studio_published_version)
        values(fid,code,trim(body->>'name'),pid,new_version,case when published then 'active' else 'draft' end::public.form_definition_status,
          'manual',actor,true,request_id,case when published then new_version end) returning * into f;
      else
        update public.form_definitions set name=trim(body->>'name'),version=new_version,studio_write_id=request_id,
          status=case when published then 'active' else 'draft' end::public.form_definition_status,
          studio_published_version=case when published then new_version else studio_published_version end where id=fid returning * into f;
      end if;
      -- A structure editor cannot replace the saved dashboard configuration through a structure write.
      dash:=coalesce(v.layout,body->'dashboard');
      if v.id is not null then
        if not exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=dash->>'categoryField' and x->>'type'='select') then dash:=jsonb_set(dash,'{categoryField}','""'); end if;
        if not exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=dash->>'metricField' and x->>'type'='number') then dash:=dash-'metricField'; end if;
        dash:=jsonb_set(dash,'{insights}',coalesce((select jsonb_agg(i order by pos) from jsonb_array_elements(dash->'insights') with ordinality a(i,pos)
          where exists(select 1 from jsonb_array_elements(body->'fields') x where x->>'id'=i->>'fieldId')),'[]'));
      end if;
      perform integraq_private.store_form_version(fid,new_version,body->'fields',dash,actor);
    end if;
    return jsonb_build_object('id',fid,'revision',f.updated_at);
  end if;

  if op not in ('draft','submit','discard') or rid is null or f.id is null or f.status='retired'
     or f.studio_published_version is null or f.studio_template='FORM-CA-25'
     or not integraq_private.forms_can(f.process_id,'create') then raise exception 'Captura no autorizada.' using errcode='42501'; end if;
  select * into r from public.form_records where id=rid and form_id=fid and studio_version is not null for update;
  if r.id is not null and r.created_by<>actor and not public.is_administrator() then raise exception 'Captura no autorizada.' using errcode='42501'; end if;
  if op='discard' then
    if not public.is_administrator() or r.id is null or r.status='submitted' then raise exception 'Baja no autorizada.' using errcode='42501'; end if;
    if r.status<>'withdrawn' then
      if rev is distinct from r.updated_at then raise exception 'El borrador cambió.' using errcode='40001'; end if;
      update public.form_records set status='withdrawn' where id=rid returning * into r;
    end if;
  else
    vid:=(body->>'version')::int;
    if r.id is not null and r.status in ('submitted','draft') and r.values=body->'values' and r.studio_version=vid
      and ((r.status='submitted' and op='submit') or (r.status='draft' and op='draft')) then
      return jsonb_build_object('id',rid,'revision',r.updated_at); end if;
    if rev is distinct from r.updated_at or (r.id is not null and r.status<>'draft')
      or vid is distinct from coalesce(r.studio_version,f.studio_published_version) then raise exception 'La captura o su versión cambió. Revisa los datos guardados.' using errcode='40001'; end if;
    select * into strict v from public.form_dashboard_definitions where form_id=fid and version=vid;
    if jsonb_typeof(body->'values') is distinct from 'object' or exists(select 1 from jsonb_object_keys(body->'values') k
      where not exists(select 1 from jsonb_array_elements(v.studio_fields) x where x->>'id'=k)) then raise exception 'Hay campos ajenos a esta versión.' using errcode='22023'; end if;
    for field in select * from jsonb_array_elements(v.studio_fields) loop
      val:=body->'values'->(field->>'id');
      if val is null or val='null'::jsonb or trim(val#>>'{}')='' then
        if op='submit' and (field->>'required')::bool then raise exception 'Falta el campo %.',field->>'label' using errcode='22023'; end if;
      elsif (field->>'type'='number' and jsonb_typeof(val)<>'number')
         or (field->>'type'<>'number' and jsonb_typeof(val)<>'string')
         or (field->>'type'='select' and not (field->'options' ? (val#>>'{}')))
         or (field->>'type'='date' and ((val#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$' or (val#>>'{}')::date is null)) then
        raise exception 'Revisa el campo %.',field->>'label' using errcode='22023'; end if;
    end loop;
    if op='submit' then select coalesce(max(studio_number),0)+1 into number from public.form_records where form_id=fid; end if;
    note:=case when number is not null then 'CAP-'||f.registration_number||'-'||lpad(number::text,greatest(6,length(number::text)), '0') end;
    if r.id is null then
      insert into public.form_records(id,form_id,values,status,created_by,studio_version,studio_number,record_number,submitted_at)
      values(rid,fid,body->'values',case when op='submit' then 'submitted' else 'draft' end,actor,vid,number,note,case when op='submit' then now() end) returning * into r;
    else
      update public.form_records set values=body->'values',status=case when op='submit' then 'submitted' else 'draft' end,
        studio_number=number,record_number=note,submitted_at=case when op='submit' then now() end where id=rid returning * into r;
    end if;
  end if;
  return jsonb_build_object('id',rid,'revision',r.updated_at);
end;
$$;

create function public.iq_forms_read(fid uuid default null, rid uuid default null) returns jsonb language sql stable security invoker set search_path=''
as $$ select integraq_private.read_forms(fid,rid) $$;
create function public.iq_forms_write(op text,fid uuid,body jsonb) returns jsonb language sql security invoker set search_path=''
as $$ select integraq_private.write_form(op,fid,body) $$;
revoke all on function integraq_private.read_forms(uuid,uuid),integraq_private.write_form(text,uuid,jsonb),public.iq_forms_read(uuid,uuid),public.iq_forms_write(text,uuid,jsonb) from public,anon;
grant execute on function integraq_private.read_forms(uuid,uuid),integraq_private.write_form(text,uuid,jsonb),public.iq_forms_read(uuid,uuid),public.iq_forms_write(text,uuid,jsonb) to authenticated;
