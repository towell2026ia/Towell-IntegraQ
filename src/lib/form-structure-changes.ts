import type { AppFormDefinition, AppFormField } from "./form-data";
import { fieldCount, fieldId, plain, strings, validType } from "./form-import-data";

export const actions=["add","rename","move","required","type","options","remove"] as const;
export type Change = {
  action: typeof actions[number]; target:string; value:string;
  required:boolean; options:string[]; position:number; evidence:string;
};
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
const invalid=()=>new Error("La propuesta contiene cambios ambiguos o ajenos a la instrucción. Indica el campo y el cambio exactos.");
export function checkedFields(value:unknown):AppFormField[] {
  if(!Array.isArray(value)) throw invalid();
  fieldCount(value.length);
  const ids=new Set<string>();
  return value.map(f=>{
    if(!f || typeof f.id!=="string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(f.id) || ids.has(f.id) ||
       typeof f.label!=="string" || !f.label.trim() || !validType(f.type) || typeof f.required!=="boolean" ||
       (f.unit!=null && typeof f.unit!=="string") || (f.options!=null && !strings(f.options))) throw invalid();
    ids.add(f.id);
    return {id:f.id,label:f.label,type:f.type,required:f.required,...(f.unit?{unit:f.unit}:{}),...(f.options?{options:f.options}:{})};
  });
}

export function applyChanges(fields:AppFormField[], raw:unknown, instruction:string, administrator:boolean) {
  if(!Array.isArray(raw) || raw.length>400 || !raw.length) throw invalid();
  const next=[...fields], changes:string[]=[], warnings:string[]=[];
  const edited=new Set<string>();
  const query=plain(instruction);
  for(const op of raw as Change[]) {
    if(!op || !actions.includes(op.action) || typeof op.target!=="string" || typeof op.value!=="string" ||
      typeof op.evidence!=="string" || !op.evidence.trim() || !query.includes(plain(op.evidence)) ||
      !strings(op.options) || !Number.isInteger(op.position) || typeof op.required!=="boolean") throw invalid();
    const value=op.value.trim();
    const options=op.options.map(item=>item.trim());
    const phrase=plain(op.evidence);
    const position=op.position-1;
    const requires=()=> {
      if(op.required ? !/obligatori|requerid|necesari|indispensable|exig/.test(phrase) : !/opcional|no obligatori|deja de ser|no requerid|quita.*obligator/.test(phrase)) throw invalid();
    };
    const previousOptions=fields.find(f=>f.id===op.target)?.options??[];
    if(options.some(item=>!query.includes(plain(item)) && !previousOptions.includes(item)) || new Set(options).size!==options.length) throw invalid();
    if(op.action==="add") {
      // target is the type of the new field. It is never an id supplied by the model.
      if(!value || !validType(op.target) || !query.includes(plain(value)) ||
        !/agreg|anad|inclu|insert|crea|incorp|suma/.test(phrase) ||
        (op.target==="select")!==Boolean(options.length) ||
        position>=next.length+1 || position< -1 || next.some(f=>plain(f.label)===plain(value))) throw invalid();
      if(op.required) requires();
      next.splice(position<0?next.length:position,0,{id:fieldId(),type:op.target,label:value,required:op.required,...(options.length?{options}:{})});
      changes.push("Se agregó «"+value+"».");
      continue;
    }
    const original=fields.find(f=>f.id===op.target);
    const i=next.findIndex(f=>f.id===op.target);
    const key=op.target+":"+op.action;
    if(!original || i<0 || edited.has(key)) throw invalid();
    edited.add(key);
    const label=plain(original.label);
    const short=label.split(" · ").at(-1)!;
    if(!query.includes(label) && !query.includes("id "+plain(original.id)) &&
       !(query.includes(short) && fields.filter(f=>plain(f.label).split(" · ").at(-1)===short).length===1) &&
       !query.includes("campo "+(fields.indexOf(original)+1))) throw invalid();
    const f=next[i];
    switch(op.action) {
      case "remove":
        if(!administrator || !/retir|elimin|quit|suprim|borr|remuev/.test(phrase) || /no (?:retir|elimin|quit|suprim|borr)/.test(phrase)) throw invalid();
        next.splice(i,1);
        changes.push("Se retiró «"+f.label+"» de la propuesta.");
        break;
      case "move":
        if(position<0 || position>=next.length || !/muev|mov|pon|coloc|orden|antes|despues|lugar|posicion|inicio|final|primer|ultim/.test(phrase)) throw invalid();
        next.splice(i,1); next.splice(position,0,f);
        changes.push("«"+f.label+"» pasa a la posición "+op.position+".");
        break;
      case "rename":
        if(!value || !query.includes(plain(value)) || !/cambi|renombr|llam|sustitu|reempla|nombre|etiquet/.test(phrase)) throw invalid();
        next[i]={...f,label:value};
        changes.push("«"+f.label+"» ahora se llama «"+value+"».");
        break;
      case "required":
        requires();
        next[i]={...f,required:op.required};
        changes.push("«"+f.label+"» queda "+(op.required?"obligatorio.":"opcional."));
        break;
      case "type":
        if(!validType(value) || !/text|numer|cantidad|lista|selecci|fecha|area|decimal|entero/.test(phrase) ||
          (value==="select")!==Boolean(options.length)) throw invalid();
        if(value!==f.type) warnings.push("Cambio de tipo en «"+f.label+"». Las respuestas previas mantendrán su tipo original.");
        next[i]={id:f.id,label:f.label,type:value,required:f.required,...(value==="number" && f.unit?{unit:f.unit}:{}),...(options.length?{options}:{})};
        changes.push("Se actualizó el tipo de «"+f.label+"».");
        break;
      case "options":
        if(f.type!=="select" || !options.length || !/opcion|lista|valor|alternativa/.test(phrase)) throw invalid();
        if(/agreg|anad|inclu|incorp/.test(phrase) && !/retir|elimin|quit|reempla|sustitu/.test(phrase) &&
          previousOptions.some(option=>!options.includes(option))) throw invalid();
        next[i]={...f,options};
        changes.push("Se actualizaron las opciones de «"+f.label+"».");
        break;
    }
  }
  fieldCount(next.length);
  return {fields:next,warnings,changes};
}

export function dependencyWarnings(form:AppFormDefinition, fields:AppFormField[]) {
  const dashboard=form.dashboard;
  const used=[dashboard.categoryField,dashboard.metricField,...dashboard.insights.map(item=>item.fieldId)];
  return form.fields.filter(f=>{
    const updated=fields.find(x=>x.id===f.id);
    return used.includes(f.id) && (!updated || updated.type!==f.type || !same(f.options,updated.options));
  }).map(f=>"El Dashboard usa «"+f.label+"». Se conserva el cálculo histórico. Revisa la configuración antes de publicar.");
}

// Three-way application also works backwards for undo. Manual edits always win.
export function mergeFields(base:AppFormField[], proposal:AppFormField[], current:AppFormField[]) {
  const old=new Map(base.map(f=>[f.id,f])), goal=new Map(proposal.map(f=>[f.id,f]));
  const common=(list:AppFormField[])=>list.filter(f=>old.has(f.id)&&goal.has(f.id)&&current.some(x=>x.id===f.id)).map(f=>f.id);
  let skipped=false;
  const merged=current.flatMap(f=>{
    const before=old.get(f.id), after=goal.get(f.id);
    if(!before) return [f];
    if(!after) {
      if(same(f,before)) return [];
      skipped=true; return [f];
    }
    const out={...f};
    for(const keys of [["label"],["required"],["type","options","unit"]] as const){
      if(keys.every(k=>same(before[k],after[k]))) continue;
      if(keys.some(k=>!same(f[k],before[k]))) {skipped=true;continue;}
      for(const k of keys) {
        if(after[k]===undefined) delete out[k];
        else Object.assign(out,{[k]:after[k]});
      }
    }
    return [out];
  });
  if(!same(common(base),common(proposal))){
    if(same(common(base),common(current))){
      const order=common(proposal).map(id=>merged.find(f=>f.id===id)!);
      merged.forEach((f,i)=>{if(old.has(f.id)&&goal.has(f.id)) merged[i]=order.shift()!;});
    } else skipped=true;
  }
  proposal.forEach((f,i)=>{
    if(old.has(f.id) || merged.some(x=>x.id===f.id)) return;
    const following=proposal.slice(i+1).find(x=>merged.some(y=>y.id===x.id));
    merged.splice(following?merged.findIndex(x=>x.id===following.id):merged.length,0,f);
  });
  return {fields:merged,skipped};
}
