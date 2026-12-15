"use client";

import { useRef, useState } from "react";
import { QrCode } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { guestUrl } from "@/lib/form-guest";
import styles from "./form-share.module.css";

type Link = { eligible:boolean; generation:string|null; key:string|null };
type Command = "status"|"enable"|"disable"|"renew";

export function FormShare({id,code,active}:{id:string;code:string;active:boolean}) {
  const dialog=useRef<HTMLDialogElement>(null);
  const [link,setLink]=useState<Link>();
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [qr,setQR]=useState("");
  const url=link?.generation && link.key ? guestUrl({generation:link.generation,key:link.key}) : "";

  async function update(op:Command) {
    if (busy) return;
    if (op==="renew" && !window.confirm("El enlace y el QR actuales dejarán de funcionar, incluidos sus borradores. ¿Renovar el acceso?")) return;
    if (op==="disable" && !window.confirm("Se bloquearán la consulta y el envío de los borradores vinculados. Los datos se conservarán. ¿Deshabilitar el acceso?")) return;
    setBusy(true);setMessage("");setQR("");setLink(undefined);
    try {
      const rpc=async (action:Command)=>{
        const {data,error}=await createClient().rpc("iq_form_link",{
          fid:id,op:action,expected:action==="status"?null:link?.generation ?? null,
        }).abortSignal(AbortSignal.timeout(12000));
        if (error || !data) throw new Error();
        return data as Link;
      };
      const receipt=await rpc(op);
      const current=op==="status"?receipt:await rpc("status");
      if (current.generation!==receipt.generation) throw new Error();
      setLink(current);
      if (current.key && current.generation) {
        const address=guestUrl({generation:current.generation,key:current.key});
        const QR=await import("qrcode");
        setQR(await QR.toDataURL(address,{width:600,margin:4,errorCorrectionLevel:"M"}));
      }
      if (op==="disable") setMessage("Acceso deshabilitado.");
    } catch {
      setMessage("No se pudo comprobar el acceso. Vuelve a consultarlo antes de continuar.");
    } finally { setBusy(false); }
  }

  return <>
    <button className="button button-secondary" type="button" disabled={busy}
      onClick={()=>{dialog.current?.showModal();void update("status");}}>
      <QrCode size={16}/> Compartir para llenado
    </button>
    <dialog className={styles.share} ref={dialog} aria-label="Compartir para llenado" onClose={()=>{setQR("");setLink(undefined);}}>
      <h3>Compartir para llenado · {code}</h3>
      {busy && <p role="status">Consultando acceso…</p>}
      {link && <>
        <p>Cualquier persona que tenga este enlace o QR podrá llenar el formulario. No podrá consultar respuestas de otras personas.</p>
        {(!active || !link.eligible) && <p>Para habilitar el acceso se requiere una versión activa y guardada.</p>}
        {url && <>
          <label>Enlace de captura<input readOnly value={url} onFocus={event=>event.target.select()}/></label>
          {qr && <a className={styles.image} href={qr} download={code+"-QR.png"}>
            {/* QR generated entirely in the browser. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={qr} width={210} height={210} alt={"Código QR de "+code}/>Descargar QR
          </a>}
        </>}
      </>}
      {message && <p role="status">{message}</p>}
      <footer>
        {url && <button className="button button-secondary" type="button" onClick={async()=>{
          try {await navigator.clipboard.writeText(url);setMessage("Enlace copiado.");}
          catch {setMessage("Selecciona el enlace y cópialo manualmente.");}
        }}>Copiar enlace</button>}
        {link?.generation && <button className="button button-secondary" type="button" disabled={busy} onClick={()=>void update("disable")}>Deshabilitar acceso</button>}
        {link && active && link.eligible && <button className="button button-primary" type="button" disabled={busy} onClick={()=>void update(link.generation?"renew":"enable")}>
          {link.generation?"Renovar acceso":"Habilitar acceso"}</button>}
        <button className="button button-secondary" type="button" onClick={()=>dialog.current?.close()}>Cerrar</button>
      </footer>
    </dialog>
  </>;
}
