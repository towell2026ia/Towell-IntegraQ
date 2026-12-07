"use client";

export function A3ProposalReview({accepted,references,onAccept,onRevert}:{
  accepted:boolean;references:string[];onAccept:()=>void;onRevert:()=>void;
}) {
  return <span className="a3-stage-hint">
    {accepted ? "Edición aceptada" : "Borrador IA · requiere revisión"} {references.join(", ")}
    {!accepted && <button className="button button-secondary" type="button" onClick={onAccept}>Aceptar</button>}
    <button className="button button-secondary" type="button" onClick={onRevert}>{accepted?"Deshacer":"Rechazar"}</button>
  </span>;
}
