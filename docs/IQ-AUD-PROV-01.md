# IQ-AUD-PROV-01 · Gestión de auditorías de proveedores

Informe de validación previa a la publicación sobre `1196236`. El cambio se limita al programa F-CA-58, sus evaluaciones, adjuntos y publicación. Los ensayos usaron bases efímeras y datos ficticios.

## Diagnóstico reproducido antes del cambio

Se renderizó la ficha real con cuatro combinaciones de auditor interno y administrador, con alta nativa e importación sin vínculo. Las cuatro pruebas iniciales verificaron el estado del botón de envío. En paralelo se ejecutaron las funciones originales del calendario con los dos usuarios ficticios y se consultó la fila después de guardar. El ensayo de la interfaz y el de PostgreSQL son independientes.

| Escenario | Comportamiento anterior comprobado | Cambio |
|---|---|---|
| Histórico pendiente sin vínculo, ambos perfiles con edición | El formulario exigía proveedor y deshabilitaba guardar. La función de guardado rechazaba el envío directo con `AUDIT_SUPPLIER_SCOPE_UNVERIFIED`. | La agenda y las incidencias no requieren conciliación. Los resultados, documentos y la publicación sí. Vincular exige elegir y confirmar la identidad. |
| Alta vinculada, administrador o auditor con edición efectiva explícita | Los dos lograron guardar la fecha y leer la revisión 2. La ficha ofrecía la gestión general, sin acceso directo a reagendar. La selección de año y mes no cambiaba al recargar. | Botones de ficha, menú mensual, movimiento de periodo y enlace a la nueva fecha. |
| Auditor interno con los dos accesos y sin fila explícita de edición | La autorización anterior devolvía `canManage=false`. La interfaz ocultaba el control y la función exigía inspector. | Se evalúa la capacidad específica de auditorías en la sesión y nuevamente en la base. |
| Visita realizada o finalizada | El flujo de programación y las restricciones de corrección se solapaban. | P permanece intacta. R se edita desde el resultado correspondiente. Una visita de seguimiento usa otra cita y el vínculo con la anterior. |

No se consultaron las cuentas de las capturas. Estos resultados distinguen los bloqueos reproducibles y no identifican por sí solos el permiso real del usuario de la captura ni acreditan una negativa de los proveedores.

## Autorización y protección

- La gestión integral requiere un usuario interno activo de la organización en el entorno de operación con acceso efectivo a Proveedores y Portal de proveedores. Se comprueban los módulos, el permiso de acceso al portal, las denegaciones individuales, la organización de sesión, el expediente y el alcance del proveedor. El auditor confirma sus propias operaciones. No se conceden permisos de administración de usuarios, contactos, importación masiva ni RNCP.
- Quien tiene un solo acceso conserva los controles previos que le correspondan. Las operaciones nuevas y las transiciones sensibles se validan en el servidor. Las funciones antiguas no pueden mover una visita realizada ni levantar una negativa vigente.
- El portal recibe la revisión publicada para la identidad vinculada y sus documentos autorizados. Se conserva la restricción de sede. Un retiro bloquea nuevas autorizaciones. Las URLs existentes pueden funcionar hasta agotar los 60 segundos desde su emisión. El almacenamiento no ofrece aquí una revocación individual de un enlace ya firmado.
- El evento se bloquea antes de actualizar y se exige la revisión leída. Un reenvío idéntico de la misma revisión devuelve el resultado inmediato anterior. Una edición competidora falla y ofrece recargar. La baja conserva identidad, origen y relaciones. Para una acción abierta hay que resolverla o retirarla con motivo antes de excluir la cita.
- Una corrección a un proveedor erróneo se tramita como retiro del alta equivocada y conciliación del expediente correcto. Una negativa no se transfiere entre proveedores.

## Cálculo y periodo

El universo procede de las citas válidas del año y mes vigentes de F-CA-58. El filtro anual reúne los meses del año. Una cita pendiente puede aparecer en agenda sin aportar un valor. Una cita cancelada o retirada no aporta resultado. Quien no fue agendado no se incorpora por pertenecer al catálogo.

La negativa expresa necesita fecha, canal, motivo, nota, documento identificado por referencia, vínculo, una programación previamente registrada y confirmación. La referencia permite localizar un correo, carta o minuta. Calidad es responsable de comprobar el documento. No se verifica el contenido de un correo externo. Se compara el día de la negativa con el día de registro de la programación en hora de México, no con la visita futura. Si falta soporte o conciliación se conserva una incidencia interna. El cero reside en la negativa vigente del evento, ligado a organización, proveedor y periodo. La clasificación y las vistas de resultados lo leen de ese mismo registro. No se crea una evaluación técnica ficticia.

La calificación F-CO-05 se transcribe de la plantilla verificada. El módulo almacena rubros y resultado final, tal como documenta [IQ-PROV-AUD-01](IQ-PROV-AUD-01.md). No hay un motor de cálculo de cuestionarios crudos en este flujo. Se mantiene el método original y se diferencia un cero técnico de un rechazo. El promedio descriptivo de la alerta usa solo los resultados válidos por evento. No cambia la efectividad RNCP ni las fórmulas independientes de entregas o calidad.

## Demostración con datos ficticios

| Operación | Antes | Después de volver a leer |
|---|---|---|
| Reagendar | P del 11/01/2027 | P inicial 11/01/2027, vigente 05/02/2027, R vacía, mismo ID |
| Histórico sin conciliar | 18/12/2026, sin R | 12/01/2027 con el nombre de origen y sin vínculo automático |
| Negativa documentada | Cita pendiente | Rechazada por proveedor, 0/100, una alerta y R vacía |
| Rectificar dos negativas del mismo proveedor | Dos ceros, un proveedor | Una rectificación conserva una alerta. La segunda la deja en cero |
| Corregir una captura manual | R del 05/01/2025 y 90/100 publicados | R del 08/01/2025 y 84/100 internos. El portal mantiene 90 hasta publicar la revisión |
| Retirar un anexo | Informe y dos planes activos | El plan seleccionado sale de la vista del proveedor. Se conservan el informe y el segundo plan. La restauración es interna |
| Retirar el último informe | Resultado manual documentado de 84/100 | Informe pendiente de carga. Se conserva la fecha R y la transcripción histórica |
| Cinco proveedores | Tres agendados, dos fuera | Resultados 90 y 0. Promedio 45. Un pendiente, una alerta, dos excluidos |

## Matriz de pruebas

Se usaron PostgreSQL en memoria mediante PGlite, objetos ficticios de almacenamiento, rutas con dependencias simuladas y componentes React en jsdom. No se generaron avisos ni se probaron credenciales reales.

| ID | Resultado y evidencia local |
|---|---|
| A01 | Reproducidas las cuatro combinaciones iniciales. Tras el ajuste se abre Reagendar con los dos perfiles sin exigir proveedor en el histórico. |
| A02 | El cambio se confirma y se lee con revisión nueva. El calendario conserva las doce tarjetas y selecciona el mes de destino. |
| A03 | Cambio de año del histórico con P inicial y nombre original conservados. |
| A04 | Se corrige la captura, se propone y se descarta otra fecha. El contador de reprogramaciones confirmadas queda intacto. |
| A05 | Nota, intentos, canal y seguimiento registrados sin cero. El cambio propuesto conserva la fecha vigente. |
| A06 | Sin conciliación o sin referencia queda una incidencia. La confirmación documentada y su reenvío producen un registro efectivo. |
| A07 | Dos periodos, dos rechazos y un proveedor agrupado. Se añadió una negativa al periodo de una evaluación finalizada y se verificó que la revisión cerrada quedó intacta. No hay una entidad separada de cierre de periodo F-CA-58 en el esquema ensayado. |
| A08 | Rectificaciones independientes con motivo y referencia. El formulario requiere confirmación antes del envío. |
| A09 | Cancelar, retirar un duplicado y restaurar conservan los expedientes. Reimportar las 22 filas de prueba mantiene la baja y el total. |
| A10 | Corrección de R y de la transcripción manual. Corrección de rubros F-CO-05 y calificación técnica cero sobre un resultado finalizado, con dos revisiones y P intacta. |
| A11 | Edición y retiro de acción, límite de dependencias abiertas, fallo de carga, sustitución, dos planes, bloqueo de evidencia de cierre, sustitución de soporte y retiro individual. |
| A12 | Dos proveedores aislados, versión anterior visible, borrador y nota privados. Se denegó emitir un nuevo enlace tras retirar. La firma de 60 segundos se probó con simulación. Falta ensayar la caducidad en Storage real. |
| A13 | Solicitudes sin permiso, denegación explícita, otra organización y dos escrituras competidoras desde la misma revisión. Se aceptó una y se rechazó la otra. En PostgreSQL 17 nativo la segunda conexión quedó en espera del bloqueo de la primera y recibió el conflicto al liberarse. |
| A14 | Se volvieron a leer estados, fechas y calificaciones. Los componentes de calendario y resultados se probaron con el mismo conjunto ficticio. Chrome mostró el cambio de mes y la ficha tras recargar en una pantalla de 390 × 844 sin desbordamiento horizontal. |
| A15 | Tres citas, dos evaluaciones, 45 de promedio, un proveedor en alerta y dos sin cita fuera del universo. |
| A16 | El auditor operó sin título administrativo. El proveedor no pudo leer filas internas ni ejecutar la operación de Calidad. |
| A17 | Volver no envía solicitud. Se inyectó un error en el historial tras modificar el evento. La transacción se revirtió y el reintento dejó un único efecto. |

## Archivos del cambio

| Área | Archivos relativos a la raíz |
|---|---|
| Calendario, ficha, lista, resultados y controles | `src/components/modules/supplier-audit-calendar.tsx`, `src/components/modules/supplier-audit-calendar.module.css`, `src/components/modules/supplier-audit-management.tsx`, `src/components/modules/supplier-audit-manual.tsx` |
| Datos, cálculos, sesión y actualización | `src/lib/supplier-audits/management.ts`, `src/lib/supplier-audits/model.ts`, `src/lib/supplier-audits/server.ts`, `src/lib/supplier-audits/manual-server.ts`, `src/hooks/use-supplier-audits.ts` |
| API | `src/app/api/suppliers/audits/route.ts`, `src/app/api/suppliers/audits/[eventId]/files/route.ts`, `src/app/api/suppliers/audits/[eventId]/files/[fileId]/route.ts` |
| Contrato y pruebas | [Propuesta SQL](database/proposals/IQ-AUD-PROV-01.sql), [ensayo PostgreSQL](../scripts/test-supplier-audit-management.mjs), `src/components/modules/supplier-audit-management.test.tsx`, `src/lib/supplier-audits/routes.test.ts`, `src/lib/supplier-audits/server.test.ts` |
| Entrega | Este informe, `docs/IQ-AUD-PROV-01.md` |

## Propuesta de migración y verificaciones previas a liberar

El cambio se propone como una transacción en la carpeta de propuestas del proyecto. El ensayo carga en memoria el esquema ficticio y las migraciones originales del calendario y de acceso. Usa las definiciones de retiro y captura manual de `IQ-PROV-MEJORAS-02-audit-withdrawal.sql` e `IQ-PROV-AUDITORIAS-MANUALES.sql`. Excluye las comprobaciones previas de huellas específicas de la base alojada. Los permisos y metadatos de Storage son sintéticos.

La propuesta añade control de agenda y una copia de publicación derivada a la tabla de eventos, amplía los estados, conserva las revisiones y añade la operación transaccional `iq_supplier_audit_manage`. Reutiliza las validaciones existentes de agenda, resultados, documentos, historial y alcance. Conserva las columnas de baja y el identificador del evento. No requiere importar de nuevo el programa, completar notas ni recalificar registros. Los cambios en rutinas instaladas se limitan a las de auditoría de proveedores y su publicación. Si la estructura esperada no coincide hay que revisar el contrato y volver a ensayar antes de liberar.

También se ensayó el SQL con las definiciones de auditoría y evidencias del portal instaladas, dos conexiones independientes a PostgreSQL 17 y un navegador Chrome con transporte local al ensayo. Sigue pendiente comprobar el recorrido completo a través de PostgREST y Storage con dos cuentas ficticias, incluyendo descargas antes y después de 60 segundos. El ensayo local no certifica la configuración de servicios alojados ni la entrega en producción.

## Reproducción local

```powershell
node scripts/test-supplier-audit-management.mjs
pnpm.cmd run typecheck
pnpm.cmd run lint
pnpm.cmd run test --maxWorkers=2 supplier-audit organization/charts
foreach ($grupo in 1..4) {
  pnpm.cmd run test --pool=threads --maxWorkers=2 "--shard=$grupo/4"
}
$env:NEXT_TELEMETRY_DISABLED='1'
$env:NEXT_PUBLIC_SUPABASE_URL='http://127.0.0.1:54321'
$env:NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY='sb_publishable_local_validation'
$env:SUPABASE_SECRET_KEY='sb_secret_local_validation'
pnpm.cmd run build
```

## Resultados de las verificaciones locales

| Verificación | Resultado |
|---|---|
| PostgreSQL aislado | La propuesta completa se ejecutó en PGlite y el guion de aceptación terminó con código 0. La prueba incluye un fallo provocado después del cambio y antes de completar el historial. |
| Pruebas de interfaz y rutas | 241 pasaron y se omitió una al seleccionar auditorías de proveedores y Organigrama. Las siete pruebas de la nueva interfaz también pasaron en la repetición final. |
| Suite del proyecto | 1,800 pasaron en cuatro grupos de 475, 420, 480 y 425. Dos omisiones condicionales. |
| Tipos | `tsc --noEmit` terminó sin errores. |
| Análisis de código | La última ejecución de `pnpm.cmd run lint` terminó sin errores ni advertencias. |
| Compilación | Next.js compiló correctamente con parámetros locales de prueba y generó 80 de 80 páginas. |
| Revisión de cambios | `git diff --check` sin incidencias. |

Las primeras ejecuciones globales encontraron tiempos de espera al iniciar trabajadores de Vitest en archivos distintos. Se repitió el conjunto en cuatro grupos sin cambiar la selección de pruebas. Ningún grupo quedó inconcluso. Se mantuvieron desactivadas las pruebas sujetas a `SUPPLIER_AUDIT_REFERENCE_DIR` y `RUN_QUALITY_POLICY_POSTGREST` para no utilizar archivos originales ni conectar servicios externos.
