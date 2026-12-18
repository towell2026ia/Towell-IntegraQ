# IQ-API-01 · IntegraQ Reporting API V1

**Estado al 18 de diciembre de 2026** · Candidato R1 en `main`, pendiente de autorización productiva. [Contrato OpenAPI 3.1](reporting-v1.openapi.json) · [Migración propuesta](../supabase/migrations/20261218143000_reporting_v1.sql) · [Pruebas](../src/lib/reporting-service.test.ts).

## Diagnóstico

Antes del cambio, la carpeta operativa, GitHub y el sitio publicado coincidían en `f715233c2fb7ec2812cc27539aef756fee0940b3`. Durante la última revisión el [portal](https://towell-integraq.netlify.app/) respondió HTTP 200 y el despliegue `6b245eeb34f5da75fb13a057` seguía activo. No se ha publicado esta API.

IntegraQ utiliza Next.js en Netlify, Supabase Auth, PostgREST y PostgreSQL 17.6. Se revisaron los catálogos de tablas, tipos, claves, políticas, permisos efectivos, funciones y relaciones productivas con consultas de lectura. La autenticación de administradores reutiliza `getVerifiedSessionContext`, el perfil vigente, las decisiones de Usuarios y acceso y `account_session_allowed`. El directorio de proveedores admite la regla histórica de único propietario interno. Los reportes de metrología y riesgos proceden del registro de trabajo activo, no de los catálogos normalizados vacíos. Los adjuntos siguen privados en los mecanismos de sus respectivos módulos. La integración no entrega archivos, identificadores de Storage, enlaces de portal, sesiones, firmas, contactos, responsables personales ni objetos JSON completos.

## Arquitectura y controles

- El backend de la plataforma externa llama por HTTPS a `GET /api/v1/reporting/{módulo}` con `Authorization: Bearer <INTEGRAQ_API_KEY>`. La ruta usa [readReport](../src/lib/reporting-service.ts), ignora cookies y rechaza escrituras. No se utiliza una sesión de colaborador. La identidad técnica es el UUID de una integración y su alcance.
- IntegraQ valida la forma de la clave, calcula SHA-256 y llama a una única RPC de PostgREST con la clave publicable existente y un secreto de servidor independiente. El consumidor externo jamás recibe ese secreto ni acceso a Supabase. La RPC solo acepta al servidor que demuestre el secreto contra su huella privada. La facultad de ejecutar esta RPC concedida a `anon` no permite leer sus tablas ni usar la administración. No se utiliza `service_role` en la consulta.
- PostgreSQL comprueba la huella individual, revocación, vencimiento, cuota, organización, empresa, sede y permisos por recurso en cada solicitud. Bloquea la fila técnica mientras realiza la consulta o cambia la clave. El rol `iq_reporting_reader` carece de login y de permisos de escritura de negocio. Solo recibe lectura sobre vistas de columnas explícitas y el acceso técnico necesario para actividad y límites. Se conserva el pre-request existente. Se separaron privilegios y RLS de acuerdo con la [guía de Supabase](https://supabase.com/docs/guides/api/securing-your-api).
- `iq_reporting` es un esquema privado. Las tablas nuevas son `gateway`, `clients`, `activity` y `throttle`. Las vistas son proyecciones, sin copia de los datos. El permiso `integraciones.administrar` exige una excepción individual positiva. Tres políticas restrictivas impiden cambiar directamente esa excepción desde roles web. Las demás excepciones conservan su tratamiento. El backend vigente de Usuarios y acceso sigue controlando el otorgamiento a otro administrador. La migración no agrega asignaciones ni cambia usuarios.
- Una integración pertenece a una sola organización interna, la del administrador. Se eligen por ID los clientes y proveedores de esa organización. Se requiere autorización explícita para cada sucursal y otra para los registros de esas empresas sin sucursal. El permiso de datos internos cubre solo filas sin empresa ni sede. Si se limitan procesos o departamentos, se exige que todos los vinculados estén autorizados y que la relación pueda comprobarse. Los catálogos sin proceso o área exigen marcar el alcance completo de la dimensión ausente. Evitar esa amplitud si el consumidor no la necesita.
- En el directorio productivo 61 proveedores no tenían propietario directo. La vista aplica el mismo criterio que `iq_supplier_dashboard_directory` solo cuando existe exactamente una organización interna. Si aparece una segunda, se dejan de exponer las empresas sin propietario inequívoco. La API no asigna proveedor por nombre. En la revisión quedaron excluidos 30 RNCP y 19 eventos de proveedor sin ID de proveedor y cinco capturas de ingreso sin registro formal. Conservarlos en origen evita asociaciones incorrectas. La autorización de esta API es para reportes internos, independiente de la publicación en portales externos.

## Matriz de fuentes y periodos

La última columna cuenta filas candidatas anteriores al alcance individual mediante proyecciones de solo lectura. Se comprobaron identificadores distintos dentro de cada módulo, organización, actualización y relaciones de 1,093 filas. No se extrajeron expedientes de equipos, documentos ni respuestas individuales para las pruebas. Una fuente vacía se validó con datos sintéticos. Las cantidades son una observación puntual, no totales permanentes.

Cada fila de respuesta trae `id`, `code` cuando existe, `organization`, `company`, `site`, `processes`, `departments`, `status`, `occurred`, `createdAt`, `evaluated`, `closed`, `updatedAt`, `source`, `data` y `links`. Los valores ausentes se indican con null o listas vacías. `links.self` vuelve a consultar el registro por ID con la propia autorización. `links.module` abre el módulo nativo, sujeto a sesión y permisos del usuario. No se inventaron rutas públicas de detalle.

| Recurso GET | Tablas y relaciones principales | Fecha de ocurrencia o eje recomendado | Campos de data | Filas |
|---|---|---|---|---:|
| `indicators` | indicator_definitions, indicator_definition_processes, indicator_evaluation_rules | Sin fecha de ocurrencia. Usar created o updated | name, qualityObjective, directionObjective, metric, directionMetric, periodicity, unit, rule, target, minimum, maximum, tolerancePercent, compliant, marginal, noncompliant | 52 |
| `indicator-results` | indicator_results, indicator_periods, indicator_definitions, indicator_definition_processes, indicator_evaluation_rules | Día programado del periodo. evaluated usa el envío | indicatorId, periodId, year, quarter, value, unit, submittedAt | 120 |
| `audits` | iq_module_intake, audits, audit_processes | Inicio o ventana. En la tabla histórica también se admite fecha programada | type, title, start, end, windowStart, windowEnd, registeredAt, score | 0 |
| `external-audits` | iq_module_intake, audits, audit_processes | Inicio o ventana. Las de cliente exigen un ID de cliente | type, title, start, end, windowStart, windowEnd, registeredAt, score | 0 |
| `audit-programs` | audit_program_year_details | Identidad organización y año. Filtrar por updated | year, revision, resources, risks | 0 |
| `supplier-audits` | supplier_audit_events | Real o planificada. evaluated solo para la real | year, month, precision, plannedDate, actualDate, method | 4 |
| `corrective-actions` | corrective_actions, root2cause_redbooth_reservations | Apertura. closed para el cierre formal | source, severity, dueDate, verifiedProgress, verifiedAt, progressUnavailable | 4 |
| `action-plans` | corrective_action_plans, corrective_actions | Compromiso. closed para terminación | actionId, category, dueDate, effectiveness | 10 |
| `rncp` | supplier_rncp_reports | Día del reporte. closed para el cierre | finding, quantity, classification, responseDueDate, submittedAt | 198 |
| `suppliers` | organizations, supplier_quality_profiles | Usar created o updated | name, category, effectiveness, level, auditRequired | 61 |
| `supplier-assessments` | supplier_assessments, supplier_audit_events | Fecha de evaluación | type, score, classification, auditEventId | 14 |
| `supplier-evaluations` | supplier_quality_evaluations | Fin del periodo. La fuente solo tiene created_at | periodStart, periodEnd, purchases, nonQuality, effectiveness, level | 0 |
| `customer-claims` | quality_cases | Recepción | type, cancelledAt | 1 |
| `metrology-assets` | form_records, form_definitions, processes (assets) | Última actividad realizada | name, activity, model, measurementRange, resolution, frequencyMonths, frequencyDays, nextDueDate, lastCompletedAt, isReferenceStandard | 88 |
| `calibrations` | form_records, form_definitions, processes (reports) | Fecha de realización | assetId, template, result, nextDueDate | 67 |
| `risks` | form_records, form_definitions, processes (risks) | Evaluación inicial | kind, cycle, title, severity, occurrence, detection, so, sod, level | 37 |
| `documents` | controlled_document_versions, controlled_documents, document_processes | Autorización de la revisión vigente | documentId, title, revision, version, authorizedAt | 330 |
| `processes` | processes | Usar created o updated | name, parentId, level, validation, auditable | 35 |
| `departments` | areas | Usar created o updated | name | 15 |
| `positions` | positions | Usar created o updated | name, parentId, level | 57 |
| `improvements` | iq_module_intake | Inicio de la mejora | title, type, metric, baseline, target, targetDate, registeredAt | 0 |

Las consultas internas y externas separan auditorías de proveedores y evaluaciones. Las filas de `iq_module_intake` exigen registro, código y ausencia de baja. El programa anual conserva el año como parte de su identidad. En indicadores se entregan la métrica, los objetivos, la regla, los límites y las unidades registrados. No existe una columna de fórmula genérica en el esquema consultado. Las reglas textuales no se ejecutan. Los A3 usan el último avance confirmado y su fecha, con el respaldo temporal histórico de la reserva. No hay llamadas a Redbooth. Los documentos solo incluyen revisiones vigentes y los equipos conservan el estado de obsolescencia.

## Generación y administración de claves

1. Tras una liberación autorizada, un administrador global con las facultades actuales de edición y gestión de permisos deberá autorizar explícitamente a **otro** administrador de producción en Usuarios y acceso. Se requieren también consulta de usuarios y administración de permisos. No se seleccionó a una persona ni se concedió esta facultad en la preparación.
2. Abrir **Usuarios y acceso → Integraciones y API → Crear integración**. Confirmar nombre, descripción, organización, vencimiento local y alcance mínimo. Seleccionar solo los módulos necesarios. Guardar la clave mediante **Copiar clave** directamente en el gestor de secretos del backend destinatario. Cerrar la vista. Nunca enviarla por correo, chat, parámetros URL ni capturas.
3. El sistema usa el prefijo `iq_live_`, el identificador y 32 bytes aleatorios de pgcrypto. Persiste exclusivamente SHA-256 y metadatos. Una clave perdida se renueva. La renovación invalida inmediatamente la anterior y sus cursores. La revocación es terminal para esa integración. Las operaciones requieren la revisión vigente y confirmación. Si hay una respuesta incierta, consultar estado y actividad antes de volver a actuar.
4. **Actividad** muestra las últimas 100 operaciones de los últimos 90 días. La bitácora conserva integración, instante UTC, recurso, estado HTTP, resultado, filas, tiempo de base de datos y actor de administración cuando corresponda. No contiene cuerpos ni secretos. Hay limpieza oportunista de hasta 500 filas antiguas al inicio de cada ventana con tráfico. En inactividad podrían persistir filas anteriores hasta la próxima limpieza. Los errores de transporte que impiden acceder a la base producen un aviso de servidor sanitizado. No enviar encabezados ni cuerpos a instrumentación externa. Consultar las [recomendaciones de seguridad REST de OWASP](https://cheatsheetseries.owasp.org/cheatsheets/REST_Security_Cheat_Sheet.html).

## Conexión desde la Plataforma de Reporte Integral de Calidad

En el backend consumidor, configurar `INTEGRAQ_REPORTING_BASE_URL` con `https://towell-integraq.netlify.app/api/v1/reporting/` e inyectar `INTEGRAQ_API_KEY` desde su gestor de secretos. No exponerlas como variables públicas del navegador. El siguiente ejemplo usa Node.js y un destino fijo. El consumidor implementa `guardarPagina` de forma idempotente en su propio sistema, identificado por módulo e ID de origen.

```js
async function leerEvaluaciones(guardarPagina, ultimaMarca) {
  const base = process.env.INTEGRAQ_REPORTING_BASE_URL
  const key = process.env.INTEGRAQ_API_KEY
  if (!key || base !== "https://towell-integraq.netlify.app/api/v1/reporting/") {
    throw new Error("Revisar configuración del servidor")
  }
  const url = new URL("supplier-assessments", base)
  url.searchParams.set("limit", "50")
  if (ultimaMarca) url.searchParams.set("updatedSince", ultimaMarca)
  for (;;) {
    const r = await fetch(url, {
      headers: { Authorization: "Bearer " + key },
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(12000)
    })
    if (!r.ok) throw new Error("IntegraQ HTTP " + r.status)
    const { module, items, page } = await r.json()
    await guardarPagina(module, items)
    if (!page.nextCursor) return page.watermark
    url.searchParams.set("cursor", page.nextCursor)
  }
}
```

Guardar la marca devuelta solo al confirmar todas las páginas. Una ventana semanal de ejemplo es `GET /api/v1/reporting/supplier-assessments?date=evaluated&from=2026-01-01&to=2026-01-07`. Para el mes usar fin `2026-01-31` y para el trimestre `2026-03-31`. El [contrato](reporting-v1.openapi.json) describe filtros, esquemas, respuestas de ejemplo y errores según [OpenAPI 3.1](https://spec.openapis.org/oas/v3.1.0.html).

- `from` y `to` son días inclusivos en America/Mexico_City. `date` acepta occurred por defecto, created, evaluated, closed o updated. No se infieren fechas faltantes. Otros parámetros exactos son organization, company, site, department, process, status e id. Un filtro nunca amplía el alcance.
- `updatedSince` recibe un instante ISO 8601 con zona y límite inferior inclusivo. El orden por actualización e ID conserva la precisión de PostgreSQL. El cursor firmado con HMAC-SHA-256 fija el corte superior, la posición, la clave, el recurso y los filtros. Repetir la consulta sin modificar parámetros, incluido el tamaño. Para una resincronización, conservar una pequeña superposición y deduplicar por ID y actualización ante transacciones largas.
- La consulta es una proyección del estado vigente. Una fila actualizada durante la paginación puede pasar al siguiente ciclo. Las bajas y pérdidas de alcance dejan de aparecer. Reconciliar periódicamente los IDs autorizados mediante lectura completa antes de reutilizar datos previamente descargados. No se emiten eventos de borrado. Los objetos de Metrología y Riesgos comparten la actualización del expediente. Una modificación de este puede volver a entregar varias filas. Las evaluaciones de calidad por periodo solo tienen fecha de creación y no ofrecen detección fiable de ediciones posteriores. Para esa fuente hacer lectura periódica completa.
- 50 registros por defecto, máximo 100, consulta de hasta 2,048 caracteres y umbral de 3,000,000 bytes de filas JSON en PostgreSQL. La llamada a Supabase expira a los ocho segundos. 60 solicitudes por integración y minuto natural. El primer exceso se registra y se limita la bitácora de excesos repetidos. Hay un contador conjunto de intentos sin huella válida con tope de 600 por minuto. Cada nueva solicitud sigue consumiendo transporte de plataforma. Los límites no sustituyen el control de presupuesto.
- Para HTTP 400 revisar consulta y cursor, 401 revisar vigencia y renovación, 403 revisar alcance, 404 revisar recurso, 405 usar GET, 413 reducir página y 414 acortar consulta. Ante 429 respetar Retry-After de 60 segundos. Ante 503 conservar la marca anterior y reintentar con espera progresiva acotada. Nunca registrar la clave ni la cabecera Authorization.

## Consumo estimado y límites de la estimación

Supuesto de planificación de seis lecturas de 50 páginas en un mes, 50 kB por página y 0.4 segundos por invocación con 1 GB. Equivale a 300 solicitudes de consulta, unos 15 MB de salida por servicio antes de compresión, 0.033 GB-h de cómputo y unas 300 entradas mensuales de actividad más los eventos administrativos. La base ejecuta una RPC por página, lecturas de vistas y escrituras solo en las tablas técnicas. Se sumarían las consultas administrativas y reintentos.

La [tabla de créditos de Netlify](https://docs.netlify.com/manage/billing/billing-for-credit-based-plans/how-credits-work/) para el modelo estándar por créditos da aproximadamente 0.69 créditos mensuales en ese supuesto a razón de 2 por 10,000 solicitudes, 20 por GB de transferencia y 10 por GB-h. Un despliegue productivo añadiría 15 créditos de ese modelo. La [transferencia de Supabase](https://supabase.com/docs/guides/platform/manage-your-usage/egress) y la CPU real dependen del tráfico, plan y tamaño del resultado. Esta estimación no verifica saldo ni representa una garantía de facturación. No se contrató infraestructura ni se activaron compras o recargas. Antes de liberar, verificar que el consumo quepa en lo ya incluido. Si exige pago adicional, detenerse.

## Verificación y límites de evidencia

| Control | Resultado local |
|---|---|
| Migración íntegra | Aplicada en PostgreSQL en memoria con PGlite y pgcrypto, perfiles sintéticos, dos organizaciones internas y roles anon y authenticated. |
| Administración | Renderizado React sin pestaña por defecto y con pestaña por concesión expresa. Ruta protegida, sesión ausente, denegación, sesión revocada, origen distinto y bloqueo de autoasignación directa probados. |
| Lectura | 21 recursos con filas sintéticas. Correspondencia de campos y tipos, unidades, metas y fuentes. Se excluyeron demostración, revisiones pendientes y borradores. |
| Segregación | Denegación por módulo, organización, empresa y sede. Exclusión de vistas multiproceso cuando una relación queda fuera del alcance. |
| Ciclo de clave | Clave inválida, vencida, renovada y revocada rechazadas. Revisión concurrente obsoleta rechazada. La lista y el historial no contienen las claves generadas. |
| Transporte y errores | HTTP inseguro denegado. POST, PUT, PATCH, DELETE, HEAD y OPTIONS rechazados. Fallo de transporte controlado con HTTP 503 sin detalles sensibles. |
| Periodos y continuidad | Conjunto sintético con seis fechas. Semana 1, mes 3 y trimestre 5 resultados. Seis IDs únicos en tres páginas con empate de hora, cursor alterado rechazado y actualización posterior recuperada. |
| Protección | Sin cambio en la huella de las evaluaciones de prueba tras consultar. Límite del minuto, limpieza de eventos antiguos y huella de clave verificados. |
| Contrato | 21 operaciones GET, 30 ejemplos de éxito y error validados con JSON Schema 2020-12 y 535 referencias internas resueltas. |
| Regresión | pnpm typecheck, pnpm lint, pnpm test y pnpm build aprobados. 219 archivos de prueba aprobados y uno omitido, 1,742 pruebas aprobadas, incluidas las 12 específicas. R2-11 comprueba que la concesión individual de `integraciones.administrar` solo habilita al administrador en su propia organización. Se omitieron dos casos, uno de Política de Calidad que requiere RUN_QUALITY_POLICY_POSTGREST y otro de archivos de referencia que requiere SUPPLIER_AUDIT_REFERENCE_DIR. |

La prueba de extremo a extremo aislada invoca el servicio TypeScript y la función SQL del candidato. Se sustituyeron el transporte a PostgREST y la autenticación externa por adaptadores de prueba con sesión sintética. El motor ejecuta el SQL de verdad con roles acotados. El [esquema de prueba](../scripts/reporting-fixture.sql) replica las columnas utilizadas, simplifica los enumerados y simula las comprobaciones de sesión y las facultades existentes. El archivo de prueba es exclusivamente local. Repetir con `pnpm exec vitest run src/lib/reporting-service.test.ts`.

No se hizo una prueba interactiva de navegador autenticado, una llamada desde la plataforma externa ni una prueba en vivo con claves reales. Las pruebas de seguridad utilizan entornos aislados. Supabase productivo permanece sin cambios. La lectura de catálogos y conteos sobre producción no sustituye la aceptación posterior a la publicación.

## Activación pendiente de autorización

1. Confirmar el SHA del candidato acumulado y el SHA-256 de [20261218143000_reporting_v1.sql](../supabase/migrations/20261218143000_reporting_v1.sql), `4854fdf946d1995edc9bd1605d7554285febbc6aec12b56000bbb5e8d5324254`. Comprobar que no hay cambios posteriores, que continúan disponibles los privilegios para crear el rol sin login y las políticas acotadas, que sigue instalado pgcrypto en extensions y que no hay conflictos de nombres. Revalidar el presupuesto.
2. Solo con autorización expresa, ejecutar esa migración transaccional una vez. Validar la recarga de PostgREST, los privilegios de las dos RPC, la propiedad de la RPC de lectura, el esquema privado y las políticas nuevas. Comparar asignaciones y permisos con el punto de partida. No ejecutar el archivo de pruebas en Supabase.
3. Generar 32 bytes criptográficos independientes para el servidor, codificados en 64 caracteres hexadecimales minúsculos. Almacenar el valor solo en el secreto de producción de Netlify `INTEGRAQ_REPORTING_GATEWAY_SECRET`. En la misma operación segura calcular SHA-256 sobre la cadena hexadecimal en UTF-8. Instalar exclusivamente el digest de 32 bytes mediante una consulta parametrizada de aprovisionamiento autorizada `insert into iq_reporting.gateway(fingerprint) values ($1::bytea)`. Este paso separado no contiene claves en el repositorio y requiere autorización junto con la migración. Sin huella o sin variable la lectura permanece bloqueada. Se reutilizan NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.
4. Publicar el SHA aprobado una sola vez en el sitio existente con la compilación automática bajo control. Verificar versión y Deploy ID. La autorización de despliegue no concede facultades personales. Si no existe un administrador designado, solicitar la asignación explícita por el mecanismo de Usuarios y acceso. No habilitar módulos por defecto.
5. Realizar la validación administrativa autenticada, crear una integración de alcance mínimo expresamente autorizado, probar GET, límites, rotación, revocación y consulta desde el backend externo. Comparar muestras autorizadas con origen y comprobar que un usuario sin autorización sigue excluido. En una incidencia, revocar la integración o retirar el secreto de servidor y volver al despliegue anterior si se autoriza. Conservar la bitácora y evitar cambios destructivos de esquema.

## Reutilización futura para MCP

Podrían ofrecerse herramientas de lectura denominadas `consultar_indicadores`, `consultar_auditorias`, `consultar_acciones`, `consultar_rncp` y `consultar_actualizaciones`. Cada una restringiría los módulos por lista cerrada y llamaría al mismo servicio con la identidad técnica y sus filtros, cuotas y cursor. Ninguna aceptaría SQL, una URL arbitraria, una clave como argumento del modelo o acceso administrativo. No se implementó un servidor MCP.
