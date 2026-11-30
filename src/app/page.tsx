import { IntegraQApp } from "@/components/integraq-app";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";

export const dynamic = "force-dynamic";

export default async function Home() {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    return <main className="work-panel"><section className="access-empty" role="alert">
      <h1>Acceso temporalmente no disponible</h1>
      <p>Falta configurar la conexión con el servicio de acceso de IntegraQ en este entorno.</p>
      <form action="/" method="get"><button className="button button-secondary" type="submit">Volver a consultar</button></form>
    </section></main>;
  }
  const session = await getAuthenticatedSession(process.env.INTEGRAQ_HOME_TIMINGS === "1"
    ? (phase, ms) => console.info("HOME_TIMING", phase, Math.round(ms))
    : undefined);
  return <IntegraQApp initialSession={session} />;
}
