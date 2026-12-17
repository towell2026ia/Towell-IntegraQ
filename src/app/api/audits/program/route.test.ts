import { beforeEach, expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { loadDirectory } from "@/lib/audits/directory";
import { processTree, titular } from "@/lib/organization-data";
import { emptyAuditDraft, auditPerson, withAuditTeam } from "@/lib/audit-data";
import { POST } from "@/app/api/workspace-data/intake/route";
import { PATCH } from "@/app/api/processes/[processId]/relations/route";
import { GET, PUT } from "./route";

vi.mock("server-only", () => ({}));
const db = vi.hoisted(() => ({ session: vi.fn(), from: vi.fn(), rpc: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => db }));
vi.mock("@/lib/supabase/auth-session", () => ({ getAuthenticatedSession: db.session }));

const admin = { ...activeSession, authUserId:"actor", userType:"Administrador" as const,
  workspaceMode:"production" as const, organizationId:"own" };
const process = { id:"P-01",name:"Igual",organization_id:"own",active:true,level:"process",
  include_in_audit_program:true,scope:"included",validation_status:"draft" };
const job = {id:"root", name:"Puesto",organization_id:"own",active:true,level:1};
const user = {id:"actor",full_name:"Titular de prueba",position_id:"root",organization_id:"own",
  status:"active",user_type:"internal",workspace_mode:"production"};
const url = "https://integraq.test/api/audits/program";
type Row = Record<string,unknown>;
let tables: Record<string,Row[]>;
beforeEach(() => {
  vi.clearAllMocks();
  db.session.mockResolvedValue(admin);
  db.rpc.mockReturnValue({single:async () => ({data:{id:"stored"}})});
  tables = {
    organizations:[{id:"own",name:"Empresa"}],
    processes:[process,{...process,id:"sub",level:"subprocess",parent_id:"P-01"},
      {...process,id:"disabled",include_in_audit_program:false},{...process,id:"other",organization_id:"foreign"}],
    profiles:[user,{...user,id:"inactive",status:"inactive"},{...user,id:"other",organization_id:"foreign"}],
    positions:[job,{...job,id:"child",level:2,parent_id:"root"},{...job,id:"unrelated"}],
    position_process_permissions:[{position_id:"child",process_id:"P-01",relationship:"support"},
      {position_id:"root",process_id:"P-01",relationship:"owner"}],
    areas:[],audit_program_year_details:[],
  };
  db.from.mockImplementation((table:string) => {
    let rows = tables[table];
    let changes: Row | undefined;
    const result = () => {
      if (changes) rows.forEach(r => Object.assign(r,changes));
      return {data:rows[0] ?? null,error:null};
    };
    const builder = {
      select:()=>builder,
      eq(key:string,value:unknown) { rows=rows.filter(r=>r[key]===value); return builder; },
      in(key:string,values:unknown[]) { rows=rows.filter(r=>values.includes(r[key])); return builder; },
      order:()=>({data:rows,error:null}),
      insert(row:Row) {rows.push(row); rows=[row]; return builder;},
      update(row:Row) { changes=row; return builder; },
      single:result,maybeSingle:result,
      get data(){return rows;}, error:null,
    };
    return builder;
  });
});

it("lists real people and eligible processes by ID including subprocesses",async()=>{
  const data=await (await GET(new Request(url+"?directory=1"))).json();
  expect(data.users).toEqual([{id:user.id,name:user.full_name,position:job.name,organization:"Empresa"}]);
  expect(data.processes.map((p:Row)=>p.id)).toEqual(["P-01","sub"]);
  db.session.mockResolvedValue({...admin,userType:"Usuario interno",assignedProcessIds:["sub"],
    moduleActionPermissions:[{moduleId:"audits",action:"manage"}]});
  expect((await (await GET(new Request(url+"?directory=1"))).json()).processes).toHaveLength(1);
});

it("preserves actual parents, vacancies, changes of holder and pending scope",async()=>{
  const current=await loadDirectory(admin,"processes");
  const tree=processTree(current.positions!,"P-01");
  expect(tree.get("")?.map(p=>p.id)).toEqual(["root"]);
  expect(tree.get("root")?.map(p=>p.id)).toEqual(["child"]);
  expect(titular(tree.get("root")![0])).toBe("Vacante");
  expect(current.processes?.[0]).toMatchObject({owner:user.full_name,status:"Borrador",scope:"Incluido"});
  tables.profiles[0]={...user,position_id:"child"};
  tables.processes[0]={...process,scope:"pending"};
  const refreshed=await loadDirectory(admin,"processes");
  expect(refreshed.processes?.[0]).toMatchObject({owner:"Vacante",scope:"Por definir"});
  expect(titular(refreshed.positions!.find(p=>p.id==="child")!)).toBe(user.full_name);
});

it("scopes process changes by authorized organization, preserves existing selections",async()=>{
  const request=(processId:string)=>PATCH(new Request(url,{method:"PATCH",body:JSON.stringify({included:false})}),
    {params:Promise.resolve({processId})});
  tables.processes[0]={...process};
  expect((await request("other")).status).toBe(409);
  expect((await request("P-01")).status).toBe(200);
  expect(tables.processes[0].include_in_audit_program).toBe(false);
  expect(tables.processes[3].include_in_audit_program).toBe(true);
  db.session.mockResolvedValue({...admin,userType:"Usuario interno"});
  expect((await request("sub")).status).toBe(403);
});

const year={year:2026,risks:[{risk:"Demora",action:"Preparar"}],resources:"Tiempo\nEquipo",revision:0};
const put=(body:object)=>PUT(new Request(url,{method:"PUT",body:JSON.stringify(body)}));
it("round trips the annual supplement by session organization and year and rejects stale updates",async()=>{
  expect((await put({...year,organization_id:"foreign"})).status).toBe(200);
  expect(tables.audit_program_year_details[0]).toMatchObject({organization_id:"own",updated_by:"actor"});
  const read=async(y:number)=>(await GET(new Request(url+"?year="+y))).json();
  expect(await read(2026)).toMatchObject({...year,revision:1});
  expect(await read(2025)).toMatchObject({risks:[],resources:"",revision:0});
  expect((await put({...year,revision:1,risks:[]})).status).toBe(200);
  expect((await put({...year,revision:1})).status).toBe(409);
  expect((await read(2026)).risks).toEqual([]);
  expect((await put({...year,resources:false})).status).toBe(400);
});

it("keeps external, demo and read-only sessions out of management",async()=>{
  for (const current of [{...admin,userType:"Cliente"},{...admin,workspaceMode:"demo"},
    {...admin,userType:"Usuario interno",moduleActionPermissions:[{moduleId:"audits",action:"view"}]}]) {
    db.session.mockResolvedValue(current);
    expect((await put(year)).status).toBe(403);
    expect((await GET(new Request(url+"?directory=1"))).status).toBe(403);
  }
  expect(db.from).not.toHaveBeenCalled();
});

it("snapshots a manual lead without inventing an account and validates linked IDs before issuing a code",async()=>{
  const person = {...auditPerson(),mode:"manual" as const,name:"Visitante"};
  const team = withAuditTeam(emptyAuditDraft(),person,[]);
  const submit=(payload:Row)=>POST(new Request("https://integraq.test/api/workspace-data/intake?module=audits",{
    method:"POST",body:JSON.stringify({id:"11111111-1111-4111-8111-111111111111",revision:0,command:"register",
      payload:{...team,title:"Prueba",processIds:["P-01","sub"],standards:["ISO 9001"],scope:"Programa",
        scheduleType:"pending",origin:"annual_plan",entityKind:"internal",auditType:"internal",...payload}})}));
  expect((await submit({processIds:["other"]})).status).toBe(403);
  expect((await submit({responsible:{...person,userId:"actor"}})).status).toBe(400);
  expect(db.rpc).not.toHaveBeenCalled();
  expect((await submit({responsibleUserId:"spoof",participantIds:["other"]})).status).toBe(200);
  expect(db.rpc.mock.calls[0][1].p_payload).toMatchObject({responsibleUserId:"",participantIds:[],responsibleName:person.name});
});
