"use client";
import { useEffect, useState } from "react";
import { rncpRequest } from "@/lib/rncp/client";
import type { Candidate, SeriesPreview, SeriesState, Supplement } from "@/lib/rncp/series";
import styles from "./rncp-matrix.module.css";

type Summary=Omit<SeriesState,"reports">;
const label=(n:number)=>"RNCP"+String(n).padStart(4,"0");
function ViewFile({file}:{file:File}){
  const [url,setUrl]=useState("");
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  return <details onToggle={e=>setUrl(e.currentTarget.open?URL.createObjectURL(file):"")}><summary>Ver PDF seleccionado</summary>{url && <iframe title={file.name} src={url} width="100%" height="420"/>}</details>;
}
export function RncpSeries({onChanged}:{onChanged:()=>Promise<void>}){
  const [state,setState]=useState<Summary|null>(null), [preview,setPreview]=useState<SeriesPreview|null>(null);
  const [sheet,setSheet]=useState<File>(), [docs,setDocs]=useState<File[]>([]);
  const [extras,setExtras]=useState<Record<string,Supplement>>({}), [selected,setSelected]=useState<string[]>([]);
  const [rulings,setRulings]=useState<Record<string,string>>({});
  const [reason,setReason]=useState(""), [busy,setBusy]=useState(false), [confirmed,setConfirmed]=useState(false);
  const [notice,setNotice]=useState(""), [error,setError]=useState(""), [stale,setStale]=useState(false);
  const chosen=preview?.rows.filter(r=>selected.includes(r.folio))??[];
  const needsRuling=chosen.some(r=>r.kind==="rectify"&&rulings[r.folio]!==r.folio);
  let next=Number((preview?.next??state?.next??"RNCP0").slice(4)), gap="";
  for(const row of chosen){
    if(row.sequence>next){gap=label(next);break;}
    if(row.sequence===next) next++;
  }
  function invalidate(){
    setSelected([]);setRulings({});setPreview(null);setConfirmed(false);setNotice("");setError("");setStale(false);
  }
  async function run(work:()=>Promise<void>){
    setBusy(true);setNotice("");setError("");
    try{await work();}catch(e){setError(e instanceof Error?e.message:"Error de conciliación.");}finally{setBusy(false);}
  }
  async function refresh(){invalidate();setState(await rncpRequest<Summary>("/series"));}
  useEffect(()=>{let active=true;rncpRequest<Summary>("/series").then(s=>{if(active)setState(s);}).catch(e=>{if(active)setError(e.message);});return ()=>{active=false;};},[]);
  async function pause(){
    if(!state||!window.confirm(state.paused?"¿Reanudar la asignación de folios?":"¿Pausar solo la asignación de folios? Podrás seguir guardando borradores."))return;
    const changed=await rncpRequest<Summary>("/series",{method:"PATCH",headers:{"Content-Type":"application/json"},
      body:JSON.stringify({paused:!state.paused,version:state.version,confirmed:true,reason})});
    invalidate();setState(changed);setReason("");
  }
  async function compare(apply=false){
    const form=new FormData();
    form.set("mode",apply?"apply":"preview");if(sheet)form.set("matrix",sheet);
    for(const f of docs)form.append("pdf",f);
    form.set("extras",JSON.stringify(extras));
    if(!apply){
      invalidate();
      const result=await rncpRequest<SeriesPreview>("/series",{method:"POST",body:form});
      setPreview(result);return;
    }
    if(!preview||!confirmed||stale||gap||needsRuling)return;
    form.set("reason",reason);form.set("fingerprint",preview.fingerprint);form.set("confirmed","yes");form.set("next",label(next));
    for(const r of chosen){form.append("selected",r.folio);if(["test","draft","rectify"].includes(r.kind))form.append("release",r.folio);
      if(r.kind==="rectify")form.set("ruling:"+r.folio,rulings[r.folio]);}
    setConfirmed(false);
    const saved=await rncpRequest<Summary&{total:number;id:string}>("/series",{method:"POST",body:form});
    invalidate();setState(saved);setReason("");
    setNotice(saved.total+" expedientes verificados. Próximo "+saved.next+". Operación "+saved.id);
    await onChanged();
  }
  function updateExtra(r:Candidate,key:keyof Supplement,value:string){
    setExtras(current=>({...current,[r.folio]:{...current[r.folio],[key]:value}}));setStale(true);setConfirmed(false);
  }
  return <section className={styles.series}>
    {error && <p role="alert" className="form-error">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <fieldset disabled={busy}>
      <div className={styles.buttons}><strong>{state?(state.paused?"Emisión en pausa":"Emisión activa")+" · Próximo en IntegraQ "+state.next:"Consultando serie"}</strong>
        <button type="button" onClick={()=>void run(refresh)}>Actualizar</button>
        <button type="button" disabled={!state||reason.trim().length<8} onClick={()=>void run(pause)}>{state?.paused?"Reanudar emisión":"Pausar emisión"}</button>
      </div>
      <p>{state?.verified?"Último externo confirmado "+label(state.verified)+". ":""}Los borradores se conservan sin número hasta su registro.</p>
      <label>Motivo y referencia de Calidad para pausar, reanudar o aplicar el lote<input value={reason} onChange={e=>{setReason(e.target.value);setConfirmed(false);}} placeholder="Mínimo 8 caracteres"/></label>
      <div className={styles.formGrid}>
        <label>Matriz F-CA-24 o extracto de nueve columnas<input type="file" accept=".xlsx" onChange={e=>{setSheet(e.target.files?.[0]);setExtras({});invalidate();}}/></label>
        <label>Originales F-CA-25<input multiple type="file" accept=".pdf" onChange={e=>{setDocs(Array.from(e.target.files??[]));setExtras({});invalidate();}}/></label>
      </div>
      <button type="button" className="button button-secondary" disabled={!state||(!sheet&&!docs.length)} onClick={()=>void run(()=>compare())}>{busy?"Procesando…":"Revisar sin aplicar"}</button>
      {preview && <>
        <p><strong>{preview.rows.length} folios</strong> · {preview.rows.filter(r=>r.kind==="same").length} coincidentes · {preview.rows.filter(r=>r.kind==="insert").length} faltantes · {preview.rows.filter(r=>["blocked","test","draft","rectify"].includes(r.kind)).length} en revisión · {preview.duplicates} PDF repetidos</p>
        {preview.errors.map((msg,i)=><p key={i} role="alert">{msg}</p>)}
        <div className={styles.seriesRows}>
        {preview.rows.map(r=>{
          const file=docs.find(f=>f.name===r.pdf?.filename);
          const select=r.kind!=="blocked"&&r.kind!=="same";
          return <article key={r.folio}>
            <div><strong>{r.folio} · {r.supplierName} · {r.supplierCode}</strong>
              <p>{r.reportDate} · {r.material} · {r.defect} · {r.actionType} · {r.historicalStatus}</p>
              {r.excelDate && r.excelDate!==r.reportDate && <p>Fecha del Excel conservada como referencia · {r.excelDate}</p>}
              <small>Catálogo · {r.target}</small><p>IntegraQ · {r.system}</p></div>
            <div><p>{r.pdf?r.pdf.supplier+" · "+r.pdf.reportDate+" · "+r.pdf.filename:"Sin PDF en el lote"}</p>
              {file && <ViewFile file={file}/>}
              {r.extra && <div>{(["material","defect","actionType","historicalStatus"] as const).map(k=>
                <label key={k}>{{material:"Material",defect:"Defecto",actionType:"Acción",historicalStatus:"Estado (Cerrado, Tarde o En Proceso)"}[k]}
                  <input value={extras[r.folio]?.[k]??""} onChange={e=>updateExtra(r,k,e.target.value)}/></label>)}</div>}
              {select?<label className={styles.checkbox}><input type="checkbox" disabled={stale} checked={selected.includes(r.folio)}
                onChange={e=>{setConfirmed(false);setSelected(e.target.checked?[...selected,r.folio]:selected.filter(f=>f!==r.folio));}}/>{r.issue}</label>:<strong>{r.issue}</strong>}
              {r.kind==="rectify" && selected.includes(r.folio) && <label>Por dictamen de Calidad, escribe {r.folio} para retirar al titular anterior y conservar su historial.
                <input autoComplete="off" value={rulings[r.folio]??""} onChange={e=>{setConfirmed(false);setRulings({...rulings,[r.folio]:e.target.value});}}/></label>}
            </div>
          </article>;
        })}</div>
        {stale?<p>Vuelve a revisar el lote tras completar los datos.</p>:gap?<p role="alert">Antes de continuar falta respaldar {gap}.</p>:<p>{chosen.length} seleccionados · Próximo después de aplicar <strong>{label(next)}</strong></p>}
        <label className={styles.checkbox}><input type="checkbox" checked={confirmed} disabled={needsRuling||!chosen.length||!!gap||stale||!!preview.errors.length} onChange={e=>setConfirmed(e.target.checked)}/>Confirmo proveedores, fechas, originales y excepciones seleccionadas. Se conservarán los expedientes previos y sus evidencias. La carga no envía avisos ni publica en el portal.</label>
        <button className="button button-primary" disabled={busy||needsRuling||!confirmed||reason.trim().length<8||!!gap||stale||!chosen.length} type="button" onClick={()=>void run(()=>compare(true))}>Aplicar y verificar {chosen.length} expedientes</button>
      </>}
    </fieldset>
  </section>;
}
