import type { CorrectiveAction } from "@/lib/types";

export type A3Issue = {stage:number;field:string;message:string};
export function linkIssues(action:Pick<CorrectiveAction,"a3"|"problem"|"owner"|"ownerId"|"dueDate"|"processId"|"title"|"area"|"source">) {
  const issues:A3Issue[]=[];
  const requireField=(value:unknown,stage:number,field:string,label:string,prefix="")=>{
    if(typeof value!=="string" || !value.trim())issues.push({stage,field,message:prefix+"Falta "+label});
  };
  const a=action.a3;
  requireField(a?.descriptiveTitle||action.title,0,"title","título");
  requireField(action.problem?.trim().length>=15?action.problem:"",0,"problem","descripción del problema (15 caracteres)");
  if(action.source==="sgc" || !action.area?.trim())requireField(action.processId,0,action.source==="internal"?"area":"processId","proceso o área");
  requireField(action.owner && action.ownerId,0,"owner","seleccionar al responsable del análisis en el catálogo");
  requireField(action.dueDate,0,"dueDate","fecha compromiso");
  requireField(a?.severityJustification,1,"severityJustification","justificación de severidad");
  const questions={what:"qué",why:"por qué",where:"dónde",when:"cuándo",who:"quién",how:"cómo",howMuch:"cuánto"};
  for(const key of Object.keys(questions) as (keyof typeof questions)[]) requireField(a?.fiveW2H?.[key],2,"fiveW2H."+key,"5W2H · "+questions[key]);
  if((a?.brainstorm?.filter(v=>v.trim()).length??0)<3)issues.push({stage:3,field:"ideas",message:"Se requieren tres ideas"});
  if((a?.causeItems?.filter(c=>c.category && c.text.trim()).length??0)<3)issues.push({stage:4,field:"causes",message:"Se requieren tres causas clasificadas"});
  requireField(a?.nonDetectionCause,5,"nonDetectionCause","causa de no detección");
  requireField(a?.rootCause,5,"rootCause","causa raíz");
  for(const key of ["rootCauseWhys","nonDetectionWhys"] as const){
    const values=a?.[key]??[];
    if(values.filter(v=>v.trim()).length<3)issues.push({stage:6,field:key+"."+Math.max(0,values.findIndex(v=>!v.trim())),message:"Faltan porqués de "+(key==="rootCauseWhys"?"causa raíz":"no detección")});
  }
  if(!a?.plans?.length)issues.push({stage:7,field:"plans",message:"Falta una acción correctiva"});
  const fields={description:"acción correctiva",causeCategory:"M del Ishikawa",causeId:"causa relacionada",ownerUserId:"responsable del catálogo",dueDate:"fecha compromiso",expectedResult:"resultado esperado",completionEvidence:"evidencia requerida",effectivenessMethod:"método de efectividad"};
  a?.plans?.forEach((p,i)=>{
    for(const field of Object.keys(fields) as (keyof typeof fields)[]){
      const value=field==="causeId" && !a.causeItems?.some(c=>c.id===p.causeId && c.category===p.causeCategory && c.text.trim()===p.cause?.trim())?"":p[field];
      requireField(value,7,"plans."+p.id+"."+field,fields[field],"Acción "+(i+1)+" · ");
    }
  });
  return issues;
}
