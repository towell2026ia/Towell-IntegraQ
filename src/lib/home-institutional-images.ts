import { getDocumentPermissions, type ControlledDocument } from "./document-control-data";
import { isAdministrator, type ActiveSession } from "./session-data";

import { qualityPolicyDocumentId } from "./quality-policy";

export { qualityPolicyDocumentId };
// Home and its editor must resolve the same records. Only identities are stable,
// never revision numbers, lifecycle state, storage paths or access decisions.
export const institutionalImageDocumentIds = [
  qualityPolicyDocumentId,
  "bb1c31b6-223f-4bcd-b123-050b542c3d86", // Política Ambiental
  "0290f0c0-10b3-49f7-b88a-1e544f654961", // Seguridad e Higiene
  "10146215-c8a7-4680-91d6-a920b0c5ce6f", // Objetivos de Calidad
] as const;
export const institutionalImageTitles = ["Política de Calidad", "Política Ambiental", "Política de Seguridad e Higiene", "Objetivos de Calidad"] as const;
const normalize = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\.[^.]+$/, "").trim().toLocaleLowerCase("es");

export function findInstitutionalImages(documents: ControlledDocument[], session: ActiveSession, institutionalRead = false) {
  return institutionalImageTitles.map(title => {
    const matches = documents.filter(document => !document.lifecycle?.isDeleted && document.lifecycle?.status !== "obsolete"
      && (institutionalRead || getDocumentPermissions(session, document.processId).view)
      && (normalize(document.name) === normalize(title) || document.versions.some(version => normalize(version.fileName) === normalize(title))));
    // An ambiguous match needs explicit administrative review, never an arbitrary winner.
    const document = matches.length === 1 ? matches[0] : undefined;
    const current = document?.versions.find(version => version.status === "current");
    const version = current ?? (!institutionalRead && isAdministrator(session) ? document?.versions.find(version => version.status === "pending") : undefined);
    return { title, document, version, ambiguous: matches.length > 1 };
  });
}
