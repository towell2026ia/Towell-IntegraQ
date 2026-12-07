import { appFormCatalog, type AppFormDefinition } from "@/lib/form-data";
import documentImportManifest from "@/lib/document-import-manifest.json";
import {
  canAccessProcess,
  isAdministrator,
  isExternalUser,
  type DocumentAccessRole,
  type ActiveSession,
} from "@/lib/session-data";
import { getPositionDocumentAccess } from "@/lib/user-access-data";

export const documentAdvancedActionsEnabled =
  process.env.NEXT_PUBLIC_DOCUMENT_ADVANCED_ACTIONS !== "false";

export type ControlledDocumentStatus =
  | "draft"
  | "pending"
  | "current"
  | "rejected"
  | "obsolete";

export interface ControlledDocumentVersion {
  catalogDocumentId?: string;
  id: string;
  revision: number;
  versionNumber?: number;
  revisionSequence?: number;
  legacyRevision?: number;
  replacementKind?: "initial" | "version" | "revision" | "restoration";
  replacesVersionId?: string;
  status: ControlledDocumentStatus;
  fileName: string;
  uploadedBy: string;
  uploadedById?: string;
  validator: string;
  modifiedAt: string;
  changeReason: string;
  changeSummary?: string;
  comments?: string;
  authorizedBy?: string;
  authorizedAt?: string;
  rejectionReason?: string;
  fileObjectId?: string;
  storageBucket?: string;
  storageObjectPath?: string;
  sourceRelativePath?: string;
  mimeType?: string;
  sizeBytes?: number;
  sha256?: string;
  previewPath?: string;
  previewStatus?: "pending" | "processing" | "ready" | "error" | "not_required";
  previewGeneratedAt?: string;
  previewError?: string;
}

export type DocumentLifecycleStatus = "active" | "obsolete" | "deleted";

export type DocumentAuditEventType =
  | "DOCUMENT_CREATED"
  | "DOCUMENT_EDITED"
  | "VERSION_CREATED"
  | "VERSION_SUBMITTED"
  | "VERSION_APPROVED"
  | "VERSION_REJECTED"
  | "DOCUMENT_OBSOLETED"
  | "DOCUMENT_DELETED"
  | "DOCUMENT_RESTORED"
  | "DOCUMENT_VIEWED"
  | "FILE_REPLACED";

export interface DocumentAuditEvent {
  id: string;
  eventType: DocumentAuditEventType;
  performedBy: string;
  performedAt: string;
  reason?: string;
  versionId?: string;
  metadata?: Record<string, unknown>;
}

export interface DocumentLifecycle {
  status: DocumentLifecycleStatus;
  isDeleted: boolean;
  deletedAt?: string;
  deletedBy?: string;
  deleteReason?: string;
  obsoletedAt?: string;
  obsoletedBy?: string;
  obsoleteReason?: string;
  replacementDocumentId?: string;
  restoredAt?: string;
  restoredBy?: string;
}

export interface ControlledDocument {
  catalogSummary?: boolean;
  id: string;
  processId: string;
  documentTypeId: string;
  code: string;
  name: string;
  description?: string;
  owner: string;
  ownerId?: string;
  appFormId?: string;
  versions: ControlledDocumentVersion[];
  lifecycle?: DocumentLifecycle;
  activity?: DocumentAuditEvent[];
}

export interface DocumentPermissions {
  view: boolean;
  upload: boolean;
  edit: boolean;
  submit: boolean;
  validate: boolean;
  download: boolean;
  history: boolean;
  version: boolean;
  obsolete: boolean;
  delete: boolean;
  restore: boolean;
  masterList: boolean;
}

export interface DocumentPermissionAssignment {
  userId: string;
  processId: string;
  permissions: Pick<DocumentPermissions, "view" | "upload" | "edit" | "submit" | "validate" | "download">;
}

const noPermissions: DocumentPermissions = {
  view: false,
  upload: false,
  edit: false,
  submit: false,
  validate: false,
  download: false,
  history: false,
  version: false,
  obsolete: false,
  delete: false,
  restore: false,
  masterList: false,
};

const administratorPermissions: DocumentPermissions = {
  view: true,
  upload: true,
  edit: true,
  submit: true,
  validate: true,
  download: true,
  history: true,
  version: true,
  obsolete: true,
  delete: true,
  restore: true,
  masterList: true,
};

export const documentPermissionAssignments: DocumentPermissionAssignment[] = [
  {
    userId: "USR-DOC-001",
    processId: "P-08",
    permissions: {
      view: true,
      upload: true,
      edit: true,
      submit: true,
      validate: false,
      download: true,
    },
  },
  {
    userId: "USR-VAL-001",
    processId: "P-08",
    permissions: {
      view: true,
      upload: false,
      edit: false,
      submit: false,
      validate: true,
      download: true,
    },
  },
];

export function canReadControlledCatalog(session: ActiveSession) {
  return isAdministrator(session) || (
    !isExternalUser(session) && (
      Boolean(session.assignedModuleIds?.includes("documents")) ||
      Boolean(session.moduleActionPermissions?.some((permission) => permission.moduleId === "documents" && permission.action === "view"))
    )
  );
}

export function getDocumentPermissions(
  session: ActiveSession,
  processId: string,
  assignments = documentPermissionAssignments,
): DocumentPermissions {
  if (isAdministrator(session)) return administratorPermissions;
  if (!canAccessProcess(session, processId)) return noPermissions;

  // Persisted sessions must not inherit hard-coded demo users or positions.
  const assignment = (session.authUserId ? [] : assignments).find(
    (item) => item.userId === session.userId && item.processId === processId,
  );
  if (assignment) {
    return restrictDocumentMutationsToAdministrator({
      ...assignment.permissions,
      history: assignment.permissions.edit || assignment.permissions.validate,
      version: assignment.permissions.edit,
      obsolete: false,
      delete: false,
      restore: false,
      masterList: assignment.permissions.view,
    }, session, processId);
  }

  const inheritedAccess =
    session.documentAccess?.find((item) => item.processId === processId) ??
    (session.authUserId ? undefined : getPositionDocumentAccess(session.positionId, processId));
  return inheritedAccess
    ? restrictDocumentMutationsToAdministrator(
        getDocumentPermissionsForRole(inheritedAccess.role), session, processId,
      )
    : getDocumentPermissionsForRole("viewer");
}

function restrictDocumentMutationsToAdministrator(
  permissions: DocumentPermissions,
  session?: ActiveSession,
  processId?: string,
): DocumentPermissions {
  const role = session?.documentAccess?.find(access => access.processId === processId)?.role;
  const explicitUpload = Boolean(session?.authUserId && session.workspaceMode === "production"
    && session.userType === "Usuario interno" && (role === "modifier" || role === "authorizer")
    && session.moduleActionPermissions?.some(permission => permission.moduleId === "documents" && permission.action === "update")
    && (session.assignedModuleIds?.includes("documents") || session.moduleActionPermissions?.some(permission => permission.moduleId === "documents" && permission.action === "view")));
  return {
    ...permissions,
    upload: explicitUpload,
    edit: false,
    version: explicitUpload,
    submit: permissions.submit || explicitUpload,
    obsolete: false,
    delete: false,
    restore: false,
  };
}

export function getDocumentPreviewVersions(document: ControlledDocument, session: ActiveSession) {
  const permissions = getDocumentPermissions(session, document.processId);
  if (!permissions.view) return [];
  if (permissions.validate) return document.versions;
  return document.versions.filter(version => version.status === "current" || Boolean(
    permissions.upload && session.authUserId && version.uploadedById === session.authUserId
    && ["draft", "pending", "rejected"].includes(version.status),
  ));
}

export function getDocumentPermissionsForRole(
  role: DocumentAccessRole,
): DocumentPermissions {
  if (role === "modifier") {
    return {
      view: true,
      upload: true,
      edit: true,
      submit: true,
      validate: false,
      download: true,
      history: true,
      version: true,
      obsolete: false,
      delete: false,
      restore: false,
      masterList: true,
    };
  }
  if (role === "authorizer") {
    return {
      view: true,
      upload: false,
      edit: false,
      submit: false,
      validate: true,
      download: true,
      history: true,
      version: false,
      obsolete: false,
      delete: false,
      restore: false,
      masterList: true,
    };
  }
  return {
    view: true,
    upload: false,
    edit: false,
    submit: false,
    validate: false,
    download: true,
    history: false,
    version: false,
    obsolete: false,
    delete: false,
    restore: false,
    masterList: true,
  };
}

export function isOperationalDocument(document: ControlledDocument) {
  return !document.lifecycle?.isDeleted;
}

export function obsoleteControlledDocument(
  document: ControlledDocument,
  actor: string,
  reason: string,
  performedAt: string,
  replacementDocumentId?: string,
): ControlledDocument {
  const current = document.versions.find((version) => version.status === "current");
  return {
    ...document,
    lifecycle: {
      ...document.lifecycle,
      status: "obsolete",
      isDeleted: false,
      obsoletedAt: performedAt,
      obsoletedBy: actor,
      obsoleteReason: reason.trim(),
      replacementDocumentId,
    },
    versions: document.versions.map((version) =>
      version.id === current?.id ? { ...version, status: "obsolete" } : version,
    ),
    activity: prependActivity(document, {
      eventType: "DOCUMENT_OBSOLETED",
      performedBy: actor,
      performedAt,
      reason: reason.trim(),
      versionId: current?.id,
    }),
  };
}

export function softDeleteControlledDocument(
  document: ControlledDocument,
  actor: string,
  reason: string,
  performedAt: string,
): ControlledDocument {
  return {
    ...document,
    lifecycle: {
      ...document.lifecycle,
      status: "deleted",
      isDeleted: true,
      deletedAt: performedAt,
      deletedBy: actor,
      deleteReason: reason.trim(),
    },
    activity: prependActivity(document, {
      eventType: "DOCUMENT_DELETED",
      performedBy: actor,
      performedAt,
      reason: reason.trim(),
    }),
  };
}

export function restoreControlledDocument(
  document: ControlledDocument,
  actor: string,
  performedAt: string,
): ControlledDocument {
  const wasObsolete = Boolean(document.lifecycle?.obsoletedAt);
  return {
    ...document,
    lifecycle: {
      ...document.lifecycle,
      status: wasObsolete ? "obsolete" : "active",
      isDeleted: false,
      deletedAt: undefined,
      deletedBy: undefined,
      deleteReason: undefined,
      restoredAt: performedAt,
      restoredBy: actor,
    },
    activity: prependActivity(document, {
      eventType: "DOCUMENT_RESTORED",
      performedBy: actor,
      performedAt,
    }),
  };
}

function prependActivity(
  document: ControlledDocument,
  event: Omit<DocumentAuditEvent, "id">,
) {
  return [{ ...event, id: `${document.id}-${event.eventType}-${event.performedAt}` }, ...(document.activity ?? [])];
}

export function getWorkingVersion(document: ControlledDocument) {
  return (
    document.versions.find((version) => version.status === "pending") ??
    document.versions.find((version) => version.status === "rejected") ??
    document.versions.find((version) => version.status === "draft") ??
    document.versions.find((version) => version.status === "current") ??
    document.versions[0]
  );
}

export function createDocumentRevision(
  document: ControlledDocument,
  actor: string,
  modifiedAt: string,
): ControlledDocument {
  const source = getWorkingVersion(document);
  if (!source || source.status !== "current") return document;

  return {
    ...document,
    versions: [
      {
        ...source,
        id: crypto.randomUUID(),
        status: "draft",
        uploadedBy: actor,
        modifiedAt,
        changeReason: "Nueva revisión en preparación",
        authorizedBy: undefined,
        authorizedAt: undefined,
        rejectionReason: undefined,
      },
      ...document.versions,
    ],
  };
}

export function submitDocumentVersion(
  document: ControlledDocument,
  modifiedAt: string,
): ControlledDocument {
  const working = getWorkingVersion(document);
  if (!working || !["draft", "rejected"].includes(working.status)) return document;
  return updateVersion(document, working.id, {
    status: "pending",
    modifiedAt,
    rejectionReason: undefined,
  });
}

export function approveDocumentVersion(
  document: ControlledDocument,
  actor: string,
  authorizedAt: string,
): ControlledDocument {
  const pending = document.versions.find((version) => version.status === "pending");
  if (!pending) return document;

  return {
    ...document,
    versions: document.versions.map((version) => {
      if (version.id === pending.id) {
        return {
          ...version,
          revision: Math.max(version.revision, ...document.versions.filter(item => item.status === "current").map(item => item.revision + 1)),
          status: "current" as const,
          authorizedBy: actor,
          authorizedAt,
          modifiedAt: authorizedAt,
          rejectionReason: undefined,
        };
      }
      return version.status === "current"
        ? { ...version, status: "obsolete" as const }
        : version;
    }),
  };
}

export function rejectDocumentVersion(
  document: ControlledDocument,
  reason: string,
  modifiedAt: string,
): ControlledDocument {
  const pending = document.versions.find((version) => version.status === "pending");
  if (!pending || !reason.trim()) return document;
  return updateVersion(document, pending.id, {
    status: "rejected",
    rejectionReason: reason.trim(),
    modifiedAt,
  });
}

function updateVersion(
  document: ControlledDocument,
  versionId: string,
  changes: Partial<ControlledDocumentVersion>,
) {
  return {
    ...document,
    versions: document.versions.map((version) =>
      version.id === versionId ? { ...version, ...changes } : version,
    ),
  };
}

const legacySeedDocuments: ControlledDocument[] = [
  makeDocument("DOC-P01-PRO-01", "P-01", "processes", "P-01", "Caracterización del proceso de Ventas", "Gerencia de Ventas", "Francisco Javier Hernández Retana", "Dirección General", "2026-07-18T16:20:00.000Z", 2, "current", true),
  makeDocument("DOC-P01-MAN-01", "P-01", "manuals", "M-VE-01", "Manual comercial", "Gerencia de Ventas", "Ana Sofía Morales", "Dirección de Ventas", "2026-08-06T15:10:00.000Z", 1, "draft"),
  makeDocument("DOC-P01-PRC-01", "P-01", "procedures", "PR-VE-02", "Gestión y seguimiento de pedidos", "Gerencia de Ventas", "Laura Méndez", "Gerencia de Calidad", "2026-08-12T17:35:00.000Z", 3, "pending", true),
  makeDocument("DOC-P01-INS-01", "P-01", "instructions", "I-VE-03", "Alta y actualización de clientes", "Ejecutivos de Ventas", "Carlos Romero", "Gerencia de Ventas", "2026-06-28T14:05:00.000Z", 1, "current"),
  makeDocument("DOC-P01-FOR-01", "P-01", "forms", "F-VE-05", "Solicitud de alta de cliente", "Ejecutivos de Ventas", "Mariana Torres", "Gerencia de Ventas", "2026-05-20T18:40:00.000Z", 2, "current", true),
  makeDocument("DOC-P01-AV-01", "P-01", "visual-aids", "AV-VE-01", "Flujo de atención de pedidos", "Ejecutivos de Ventas", "Carlos Romero", "Gerencia de Ventas", "2026-04-16T13:25:00.000Z", 1, "rejected"),
  makeDocument("DOC-P08-PRO-01", "P-08", "processes", "P-08", "Caracterización del proceso de Calidad", "Gerencia de Calidad", "Francisco Javier Hernández Retana", "Dirección General", "2026-07-30T16:00:00.000Z", 3, "current", true),
  makeDocument("DOC-P08-MAN-01", "P-08", "manuals", "M-SGC-01", "Manual del Sistema de Gestión de Calidad", "Gerencia de Calidad", "Francisco Javier Hernández Retana", "Dirección General", "2026-08-09T16:45:00.000Z", 4, "pending", true),
  makeDocument("DOC-P16-HOE-01", "P-16", "standard-operation-sheets", "HOE-TE-14", "Arranque de telar", "Jefatura de Tejido", "Jorge Ramírez", "Gerencia de Producción", "2026-06-11T12:15:00.000Z", 2, "current", true),
];

const legacySeedDocumentIds = new Set(
  legacySeedDocuments.map((document) => document.id),
);

type ImportedDocumentManifestItem = (typeof documentImportManifest)[number];

function makeImportedDocument(
  imported: ImportedDocumentManifestItem,
): ControlledDocument {
  return {
    id: imported.id,
    processId: imported.processId,
    documentTypeId: imported.documentTypeId,
    code: imported.code,
    name: imported.name,
    owner: imported.owner,
    versions: [{
      id: imported.versionId,
      revision: imported.revision,
      status: "pending",
      fileName: imported.fileName,
      uploadedBy: "Carga documental masiva",
      validator: imported.validator,
      modifiedAt: imported.modifiedAt,
      changeReason: "Carga masiva inicial; pendiente de autorización por la jefatura del área",
      fileObjectId: imported.fileObjectId,
      sourceRelativePath: imported.sourceRelativePath,
      storageBucket: imported.storageBucket,
      storageObjectPath: imported.storageObjectPath,
      mimeType: imported.mimeType,
      sizeBytes: imported.sizeBytes,
      sha256: imported.sha256,
    }],
  };
}

export function buildBulkImportedDocuments(): ControlledDocument[] {
  return documentImportManifest.map(makeImportedDocument);
}

export function buildInitialControlledDocuments(): ControlledDocument[] {
  const applicationForms = appFormCatalog.map(makeApplicationFormDocument);
  return [...buildBulkImportedDocuments(), ...applicationForms].map((document) => ({
    ...document,
    versions: document.versions.map((version) => ({ ...version })),
  }));
}

export function mergeInitialControlledDocuments(
  savedDocuments: ControlledDocument[],
): ControlledDocument[] {
  const cleanedSavedDocuments = savedDocuments.filter(
    (document) =>
      !legacySeedDocumentIds.has(document.id) &&
      !document.id.startsWith("DOC-BULK-"),
  );
  const savedIds = new Set(cleanedSavedDocuments.map((document) => document.id));
  return [
    ...cleanedSavedDocuments,
    ...buildInitialControlledDocuments().filter((document) => !savedIds.has(document.id)),
  ];
}

export function synchronizeAppFormDocuments(
  documents: ControlledDocument[],
  forms: AppFormDefinition[],
) {
  const formIds = new Set(forms.map((form) => form.id));
  const nonApplicationDocuments = documents.filter(
    (document) =>
      document.documentTypeId !== "application-forms" ||
      !document.appFormId ||
      formIds.has(document.appFormId),
  );
  const documentsByForm = new Map(
    nonApplicationDocuments
      .filter((document) => document.appFormId)
      .map((document) => [document.appFormId as string, document]),
  );
  const synchronizedForms = forms.map((form) => {
    const current = documentsByForm.get(form.id);
    if (!current) return makeApplicationFormDocument(form);

    const latestRevision = Math.max(
      ...current.versions.map((version) => version.revision),
    );
    if (form.version <= latestRevision) {
      return {
        ...current,
        processId: form.processId,
        code: form.registrationNumber,
        name: form.name,
      };
    }

    const nextStatus: ControlledDocumentStatus =
      form.status === "Activo" ? "current" : "draft";
    const modifiedAt = form.dashboard.generatedAt;
    const nextVersion: ControlledDocumentVersion = {
      id: `${current.id}-R${form.version}`,
      revision: form.version,
      status: nextStatus,
      fileName: `${form.registrationNumber.replaceAll("/", "-")}_Rev${form.version}.pdf`,
      uploadedBy: "Francisco Javier Hernández Retana",
      validator: "Gerencia de Calidad",
      modifiedAt,
      changeReason: "Actualización desde Formularios y dashboards",
      ...(nextStatus === "current"
        ? {
            authorizedBy: "Gerencia de Calidad",
            authorizedAt: modifiedAt,
          }
        : {}),
    };
    return {
      ...current,
      processId: form.processId,
      code: form.registrationNumber,
      name: form.name,
      versions: [
        nextVersion,
        ...current.versions.map((version) =>
          version.status === "current"
            ? { ...version, status: "obsolete" as const }
            : version,
        ),
      ],
    };
  });

  return [
    ...nonApplicationDocuments.filter((document) => !document.appFormId),
    ...synchronizedForms,
  ];
}

function makeApplicationFormDocument(form: AppFormDefinition) {
  return makeDocument(
    `DOC-${form.id}`,
    form.processId,
    "application-forms",
    form.registrationNumber,
    form.name,
    "Responsable del proceso",
    "Francisco Javier Hernández Retana",
    "Gerencia de Calidad",
    form.dashboard.generatedAt,
    form.version,
    form.status === "Activo" ? "current" : "draft",
    false,
    form.id,
  );
}

function makeDocument(
  id: string,
  processId: string,
  documentTypeId: string,
  code: string,
  name: string,
  owner: string,
  uploadedBy: string,
  validator: string,
  modifiedAt: string,
  revision: number,
  status: ControlledDocumentStatus,
  includePrevious = false,
  appFormId?: string,
): ControlledDocument {
  const activeVersion: ControlledDocumentVersion = {
    id: `${id}-R${revision}`,
    revision,
    status,
    fileName: `${code.replaceAll("/", "-")}_Rev${revision}.pdf`,
    uploadedBy,
    validator,
    modifiedAt,
    changeReason: revision === 0 ? "Emisión inicial" : "Actualización del documento",
    ...(status === "current"
      ? { authorizedBy: validator, authorizedAt: modifiedAt }
      : {}),
    ...(status === "rejected"
      ? { rejectionReason: "Se requiere precisar responsables y registros relacionados." }
      : {}),
  };
  const previous: ControlledDocumentVersion[] = includePrevious && revision > 0
    ? [{
        ...activeVersion,
        id: `${id}-R${revision - 1}`,
        revision: revision - 1,
        status: status === "current" ? "obsolete" : "current",
        fileName: `${code.replaceAll("/", "-")}_Rev${revision - 1}.pdf`,
        modifiedAt: "2026-02-14T16:00:00.000Z",
        changeReason: "Versión anterior controlada",
        authorizedBy: validator,
        authorizedAt: "2026-02-15T16:00:00.000Z",
        rejectionReason: undefined,
      }]
    : [];
  return { id, processId, documentTypeId, code, name, owner, appFormId, versions: [activeVersion, ...previous] };
}
