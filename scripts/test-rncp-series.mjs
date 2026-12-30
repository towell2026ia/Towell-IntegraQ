// Embedded PostgreSQL by default. Only GitHub's disposable service may run the concurrency suite.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const read = name => readFileSync("supabase/" + name, "utf8");
const parallel = process.argv.includes("--ci-postgres");
function disposablePostgres() {
  assert.equal(process.env.GITHUB_ACTIONS,"true");
  assert.equal(process.env.PGHOST,"127.0.0.1");
  assert.equal(process.env.PGDATABASE,"rncp_series_test");
  assert.ok(!process.env.PGSERVICE && !process.env.PGSERVICEFILE && !process.env.PGHOSTADDR);
  let settings = "";
  const run = async command => {
    const { stdout } = await promisify(execFile)("psql",["-X","-qAt","-v","ON_ERROR_STOP=1","-c",settings+command]);
    return stdout.trim();
  };
  return {
    exec: async command => {
      // Test roles already exist from the previous database in this isolated cluster.
      const clean = command.replace(/^create role (anon|authenticated|service_role) nologin( bypassrls)?;$/gm,"");
      await run(clean);
      const session = clean.match(/^set (request\.jwt\.claim\.sub|test\.deny)='[^']*'/i);
      if (session) settings += session[0]+";";
    },
    query: async statement => {
      const data = await run("with outcome as ("+statement+") select coalesce(json_agg(outcome),'[]') from outcome");
      return { rows: JSON.parse(data) };
    },
    close: async () => {}
  };
}
const db = parallel ? disposablePostgres() : new (await import("@electric-sql/pglite")).PGlite();
const sql = async query => {
  try { await db.exec(query); }
  catch (e) { console.error(e.message,e.where,e.detail, query.slice(Math.max(0,Number(e.position)-100),Number(e.position)+150)); throw new Error(e.message); }
};
const one = async query => (await db.query(query)).rows[0];
const mig = name => read("migrations/" + name + ".sql");
const original = mig("20261207193625_draft_registration_and_verified_progress");
const org = "00000000-0000-4000-8000-000000000001", actor = "10000000-0000-4000-8000-000000000001", s = "20000000-0000-4000-8000-000000000001";
try {
 await sql(read("tests/rncp-matrix-fixture.sql"));
 await sql(mig("20261106163011_rncp_matrix_followup"));
 await sql(mig("20261106191602_rncp_requirements_batch_scope"));
 await sql("set request.jwt.claim.sub='"+actor+"'; alter table supplier_rncp_reports add unique(folio), add column classification text;");
 const faculties=mig("20261128020100_prd_seg_01_1_rncp_faculties");
 await sql("create function public.iq_rncp_faculty(uuid,text) returns boolean language sql as $$select coalesce(current_setting('test.deny',true),'')<>$2$$;");
 await sql(faculties.match(/CREATE OR REPLACE FUNCTION public\.iq_rncp_guard_report\(\)[\s\S]*?end \$function\$;/i)[0]);
 await sql("insert into supplier_rncp_reports(folio,organization_id,supplier_id,status,source_kind,report_date,classification) values "+
  ["('RNCP0040','closed','historical')","('RNCP0041','draft','native')","('RNCP0042','submitted','native')","('RNCP0043','submitted','native')","('RNCP-TEST-999','submitted','native')"].map(row=>{
   const [f,st,kind]=row.slice(1,-1).split(",");
   return "("+f+",'"+org+"','"+s+"',"+st+","+kind+",'2025-01-02','Hilo')";
  }).join(","));
 await sql("update supplier_rncp_reports set deleted_at=now(),portal_visible=false,delete_reason='Prueba de registro',finding_type='PRUEBA de control',submitted_at=now() where folio='RNCP0043'");
 await sql("insert into organizations(id,kind,name,code,active,owning_organization_id) values('20000000-0000-4000-8000-000000000003','supplier','Synthetic supplier C','PR00003',true,'"+org+"')");
 await sql("insert into supplier_rncp_reports(folio,organization_id,supplier_id,status,source_kind,submitted_at) values('RNCP0039','"+org+"','20000000-0000-4000-8000-000000000003','submitted','native',now())");
 await sql("insert into file_objects(original_name,object_path,resource_id,workspace_id,resource_type) select 'fixture.png','photo/'||n,id,organization_id,'supplier_rncp_initial_photo' from supplier_rncp_reports cross join generate_series(1,6) n where folio='RNCP0039'");
 await sql(original.slice(0,original.indexOf("-- Keep all deployed")));
 await sql("create trigger zz_iq_rncp_flow_guard before insert or update on supplier_rncp_reports for each row execute function iq_rncp_flow_guard()");
 await sql(mig("20261229215900_rncp_conciliacion_registro"));
 const review=async()=> (await one("select iq_rncp_series_review() as state")).state;
 const next=async()=> (await review()).next;
 assert.equal(await next(),"RNCP0044");
 const drafts=(await db.query("insert into supplier_rncp_reports(folio,organization_id,source_kind,classification,created_at) select 'RNCP9999','"+org+"','native','Hilo',now()-interval '2 years' from generate_series(1,10) returning id,folio")).rows;
 assert.ok(drafts.every(r=>r.folio===null));
 const ids=drafts.map(r=>r.id);
 const submit=id=>"update supplier_rncp_reports set status='submitted',submitted_at=now() where id='"+id+"' returning folio";
 await sql("update supplier_rncp_reports set finding_type='saved' where status='draft';update supplier_rncp_reports set deleted_at=now() where id='"+ids[2]+"'");
 assert.equal(await next(),"RNCP0044");
 const pause=async flag=>sql("select iq_rncp_series_pause('"+(await review()).version+"',"+flag+",'Synthetic review')");
 await pause(true);
 await assert.rejects(one(submit(ids[1])),/RNCP_SERIES_PAUSED/);
 await sql("update supplier_rncp_reports set description='works' where id='"+ids[1]+"'");
 await sql("set test.deny='configurar_modulo'");
 await assert.rejects(review(),/RNCP_FORBIDDEN/);
 await sql("set test.deny=''");
 const stage=async (n,kind,ruling)=>{
   const state=await review(),label="RNCP00"+n;
   const key=crypto.randomUUID(), fileId=crypto.randomUUID(), hash=String(n).repeat(32);
   const prior=state.reports.find(r=>r.folio===label||r.legacy===label)?.id;
   const identity={folio:label,supplierCode:"PR00001",ambiguous:false,reportDate:"2025-01-02"};
   const path="rncp-originals/"+org+"/"+actor+"/"+fileId+"/fixture.pdf";
   await sql("insert into storage.objects(bucket_id,name) values('integraq-private','"+path+"');select iq_rncp_register_original('"+JSON.stringify({id:fileId,name:"fixture.pdf",path,sizeBytes:100,sha256:hash,mimeType:"application/pdf",identity})+"'::jsonb,null)");
   const plan={reason:"Synthetic quality review",version:state.version,rows:[{kind,ruling,sequence:n,folio:label,prior,fileId,identity,pdfHash:hash,source:hash,row:1,material:"Hilo",defect:"Synthetic defect",historicalStatus:"Cerrado",supplierId:s,supplierName:"Synthetic supplier A",supplierCode:"PR00001",actionType:"Immediate",reportDate:identity.reportDate,original:[]}]};
   await sql("select iq_rncp_prepare_series('"+key+"','"+org+"','"+actor+"','"+JSON.stringify(plan)+"')");
   return ()=>one("select iq_rncp_apply_series('"+key+"',true) as receipt");
 };
 const first=await stage(44,"insert");
 const receipt=await first();
 assert.deepEqual(await first(),receipt);
 assert.equal(await next(),"RNCP0045");
 await (await stage(41,"draft"))();
 assert.equal((await one("select count(*)::int as total from supplier_rncp_reports where status='draft' and deleted_at is not null")).total,2);
 await (await stage(43,"test"))();
 await assert.rejects(one("update supplier_rncp_reports set deleted_at=null where folio like 'TEST-%' returning id"),/RNCP_TEST_ISOLATED/);
 await assert.rejects((await stage(42,"draft"))(),/RNCP_PROTECTED/);
 assert.equal((await one("select count(*)::int as total from file_objects where resource_type='supplier_rncp_original'")).total,3);
 assert.equal(await next(),"RNCP0045");
 const originalOwner=(await review()).reports.find(r=>r.folio==="RNCP0039");
 assert.equal(originalOwner.photos,6);
 const rectify=await stage(39,"rectify","RNCP0039");
 await rectify();
 const after=(await review()).reports;
 const archived=after.find(r=>r.id===originalOwner.id);
 assert.ok(archived.retired && archived.folio==="ARCH-"+originalOwner.id && archived.photos===6);
 const actual=after.find(r=>r.folio==="RNCP0039");
 assert.ok(actual.supplierId===s && actual.photos===0 && actual.pdfs.length===1 && actual.id!==originalOwner.id);
 await assert.rejects(one("update supplier_rncp_reports set deleted_at=null where folio like 'ARCH-%' returning id"),/RNCP_TEST_ISOLATED/);
 const stale=await stage(45,"insert");
 await pause(false);
 await assert.rejects(stale(),/RNCP_STALE/);
 await sql("begin;"+submit(ids[4])+";rollback;");
 assert.equal(await next(),"RNCP0045");
 assert.equal((await one(submit(ids[7]))).folio,"RNCP0045");
 assert.equal((await one(submit(ids[0]))).folio,"RNCP0046");
 assert.equal((await one(submit(ids[0]))).folio,"RNCP0046");
 assert.equal(await next(),"RNCP0047");
 await sql("update supplier_rncp_reports set deleted_at=now() where id='"+ids[0]+"'");
 assert.equal(await next(),"RNCP0047");
 await assert.rejects(one("update supplier_rncp_reports set folio='RNCP0048' where folio='RNCP0045' returning id"),/RNCP_FOLIO_IMMUTABLE/);
 assert.equal((await one("select count(*)::int as total from supplier_rncp_notification_outbox")).total,0);
 assert.equal((await one("select integraq_private.rncp_label(10000) label")).label,"RNCP10000");
 if(parallel) {
   const issued=await Promise.all([one(submit(ids[5])),one(submit(ids[6]))]);
   assert.deepEqual(issued.map(r=>r.folio).sort(),["RNCP0047","RNCP0048"]);
   assert.equal(await next(),"RNCP0049");
   console.log("PASS: separate PostgreSQL sessions register different drafts consecutively.");
 }
 console.log("PASS: isolated RNCP series, ten drafts, delayed registration, rollback, conflicts, pause, history, PDFs, permissions, replays.");
} catch(e) { console.error(e.message,e.where,e.detail);process.exitCode=1; }
finally { await db.close(); }
