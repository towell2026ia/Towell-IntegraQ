# PRD-SEG-01.1-R2 · Autorización de proveedores y RNCP

Base autorizada `4910e91639fba8643da11e49c2e35cc6490d2a53`. La revisión corresponde al candidato aislado.

## Causa y corrección

La interfaz, el contexto del servidor y dos ramas de PostgreSQL consideraban suficiente el tipo administrador para configurar RNCP o asentar la notificación inicial. Además, la función genérica devolvía verdadero para administradores antes de consultar la excepción individual. Retirar un permiso en la interfaz podía dejar disponible la misma operación por otra ruta.

La sesión autenticada obtiene los permisos efectivos de la base. El editor distingue la decisión individual de la herencia y consulta los requisitos de la cuenta. La escritura conserva la revisión del registro, la auditoría y la lectura de confirmación. El permiso mostrado representa la cuenta en su organización. El recurso, el proceso, el estado del expediente y la revisión esperada se vuelven a comprobar al actuar.

La notificación inicial requiere facultad y PDF oficial vigente. Preparar un correo manual no acredita entrega. La confirmación manual exige referencia y autorización vigentes. El flujo Graph conserva los controles de buzón, autorización y aceptación técnica del proveedor. La edición de un RNCP desde el dashboard usa la facultad de edición. Retirar, restaurar y conciliar conservan también el requisito de administración global. La configuración no habilita el correo real y los cambios de consentimiento de IA siguen reservados a administración. Las pruebas utilizan identidades y archivos sintéticos.

## Correspondencia por permiso

Las rutas de la columna API son relativas a `/api/`. Las RPC de RNCP comprueban la facultad con `iq_rncp_faculty`. Las políticas RLS y Storage no se aplican al cliente de servicio. Las rutas que lo usan deben validar identidad, permiso, organización y recurso antes de recuperar datos o escribir. Los vínculos externos se limitan a su propia empresa.

| Código | Control visual | API | RPC o comprobación de base | RLS y alcance | Storage |
|---|---|---|---|---|---|
| `usuarios.ver` | Ver usuarios · Usuarios y acceso | admin/users | has_permission, iq_account_permission_inheritance; iq_save_account_permissions en escrituras | seg01_r2_profile_directory; transacción de servicio comprueba actor y excluye autoasignación | Sin operación de Storage |
| `usuarios.crear` | Crear usuarios · Usuarios y acceso | admin/users | has_permission, iq_account_permission_inheritance; iq_save_account_permissions en escrituras | seg01_r2_profile_directory; transacción de servicio comprueba actor y excluye autoasignación | Sin operación de Storage |
| `usuarios.editar` | Editar usuarios · Usuarios y acceso | admin/users | has_permission, iq_account_permission_inheritance; iq_save_account_permissions en escrituras | seg01_r2_profile_directory; transacción de servicio comprueba actor y excluye autoasignación | Sin operación de Storage |
| `usuarios.desactivar` | Desactivar usuarios · Usuarios y acceso | admin/users | has_permission, iq_account_permission_inheritance; iq_save_account_permissions en escrituras | seg01_r2_profile_directory; transacción de servicio comprueba actor y excluye autoasignación | Sin operación de Storage |
| `usuarios.administrar_permisos` | Administrar permisos · Usuarios y acceso | admin/users | has_permission, iq_account_permission_inheritance; iq_save_account_permissions en escrituras | seg01_r2_profile_directory; transacción de servicio comprueba actor y excluye autoasignación | Sin operación de Storage |
| `clientes.acceder` | Acceder al módulo de clientes · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `clientes.ver` | Ver clientes · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `clientes.crear` | Crear clientes · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `clientes.editar` | Editar clientes · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `clientes.administrar` | Administrar clientes · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `portal_clientes.acceder` | Acceder al Portal de Clientes · Gestión interna del portal de clientes | customer-portal/admin/access | iq_customer_invitation_command | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_clientes.consultar_invitaciones` | Consultar invitaciones de clientes · Gestión interna del portal de clientes | customer-portal/admin/access | iq_customer_invitation_command | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_clientes.emitir_invitaciones` | Emitir invitaciones de clientes · Gestión interna del portal de clientes | customer-portal/admin/access | iq_customer_invitation_command | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_clientes.reenviar_invitaciones` | Reenviar invitaciones de clientes · Gestión interna del portal de clientes | customer-portal/admin/access | iq_customer_invitation_command | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_clientes.revocar_invitaciones` | Revocar invitaciones de clientes · Gestión interna del portal de clientes | customer-portal/admin/access | iq_customer_invitation_command | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `proveedores.acceder` | Acceder al módulo de proveedores · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `proveedores.ver` | Ver proveedores · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `proveedores.crear` | Crear proveedores · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `proveedores.editar` | Editar proveedores · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission / iq_supplier_edit_verified / iq_supplier_audit_inspector | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `proveedores.administrar` | Administrar proveedores · Directorio, ficha y contactos | admin/external-companies | has_permission / has_module_permission | seg01_r2_directory y seg01_r2_sites. Organización titular, tipo de empresa y estado. La API de servicio aplica su propio filtro | Sin operación de Storage |
| `portal_proveedores.acceder` | Acceder al Portal de Proveedores · Gestión interna del portal de proveedores | suppliers/portal-access | iq_supplier_portal_staff, iq_supplier_portal_issue_selected / iq_supplier_portal_access | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_proveedores.consultar_invitaciones` | Consultar invitaciones de proveedores · Gestión interna del portal de proveedores | suppliers/portal-access | iq_supplier_portal_staff, iq_supplier_portal_issue_selected / iq_supplier_portal_access | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_proveedores.emitir_invitaciones` | Emitir invitaciones de proveedores · Gestión interna del portal de proveedores | suppliers/portal-access | iq_supplier_portal_staff, iq_supplier_portal_issue_selected / iq_supplier_portal_access | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_proveedores.reenviar_invitaciones` | Reenviar invitaciones de proveedores · Gestión interna del portal de proveedores | suppliers/portal-access | iq_supplier_portal_staff, iq_supplier_portal_issue_selected / iq_supplier_portal_access | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `portal_proveedores.revocar_invitaciones` | Revocar invitaciones de proveedores · Gestión interna del portal de proveedores | suppliers/portal-access | iq_supplier_portal_staff, iq_supplier_portal_issue_selected / iq_supplier_portal_access | La RPC comprueba empresa activa, ámbito y acción; los invitados externos se resuelven por empresa | Sin operación de Storage en invitaciones |
| `rncp.consultar_rncp` | Consultar RNCP · Matriz y listado | suppliers/rncp/matrix | iq_supplier_rncp_summary / iq_supplier_read | seg01_dossier; la proyección del listado limita columnas | Sin lectura de objetos |
| `rncp.consultar_expedientes` | Consultar expedientes · Detalle RNCP, historial, archivos y visor | suppliers/rncp/follow-up, evidence/[fileId], originals/[fileId], [reportId]/pdf | iq_supplier_read / iq_rncp_pdf_snapshot | seg01_dossier, seg01_action, seg01_history, seg01_evidence, seg01_file según el recurso | seg01_storage sobre objetos privados; el endpoint comprueba el uso solicitado |
| `rncp.consultar_dashboards` | Consultar dashboards · Matriz y listado | suppliers/rncp/matrix | iq_supplier_dashboard_directory / iq_supplier_read | seg01_dossier; la proyección del listado limita columnas | Sin lectura de objetos |
| `rncp.consultar_historicos` | Consultar históricos · Detalle RNCP, historial, archivos y visor | suppliers/rncp/follow-up, evidence/[fileId], originals/[fileId], [reportId]/pdf | iq_supplier_read / iq_rncp_pdf_snapshot | seg01_dossier, seg01_action, seg01_history, seg01_evidence, seg01_file según el recurso | seg01_storage sobre objetos privados; el endpoint comprueba el uso solicitado |
| `rncp.consultar_evidencias` | Consultar evidencias · Detalle RNCP, historial, archivos y visor | suppliers/rncp/follow-up, evidence/[fileId], originals/[fileId], [reportId]/pdf | iq_supplier_read / iq_rncp_pdf_snapshot | seg01_dossier, seg01_action, seg01_history, seg01_evidence, seg01_file según el recurso | seg01_storage sobre objetos privados; el endpoint comprueba el uso solicitado |
| `rncp.consultar_documentos` | Consultar documentos · Detalle RNCP, historial, archivos y visor | suppliers/rncp/follow-up, evidence/[fileId], originals/[fileId], [reportId]/pdf | iq_supplier_read / iq_rncp_pdf_snapshot | seg01_dossier, seg01_action, seg01_history, seg01_evidence, seg01_file según el recurso | seg01_storage sobre objetos privados; el endpoint comprueba el uso solicitado |
| `rncp.descargar_documentos` | Descargar documentos · Detalle RNCP, historial, archivos y visor | suppliers/rncp/follow-up, evidence/[fileId], originals/[fileId], [reportId]/pdf | iq_supplier_read / iq_rncp_pdf_snapshot | seg01_dossier, seg01_action, seg01_history, seg01_evidence, seg01_file según el recurso | seg01_storage sobre objetos privados; el endpoint comprueba el uso solicitado |
| `rncp.exportar` | Exportar resultados autorizados · Exportar CSV o Excel | suppliers/rncp/matrix | iq_supplier_rncp_summary / iq_supplier_read | seg01_dossier; la proyección del listado limita columnas | Sin lectura de objetos |
| `rncp.crear_rncp` | Crear RNCP · Formulario RNCP y operaciones de importación reservadas | suppliers/rncp, import, originals | save_supplier_rncp; iq_rncp_import_history o iq_rncp_register_original según operación | Guardas del reporte, organización y estado | Originales mediante registro de archivo y controles de lectura |
| `rncp.editar_rncp` | Editar RNCP · Formulario RNCP y operaciones de importación reservadas | suppliers/rncp, import, originals | save_supplier_rncp; iq_rncp_import_history o iq_rncp_register_original según operación | Guardas del reporte, organización y estado | Originales mediante registro de archivo y controles de lectura |
| `rncp.enviar_reclamos` | Enviar reclamos · Comunicaciones del expediente | suppliers/rncp/follow-up | iq_rncp_manual_mail | Reporte en la organización, bitácora y outbox | Sin operación de Storage |
| `rncp.enviar_rncp` | Enviar RNCP por correo · Comunicaciones del expediente | suppliers/rncp/[reportId]/notification, mail/connect y follow-up | iq_rncp_followup_command (record_manual_notification), guardas del flujo de envío | Reporte en la organización, bitácora y outbox | PDF oficial vigente para la notificación inicial |
| `rncp.enviar_seguimientos` | Enviar reportes de seguimiento · Comunicaciones del expediente | suppliers/rncp/follow-up | iq_rncp_manual_mail | Reporte en la organización, bitácora y outbox | Sin operación de Storage |
| `rncp.enviar_recordatorios` | Enviar recordatorios · Comunicaciones del expediente | suppliers/rncp/follow-up | iq_rncp_manual_mail | Reporte en la organización, bitácora y outbox | Sin operación de Storage |
| `rncp.gestionar_planes` | Gestionar planes de acción · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.revisar_evidencias` | Cargar y revisar evidencias · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Adjuntos privados vinculados al recurso |
| `rncp.validar_acciones` | Validar acciones correctivas · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.verificar_efectividad` | Verificar efectividad · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.cerrar_planes` | Cerrar planes de acción · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.cerrar_rncp` | Cerrar RNCP · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.reabrir_rncp` | Reabrir RNCP · Acciones y ciclo del expediente | suppliers/rncp/actions, follow-up y evidence según acción | iq_rncp_followup_command; review_supplier_rncp_action o guardas de la acción según transición | Reporte, acción, estado, organización y evidencia aplicable | Sin operación directa de Storage |
| `rncp.configurar_modulo` | Configurar Gestión de calidad de proveedores · Configuración y reglas RNCP | suppliers/rncp/follow-up (config) | iq_rncp_save_workspace | workspace_data: restricciones de configuración y revisión optimista | Sin operación de Storage |
| `revision_direccion.reabrir_acuerdos` | Reabrir acuerdos de Dirección · Acuerdos y acciones de Dirección | Cliente Supabase de Revisión por la Dirección (RPC directa) | iq_re04_context / iq_re04_apply / may_reopen | Organización y alcance del acuerdo y su proceso | Sin operación de Storage |
| `revision_direccion.reabrir_acciones` | Reabrir acciones de acuerdos de Dirección · Acuerdos y acciones de Dirección | Cliente Supabase de Revisión por la Dirección (RPC directa) | iq_re04_context / iq_re04_apply / may_reopen | Organización y alcance del acuerdo y su proceso | Sin operación de Storage |
| `proveedores.regularizar_titularidad` | Regularizar titularidad histórica · Regularización individual | admin/external-companies | iq_supplier_regularize_owner | Administración global, prueba documental, motivo y evento de auditoría | Sin operación de Storage |
| `organigrama.ver` | Ver organigramas · Acceso a Organización y puestos | Organización / positions | has_permission; catálogo de puestos | seg01_r2_chart_directory y organización del puesto | Sin operación de Storage |
| `evidencias.ver` | Ver y descargar · Evidencias del expediente | suppliers/rncp/evidence/[fileId] | iq_rncp_faculty para consultar_evidencias | seg01_evidence, seg01_file | seg01_storage y guardas de descarga |

## Comparación productiva

La lectura de Supabase identificó 227 RNCP y 61 proveedores pendientes de titularidad. Las cinco cuentas de acceso previo a proveedores tienen 36 decisiones individuales positivas y 33 negativas. R2 opera sobre las funciones de autorización y conserva las filas de asignaciones existentes. R1 conserva sus altas aprobadas, sus comprobaciones de conflictos y sus restricciones de titularidad. La titularidad histórica se regulariza individualmente con evidencia.

Karen conserva la operación, validación, efectividad y cierre aprobados por R1. La reapertura carece de concesión inicial y existe denegación individual de acceso al portal de clientes. Los administradores heredan reapertura conforme a las reglas de su módulo. Para Dirección sigue aplicando la responsabilidad de Dirección verificada en el proceso.

| Decisión negativa en producción | Número |
|---|---:|
| `clientes.acceder` | 1 |
| `clientes.administrar` | 3 |
| `clientes.crear` | 3 |
| `clientes.editar` | 3 |
| `clientes.ver` | 1 |
| `evidencias.ver` | 1 |
| `portal_clientes.acceder` | 3 |
| `portal_proveedores.acceder` | 1 |
| `proveedores.administrar` | 1 |
| `proveedores.crear` | 1 |
| `proveedores.editar` | 1 |
| `usuarios.administrar_permisos` | 3 |
| `usuarios.crear` | 3 |
| `usuarios.desactivar` | 3 |
| `usuarios.editar` | 3 |
| `usuarios.ver` | 2 |

## Cobertura y límites de la evidencia

| Escenarios | Evidencia reproducible |
|---|---|
| R2-01 y R2-02 | Render del dashboard con proyección permitida, denegada y ausente. PostgreSQL comprueba la herencia administrativa. |
| R2-03 y R2-04 | Petición al handler Next con sesión de prueba y consulta HTTP a PostgREST con JWT aislado. La RPC negada no cambia la configuración. |
| R2-05 y R2-06 | Notificación inicial denegada y operación positiva con documento oficial sintético y huella del reporte. Se comprueban fecha de notificación y plazo. |
| R2-07 y R2-12 | Preparación y confirmación denegadas. Se comparan el reporte completo, eventos, configuración y outbox. |
| R2-08 y R2-09 | El mismo JWT comprueba la concesión, denegación y restitución de herencia. |
| R2-10 y R2-11 | Facultades de usuario interno, organización ajena y aislamiento de empresas externas con RLS. |
| R2-13 | La transacción rechaza el cambio de permisos propios. |
| R2-14 a R2-16 | Perfil de prueba equivalente a la asignación aprobada, 33 exclusiones reproducidas y comparación íntegra de filas durante instalación aislada. Los recuentos productivos proceden de consultas de lectura. |
| R2-17 | Suites R01–R20 del candidato R1, incluidas las bases efímeras de documentos, RNCP y auditorías. |
| R2-18 | Las claves del editor alimentan las pruebas. Se recorren administrador, interno y externo, ausencia, rol, concesión, revocación y vuelta a herencia. Se ejercitan lectura por JWT, ámbito de organización y recursos protegidos. |

Las comprobaciones de Next usan sesiones sintéticas. Las peticiones de PostgREST en CI usan tokens reales del servicio aislado. Los transportes externos de correo, IA y Storage productivo quedan fuera de esta ejecución. La aceptación con la sesión real de Karen corresponde a una publicación productiva autorizada. Los originales F-CA-58 y F-CO-05 V2 y la prueba condicional de Información documentada siguen pendientes.

## Catálogo preexistente

Supabase devolvió los siguientes códigos activos antes de instalar R1 o R2. La matriz anterior identifica las facultades configurables de esta revisión. Los demás módulos conservan sus mecanismos anteriores y corresponden al alcance posterior de PRD-SEG-01.2.

- ai · `ai.approve`, `ai.execute`, `ai.generate_draft`, `ai.read`, `ai.suggest`
- audits · `audits.auditor.assign`, `audits.close`, `audits.execute`, `audits.finding.create`, `audits.finding.validate`, `audits.plan.approve`, `audits.plan.create`, `audits.program.approve`, `audits.program.create`, `audits.report.approve`, `audits.report.generate`
- clientes · `clientes.acceder`, `clientes.administrar`, `clientes.crear`, `clientes.editar`, `clientes.ver`
- corrective_actions · `corrective_actions.action.assign`, `corrective_actions.analyze`, `corrective_actions.close`, `corrective_actions.create`, `corrective_actions.effectiveness.validate`, `corrective_actions.evidence.submit`
- documents · `documents.delete`, `documents.edit`, `documents.file.approve`, `documents.file.create`, `documents.file.edit`, `documents.file.publish`, `documents.file.read`, `documents.file.reject`, `documents.file.submit`, `documents.file.validate`, `documents.history`, `documents.master_list`, `documents.obsolete`, `documents.restore`, `documents.version`
- evidencias · `evidencias.agregar`, `evidencias.eliminar`, `evidencias.historial`, `evidencias.reemplazar`, `evidencias.ver`
- improvement · `improvement.approve`, `improvement.close`, `improvement.create`, `improvement.edit`, `improvement.prioritize`
- management_review · `management_review.approve`, `management_review.edit`, `management_review.prepare`, `management_review.publish`, `management_review.read`, `management_review.submit`
- metrology · `metrology.calibration.record`, `metrology.equipment.edit`, `metrology.equipment.read`, `metrology.equipment.status.change`, `metrology.report.create`, `metrology.report.validate`, `metrology.verification.execute`
- organigrama · `organigrama.crear`, `organigrama.editar`, `organigrama.eliminar`, `organigrama.ver`
- organization · `organization.position.create`
- portal_clientes · `portal_clientes.acceder`
- portal_proveedores · `portal_proveedores.acceder`
- proveedores · `proveedores.acceder`, `proveedores.administrar`, `proveedores.crear`, `proveedores.editar`, `proveedores.ver`
- risks · `risks.approve`, `risks.close`, `risks.create`, `risks.edit`, `risks.evaluate`, `risks.read`
- system · `system.activity.export`, `system.activity.read`, `system.admin`, `system.organization.administer`
- usuarios · `usuarios.administrar_permisos`, `usuarios.crear`, `usuarios.desactivar`, `usuarios.editar`, `usuarios.ver`

Las escrituras interactivas directas de las definiciones compartidas de roles y permisos están bloqueadas. Durante esta revisión las asignaciones se administran desde la transacción auditada de Usuarios y acceso. Las modificaciones de atributos de autoridad de un perfil requieren esa vía de servidor. El futuro motor de roles necesitará una vía auditada para editar definiciones compartidas.

## Instalación y reversión

Aplicar en orden las cuatro migraciones R1 y después la quinta R2, únicamente bajo una autorización de publicación posterior. El quinto archivo guarda las definiciones anteriores en un esquema privado, verifica el contrato predecesor y modifica las funciones en una transacción. No necesita reasignar cuentas ni proveedores.

| Archivo | SHA-256 del contenido Git |
|---|---|
| `20261128010704_prd_seg_01_1_portal_permissions.sql` | `e8bbca37235ca70ed62602fe4c51ff2dc9170488ed7aebea48ff0d028694b64f` |
| `20261128020100_prd_seg_01_1_rncp_faculties.sql` | `8b06daf844d2999488b8fe4db65014b1c4c916a38d1f0033133b354720a0e66f` |
| `20261128023000_prd_seg_01_1_reaperturas_direccion.sql` | `f9a662893f369d7d48931c96ae2d285612de02a441b4720e5391908555ad73ac` |
| `20261129214000_prd_seg_01_1_r1_scope.sql` | `6867248eb735c5bf3bbc4f290cfab51b4ace9eeaf58b209f1e5324e0d465b828` |
| `20261203141644_prd_seg_01_1_r2_authorization.sql` | `bf860ec62273efaac0bec62e25e1ccbb02943cedbabfa7dbfeaebdfbb540d2c2` |

Para retirar solo R2 ejecutar `supabase/operations/prd_seg_01_1_r2_rollback.sql` si la quinta transacción quedó instalada. El script comprueba las huellas de las definiciones instaladas antes de restaurarlas. Si alguna cambió después, aborta para permitir revisión. Una reversión más amplia continúa en orden inverso usando los procedimientos de R1, Dirección, facultades RNCP y portales, conservando los eventos legítimos posteriores. Verificar la versión del cliente compatible antes de conmutar el tráfico.
