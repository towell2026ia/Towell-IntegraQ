import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyAuthenticatedApi(execute, codes) {
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGDATABASE,"seg01_test");
  const secret=randomBytes(32).toString("hex");
  const password=randomBytes(24).toString("hex");
  execute([`create role seg01_http login password '${password}' noinherit; grant authenticated,anon to seg01_http;`]);
  const env={...process.env,PGRST_DB_URI:`postgres://seg01_http:${password}@127.0.0.1:5432/seg01_test`,
    PGRST_DB_ANON_ROLE:"anon",PGRST_JWT_SECRET:secret,PGRST_SERVER_PORT:"38417"};
  const docker=(args)=>spawnSync("docker",args,{env,encoding:"utf8"});
  const start=docker(["run","--detach","--rm","--network","host","--name","seg01-http",
    ...Object.keys(env).filter(k=>k.startsWith("PGRST_")).flatMap(key=>["-e",key]),"postgrest/postgrest:v12.2.12"]);
  if(start.status!==0) throw Error(start.stderr);
  const actor=n=>"10000000-0000-4000-8000-"+String(n).padStart(12,"0");
  const token=n=>{
    const encode=value=>Buffer.from(JSON.stringify(value)).toString("base64url");
    const body=encode({alg:"HS256",typ:"JWT"})+"."+encode({role:"authenticated",sub:actor(n),exp:Math.floor(Date.now()/1000)+300});
    return body+"."+createHmac("sha256",secret).update(body).digest("base64url");
  };
  const internal=token(7),external=token(4);
  const api=async(jwt,path,body)=>{
    const response=await fetch("http://127.0.0.1:38417/"+path,{method:body?"POST":"GET",
      headers:{Authorization:"Bearer "+jwt,"Content-Type":"application/json"},body:body?JSON.stringify(body):undefined});
    const data=await response.json(); assert.ok(response.ok,JSON.stringify(data));return data;
  };
  const grants=rights=>execute([`set role service_role; select public.iq_save_account_permissions('${actor(1)}',id,updated_at,'{}','[]',null,null,'${JSON.stringify(rights)}',false) from profiles where id='${actor(7)}';`]);
  try {
    let ready=false;
    for(let i=0;i<40&&!ready;i++){try{ready=(await fetch("http://127.0.0.1:38417/")).ok;}catch{} if(!ready)await delay(500);}
    assert.ok(ready,"isolated PostgREST must be ready");
    const detail="supplier_rncp_reports?folio=eq.SEG-PLAN&select=id,description";
    grants({"rncp.consultar_expedientes":true});assert.equal((await api(internal,detail)).length,1);console.log("PASS: R01 R08 R16 granted dossier via authenticated HTTP");
    grants({"rncp.consultar_expedientes":false,"rncp.consultar_historicos":false,"rncp.consultar_evidencias":false,"rncp.consultar_dashboards":false,"rncp.descargar_documentos":false});
    assert.deepEqual(await api(internal,detail),[]);
    const fields=await api(internal,"rpc/iq_supplier_rncp_summary",{});
    assert.ok(fields.some(row=>row.folio==="SEG-PLAN"));
    for(const row of fields) for(const key of ["description","response_requirements","historical_supplier_name","source_sha256","contact_email","purchase_order"]) assert.equal(Object.hasOwn(row,key),false);
    assert.deepEqual(await api(internal,"supplier_rncp_reports?select=id,description"),[]);
    assert.deepEqual(await api(internal,"audit_log?module=eq.suppliers&select=id"),[]);
    assert.deepEqual(await api(internal,"file_objects?resource_type=eq.supplier_rncp_action_evidence&select=id"),[]);
    assert.equal(await api(internal,"rpc/iq_supplier_read",{p_action:"consultar_dashboards"}),false);
    assert.deepEqual(await api(internal,"supplier_quality_summary?select=id,rncp_total"),[]);
    const dashboard=await fetch("http://127.0.0.1:38417/rpc/iq_supplier_dashboard_directory",{method:"POST",
      headers:{Authorization:"Bearer "+internal,"Content-Type":"application/json"},body:"{}"});
    assert.equal(dashboard.status,403);
    console.log("PASS: R02 R03 R04 R05 R06 R07 R09 explicit denials on the original authenticated session");
    const visible=await api(external,"supplier_rncp_reports?select=supplier_id,folio");
    assert.ok(visible.some(row=>row.folio==="SEG-PLAN"));
    assert.ok(visible.every(row=>row.supplier_id==="20000000-0000-4000-8000-000000000001"));
    const secondCompany=await api(token(8),"supplier_rncp_reports?folio=eq.SEG01-PR00002&select=id");
    assert.equal(secondCompany.length,1);
    assert.deepEqual(await api(external,"supplier_rncp_reports?folio=eq.SEG01-PR00002&select=id"),[]);
    console.log("PASS: R10 R11 external portal remains company-scoped");
    execute([`set role authenticated; set request.jwt.claim.sub='${actor(7)}';
      select test_assert(not exists(select from storage.objects where name='synthetic/seg01.pdf'),'R06 storage object denied by RLS');`]);
    // These setup writes target only the disposable CI database. JWTs are issued once.
    const subjects = [1,7,4];
    const sessions = subjects.map(token);
    const sqlCodes = codes.map(code => "('" + code + "')").join(",");
    execute([`create temporary table keys(code text); insert into keys values ${sqlCodes};
      insert into permissions(code,module,action,description,risk_level)
      select code,case split_part(code,'.',1) when 'rncp' then 'suppliers' when 'revision_direccion' then 'management-review'
        else split_part(code,'.',1) end,split_part(code,'.',2),code,'LOW' from keys on conflict(code) do nothing;
      insert into workspace_modules values('customers'),('customer-portal'),('management-review'),('access'),('organization') on conflict do nothing;
      insert into user_module_permissions(user_id,module_id,can_view) select '${actor(7)}',id,true from workspace_modules on conflict(user_id,module_id) do update set can_view=true;
      insert into user_module_action_permissions(user_id,module_id,action) values('${actor(7)}','suppliers','create') on conflict do nothing;`]);
    const sessionPermissions = jwt => api(jwt,"rpc/iq_quality_session_permissions",{});
    const adminSession = sessions[0];
    assert.equal((await sessionPermissions(adminSession))["rncp.configurar_modulo"],true);
    for(const allowed of [true,false]) {
      execute([`insert into user_permission_overrides(user_id,permission_id,allowed)
        select p.id,k.id,${allowed} from profiles p cross join permissions k where p.id in
        ('${actor(1)}','${actor(7)}','${actor(4)}') and k.code in (values ${sqlCodes})
        on conflict(user_id,permission_id) do update set allowed=excluded.allowed;`]);
      for(const [i,jwt] of sessions.entries()){
        const rights=await sessionPermissions(jwt);
        const reporting=org=>api(jwt,"rpc/has_permission",{
          requested_permission:"integraciones.administrar",requested_organization_id:org,
        });
        assert.equal(await reporting("00000000-0000-4000-8000-000000000001"),allowed && subjects[i]===1);
        assert.equal(await reporting("00000000-0000-4000-8000-000000000002"),false);
        for(const code of codes){
          const adminOnly=code==="proveedores.regularizar_titularidad" || code==="integraciones.administrar";
          const expected=allowed && subjects[i]!==4 && (subjects[i]===1 || !adminOnly);
          assert.equal(rights[code]??false,expected,`HTTP ${subjects[i]} ${code} ${allowed}`);
        }
      }
    }
    const denied=await fetch("http://127.0.0.1:38417/rpc/iq_rncp_save_workspace",{
      method:"POST",headers:{Authorization:"Bearer "+adminSession,"Content-Type":"application/json"},
      body:JSON.stringify({p_area:"rncpFollowupSettings",p_payload:{},p_expected_revision:0})});
    assert.equal(denied.status,403);
    assert.deepEqual(await api(internal,detail),[]);
    execute([`delete from user_permission_overrides o using permissions k where o.permission_id=k.id and o.user_id='${actor(1)}'
      and k.code in ('rncp.configurar_modulo','proveedores.acceder','proveedores.ver');`]);
    assert.equal((await sessionPermissions(adminSession))["rncp.configurar_modulo"],true);
    console.log(`PASS: R2-04/08/09/18 authenticated HTTP, ${codes.length} permissions, 3 original JWTs, grant/revoke/restore and RLS`);
  } finally { docker(["rm","--force","seg01-http"]); }
}
