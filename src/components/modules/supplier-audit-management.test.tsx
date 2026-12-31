// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { AuditManagement, jumpToAudit } from "./supplier-audit-management";
import { emptyManualRecord } from "@/lib/supplier-audits/manual";
import { auditOutcomes } from "@/lib/supplier-audits/management";
import type { AuditWorkspace } from "@/lib/supplier-audits/model";
import { SupplierAuditDialog, SupplierAuditCalendar, SupplierAuditResults } from "./supplier-audit-calendar";
import type { SupplierAuditDirectory } from "@/hooks/use-supplier-audits";
import type { SupplierAudit } from "@/lib/supplier-audits/model";

vi.mock("./document-preview-viewer", () => ({ DocumentPreviewViewer: () => null }));
vi.mock("./supplier-audit-manual", () => ({ SupplierAuditManual: () => null }));
Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT:true});
for(const administrator of [true,false]) for(const linked of [true,false]) {
  it(`A01 · ${administrator?"Administrador":"Auditor de Calidad"} · ${linked?"alta":"histórico"}`, async()=>{
    const host = document.createElement("div"), root = createRoot(host);
    const event = {id:"audit", calendar_year:2027,calendar_month:1,date_precision:"date",planned_date:"2027-01-11",state:"scheduled",supplier_id:linked?"test":null,historical_supplier_name:"Original",revision:1} as SupplierAudit;
    const directory: SupplierAuditDirectory={data:{events:[event],files:[],history:[],results:[],canManage:administrator,canOperate:true,administrator,suppliers:[{id:"test",code:"X",name:"Prueba",active:true,owning_organization_id:null,contact_name:null,contact_email:null,metadata:{},updated_at:""}]},refresh:vi.fn(),loading:false,error:""};
    await act(async()=>root.render(<SupplierAuditDialog directory={directory} focus={{year:2027,month:1,id:event.id}} onClose={vi.fn()} />));
    const button=(s:string)=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent?.includes(s))!;
    await act(async()=>button("Reagendar").click());
    expect(host.querySelector<HTMLInputElement>('form input[name="date"]')?.disabled).toBe(false);
    expect(host.querySelector("form select[name=supplierId]")).toBeNull();
    expect(Boolean(button("Vincular proveedor"))).toBe(!linked);
    await act(async()=>root.unmount());
  });
}

it("A14–15 · cinco proveedores, tres citas y dos resultados en el mismo periodo", async()=>{
  const make=(n:number,partial:Partial<SupplierAudit>)=>({id:"e"+n,calendar_year:2027,calendar_month:2,date_precision:"date",planned_date:"2027-02-05",supplier_id:"s"+n,state:"pending",revision:1,...partial}) as SupplierAudit;
  const events=[make(1,{state:"performed",actual_date:"2027-02-05"}),make(2,{state:"rejected",audit_control:{refusal:{date:"2027-01-01",score:0,reason:"Negativa",reference:"PR-123",year:2027,month:2,supplier:"s2"}}}),make(3,{})];
  const data={events,results:[{audit_event_id:"e1",score:90}],files:[],history:[],canOperate:true,suppliers:Array.from({length:5},(_,i)=>({id:"s"+(i+1),name:"Ficticio "+(i+1),metadata:{}}))} as unknown as AuditWorkspace;
  const directory={data,loading:false,error:"",refresh:vi.fn()};
  const {evaluated,rejected,mean}=auditOutcomes(data,2027,2);
  expect(evaluated.map(x=>x.score)).toEqual([0,90]);expect(rejected.size).toBe(1);expect(mean).toBe(45);
  expect(auditOutcomes(data,2027,2,"s5").mean).toBeNull();
  const host=document.createElement("div"),root=createRoot(host);
  await act(async()=>root.render(<><SupplierAuditCalendar directory={directory} onOpen={vi.fn()}/><SupplierAuditResults directory={directory} onOpen={vi.fn()}/></>));
  await act(async()=>jumpToAudit(events[0]));
  expect(host.querySelectorAll("[aria-pressed]")).toHaveLength(12);
  expect(host.querySelectorAll("[data-state=rejected]")).toHaveLength(1);
  expect(host.textContent).toContain("3 citas válidas · 2 resultados · Promedio 45/100");
  expect(host.textContent).toContain("0/100 · Negativa documentada");
  expect(host.textContent).not.toContain("Ficticio 4");
  expect(host.textContent).not.toContain("Ficticio 5");
  expect(auditOutcomes({...data,events:[events[1],{...events[1],id:"other"},events[0]]}).rejected.get("s2")).toHaveLength(2);
  const withdrawn={...events[1],withdrawn_at:"2027-02-02"};
  expect(auditOutcomes({...data,events:[events[0],withdrawn,{...events[2],state:"cancelled"}]}).mean).toBe(90);
  await act(async()=>root.unmount());
});

it("A17 · cancelar la advertencia no escribe. Confirmar envía una sola solicitud",async()=>{
  const host=document.createElement("div"),root=createRoot(host);
  const e={id:"a",state:"scheduled",revision:1,calendar_year:2027,calendar_month:2,planned_date:"2027-02-05",supplier_id:"s",created_at:"2026-01-01"} as SupplierAudit;
  const data={canOperate:true,events:[e],files:[],results:[],history:[],suppliers:[{id:"s",name:"Prueba"}]} as unknown as AuditWorkspace;
  const fetcher=vi.fn(async()=>Response.json({action:"refuse"}));vi.stubGlobal("fetch",fetcher);
  try {
    await act(async()=>root.render(<AuditManagement data={data} event={e} selection={{action:"response"}} open={vi.fn()} close={vi.fn()} refresh={vi.fn()} onClose={vi.fn()}/>));
    const input=(n:string)=>host.querySelector<HTMLInputElement>("[name="+n+"]")!;
    const submit=async()=>act(async()=>{host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});
    await act(async()=>{input("answer").value="refuse";input("answer").dispatchEvent(new Event("change",{bubbles:true}));});
    expect(input("note").value).toBe("");
    input("when").value="2026-12-01";input("note").value="Se declina la auditoría";input("channel").value="Correo";
    input("reference").value="FOLIO-123";input("reason").value="Declinación acreditada";
    await submit();
    expect(host.textContent).toContain("Confirmar negativa y aplicar 0");
    await act(async()=>Array.from(host.querySelectorAll("button")).find(b=>b.textContent==="Volver")!.click());
    expect(fetcher).not.toHaveBeenCalled();
    await submit();await submit();
    expect(fetcher).toHaveBeenCalledTimes(1);
  } finally {vi.unstubAllGlobals();await act(async()=>root.unmount());}
});

it("A08 · rectificar requiere una referencia nueva y una confirmación separada", async()=>{
  const host=document.createElement("div"),root=createRoot(host);
  const e={id:"a",state:"rejected",calendar_year:2027,calendar_month:2,supplier_id:"s",revision:5,
    audit_control:{refusal:{supplier:"s",year:2027,month:2,score:0,reference:"FOLIO-1",date:"2026-12-01"}}} as SupplierAudit;
  const data={canOperate:true,events:[e],files:[],history:[],results:[],suppliers:[{id:"s",name:"Prueba"}]} as unknown as AuditWorkspace;
  const fetcher=vi.fn<(url:string,init:RequestInit)=>Promise<Response>>().mockResolvedValue(Response.json({action:"rectify"}));
  vi.stubGlobal("fetch",fetcher);
  try {
    await act(async()=>root.render(<AuditManagement data={data} event={e} selection={{action:"rectify"}} open={vi.fn()} close={vi.fn()} refresh={vi.fn()} onClose={vi.fn()}/>));
    host.querySelector<HTMLInputElement>("[name=reference]")!.value="CARTA-002";
    host.querySelector<HTMLTextAreaElement>("[name=reason]")!.value="Se aceptó la visita";
    const submit=async()=>act(async()=>{host.querySelector("form")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));});
    await submit();
    expect(fetcher).not.toHaveBeenCalled();
    await submit();
    expect(JSON.parse(String(fetcher.mock.calls[0][1].body))).toMatchObject({action:"rectify",revision:5,input:{reference:"CARTA-002",confirmed:true}});
  } finally {vi.unstubAllGlobals();await act(async()=>root.unmount());}
});

const cancelled = {
  id:"cita-11", revision:4, state:"cancelled", supplier_id:"s1",
  calendar_year:2027, calendar_month:1, planned_date:"2027-01-11", date_precision:"date",
} as SupplierAudit;
const withdrawalData = (administrator = false) => ({
  canManage:administrator, canOperate:true, administrator, events:[cancelled],
  files:[], history:[], results:[], suppliers:[{id:"s1",name:"Proveedor de prueba"}],
}) as unknown as AuditWorkspace;

async function withdrawalFixture(data:AuditWorkspace, fromDetail = false) {
  const host = document.createElement("div"), root = createRoot(host);
  const onOpen = vi.fn(), onClose = vi.fn();
  const refresh = vi.fn(async()=>{});
  const directory = {data, loading:false, error:"", refresh};
  const render = () => root.render(fromDetail ?
    <SupplierAuditDialog directory={directory} focus={{id:cancelled.id,year:2027,month:1}} onClose={onClose}/> :
    <SupplierAuditCalendar directory={directory} onOpen={onOpen}/>);
  await act(async()=>render());
  if (!fromDetail) await act(async()=>jumpToAudit(cancelled));
  const click = async (name:string) => act(async()=>{
    Array.from(host.querySelectorAll("summary,button")).find(el=>el.textContent?.trim()===name)!.dispatchEvent(
      new MouseEvent("click",{bubbles:true,cancelable:true}));
  });
  const choose = async (name:string, value:string) => act(async()=>{
    const field=host.querySelector<HTMLSelectElement>("select[name="+name+"]")!;
    field.value=value;field.dispatchEvent(new Event("change",{bubbles:true}));
  });
  const write = async (value:string) => act(async()=>{
    const field=host.querySelector<HTMLTextAreaElement>("textarea[name=reason]")!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value")!.set!.call(field,value);
    field.dispatchEvent(new Event("input",{bubbles:true}));
  });
  const submit = () => host.querySelector("form[data-withdrawal]")!.dispatchEvent(new Event("submit",{bubbles:true,cancelable:true}));
  const open = async()=>{await click(fromDetail ? "Más acciones" : "Acciones");await click("Eliminar por error");};
  return {host, open, click, write, choose, submit, render, onOpen, onClose, refresh,
    dispose:async()=>{vi.unstubAllGlobals();await act(async()=>root.unmount());}};
}

for (const admin of [true,false]) {
  it(`A09 · ${admin?"administrador":"auditor"} retira una cita cancelada sin abrir el expediente ni duplicar el envío`, async()=>{
    const data = withdrawalData(admin);
    const ui = await withdrawalFixture(data);
    const send = vi.fn<(url:string, init:RequestInit)=>Promise<Response>>()
      .mockResolvedValue(Response.json({id:cancelled.id,revision:5,action:"withdraw"}));
    vi.stubGlobal("fetch",send);
    try {
      await ui.open();
      expect(ui.onOpen).not.toHaveBeenCalled();
      expect(ui.host.querySelector('[role="dialog"]')).toBeNull();
      expect(ui.host.textContent).toContain("11/01/2027 · Cancelada");
      await ui.choose("cause","duplicate");
      expect(ui.host.textContent).toContain("No hay otra auditoría vigente");
      await ui.click("Volver");
      await ui.open();
      await ui.write("   abc   ");
      await act(async()=>{ui.submit();});
      expect(ui.host.textContent).toContain("5 a 2000 caracteres");
      expect(send).not.toHaveBeenCalled();
      await ui.write("  Alta accidental de prueba  ");
      await act(async()=>{ui.submit();ui.submit();});
      expect(send).toHaveBeenCalledTimes(1);
      expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({
        command:"manage",action:"withdraw",id:cancelled.id,revision:4,reason:"Alta accidental de prueba",
        input:{cause:"mistake",confirmed:true},
      });
      expect(ui.refresh).toHaveBeenCalledTimes(1);
      expect(ui.host.textContent).toContain("Retiro confirmado");
      expect(ui.host.textContent).toContain("Actualizar calendario");
      expect(ui.host.querySelector("form[data-withdrawal]")).toBeNull();
      data.events=[{...cancelled,revision:5,withdrawn_at:"2027-01-02T12:00:00Z"}];
      await act(async()=>ui.render());
      expect(ui.host.querySelector("[data-state=cancelled]")).toBeNull();
      await ui.click("Retiradas de programación (1)");
      expect(ui.host.textContent).toContain("Estado original: Cancelada");
    } finally {await ui.dispose();}
  });
}
it("A09 · la ficha exige un duplicado del mismo proveedor y conserva el motivo cuando hay conflicto",async()=>{
  const data = withdrawalData();
  data.events.push({...cancelled,id:"otro",state:"scheduled",supplier_id:"s2"},
    {...cancelled,id:"vigente",state:"scheduled"},{...cancelled,id:"baja",state:"scheduled",withdrawn_at:"2026-12-15"});
  const ui=await withdrawalFixture(data,true);
  const send=vi.fn<(url:string,init:RequestInit)=>Promise<Response>>()
    .mockResolvedValue(Response.json({error:"Otra persona guardó cambios."},{status:409}));
  vi.stubGlobal("fetch",send);
  try {
    await ui.open();
    await ui.choose("cause","duplicate");
    expect(Array.from(ui.host.querySelectorAll<HTMLOptionElement>("select[name=duplicate] option"),x=>x.value)).toEqual(["","vigente"]);
    await ui.write("Captura duplicada");
    await act(async()=>{ui.submit();});
    expect(send).not.toHaveBeenCalled();
    await ui.choose("duplicate","vigente");
    await act(async()=>{ui.submit();});
    expect(JSON.parse(String(send.mock.calls[0][1].body)).input).toEqual({cause:"duplicate",duplicate:"vigente",confirmed:true});
    expect(ui.host.textContent).toContain("Otra persona guardó cambios.");
    expect(ui.host.querySelector<HTMLTextAreaElement>("textarea")!.value).toBe("Captura duplicada");
    expect(ui.host.textContent).not.toContain("Confirmar retiro");
    expect(ui.onClose).not.toHaveBeenCalled();
    expect(ui.refresh).not.toHaveBeenCalled();
  } finally {await ui.dispose();}
});
it("A09 · una acción pendiente explica el bloqueo y no permite enviar",async()=>{
  const data=withdrawalData();
  const record=emptyManualRecord();
  record.actions.push({id:"x",description:"Corregir expediente",status:"pending",responsibleName:"Prueba",
    commitmentDate:"2027-02-05",completedDate:null,evidenceFileIds:[]});
  data.events=[{...cancelled,manual_record:{record}}];
  const ui=await withdrawalFixture(data);
  const send=vi.fn();vi.stubGlobal("fetch",send);
  try {
    await ui.open();
    expect(ui.host.textContent).toContain("Hay acciones abiertas");
    expect(ui.host.textContent).not.toContain("Confirmar retiro");
    await act(async()=>{ui.submit();});
    expect(send).not.toHaveBeenCalled();
  } finally {await ui.dispose();}
});
