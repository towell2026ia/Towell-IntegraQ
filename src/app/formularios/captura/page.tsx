"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { CaptureFields } from "@/components/modules/form-capture-fields";
import {
  fieldErrors, GuestError, guestUrl, parseGuestLink, readGuest, saveGuest,
  type GuestAccess, type GuestForm, type GuestWrite,
} from "@/lib/form-guest";
import styles from "./capture.module.css";

type Session = { access:GuestAccess; form:GuestForm; pending?:GuestWrite };
type Screen = Session | {number:string} | {error:string};
const cacheKey = (id:string) => "integraq.guest.pending."+id;
function cache(session: Session) {
  try {
    const {access, pending}=session;
    if (pending) {
      history.replaceState({...history.state,formAttempt:access.id},"");
      sessionStorage.setItem(cacheKey(access.id),JSON.stringify(session));
    } else sessionStorage.removeItem(cacheKey(access.id));
  } catch { /* The current page still retains the exact pending request. */ }
}
async function load(): Promise<Screen> {
  const link = parseGuestLink(location.hash);
  const attempt = link.id ?? history.state?.formAttempt;
  if (attempt) {
    let saved: Session | undefined;
    try { saved=JSON.parse(sessionStorage.getItem(cacheKey(attempt)) ?? "null"); } catch { /* read from server */ }
    if (saved?.pending && saved.access.id===attempt && saved.access.key===link.key &&
        saved.access.generation===link.generation && (!link.id || saved.access.proof===link.proof)) {
      const current = await readGuest(saved.access);
      if (current?.operation === saved.pending.operation) {
        cache({...saved,pending:undefined});
        if ("number" in current) return current;
        history.replaceState(history.state,"",guestUrl(saved.access));
        return {access:saved.access,form:current};
      }
      return saved;
    }
  }
  const access: GuestAccess = link.id ? link : {
    ...link,id:crypto.randomUUID(),proof:Array.from(crypto.getRandomValues(new Uint8Array(32)),b=>b.toString(16).padStart(2,"0")).join(""),
  };
  const data = await readGuest(access,!link.id);
  if (!data) throw new GuestError("access");
  if ("number" in data) return data;
  return {access,form:data};
}

export default function GuestPage() {
  const [screen,setScreen] = useState<Screen>();
  useEffect(()=>{
    // Remove the private fragment after confirmation. Scanning the same QR again
    // in this tab must open a new response, not reuse a completed capture.
    if (screen && "number" in screen) history.replaceState({...history.state,formAttempt:null},"",location.pathname);
  },[screen]);
  useEffect(()=>{
    let serial=0;
    function open() {
      const id=++serial;
      setScreen(undefined);
      load().then(result=>{ if(id===serial) setScreen(result); }).catch(error=>{
        if(id===serial) setScreen({error:error instanceof GuestError ? error.message : "No se pudo abrir el formulario."});
      });
    }
    open();
    window.addEventListener("hashchange",open);
    return ()=>{serial++;window.removeEventListener("hashchange",open);};
  },[]);
  return <main className={styles.page}>
    <div className={styles.sheet}>
      <header><Image src="/brand/integraq-logo.png" width={38} height={38} alt="" unoptimized />IntegraQ</header>
      {!screen ? <p role="status">Abriendo formulario…</p> :
        "error" in screen ? <p role="alert">{screen.error}</p> :
        "number" in screen ? <section role="status"><h1>Respuesta registrada</h1><p>Consecutivo <strong>{screen.number}</strong></p></section> :
        <GuestEditor key={screen.access.id} initial={screen} confirmed={number=>setScreen({number})}/>}
    </div>
  </main>;
}

function GuestEditor({initial,confirmed}:{initial:Session;confirmed:(number:string)=>void}) {
  const {access}=initial;
  const [form,setForm]=useState(initial.form);
  const [values,setValues]=useState(initial.pending?.values ?? form.values);
  const [pending,setPending]=useState(initial.pending);
  const [errors,setErrors]=useState<Record<string,string>>({});
  const [message,setMessage]=useState(initial.pending ? "El último guardado está pendiente de confirmación." : "");
  const [notice,setNotice]=useState("");
  const [busy,setBusy]=useState(false);
  const inFlight=useRef(false);
  const element=useRef<HTMLFormElement>(null);

  async function save(op: GuestWrite["op"]) {
    if (inFlight.current) return;
    const issues=fieldErrors(form.fields,values,op==="submit");
    element.current?.querySelectorAll("fieldset label").forEach((label,index)=>{
      if (label.querySelector("input")?.validity.badInput) issues[form.fields[index].id]="Revisa el valor de este campo.";
    });
    setErrors(issues);
    setNotice("");
    if (Object.keys(issues).length) {
      requestAnimationFrame(()=>element.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    const write=pending ?? {op,operation:crypto.randomUUID(),version:form.version,values,ticket:form.ticket,revision:form.revision};
    inFlight.current=true;setBusy(true);setMessage("");
    cache({access,form,pending:write});
    try {
      const result=await saveGuest(access,write,!!pending);
      cache({access,form});setPending(undefined);
      if ("number" in result) { confirmed(result.number); return; }
      setForm(result);setValues(result.values);
      history.replaceState(history.state,"",guestUrl(access));
      setNotice("Borrador guardado y verificado.");
    } catch(error) {
      const failure=error instanceof GuestError ? error : new GuestError("network");
      const unknown=failure.code==="network" || failure.code==="limit";
      if (unknown) setPending(write);
      else {cache({access,form});setPending(undefined);}
      setMessage(failure.message);
    } finally {inFlight.current=false;setBusy(false);}
  }
  return <form ref={element} noValidate onSubmit={e=>{e.preventDefault();void save("submit");}}>
    <p className={styles.code}>{form.code} · Versión {form.version}</p>
    <h1>{form.name}</h1>
    <p>Completa los campos marcados con *. Puedes guardar un borrador y continuar después.</p>
    <fieldset disabled={busy || !!pending}>
      <CaptureFields guest fields={form.fields} values={values} errors={errors}
        setValue={(id,value)=>{
          setValues(old=>({...old,[id]:value}));setErrors(old=>({...old,[id]:""}));setMessage("");setNotice("");
        }}/>
    </fieldset>
    {message && <p role="alert">{message}</p>}
    {notice && <p role="status">{notice}</p>}
    {form.revision && <aside>
      <label><strong>Enlace exclusivo de recuperación</strong>
        <input readOnly value={guestUrl(access)} onFocus={event=>event.target.select()}/>
      </label>
      <p>Conserva este enlace y no lo compartas. Quien lo tenga podrá continuar tu borrador desde otro dispositivo.</p>
      <button type="button" className="button button-secondary" onClick={async()=>{
        try { await navigator.clipboard.writeText(guestUrl(access));setNotice("Enlace de recuperación copiado."); }
        catch {setNotice("Selecciona el enlace y cópialo manualmente.");}
      }}>Copiar enlace de recuperación</button>
    </aside>}
    <footer>
      {pending ? <button type="button" className="button button-primary" disabled={busy} onClick={()=>void save(pending.op)}>
        {busy?"Comprobando…":"Comprobar y reintentar"}</button> : <>
        <button type="button" className="button button-secondary" disabled={busy} onClick={()=>void save("draft")}>Guardar borrador</button>
        <button type="submit" className="button button-primary" disabled={busy}>Registrar respuesta</button>
      </>}
    </footer>
    {busy && <p role="status">Comprobando el guardado…</p>}
  </form>;
}
