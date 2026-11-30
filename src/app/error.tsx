"use client";

import Link from "next/link";

export default function WorkspaceError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <main className="work-panel">
    <section className="access-empty" role="alert">
      <h2>No se pudo mostrar esta vista</h2>
      <p>Vuelve a intentar abrirla. Si el error persiste, puedes volver al inicio.</p>
      <button className="button button-primary" type="button" onClick={reset}>Reintentar</button>
      <Link className="button button-secondary" href="/">Volver al inicio</Link>
    </section>
  </main>;
}
