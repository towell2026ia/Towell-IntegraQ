import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ client: vi.fn(), range: vi.fn(), select: vi.fn(), order: vi.fn(), from: vi.fn() }));
vi.mock("@/lib/supabase/client", () => ({ createClient: mocks.client }));
import { loadDocumentIndex, loadHomeImageDocuments, loadStoredControlledDocument, loadStoredControlledDocuments } from "./document-storage";
import { institutionalImageDocumentIds } from "./home-institutional-images";
import { documentRevisionView } from "./document-replacement";
const relatedRows: Record<string, Record<string, unknown>[]> = {};
const relationFilter = vi.fn();
const row = (index: number) => ({ id: `doc-${index}`, process_id: "P-19", document_type_id: "manual", code: `MAN-${index}`, title: `Documento ${index}`, description: null, owner_id: null, owner: null, lifecycle: [], activity: [], versions: [] });
beforeEach(() => {
  vi.resetAllMocks();
  const query = { select: mocks.select, order: mocks.order, range: mocks.range };
  mocks.client.mockReturnValue({ from: mocks.from });
  for (const key of Object.keys(relatedRows)) delete relatedRows[key];
  relationFilter.mockReset();
  mocks.from.mockImplementation((table: string) => {
    if (table === "controlled_documents") return query;
    return { select: () => ({
      in: (column: string, ids: string[]) => {
        relationFilter(table, column, ids);
        const data = (relatedRows[table] ?? []).filter(r => ids.includes(r[column] as string));
        return { order: () => ({ range: async (a: number, b: number) => ({ data: data.slice(a, b + 1), count: data.length, error: null }) }) };
      },
    }) };
  }); mocks.select.mockReturnValue(query); mocks.order.mockReturnValue(query);
});
it("Configuración lee sólo las identidades de Inicio, conserva revisiones y excluye bajas y archivos retirados", async () => {
  const signal = new AbortController().signal;
  const data = institutionalImageDocumentIds.map((id, i) => ({
    ...row(i), id, active: i !== 3,
    lifecycle: [{ lifecycle_status: i === 1 ? "obsolete" : "active", is_deleted: i === 2 }],
    versions: [0, 1].map(revision => ({
      id: "rev-" + revision, revision, status: revision ? "current" : "obsolete",
      ...(revision ? { legacy_revision: 0, revision_sequence: 1, replacement_kind: "revision" } : {}),
      file: { id: "file-" + revision, object_path: String(revision), deleted_at: revision ? null : "2026-01-01" },
    })),
  }));
  const abortSignal = vi.fn().mockResolvedValue({ data, count: data.length, error: null });
  const query = { select: vi.fn(), in: vi.fn(), order: vi.fn(), range: () => ({ abortSignal }) };
  query.select.mockReturnValue(query);
  query.in.mockReturnValue(query);
  query.order.mockReturnValue(query);
  mocks.from.mockReturnValue(query);
  const docs = await loadHomeImageDocuments(signal);
  expect(mocks.from.mock.calls).toEqual([["controlled_documents"]]);
  expect(query.in).toHaveBeenCalledWith("id", institutionalImageDocumentIds);
  expect(abortSignal).toHaveBeenCalledWith(signal);
  expect(docs.map(d => d.id)).toEqual([institutionalImageDocumentIds[0]]);
  expect(docs[0].versions.map(v => [v.revision, v.storageObjectPath])).toEqual([[1, "1"], [0, undefined]]);
  for (const column of ["version_number", "legacy_revision", "revision_sequence", "replacement_kind"]) {
    expect(query.select.mock.calls[0][0]).toContain(column);
  }
  expect(documentRevisionView(docs[0], "rev-1")?.title).toBe("Rev. 0 · corrección 1 · Vigente");
  expect(documentRevisionView(docs[0], "rev-0")?.title).toBe("Rev. 0 · Histórica");
});

describe("authoritative document catalog", () => {
  it("loads all 534 authorized rows across pages without embedded relations", async () => {
    mocks.range.mockResolvedValueOnce({ data: Array.from({ length: 500 }, (_, i) => row(i)), count: 534, error: null });
    mocks.range.mockResolvedValueOnce({ data: Array.from({ length: 34 }, (_, i) => row(i + 500)), count: 534, error: null });
    const documents = await loadStoredControlledDocuments();
    expect(documents).toHaveLength(534);
    expect(mocks.range.mock.calls).toEqual([[0, 499], [500, 999]]);
    expect(mocks.select.mock.calls[0][0]).not.toMatch(/profiles|lifecycle|versions/);
    expect(relationFilter.mock.calls.every(([, , ids]) => ids.length <= 100)).toBe(true);
    expect(mocks.order).toHaveBeenCalledWith("id", { ascending: true });
  });
  it("keeps audit and file authorization off the catalog path", async () => {
    mocks.range.mockResolvedValue({ data: [row(1)], count: 1, error: null });
    const [document] = await loadStoredControlledDocuments();
    expect(document.catalogSummary).toBe(true);
    const columns = mocks.select.mock.calls[0][0];
    expect(columns).not.toMatch(/document_audit_log|file_objects|object_path|sha256/);
  });
  it("reads one authorized record for history and file details", async () => {
    const maybeSingle = vi.fn().mockResolvedValue({ data: row(7), error: null });
    const eq = vi.fn().mockReturnValue({ maybeSingle });
    mocks.select.mockReturnValue({ eq });
    const document = await loadStoredControlledDocument("doc-7");
    expect(document.id).toBe("doc-7");
    expect(document.catalogSummary).toBeUndefined();
    expect(eq).toHaveBeenCalledWith("id", "doc-7");
    expect(mocks.select.mock.calls[0][0]).toMatch(/document_audit_log/);
    expect(mocks.select.mock.calls[0][0]).toMatch(/file_objects/);
    expect(mocks.range).not.toHaveBeenCalled();
  });
  it("surfaces denied or missing details without losing the catalog", async () => {
    const eq = vi.fn().mockReturnValue({ maybeSingle: async () => ({ data: null, error: null }) });
    mocks.select.mockReturnValue({ eq });
    await expect(loadStoredControlledDocument("missing")).rejects.toThrow("no está disponible");
  });
  it("continues when the server page cap is smaller than the requested range", async () => {
    mocks.range.mockResolvedValueOnce({ data: [row(0)], count: 2, error: null }).mockResolvedValueOnce({ data: [row(1)], count: 2, error: null });
    expect(await loadStoredControlledDocuments()).toHaveLength(2);
    expect(mocks.range).toHaveBeenLastCalledWith(1, 500);
  });
  it("preserves a truly empty authorized result", async () => {
    mocks.range.mockResolvedValue({ data: [], count: 0, error: null });
    expect(await loadStoredControlledDocuments()).toEqual([]);
  });
  it("propagates the server error code instead of accepting local data", async () => {
    mocks.range.mockResolvedValue({ data: null, count: null, error: { code: "PGRST201", message: "Ambiguous relationship" } });
    await expect(loadStoredControlledDocuments()).rejects.toThrow("PGRST201");
  });
  it("does not return the first page when a later page fails", async () => {
    mocks.range.mockResolvedValueOnce({ data: [row(0)], count: 2, error: null }).mockResolvedValueOnce({ data: null, count: null, error: { code: "42501", message: "permission denied" } });
    await expect(loadStoredControlledDocuments()).rejects.toThrow("42501");
  });
  it("rejects a missing page instead of silently truncating the catalog", async () => {
    mocks.range.mockResolvedValue({ data: [], count: 2, error: null });
    await expect(loadStoredControlledDocuments()).rejects.toThrow("incompleto");
  });
  it("rejects unrecognized types instead of dropping authorized records", async () => {
    mocks.range.mockResolvedValue({ data: [{ ...row(0), document_type_id: "unknown" }], count: 1, error: null });
    await expect(loadStoredControlledDocuments()).rejects.toThrow("Tipo documental no reconocido");
  });
  it("rejects a changing catalog between pages", async () => {
    mocks.range.mockResolvedValueOnce({ data: [row(0)], count: 2, error: null }).mockResolvedValueOnce({ data: [row(1)], count: 3, error: null });
    await expect(loadStoredControlledDocuments()).rejects.toThrow("cambió");
  });
});
it("preserves singleton lifecycle deletion and the 532 active records", async () => {
  const rows = Array.from({ length: 534 }, (_, i) => ({ ...row(i), lifecycle: { lifecycle_status: i < 2 ? "deleted" : "active", is_deleted: i < 2, deleted_at: i < 2 ? "2026-10-01" : null } }));
  mocks.range.mockResolvedValueOnce({ data: rows.slice(0, 500), count: 534, error: null }).mockResolvedValueOnce({ data: rows.slice(500), count: 534, error: null });
  relatedRows.document_lifecycle = rows.map(r => ({ document_id: r.id, ...r.lifecycle }));
  const documents = await loadStoredControlledDocuments();
  expect(documents).toHaveLength(534);
  expect(documents.filter(document => !document.lifecycle?.isDeleted)).toHaveLength(532);
});
it("joins lifecycle, versions and referenced profiles only within the authorized catalog", async () => {
  mocks.range.mockResolvedValueOnce({ data: [{ ...row(1), owner_id: "owner" }, row(2)], count: 2, error: null });
  relatedRows.controlled_document_versions = [
    { id: "v1", document_id: "doc-1", updated_at: "2026-10-01", uploaded_by: "owner", validator_id: "validator", revision: 1, status: "current" },
    { id: "v2", document_id: "outside", uploaded_by: "outside-user" },
  ];
  relatedRows.profiles = [{ id: "owner", full_name: "Titular" }, { id: "validator", full_name: "Validador" }];
  const [first, second] = await loadStoredControlledDocuments();
  expect(first.owner).toBe("Titular");
  expect(first.versions).toMatchObject([{ id: "v1", uploadedBy: "Titular", validator: "Validador" }]);
  expect(second.versions).toEqual([]);
  expect(relationFilter.mock.calls).toEqual([
    ["document_lifecycle", "document_id", ["doc-1", "doc-2"]],
    ["controlled_document_versions", "document_id", ["doc-1", "doc-2"]],
    ["profiles", "id", ["owner", "validator"]],
  ]);
});

it("keeps authorized documents available when profile names cannot load", async () => {
  mocks.range.mockResolvedValueOnce({ data: [{ ...row(1), owner_id: "owner" }], count: 1, error: null });
  relationFilter.mockImplementation((table: string) => {
    if (table === "profiles") throw new Error("57014");
  });
  const documents = await loadStoredControlledDocuments();
  expect(documents).toMatchObject([{ id: "doc-1", ownerId: "owner", owner: "Nombre no disponible" }]);
});

it("reports a lifecycle query error instead of displaying unverified active documents", async () => {
  mocks.range.mockResolvedValueOnce({ data: [row(1)], count: 1, error: null });
  relationFilter.mockImplementation((table: string) => {
    if (table === "document_lifecycle") throw new Error("57014");
  });
  await expect(loadStoredControlledDocuments()).rejects.toThrow("57014");
});

it("requests a process and type under the session and counts only the first page", async () => {
  const query = { in: vi.fn(), eq: vi.fn(), order: mocks.order, range: mocks.range };
  mocks.select.mockReturnValue(query);
  query.in.mockReturnValue(query); query.eq.mockReturnValue(query);
  mocks.range.mockResolvedValueOnce({ data: [row(1)], count: 2, error: null }).mockResolvedValueOnce({ data: [row(2)], count: null, error: null });
  const documents = await loadStoredControlledDocuments({ processIds: ["P-19"], typeId: "manuals" });
  expect(query.in).toHaveBeenCalledWith("process_id", ["P-19"]);
  expect(query.eq).toHaveBeenCalledWith("document_type_id", "manual");
  expect(mocks.select.mock.calls.map(call => call[1])).toEqual([{ count: "exact" }, {}]);
  expect(documents).toHaveLength(2);
});

describe("scoped document index", () => {
  const signal = new AbortController().signal;
  it("does not open either table when no process is readable", async () => {
    await expect(loadDocumentIndex(signal, [])).resolves.toEqual([]);
    expect(mocks.client).not.toHaveBeenCalled();
  });

  it("reads all scoped processes and lifecycle states in one cancellable request", async () => {
    const abortSignal = vi.fn().mockResolvedValue({ data: [
      { ...row(1), deleted: false, obsolete: true }, { ...row(2), deleted: true, obsolete: false },
    ], error: null });
    const rpc = vi.fn().mockReturnValue({ abortSignal });
    mocks.client.mockReturnValue({ rpc });
    const index = await loadDocumentIndex(signal, ["P-22", "P-22", "P-05", "P-08", "P-12"]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("iq_document_catalog_index", {
      p_process_ids: ["P-22", "P-05", "P-08", "P-12"],
    });
    expect(abortSignal).toHaveBeenCalledWith(signal);
    expect(index.map(d => [d.id, d.deleted, d.obsolete])).toEqual([["doc-1", false, true], ["doc-2", true, false]]);
  });
});
