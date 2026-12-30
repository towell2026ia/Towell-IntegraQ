import * as XLSX from "xlsx";
import { normalizeText } from "./analytics";
import { canonicalSupplierCode, type HistoricalRncpRow, type SupplierIdentity } from "./import";

export interface SeriesReport {
  id:string; folio:string|null; legacy:string|null; supplierId:string|null; supplier:string|null;
  date:string|null; code:string|null; defect:string|null; status:string; retired:boolean; test:boolean;
  source:string; protected:boolean; submitted:boolean; photos:number; pdfs:string[];
}
export interface SeriesState { next:string; paused:boolean; verified:number; version:string; reports:SeriesReport[] }
export interface Evidence { hash:string; folio:string; supplierCode:string; reportDate:string; supplier:string; filename:string }
export interface Supplement { material:string; defect:string; historicalStatus:string; actionType:string }
type SeriesRow = HistoricalRncpRow & { excelDate?: string };
export type Candidate = SeriesRow & {
  kind:"blocked"|"insert"|"attach"|"test"|"draft"|"rectify"|"same"; source:string; supplierId:string|null;
  target:string; prior:string|null; system:string; issue:string; pdf:Evidence|null; extra:boolean;
};
export interface SeriesPreview {
  rows:Candidate[]; version:string; fingerprint:string; next:string; duplicates:number; errors:string[];
}
export const formatNumber = (n:number) => "RNCP"+String(n).padStart(4,"0");
const fields = ["Folio RNCP","Materia Prima","Proveedor","Número de Proveedor","Descripción del defecto","Acción","Estatus"];
function dateFromCell(value: unknown,row:number){
  const d=typeof value==="number" && Number.isInteger(value) && XLSX.SSF.parse_date_code(value);
  if(!d || d.y<1901 || !d.m || !d.d) throw new Error("Revisa la fecha en la fila "+row);
  return [d.y,String(d.m).padStart(2,"0"),String(d.d).padStart(2,"0")].join("-");
}
export function parseSeriesMatrix(bytes:Uint8Array):SeriesRow[] {
  const book=XLSX.read(bytes,{type:"array",cellDates:false});
  const sheet=book.Sheets.MATRIZ ?? (book.SheetNames.length===1 ? book.Sheets[book.SheetNames[0]] : null);
  if (!sheet?.["!ref"] || book.Workbook?.WBProps?.date1904) throw new Error("Se requiere una matriz con fechas Excel de 1900.");
  const end=XLSX.utils.decode_range(sheet["!ref"]).e.r+1;
  if(end>20000) throw new Error("Usa un extracto de la matriz de hasta 20 000 filas.");
  const cell=(column:number,row:number)=>sheet[XLSX.utils.encode_cell({r:row-1,c:column})]?.v ?? null;
  const header=[5,1].find(row=>fields.every((field,i)=>normalizeText(String(cell(i+2,row)))===normalizeText(field)));
  if (!header && !/^RNCP\d+$/i.test(String(cell(2,1)).trim())) throw new Error("Revisa las nueve columnas de F-CA-24. También se admite el extracto sin encabezado.");
  const seen=new Set<number>(), rows:SeriesRow[]=[];
  const originalDates=header && normalizeText(String(cell(9,header)))==="fecha en excel";
  for(let row=(header??0)+1;row<=end;row++) {
    const original=Array.from({length:9},(_,i)=>cell(i,row)) as HistoricalRncpRow["original"];
    const value=(i:number)=>String(original[i]??"").trim();
    if(!original.slice(1).some(v=>String(v??"").trim()))continue;
    const sequence=Number(/^RNCP(\d{1,8})$/i.exec(value(2))?.[1]);
    if(!sequence || Number(value(0))!==sequence)throw new Error("Consecutivo y folio inválidos en fila "+row);
    if(seen.has(sequence)) throw new Error("Folio duplicado en la matriz "+formatNumber(sequence));
    seen.add(sequence);
    const reportDate=dateFromCell(original[1],row);
    const excelDate=originalDates && cell(9,row)!=null ? dateFromCell(cell(9,row),row) : undefined;
    rows.push({row,original,sequence,folio:formatNumber(sequence),reportDate,excelDate,
      material:value(3),supplierName:value(4),supplierCode:value(5),defect:value(6),actionType:value(7),historicalStatus:value(8)});
  }
  if(!rows.length)throw new Error("El archivo no contiene filas RNCP.");
  return rows;
}
export function compareSeries(rows:SeriesRow[], source:string, documents:Evidence[], state:SeriesState,
  suppliers:SupplierIdentity[], extras:Record<string,Supplement>={}):Candidate[] {
  const all=rows.slice();
  for(const pdf of documents){
    if(all.some(r=>r.folio===pdf.folio))continue;
    const extra=extras[pdf.folio];
    all.push({sequence:Number(pdf.folio.slice(4)),row:1,folio:pdf.folio,reportDate:pdf.reportDate,
      supplierName:pdf.supplier,supplierCode:pdf.supplierCode,material:extra?.material?.trim()??"",defect:extra?.defect?.trim()??"",
      actionType:extra?.actionType?.trim()??"",historicalStatus:extra?.historicalStatus??"",original:[]});
  }
  return all.sort((a,b)=>a.sequence-b.sequence).map((row):Candidate=>{
    const extra=!row.original.length;
    const docs=documents.filter(d=>d.folio===row.folio), pdf=docs[0]??null;
    const holders=state.reports.filter(r=>[r.folio,r.legacy].some(f=>f && /^RNCP\d+$/i.test(f) && Number(f.slice(4))===row.sequence));
    const r=holders[0];
    const code=canonicalSupplierCode(row.supplierCode);
    const aliases=new Set(state.reports.filter(h=>!h.retired && h.source==="historical" && h.code && canonicalSupplierCode(h.code)===code).map(h=>h.supplierId));
    const matches=suppliers.filter(s=>s.active&&(canonicalSupplierCode(s.code)===code||aliases.has(s.id)));
    const supplier=matches.length===1 ? matches[0] : null;
    const system=r?[r.supplier,r.date,r.retired?"Retirado":r.status==="draft"?"Borrador":"Registrado",r.defect,r.photos+" fotos",r.pdfs.length+" PDF"].filter(Boolean).join(" · "):"Sin titular";
    const base={...row,extra,source:extra?pdf!.hash:source,pdf,prior:r?.id??null,system,supplierId:supplier?.id??null,
      target:supplier ? supplier.name+" · "+supplier.code : "Sin proveedor único"};
    const result=(kind:Candidate["kind"],issue:string):Candidate=>({...base,kind,issue});
    const blocked=(issue:string)=>result("blocked",issue);
    if(docs.length>1)return blocked("Hay dos PDF distintos para el mismo número.");
    if(holders.length>1)return blocked("Varias referencias en el sistema. Revisar por separado.");
    if(pdf && canonicalSupplierCode(pdf.supplierCode)!==code)return blocked("Código del PDF distinto al de la matriz.");
    if(!supplier||!code)return blocked("Verificar código y equivalencia en el catálogo.");
    if(r && r.status!=="draft" && !r.retired && r.supplierId!==supplier.id &&
      (!pdf || r.protected || r.pdfs.length || !r.submitted || r.source!=="native" || r.status!=="submitted" || !r.supplierId))
      return blocked("Otro titular con evidencia protegida o sin respaldo suficiente para rectificar.");
    if(!row.material||!row.defect||!row.supplierName||!row.actionType||!["Cerrado","En Proceso","Tarde"].includes(row.historicalStatus))
      return blocked("Faltan datos del control. Completa material, proveedor, defecto, acción y estado.");
    if(pdf && pdf.reportDate!==row.reportDate)return blocked("Fechas distintas. Confirma la fecha de reporte en el control antes de vincular.");
    if(!r)return result("insert",pdf?"Crear y vincular el original":"Crear con original pendiente");
    if(r.source==="native" && !r.protected && pdf){
      if(r.status==="draft" && !r.submitted && !r.pdfs.length)
        return result("draft","Retirar el borrador no emitido y reemplazarlo por el original. Las fotos se conservan en el historial.");
      if(r.status==="submitted" && r.submitted && !r.retired && r.supplierId && r.supplierId!==supplier.id && !r.pdfs.length && r.folio===row.folio)
        return result("rectify","Dictamen de Calidad obligatorio. Retirar el registro sin notificación y crear el caso del proveedor correcto sin transferir fotos.");
      if(r.test && r.retired && r.status==="submitted")return result("test","Confirmar prueba retirada. Aislar con sus archivos y conservar el número en auditoría.");
    }
    if(r.retired||r.status==="draft"||r.date!==row.reportDate||r.supplierId!==supplier.id||r.folio!==row.folio)
      return blocked("El titular o la fecha impiden asociar el documento.");
    if(normalizeText(r.defect??"")!==normalizeText(row.defect))return blocked("Descripción distinta. Revisar la identidad del expediente.");
    if(!pdf || r.pdfs.includes(pdf.hash))return result("same",r.pdfs.length?"Ya registrado con original":"Ya registrado. Falta el original.");
    if(r.pdfs.length)return blocked("Ya existe otro original. Revisar versiones.");
    return result("attach","Vincular al expediente existente y conservar el historial.");
  });
}
