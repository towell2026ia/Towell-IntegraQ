import type { ControlledDocument, ControlledDocumentStatus, ControlledDocumentVersion } from "./document-control-data";

export type DocumentReplacementKind = "version" | "revision";

const revisionStates: Record<ControlledDocumentStatus, string> = {
  current: "Vigente", obsolete: "Obsoleta", pending: "En validación", draft: "Borrador", rejected: "Rechazada",
};

export const revisionUnavailable = "No fue posible confirmar el estado de la revisión.";

// Numbering identifies the format of the record, never its approval state.
export function documentVersionLabel(version?: ControlledDocumentVersion) {
  if (!version) return "—";
  if (version.status === "draft") return "Borrador";
  if (version.versionNumber != null) {
    return `Versión ${version.versionNumber}${version.revisionSequence ? ` · revisión ${version.revisionSequence}` : ""}`;
  }
  if (version.legacyRevision != null) {
    return `Rev. ${version.legacyRevision}${version.revisionSequence != null ? ` · corrección ${version.revisionSequence}` : ""}`;
  }
  // New proposals have a technical key but no released number. Imported
  // revisions keep their original number, including zero.
  if (version.replacementKind && version.revisionSequence == null && ["pending", "rejected"].includes(version.status)) return "—";
  return `Rev. ${version.revision}`;
}

export function documentRevisionView(document: Pick<ControlledDocument, "id" | "versions" | "lifecycle">, versionId?: string) {
  if (!versionId) return;
  const matches = document.versions.filter(row => row.id === versionId);
  const version = matches[0];
  if (matches.length !== 1 || (version.catalogDocumentId && version.catalogDocumentId !== document.id)
    || !Object.hasOwn(revisionStates, version.status) || !Number.isInteger(version.revision) || version.revision < 0) return;
  const current = document.versions.filter(row => row.status === "current");
  if (current.length > 1 || current.some(row => !row.id || (row.catalogDocumentId && row.catalogDocumentId !== document.id))) return;
  const historical = version.status === "obsolete" && current.length === 1 && current[0].id !== version.id
    && document.lifecycle?.status !== "obsolete";
  const status = historical ? "Histórica" : revisionStates[version.status];
  const number = documentVersionLabel(version);
  const title = number === "—" || number === status ? status : `${number} · ${status}`;
  return { version, number, status, title };
}

export function nextDocumentNumbering(versions: ControlledDocumentVersion[], kind: DocumentReplacementKind) {
  const latest = versions.find(v => v.status === "current") ?? [...versions].sort((a, b) => b.revision - a.revision)[0];
  const technicalRevision = Math.max(-1, ...versions.map(v => v.revision)) + 1;
  if (!latest) return { revision: technicalRevision, versionNumber: 0, revisionSequence: 0, legacyRevision: undefined };
  if (kind === "version") {
    const floor = Math.max(...versions.map(v => v.versionNumber ?? v.legacyRevision ?? v.revision));
    return { revision: technicalRevision, versionNumber: floor + 1, revisionSequence: 0, legacyRevision: undefined };
  }
  return {
    revision: technicalRevision,
    versionNumber: latest.versionNumber,
    revisionSequence: (latest.revisionSequence ?? 0) + 1,
    legacyRevision: latest.versionNumber == null ? latest.legacyRevision ?? latest.revision : undefined,
  };
}
