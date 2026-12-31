import type { AuditWorkspace, SupplierAudit } from "./model";

export interface AuditControl {
  initial?: string;
  programmedAt?:string;
  parent?: string;
  place?: string;
  mode?: string;
  moves?: number;
  lastAction?: string;
  proposal?: {date:string; requester:string; reason:string; note?:string};
  retiredActions?: string[];
  refusal?: {date:string; reason:string; reference:string; score:0; year:number; month:number; supplier:string};
  response?: {date:string; type:string; answer:string; channel:string; note:string; attempts?:string; next?:string; reason:string};
}

export const actions = {
  edit:"Editar datos", correct:"Corregir fecha capturada", move:"Reagendar", propose:"Solicitar cambio de fecha",
  response:"Registrar respuesta", decline:"Descartar propuesta", refuse:"Proveedor no aceptó la auditoría",
  rectify:"Rectificar negativa", cancel:"Cancelar visita", withdraw:"Eliminar por error", restore:"Restaurar",
  link:"Vincular proveedor", follow:"Vincular con visita anterior", history:"Consultar historial",
  retireFile:"Retirar archivo", restoreFile:"Restaurar archivo", retireAction:"Retirar acción por error",
  unpublish:"Retirar publicación", publish:"Publicar revisión", manual:"Editar resultados",
} as const;
export type Action = keyof typeof actions;
export const isVisit = (e:SupplierAudit) => Boolean(e.actual_date || ["performed","completed"].includes(e.state));
export const activeAudit = (e:SupplierAudit) => !e.withdrawn_at && e.state !== "cancelled";
export function initialDate(event: SupplierAudit, data: AuditWorkspace) {
  const first = data.history.find(h=>h.resource_id===event.id && ["audit.created","audit.history.imported"].includes(h.action))?.new_value;
  return event.audit_control?.initial ?? first?.planned_date ?? first?.plannedDate ?? first?.week_start ?? event.planned_date ?? event.week_start ?? (event.calendar_month+"/"+event.calendar_year);
}

export function auditOutcomes(data:AuditWorkspace,year?:number,month?:number,supplierId?:string) {
  const results=new Map(data.results.map(r=>[r.audit_event_id,r]));
  const events=data.events.filter(e=>activeAudit(e) && (!year||e.calendar_year===year) && (!month||e.calendar_month===month)
    && (!supplierId||e.supplier_id===supplierId));
  const evaluated=events.flatMap(event=>{
    if(!event.supplier_id) return [];
    const refusal=event.state==="rejected"?event.audit_control?.refusal:undefined;
    if (refusal && (refusal.supplier!==event.supplier_id || refusal.year!==event.calendar_year || refusal.month!==event.calendar_month)) return [];
    const score=refusal?.score ?? (isVisit(event) ? results.get(event.id)?.score ?? event.manual_record?.record.score?.value : null);
    return score == null || !Number.isFinite(Number(score)) ? [] : [{event,score:Number(score),refusal}];
  }).sort((a,b)=>Number(Boolean(b.refusal))-Number(Boolean(a.refusal)));
  const rejected=new Map<string,typeof evaluated>();
  for (const row of evaluated) if(row.refusal) {
    const id=row.event.supplier_id!;
    rejected.set(id,[...(rejected.get(id)??[]),row]);
  }
  return {events,evaluated,rejected,mean:evaluated.length?evaluated.reduce((s,r)=>s+r.score,0)/evaluated.length:null};
}

export const outcomeLabel=(row:ReturnType<typeof auditOutcomes>["evaluated"][number])=>
  row.refusal?"0/100 · Negativa documentada":row.score+"/100 · Resultado técnico";
