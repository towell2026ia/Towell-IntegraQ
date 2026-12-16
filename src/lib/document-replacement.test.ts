import { describe, expect, it } from "vitest";
import { documentRevisionView, documentVersionLabel, nextDocumentNumbering } from "./document-replacement";
import { approveDocumentVersion, rejectDocumentVersion, type ControlledDocumentVersion, type ControlledDocument } from "./document-control-data";

const legacy: ControlledDocumentVersion = { id: "original", revision: 0, status: "current", fileName: "original.pdf", uploadedBy: "Actor", validator: "Authorizer", modifiedAt: "2026-11-05", changeReason: "Historical" };
describe("explicit document numbering without rewriting history", () => {
  it("starts new documents at version zero", () => expect(nextDocumentNumbering([], "version")).toMatchObject({ revision: 0, versionNumber: 0, revisionSequence: 0 }));
  it("keeps imported numbers independent of status", () => {
    expect(documentVersionLabel(legacy)).toBe("Rev. 0");
    expect(legacy).not.toHaveProperty("versionNumber");
  });
  it("allocates version one after historical zero without changing the original", () => {
    expect(nextDocumentNumbering([legacy], "version")).toMatchObject({ revision: 1, versionNumber: 1, revisionSequence: 0 });
    expect(legacy.revision).toBe(0);
  });
  it("corrects a legacy row without interpreting its revision as a version", () => {
    const candidate = { ...legacy, ...nextDocumentNumbering([legacy], "revision") };
    expect(candidate.versionNumber).toBeUndefined();
    expect(documentVersionLabel(candidate)).toBe("Rev. 0 · corrección 1");
  });
  it("keeps an explicit version number on correction", () => {
    const original = { ...legacy, versionNumber: 2, revisionSequence: 0, revision: 5 };
    expect(nextDocumentNumbering([original], "revision")).toMatchObject({ revision: 6, versionNumber: 2, revisionSequence: 1 });
  });
  it("does not inflate version numbering from technical correction sequence", () => {
    const original = { ...legacy, versionNumber: 1, revisionSequence: 8, revision: 9 };
    expect(nextDocumentNumbering([legacy, original], "version")).toMatchObject({ revision: 10, versionNumber: 2 });
  });
  it("uses the current version rather than a rejected proposal for a correction", () => {
    const proposal = { ...legacy, id: "rejected", revision: 3, status: "rejected" as const, versionNumber: 2 };
    const current = { ...legacy, versionNumber: 1, revisionSequence: 0 };
    expect(nextDocumentNumbering([proposal, current], "revision").versionNumber).toBe(1);
  });
  it("labels explicit versions and corrections separately", () => {
    expect(documentVersionLabel({ ...legacy, versionNumber: 2 })).toBe("Versión 2");
    expect(documentVersionLabel({ ...legacy, versionNumber: 2, revisionSequence: 3 })).toBe("Versión 2 · revisión 3");
  });
});
describe("existing approval and rejection preserve originals", () => {
  const document: ControlledDocument = { id: "document", processId: "P-35", documentTypeId: "visual-aids", code: "AV-TEST", name: "Original", owner: "Towell", versions: [legacy, { ...legacy, id: "pending", revision: 1, status: "pending", fileName: "new.pdf" }] };
  it("approval leaves exactly one current original and preserves both records", () => {
    const approved = approveDocumentVersion(document, "Authorizer", "2026-11-06");
    expect(approved.versions.filter(v => v.status === "current").map(v => v.fileName)).toEqual(["new.pdf"]);
    expect(approved.versions.find(v => v.id === "original")?.status).toBe("obsolete");
    expect(approved.versions).toHaveLength(2);
  });
  it("rejection retains the current original and rejected candidate", () => {
    const rejected = rejectDocumentVersion(document, "Correction required", "2026-11-06");
    expect(rejected.versions.find(v => v.id === "original")?.status).toBe("current");
    expect(rejected.versions.find(v => v.id === "pending")?.status).toBe("rejected");
  });
});

describe("official status of the selected revision", () => {
  const current = { ...legacy, revision: 1 };
  const prior = { ...legacy, id: "prior", status: "obsolete" as const };
  const pending = { ...legacy, id: "candidate", revision: 2, status: "pending" as const };
  const doc = { id: "doc", versions: [pending, prior, current] };
  it("uses the selected identity and official state, even with identical filenames and dates", () => {
    for (const versions of [doc.versions, [...doc.versions].reverse()]) {
      expect(documentRevisionView({ ...doc, versions }, current.id)?.title).toBe("Rev. 1 · Vigente");
      expect(documentRevisionView({ ...doc, versions }, prior.id)?.title).toBe("Rev. 0 · Histórica");
      expect(documentRevisionView({ ...doc, versions }, pending.id)?.title).toBe("Rev. 2 · En validación");
    }
    const sameNumber = [{ ...prior, revision: 1 }, current];
    expect(documentRevisionView({ ...doc, versions: sameNumber }, prior.id)?.status).toBe("Histórica");
  });
  it("does not treat a retired document as a superseded revision", () => {
    expect(documentRevisionView({ ...doc, versions: [prior], lifecycle: { status: "obsolete", isDeleted: false } }, prior.id)?.title).toBe("Rev. 0 · Obsoleta");
  });
  it("leaves an unissued number unassigned, and preserves imported revision zero", () => {
    const candidate = { ...pending, replacementKind: "revision" as const };
    const label = (row: ControlledDocumentVersion) => documentRevisionView({ ...doc, versions: [row] }, row.id)?.title;
    expect(label({ ...pending, revision: 0 })).toBe("Rev. 0 · En validación");
    expect(label(candidate)).toBe("En validación");
    expect(label({ ...candidate, status: "draft" })).toBe("Borrador");
    expect(label({ ...candidate, status: "rejected" })).toBe("Rechazada");
    expect(candidate).not.toHaveProperty("versionNumber");
  });
  it("never guesses when the selected record is missing, inconsistent or ambiguous", () => {
    expect(documentRevisionView(doc)).toBeUndefined();
    expect(documentRevisionView(doc, "absent")).toBeUndefined();
    for (const versions of [
      [current, current], [current, { ...current, id: "other" }],
      [{ ...current, catalogDocumentId: "other" }], [{ ...current, revision: NaN }],
      [{ ...current, status: "unknown" as ControlledDocumentVersion["status"] }],
    ]) expect(documentRevisionView({ ...doc, versions }, current.id)).toBeUndefined();
  });
});
