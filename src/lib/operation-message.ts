export const metrologyPermissionUnavailable = "No se pudo verificar el permiso de cambio de estado. Recarga el expediente e inténtalo de nuevo.";

// Untrusted storage and network failures must not become labels in the interface.
// Only actionable notices from the workspace and certificate flows pass through.
const notices = new Set([
  "Acceso interno requerido.",
  "La sesión expiró. Inicia sesión nuevamente.",
  "Se requiere un administrador autorizado.",
  "Revisa los datos de la baja.",
  "Revisa los datos de la reactivación.",
  "No tienes permiso para reactivar el equipo.",
  metrologyPermissionUnavailable,
  "Equipo no encontrado.",
  "El padrón cambió. Recarga el expediente y verifica el estado del equipo.",
  "El padrón se actualizó. Recarga el expediente antes de guardar.",
  "No tienes permiso para dar de baja el equipo.",
  "No tienes permiso para guardar verificaciones o calibraciones.",
  "La firma libre excede el tamaño permitido.",
  "Un equipo obsoleto y su historial son de solo lectura.",
  "El cambio de estado requiere una baja autorizada.",
  "No tienes permiso para adjuntar certificados de calibración.",
  "Solo el administrador puede adjuntar certificados de calibración.",
  "El expediente de metrología no está disponible.",
  "El equipo no corresponde a una calibración externa.",
  "El equipo está obsoleto.",
  "Uno o más certificados no son válidos.",
  "No fue posible registrar los certificados de calibración.",
  "Adjunta al menos un certificado de calibración.",
  "Puedes adjuntar hasta 10 certificados por cierre.",
  "Cada certificado debe pesar entre 1 byte y 20 MB.",
  "Los certificados deben ser archivos PDF, PNG, JPG o WEBP.",
  "Confirma el check OK después de revisar los certificados.",
  "La matriz cambió. Recarga y vuelve a intentar.",
  "La matriz no está disponible.",
  "El proceso del riesgo está fuera de la organización.",
  "El registro no existe o ya fue retirado.",
  "Folio y motivo obligatorios.",
  "Solo Dirección o un administrador puede iniciar el análisis.",
  "Sólo un administrador activo puede retirar riesgos.",
  "No fue posible activar el análisis ni enviar las notificaciones.",
]);

export function operationMessage(cause: unknown, fallback: string): string {
  if (cause instanceof Error && notices.has(cause.message)) return cause.message;
  if (cause instanceof TypeError && typeof navigator !== "undefined" && navigator.onLine === false) {
    return `${fallback} Sin conexión. Intenta nuevamente al recuperar la conexión.`;
  }
  return fallback;
}

// Retain the application's validation text, including dynamic missing-field lists.
export function displayNotice(message: string, fallback: string): string {
  if (!message) return fallback;
  if (/HTTP 504|tiempo de espera/i.test(message)) return "Se agotó el tiempo de espera. No se pudo confirmar la operación.";
  const transport = /failed to fetch|networkerror|network request failed|load failed|unexpected token|https?:\/\/|\b(?:HTTP|JSON)\b/i;
  const storage = /supabase|contrato de base de datos|\b(?:SQL|Postgres(?:ql)?|PGRST\d+|select .+ from|insert into|permission denied|relation .+ does not exist|schema cache|column .+ of relation)\b/i;
  const credentials = /\b(?:JWT|Bearer|password|api[_ -]?key|token|secret|authorization)\b/i;
  if (transport.test(message) || storage.test(message) || credentials.test(message)) return fallback;
  return message;
}
