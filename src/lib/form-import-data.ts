import type { AppFormField, AppFormFieldType } from "@/lib/form-data";

export const fieldLimit = 200;
export const fileLimit = 15 * 1024 * 1024;
export const fieldTypes = ["text","number","date","select","textarea"] as const;
export type FormImportSource = "excel" | "image" | "description";

export interface FormImportDraft {
  sourceType: FormImportSource;
  sourceName: string;
  sheetName?: string;
  registrationNumber: string;
  name: string;
  fields: AppFormField[];
  warnings: string[];
}

export function plain(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
export function fieldCount(count: number) {
  if (count > fieldLimit) throw new Error("Se detectaron "+count+" campos. El máximo es 200. Divide la estructura antes de importar. No se recortaron campos.");
  if (!count) throw new Error("No se identificaron campos legibles. Revisa las etiquetas del formato.");
}
export function validType(value: unknown): value is AppFormFieldType {
  return fieldTypes.some(type => type === value);
}
export function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v=> typeof v === "string" && v.trim() && v.length<=2000);
}
export function fieldId(){
  return "f_"+crypto.randomUUID().replaceAll("-","");
}

function sourceField(label:string, type:AppFormFieldType, required:boolean, options:string[], unit:string, warnings:string[]):AppFormField {
  if (type==="select" && !options.length) {
    warnings.push("El campo «"+label+"» parece ser una lista, pero no se identificaron sus opciones. Se conserva como texto para revisión.");
    type="text";
  }
  return { id:fieldId(), label, type, required,
    ...(type==="select" ? {options} : {}), ...(type==="number" && unit ? {unit} : {}) };
}

export function normalizeFormImportDraft(value:unknown, sourceName:string, sourceType:FormImportSource):FormImportDraft|null {
  if (!value || typeof value!=="object") return null;
  const data=value as Record<string,unknown>;
  if(!Array.isArray(data.fields) || !data.fields.length || !strings(data.warnings ?? [])) return null;
  fieldCount(data.fields.length);
  const warnings:string[]=[...(data.warnings as string[] ?? [])];
  const fields:AppFormField[]=[];
  for (const [index, f] of data.fields.entries()) {
    if (!f || typeof f.label !== "string") return null;
    const visual = sourceType === "image";
    const raw = f.label.trim();
    if (visual && (!raw || /^(?:\d+[.)]?\s*)?(?:\[?\??\s*(?:campo |etiqueta )?(?:ilegible|tapad[ao]|ocult[ao]|no legible|desconocid[ao])\]?|\?+|[_*█\s]+)$/i.test(raw))) {
      warnings.push("Campo " + (index + 1) + " sin etiqueta legible. Revisa esa posición y añade el campo manualmente si corresponde.");
      continue;
    }
    if (!raw || !validType(f.type) || typeof f.required !== "boolean" ||
        !Array.isArray(f.options) || f.options.some((option: unknown) => typeof option !== "string") ||
        typeof f.unit !== "string" || (f.section != null && typeof f.section !== "string")) return null;
    const label = [f.section?.trim(), raw].filter(Boolean).join(" · ");
    const options = f.options.map((option:string) => option.trim()).filter(Boolean);
    if (!strings(options) || (!visual && (options.length !== f.options.length ||
        (f.type !== "select" && options.length)))) return null;
    if (options.length !== f.options.length) warnings.push("Revisa las opciones incompletas de «" + label + "».");
    if (options.length && f.type !== "select") {
      warnings.push("Se identificaron opciones en «" + label + "». Confirma el tipo de lista.");
    }
    fields.push(sourceField(label, options.length ? "select" : f.type, f.required, options, f.unit.trim(), warnings));
  }
  if (!fields.length) return null;
  return {sourceName,sourceType,fields,warnings,
    registrationNumber:sourceType!=="description" && typeof data.registrationNumber==="string" ? data.registrationNumber.trim().toUpperCase():"",
    name:sourceType!=="description" && typeof data.name==="string" ? data.name.trim():""};
}

// Read the workbook's central directory before passing it to either parser.
// Limit expansion, not just compressed transfer size. Never run VBA or formulas.
export function checkWorkbook(bytes:ArrayBuffer) {
  const view=new DataView(bytes);
  let end=view.byteLength-22;
  const invalid=new Error("Libro dañado, cifrado o no compatible. Usa XLSX o XLSM.");
  while(end>=Math.max(0,bytes.byteLength-65557) && view.getUint32(end,true)!==0x06054b50) end--;
  if(end<Math.max(0,bytes.byteLength-65557)) throw invalid;
  let offset=view.getUint32(end+16,true), total=0;
  for(let n=view.getUint16(end+10,true);n>0;n--){
    if(offset+46>end || view.getUint32(offset,true)!==0x02014b50 || (view.getUint16(offset+8,true)&1)) throw invalid;
    total+=view.getUint32(offset+24,true);
    if(total>64*1024*1024 || n>2500) throw new Error("El libro supera 64 MB descomprimidos o 2500 componentes. Reduce el archivo.");
    offset+=46+view.getUint16(offset+28,true)+view.getUint16(offset+30,true)+view.getUint16(offset+32,true);
  }
}

function inferType(label:string, kind:string, options:string[]):AppFormFieldType {
  const hint=plain(kind||label);
  if(options.length || /\b(lista|select|seleccion|opciones)\b/.test(hint) || (!kind && /\b(resultado|estatus|estado)\b/.test(hint))) return "select";
  if(/\b(fecha|date)\b/.test(hint)) return "date";
  if(/\b(cantidad|numero|numerico|number|peso|altura|ancho|largo total|total|temperatura|medida|decimal|entero)\b/.test(hint)) return "number";
  if(/\b(textarea|texto largo|observaciones|comentarios|descripcion|notas)\b/.test(hint)) return "textarea";
  return "text";
}
const ignored=/^(?:ejemplos?|respuestas?|instrucciones?|notas de llenado|ej\.|datos de ejemplo|llenar|complete|favor de|no escribir)\b/i;
const signature=/\b(firma[s]?|rubrica|firma digital)\b/;
const splitOptions=(value:string)=>value.split(/[|;,\n]/).map(s=>s.trim()).filter(Boolean);
const codePattern=/\b(?:F(?:OR)?-[A-Z0-9]+-\d+|PRUEBA-FOR-\d+(?:-[\w-]+)?)\b/i;
export function interpretExcelGrid({sourceName,sheetName,grid,lists={},warnings=[]}:{
  sourceName:string; sheetName:string; grid:string[][]; lists?:Record<string,string[]>; warnings?:string[];
}):FormImportDraft {
  const fields:AppFormField[]=[];
  const rows=grid.map(row=>Array.from(row,cell=>cell?.trim()??""));
  let name="", registrationNumber="", section="";
  const add=(raw:string,group:string,kind="",opts:string[]=[],required="",unit="")=>{
    if(!raw || ignored.test(plain(raw))) return;
    if(signature.test(plain(raw)) || /firma|formula|repetible/.test(plain(kind))){
      warnings.push("«"+raw+"» requiere "+(kind||"firma")+", función no admitida por el editor."); return;
    }
    const inline=raw.match(/^(.*?)\s*[:(]\s*([^()]*[|;][^()]*)\)?$/);
    if(inline && !opts.length) opts=splitOptions(inline[2]);
    const base=(inline?.[1]??raw).replace(/\s*(?:\*|[(]obligatori[oa][)])?\s*[:：]?\s*$/i,"").trim();
    if(!base) return;
    const label=[group,base].filter(Boolean).join(" · ");
    const mandatory=/^(si|s[ií]|true|x|1|obligatori[oa]|\*)$/.test(plain(required)) || /\*\s*:?$|\(obligatori[oa]\)/i.test(raw);
    const type=inferType(base,kind,opts);
    if(kind && type==="text" && !/^(text|texto|cadena|texto corto|alfanumerico)$/.test(plain(kind)))
      warnings.push("Revisa el tipo «"+kind+"» de «"+label+"». Se conserva como texto.");
    fields.push(sourceField(label,type,mandatory,opts,unit,warnings));
  };
  // Explicit dictionaries of fields. Only named columns are structural data.
  let dictionary=false;
  for(let r=0;r<rows.length;r++){
    const row=rows[r], keys=row.map(plain);
    const column=(re:RegExp)=>keys.findIndex(x=>re.test(x));
    const label=column(/^(campo|nombre del campo|etiqueta|pregunta|concepto)$/);
    const type=column(/^tipo( de (campo|dato))?$/), options=column(/^(opciones|valores|lista|alternativas)$/);
    const required=column(/^(obligatori[oa]|requerid[oa]|requerido\?)$/), unit=column(/^unidad$/);
    const group=column(/^(seccion|grupo|apartado)$/);
    if(label<0 || (Math.max(type,options,required,group)<0 && !keys.some(k=>ignored.test(k)))) continue;
    dictionary=true;
    for(let i=r+1;i<rows.length;i++) {
      const cells=rows[i];
      if(cells[group]) section=cells[group];
      if(plain(cells[label]||"")===keys[label] && plain(cells[type]||"")===keys[type]) {r=i-1;break;}
      if(!cells[label]) continue;
      if(/^(seccion|grupo|apartado)\s*[:.-]/.test(plain(cells[label]))) { section=cells[label]; continue; }
      add(cells[label],section,cells[type],cells[options]?splitOptions(cells[options]):lists[i+":"+label],cells[required],cells[unit]);
    }
    if(fields.length && r>=0 && rows[r]===row) break;
  }
  let inTable=false, previous:string[]=[], examples=0;
  const colon=(v:string)=>/[:：]\s*$/.test(v);
  for(let i=0;i<rows.length;i++) {
    const row=rows[i], values=row.filter(Boolean), first=values[0]||"";
    if(!first) {inTable=false;previous=[];continue;}
    const code=values.join(" ").match(codePattern)?.[0];
    if((!fields.length || dictionary) && !inTable) {
      if(code && !registrationNumber) {registrationNumber=code.toUpperCase();continue;}
      if(!name && values.length===1 && !colon(first) && /^(registro|formato|control|formulario|inspeccion|verificacion|revision|solicitud|reporte|prueba)\b/.test(plain(first))) {name=first;continue;}
    }
    if(dictionary || ignored.test(plain(first))) continue;
    if(/^(seccion|grupo|apartado)\b/.test(plain(first)) && values.length===1) {
      section=first; inTable=false;previous=[];continue;
    }
    if(inTable && !row.some(colon) && !values.some(v=>signature.test(plain(v)))) {examples++;continue;}
    if(row.some(colon)){
      inTable=false;
      row.forEach((v,c)=>{if(colon(v)) {
        const adjacent=row[c+1]??"";
        const options=lists[i+":"+(c+1)]??(adjacent.includes("|")?splitOptions(adjacent):[]);
        add(v,section,"",options);
      }});
      continue;
    }
    if(values.length===1 && /^(towell|integraq|version|revision n|codigo|pagina)\b/.test(plain(first))) continue;
    const next=rows[i+1]?.filter(Boolean)??[];
    if(values.length===1 && next.length>1 && !next.some(colon) && !ignored.test(plain(next[0]))) {
      if(!name && !fields.length && !section) name=first;
      else section=first;
      continue;
    }
    if(values.length===1) {
      if(!name && !fields.length && first.length>25 && next.length) {name=first;continue;}
      add(first,section,"",lists[i+":1"]);
      continue;
    }
    if(next.length>values.length && values.length>1 && row.some(v=>!v) && !next.some(v=>/^\d/.test(v))) {previous=row;continue;}
    let group=section;
    row.forEach((v,c)=>{
      if(previous[c]) group=previous[c];
      if(!v || ignored.test(plain(v))) return;
      add(v,group,"",lists[(i+1)+":"+c]??lists[i+":"+c]);
    });
    inTable=true; previous=[];
  }
  if(examples>0) warnings.push("Posible tabla repetible. Se conservaron sus encabezados una vez. Las filas de datos no se importaron.");
  if(!fields.length && warnings.length) throw new Error(warnings.join(" "));
  fieldCount(fields.length);
  return {sourceName,sheetName,sourceType:"excel",name,registrationNumber,fields,warnings};
}
