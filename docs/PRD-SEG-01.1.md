# PRD-SEG-01.1 · Permisos de proveedores y portales

## Diagnóstico previo

La rama operativa partió de `8fe797a`. La cuenta interna activa de la auditora conserva su organización, un proceso asignado, permisos individuales de consulta, creación, edición y gestión de proveedores y acceso al portal de proveedores. En clientes existe una denegación expresa del portal. El catálogo instalado carece de una facultad específica para invitar.

Una consulta SQL de sólo lectura con el contexto RLS de la auditora reconoció 227 RNCP. Con el límite productivo de ocho segundos, listar sus identificadores y folios devolvió 57014 al encadenar las políticas de lectura y repetir la evaluación de permisos en cada fila. La prueba comprobó las asignaciones persistidas. La autenticación interactiva de la auditora constituye una comprobación independiente.

La interfaz de ambos portales y sus servicios de administración seleccionan al administrador por tipo global. Así, una persona interna puede entrar por el menú y recibir el mensaje para una empresa externa ausente. La emisión también depende de un RPC exclusivo de administrador, compartido con operaciones ajenas a invitaciones.

Usuarios y acceso realiza escrituras de perfil, procesos, módulos, acciones y excepciones en solicitudes separadas. Presenta permisos ausentes como denegaciones expresas, reemplaza asignaciones y no comprueba el resultado del registro de auditoría. La recarga del directorio también captura sus errores sin informar al guardado. Las peticiones verificadas recuperan el perfil y sus permisos desde PostgreSQL. La inspección del cliente no identificó un trabajador de servicio que almacene estas respuestas.

La administración de empresas requiere administrador global aunque existan permisos de crear o editar. El tablero alternativo de proveedores consulta varias tablas mediante un cliente de servicio sin aplicar todo el alcance del lector. El seguimiento RNCP contiene además una validación histórica por identidad de inspector. Las facultades de aprobación formal y los derechos de otros módulos requieren conservar sus límites actuales.

## Comparativo para autorización de liberación

| Operación | Producción antes del candidato | Candidato de fase 1 |
|---|---|---|
| RNCP de Karen | La asignación existe. La consulta de 227 registros puede vencer a los ocho segundos. | PostgreSQL evalúa el acceso general una vez por consulta. El expediente, el tablero y los archivos privados comprueban su alcance. |
| Portal de proveedores | Karen tiene acceso al módulo. La aplicación exige el tipo administrador al gestionar invitaciones. | Gestión interna desde su propia sesión y organización. Cuatro permisos separados permiten consultar, emitir, reenviar y revocar. |
| Portal de clientes | Karen tiene una denegación explícita. | Se conserva la denegación. Los cuatro permisos de invitaciones de clientes quedan disponibles para asignación individual. |
| Validar y cerrar | El verificador anterior depende del correo de la auditora. | Las decisiones se asignan en Usuarios y acceso. Una misma persona puede validar, verificar la efectividad, cerrar el plan y cerrar el RNCP. Cada paso comprueba expediente, estado y evidencia. |
| Reabrir | La función instalada permite la reapertura a administradores globales con motivo. | Los tres administradores globales activos conservan la reapertura y los futuros la heredan del rol. Una denegación individual prevalece. Cualquier persona interna con alcance y asignación expresa puede ejercerla. Karen conserva el cierre y queda inicialmente sin reapertura. |
| Correo | Las invitaciones abren el cliente de correo con un enlace individual. El código de RNCP admite Graph delegado. En el listado de variables del sitio Netlify no se encontraron claves de activación de correo o Graph. | Se conserva el buzón institucional del operador y la configuración instalada. La preparación, la confirmación manual con referencia y la aceptación técnica de Graph son hechos distintos. Reclamos, seguimientos y recordatorios tienen permisos independientes. |
| Administración | La edición reemplaza permisos en varias solicitudes. Un disparador reconstruye asignaciones del puesto cuando se incluyen ciertas columnas, incluso con valores iguales. | La operación comprueba la revisión guardada, bloquea la cuenta, escribe los cambios y registra al administrador en una transacción. La interfaz comprueba la revisión con una lectura posterior. Las asignaciones por puesto se conservan cuando sus campos permanecen iguales. |

El catálogo incorpora ocho permisos de invitaciones, 17 de RNCP y dos de reapertura en Revisión por la Dirección. El cambio inicial autorizado para Karen comprende los cuatro de invitaciones de proveedores y 15 de RNCP. Quedan fuera configurar el módulo y reabrir RNCP. El catálogo y las funciones operan por asignaciones. La continuidad del cierre y la asignación inicial se confirman en la misma transacción. La organización, el proceso, el puesto y la denegación de clientes conservan su valor.

La revisión de los contratos instalados y sus controles de interfaz identificó tres operaciones explícitas sobre registros cerrados. Son la reapertura del RNCP, del acuerdo de Dirección y de la acción de un acuerdo. Las tres usan la misma regla de permiso individual, motivo e historial. En Dirección se conservan las comprobaciones existentes de organización, proceso y asignación, así como la autoridad vigente de Dirección. Una concesión de reapertura por sí sola permite exclusivamente esa transición. En Root2Cause la acción «reabrir el borrador» recupera un borrador guardado para continuar la captura. La búsqueda de operaciones de reapertura no constituye una homologación de todos los permisos de la plataforma.

Las cinco plantillas de proveedores se aplican al elegirlas expresamente en Usuarios y acceso. Ninguna selecciona las cinco facultades de validación, efectividad, cierre de plan, cierre de RNCP y reapertura. El administrador puede configurarlas individualmente. La homologación universal de los demás módulos corresponde a la fase posterior.

## Migraciones y reversión

| Orden | Archivo en `supabase/migrations` | SHA-256 del contenido de Git |
|---|---|---|
| 1 | `20261128010704_prd_seg_01_1_portal_permissions.sql` | `e8bbca37235ca70ed62602fe4c51ff2dc9170488ed7aebea48ff0d028694b64f` |
| 2 | `20261128020100_prd_seg_01_1_rncp_faculties.sql` | `8b06daf844d2999488b8fe4db65014b1c4c916a38d1f0033133b354720a0e66f` |
| 3 | `20261128023000_prd_seg_01_1_reaperturas_direccion.sql` | `f9a662893f369d7d48931c96ae2d285612de02a441b4720e5391908555ad73ac` |

Las políticas de lectura de `supplier_rncp_reports` son `supplier_rncp_select_scope` y `rncp_organization_read_guard`. Las tablas de asignaciones añaden políticas restrictivas de escritura para las sesiones interactivas. La aplicación administrativa escribe por el servicio autenticado y registra al actor. La política de archivos `rncp_response_file_scope_guard` y la de Storage `rncp_response_storage_scope_guard` emplean la comprobación reforzada del vínculo archivo–acción–RNCP. Los enlaces del expediente vuelven a comprobar la sesión al leer los bytes. Las decisiones de efectividad y cierre se conservan en un registro privado asociado a la versión validada de la acción.

Antes de liberar, comprobar la versión de las funciones contra las definiciones de reversión, los SHA, la identidad del destinatario aprobado y la del administrador responsable. Proporcionar en la sesión SQL de instalación los parámetros `integraq.seg01_recipient` e `integraq.seg01_administrator` con esos UUID verificados. La segunda migración aborta si falta un parámetro, cambia el alcance aprobado o existe una denegación de las facultades que se pretende asignar. La configuración del remitente permanece en el mecanismo existente.

Se preparó una copia cifrada DPAPI del perfil y las asignaciones afectadas, con huellas de control de los demás permisos individuales y de los RNCP. Se verificó su descifrado bajo la cuenta local. El SHA-256 del archivo cifrado es `c2621bad7997bcc37c0e516f5fbf6d2e81d994e7790340141d55860f63afd9d5`. Actualizar el comparativo si entretanto cambiaron los datos. Para revertir, reactivar primero el despliegue anterior y aplicar en este orden `supabase/operations/prd_seg_01_1_reaperturas_direccion_rollback.sql`, `supabase/operations/prd_seg_01_1_rncp_rollback.sql` y `supabase/operations/prd_seg_01_1_rollback.sql`. Los tres procedimientos se probaron en las bases aisladas. Las entradas nuevas de catálogo quedan inactivas. Si se necesita reinstalar tras una reversión, conciliar esas entradas y los cambios posteriores antes de ejecutar un nuevo paquete. Las trazas y decisiones ya registradas se conservan. La reversión restaura el control histórico de cierre.

## Validación de fase 1

| Pruebas | Evidencia del candidato | Pendiente productivo |
|---|---|---|
| T01–T03 | Sesiones PostgreSQL restringidas, 227 RNCP sintéticos bajo el límite de ocho segundos, aislamiento entre dos organizaciones. Las pruebas del listado y tablero cubren resultados y errores. | Abrir lista, tablero y expediente con la sesión real de Karen. |
| T04–T05 | Emisión sintética, códigos individuales, consola interna en navegador de escritorio y teléfono con API interceptada. | Verificar selector y controles con Karen. Una emisión real requiere autorización de Calidad. |
| T06–T10 | Los casos aislados comprueban derechos por acción, alcance, restricciones de escritura y revocación durante una sesión abierta. Se comprueban herencia, denegación, retiro de excepciones y concesión independiente de reapertura. El administrador técnico sin facultad específica tampoco puede validar acciones. | Comprobar la asignación inicial en la sesión real tras la instalación. |
| T11–T12 | Guardado en PostgreSQL, auditoría, conflicto de revisión, consulta de estado de clientes sin secreto y denegación fuera de su empresa. | Comprobar la lectura posterior en la interfaz administrativa publicada. |
| T13–T14 | Suite del candidato, transacciones de instalación y reversión, controles de conservación y copia de las asignaciones. | Comparar los permisos y los registros antes y después de la instalación. |
| T15–T16 | Las pruebas diferencian fallo de conexión, respuesta incompleta y conjunto vacío. | Comprobar el tablero con la cuenta autorizada. |

Los archivos modificados se identifican exactamente con `git diff --name-status 8fe797a7f546eef8098c775dfa7e15b42d8e8edc <SHA-del-candidato>`. El flujo CI ejecuta las transacciones sobre PostgreSQL 17 y la suite de aplicación sobre el SHA solicitado. El informe de entrega referencia esa ejecución y el despliegue que sigue activo.

La incidencia permanece abierta. La lectura previa con el contexto RLS real y las pruebas aisladas con identidades internas no administradoras son evidencias distintas de la aceptación interactiva de Karen en el sistema productivo.

## Revisión R1 del 29 de noviembre de 2026

Base de comparación `28869138e64fe909b9bffb763e8225fc3199c406`. Candidato para validación aislada. La instalación productiva y la aceptación con la sesión de Karen requieren una liberación posterior.

### Causa y corrección

La ruta de RNCP elegía una consulta enriquecida tanto para el detalle como para la lista. La autorización de lectura general en PostgreSQL permitía acceder a filas que incluían el contenido del expediente. Las comprobaciones de archivos, vistas, histórico y servicios privilegiados eran distintas según la ruta. Los enlaces temporales de ciertos archivos podían seguir siendo utilizables durante su vigencia. R1 aplica autorización efectiva en cada petición, añade políticas restrictivas y devuelve una proyección de lista por campos expresamente seleccionados. El enlace de descarga vuelve a comprobar la autorización al solicitar los bytes.

La edición del directorio exigía una organización titular igual a la del editor. Los 61 proveedores históricos activos carecen de ese dato. R1 conserva el bloqueo de edición hasta que se registre evidencia verificable. En el entorno con dos organizaciones, el editor de otra organización recibe una denegación sin información del propietario.

### Permisos por operación

| Operación | Condición adicional a identidad activa y alcance | Datos u operación autorizados |
|---|---|---|
| Directorio | Proveedores → Acceder y Ver | Identidad y categoría. Los campos fiscales, dirección, contactos y sucursales detalladas requieren acceso al expediente o la operación de contactos correspondiente. |
| Consultar RNCP | `rncp.consultar_rncp` | Lista general con folio, proveedor, fechas, estado y conteos. Las listas con y sin identificador tienen contratos diferenciados. |
| Abrir expediente RNCP | Consulta RNCP y `rncp.consultar_expedientes` | Datos del reporte y planes en la organización autorizada. |
| Consultar tablero o vista de indicadores | `rncp.consultar_dashboards` y permisos de las fuentes | Indicadores del alcance del usuario. |
| Históricos y trazabilidad | `rncp.consultar_historicos` y permiso del recurso padre | Históricos importados, bitácoras y seguimiento. |
| Consultar evidencias | `rncp.consultar_evidencias` y expediente autorizado | Evidencias asociadas a la acción o reporte. |
| Consultar documentos | `rncp.consultar_documentos` y expediente autorizado | Metadatos de archivos autorizados. |
| Descargar | `rncp.descargar_documentos` y permiso de consulta del archivo o evidencia | Revalidación de identidad, recurso y vínculo al leer el contenido. |
| Exportar | `rncp.exportar` y acceso al tablero | CSV/XLSX del conjunto autorizado. El administrador global hereda la exportación salvo denegación individual. |
| Editar proveedor | Permisos efectivos de edición, registro activo y titularidad verificada | Actualización en la organización del editor y bitácora de cambios. |
| Regularizar | Administración global y ausencia de denegación de `proveedores.regularizar_titularidad` | Una decisión por proveedor y referencia. Conflictos, falta de evidencia o doble regularización abortan la transacción. |
| Portal externo | Cuenta vinculada, empresa, sucursal y publicación según contrato | Acceso a los recursos publicados para la propia empresa. |
| Validar, cerrar, reabrir, comunicar e invitar | Facultades individuales y reglas de negocio del candidato base | Se conservan los 19 permisos de la configuración aprobada de Karen, el cierre sin jefatura adicional, la denegación de clientes y la reapertura inicialmente desactivada. Los administradores heredan la reapertura con posibilidad de restricción individual. |

R1 agrega cuatro permisos de lectura y descarga, uno de exportación y uno de regularización. El acceso RNCP por sí solo deja el expediente denegado. El diagnóstico con los predicados del candidato base identificó **cinco usuarios internos** con lectura general previa de proveedores. Durante una instalación autorizada, el SQL materializa sus lecturas vigentes en asignaciones independientes. Respeta las decisiones individuales existentes y registra los permisos preservados y al administrador responsable. Un usuario futuro recibe los permisos de su asignación o plantilla. Una denegación individual conserva prioridad al aplicar la plantilla.

### Titularidad y regularización propuesta

El cruce productivo utilizó los identificadores de proveedor y organización. Los 61 proveedores tienen perfil de calidad. Hay 35 proveedores con RNCP importados con fila y huella de origen, cuatro con eventos de auditoría y una unión de 36. Un original RNCP se vincula al proveedor `006`, ya incluido en ese grupo. El catálogo de auditorías anterior, las evaluaciones de calidad y las altas e invitaciones consultadas no añadieron evidencia de otra relación. En 34 proveedores existe trazabilidad de actualización de contactos atribuida a Towell. Diez tienen esa señal como única relación operativa observada. Una sucursal o un correo acredita el contacto, pero por sí solo no identifica al titular.

| Clasificación de los 61 | Cantidad | Códigos de proveedor |
|---|---:|---|
| Vínculo operativo directo con Towell por RNCP o auditoría | 36 | `004`, `005`, `006`, `012`, `022`, `023`, `025`, `063-P`, `065`, `084`, `102`, `105`, `106`, `ANAHUAC`, `PR00015`, `PR00341`, `PR00350`, `PR00465`, `PR00736`, `PR01165`, `PR01168`, `PR01381`, `PR02145`, `PR02253`, `PR02345`, `PR02400`, `PR02413`, `PR02449`, `PR02472`, `PR02494`, `PR02504`, `PR02507`, `PR02570`, `PR02589`, `PR02698`, `S/N-02` |
| Solo actualización de contactos por Towell | 10 | `021`, `049`, `076`, `PR00091`, `PR00810`, `PR01047`, `PR01443`, `PR02083`, `PR02304`, `PR02377` |
| Sin ninguna de las dos señales | 15 | `007-G`, `007-L`, `015`, `063-T`, `098`, `099`, `101`, `103`, `104`, `PR02311`, `PR02373`, `PR02604`, `S/N-01`, `S/N-03`, `S/N-04` |

Propuesta para los 36 con vínculo directo: el administrador contrasta el folio RNCP, el identificador de auditoría o el original RNCP vigente con el expediente y registra la justificación. La función bloquea la fila, verifica la referencia en la misma organización, comprueba conflictos y guarda titular anterior y nuevo, usuario y fecha. Para los otros 25 queda pendiente documentación que acredite la relación. La instalación por sí sola actualiza **cero titularidades**.

### Rutas, servicios y persistencia

Inventario de la superficie de proveedores del candidato. Las rutas de consulta, edición y publicación se revisaron según el recurso que devuelven. Las rutas de escritura y los portales conservan los requisitos de operación y membresía de las migraciones anteriores.

- `/api/suppliers/assessments`
- `/api/suppliers/assessments/[assessmentId]/file`
- `/api/suppliers/audit-portal`
- `/api/suppliers/audit-portal/[eventId]/files/[fileId]`
- `/api/suppliers/audits`
- `/api/suppliers/audits/[eventId]/files`
- `/api/suppliers/audits/[eventId]/files/[fileId]`
- `/api/suppliers/audits/[eventId]/manual`
- `/api/suppliers/audits/import`
- `/api/suppliers/dashboard`
- `/api/suppliers/ownership`
- `/api/suppliers/portal-access`
- `/api/suppliers/portal-access/accept`
- `/api/suppliers/portal-access/register`
- `/api/suppliers/portal-evidence`
- `/api/suppliers/portal-files`
- `/api/suppliers/rncp`
- `/api/suppliers/rncp/[reportId]/notification`
- `/api/suppliers/rncp/[reportId]/pdf`
- `/api/suppliers/rncp/actions`
- `/api/suppliers/rncp/evidence`
- `/api/suppliers/rncp/evidence/[fileId]`
- `/api/suppliers/rncp/follow-up`
- `/api/suppliers/rncp/import`
- `/api/suppliers/rncp/mail/callback`
- `/api/suppliers/rncp/mail/connect`
- `/api/suppliers/rncp/matrix`
- `/api/suppliers/rncp/originals`
- `/api/suppliers/rncp/originals/[fileId]`
- `/api/suppliers/rncp/photos`
- `/api/suppliers/rncp/photos/[fileId]`
- `/api/admin/external-companies`
- `/api/admin/users`
- `/api/home/process-dashboard`

PostgreSQL protege organizaciones, perfiles de proveedor, RNCP, acciones, vínculos de evidencia, archivos, Storage, evaluaciones, eventos de auditoría, fotos iniciales, notificaciones y bitácoras. La vista `supplier_quality_summary` conserva `security_invoker` y exige acceso al dashboard. `iq_supplier_rncp_summary` limita los campos y pagina en el servidor. `iq_supplier_edit_verified` y `iq_supplier_regularize_owner` verifican al actor dentro de la transacción. Los controles de las RPC que devuelven contenido del expediente se instalan sobre las firmas existentes. La migración falla si una firma esperada no existe.

### SQL y reversión

Orden de instalación propuesto en Supabase y huellas SHA-256 de los blobs de Git. Los tres primeros archivos conservan los bytes del candidato base.

| Orden | Archivo | SHA-256 |
|---:|---|---|
| 1 | `20261128010704_prd_seg_01_1_portal_permissions.sql` | `e8bbca37235ca70ed62602fe4c51ff2dc9170488ed7aebea48ff0d028694b64f` |
| 2 | `20261128020100_prd_seg_01_1_rncp_faculties.sql` | `8b06daf844d2999488b8fe4db65014b1c4c916a38d1f0033133b354720a0e66f` |
| 3 | `20261128023000_prd_seg_01_1_reaperturas_direccion.sql` | `f9a662893f369d7d48931c96ae2d285612de02a441b4720e5391908555ad73ac` |
| 4 | `20261129214000_prd_seg_01_1_r1_scope.sql` | `6867248eb735c5bf3bbc4f290cfab51b4ace9eeaf58b209f1e5324e0d465b828` |

El respaldo base cifrado se descifró y se cotejó contra su huella interna. R1 agregó un complemento DPAPI de 69 asignaciones individuales, las 61 titularidades y el recuento de 227 RNCP. Se verificó el descifrado del archivo escrito. Huella del complemento `ec860c967e49695a276f5dd12916e97622d50b9721e49b1a71db89568f604378`. Antes de una instalación productiva, volver a comparar con el estado vigente, confirmar los identificadores autorizados y proporcionar `integraq.seg01_administrator` en la sesión de R1, además de los parámetros del segundo SQL.

Si falla una migración, su transacción debe abortar. Verificar el estado instalado y revertir únicamente los pasos confirmados, en orden inverso. Para retirar R1 manteniendo el candidato base, utilizar solo el primer script de la tabla siguiente. Conserva los eventos de negocio y las titularidades ya verificadas. Restaura las definiciones de consulta y elimina solo las asignaciones de conservación que mantienen exactamente la revisión registrada. Una corrección posterior de titularidad requiere revisión de su evidencia y una decisión trazable.

| Orden inverso | Archivo de operaciones | SHA-256 |
|---:|---|---|
| 1 | `prd_seg_01_1_r1_rollback.sql` | `8e6aed42a1ad1d08edc25196cd6a478e1ffe946ebbf2c11e8396cf17bcd678af` |
| 2 | `prd_seg_01_1_reaperturas_direccion_rollback.sql` | `7b86eedf1e4e7709400c69548e5b5b0c1dbaa8b24d17fb28c6f78af37a5b0d1e` |
| 3 | `prd_seg_01_1_rncp_rollback.sql` | `ee58e288ba2face839f9aec5ed5aa0c9e79e2be6b24fce0508ef8a7f6246b5c7` |
| 4 | `prd_seg_01_1_rollback.sql` | `d9e29221a1aac77627fb61f9c2f55b6a7a87e6b3ef95a54a749da72c3cc1a415` |

### Validación y evidencias

| Casos | Evidencia reproducible |
|---|---|
| R01–R04, R08–R09, R16 | Peticiones HTTP autenticadas a PostgREST sobre PostgreSQL, antes y después de guardar permisos. Mismo token tras la revocación. Pruebas Next.js de ambas variantes de lista y del parámetro de detalle. |
| R05–R07 | Lectura negativa de bitácora, archivos, Storage y vista de indicadores. |
| R10–R11 | Sesión externa sintética ligada a la primera empresa. Lectura autorizada y exclusión de la segunda empresa. |
| R12–R15 | Edición por usuario interno, rechazo de otra organización, registro histórico sin titular y regularización documentada por administrador. |
| R17–R18 | Suite del ciclo RNCP ejecutada sobre R1, con verificación de evidencias y facultades separadas de validación, cierre y reapertura. |
| R19 | Conservación de registros y eventos previos en PostgreSQL, reversión y pruebas heredadas de reaperturas y portales. |
| R20 | Trabajo de aplicación con typecheck, lint, Vitest y build. Los otros tres trabajos prueban RNCP, documentos y auditorías con PostgreSQL. El resultado definitivo queda asociado al SHA en GitHub Actions. |

Los libros originales F-CA-58 V0 y F-CO-05 V2 siguen pendientes. La prueba comprueba la huella y el contenido de dos archivos fuente de importación, incluida la rúbrica. R1 cambia el acceso a consultas y adjuntos, conserva los lectores de esos formatos y no modifica las reglas de puntuación ni importa archivos. Por ese motivo la ausencia de los originales no bloquea la validación del candidato de permisos. La prueba permanece omitida. La otra prueba condicional de Vitest depende de una instancia PostgREST configurada para Información documentada. El trabajo PostgreSQL de documentos se ejecuta independientemente. La aceptación productiva de Karen y la fase 2 siguen pendientes.

### Archivos del cambio respecto del candidato base

- `docs/PRD-SEG-01.1.md`
- `scripts/test-prd-seg-01-http.mjs`
- `scripts/test-prd-seg-01.mjs`
- `src/app/api/admin/external-companies/route.ts`
- `src/app/api/admin/users/route.ts`
- `src/app/api/home/process-dashboard/route.ts`
- `src/app/api/suppliers/assessments/[assessmentId]/file/route.ts`
- `src/app/api/suppliers/assessments/route.ts`
- `src/app/api/suppliers/audits/[eventId]/files/[fileId]/route.ts`
- `src/app/api/suppliers/dashboard/route.ts`
- `src/app/api/suppliers/ownership/route.ts`
- `src/app/api/suppliers/portal-access/route.ts`
- `src/app/api/suppliers/portal-evidence/route.ts`
- `src/app/api/suppliers/rncp/[reportId]/pdf/route.ts`
- `src/app/api/suppliers/rncp/evidence/[fileId]/route.ts`
- `src/app/api/suppliers/rncp/follow-up/route.ts`
- `src/app/api/suppliers/rncp/matrix/route.ts`
- `src/app/api/suppliers/rncp/originals/[fileId]/route.test.ts`
- `src/app/api/suppliers/rncp/originals/[fileId]/route.ts`
- `src/app/api/suppliers/rncp/originals/route.ts`
- `src/app/api/suppliers/rncp/photos/[fileId]/route.ts`
- `src/app/api/suppliers/rncp/photos/route.ts`
- `src/app/api/suppliers/rncp/route.test.ts`
- `src/app/api/suppliers/rncp/route.ts`
- `src/components/modules/access-module.tsx`
- `src/components/modules/rncp-matrix-dashboard.tsx`
- `src/components/modules/supplier-ownership.tsx`
- `src/components/modules/supplier-rncp-dossier.tsx`
- `src/components/modules/suppliers-module.tsx`
- `src/lib/external-company-data.ts`
- `src/lib/rncp/initial-photos.test.ts`
- `src/lib/rncp/original-access.test.ts`
- `src/lib/rncp/permission-presets.test.ts`
- `src/lib/rncp/permission-presets.ts`
- `src/lib/rncp/private-download.ts`
- `src/lib/rncp/read-access.ts`
- `src/lib/rncp/read-session.fixture.ts`
- `src/lib/rncp/server.test.ts`
- `src/lib/rncp/server.ts`
- `src/lib/specific-permissions.ts`
- `src/lib/supplier-assessment-results.test.ts`
- `src/lib/supplier-audits/routes.test.ts`
- `src/lib/supplier-audits/server.test.ts`
- `src/lib/supplier-audits/server.ts`
- `src/lib/supplier-audits/withdrawal-dashboard.test.ts`
- `src/lib/supplier-audits/withdrawal-routes.test.ts`
- `src/lib/supplier-dashboard-live.test.ts`
- `supabase/migrations/20261129214000_prd_seg_01_1_r1_scope.sql`
- `supabase/operations/prd_seg_01_1_r1_rollback.sql`
- `supabase/tests/prd-seg-01-r1-fixture.sql`
- `supabase/tests/prd-seg-01-r1.sql`
