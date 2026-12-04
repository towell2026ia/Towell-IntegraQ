import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadGeneralInformation } from "./general-information-repository";
import { uploadSignedFile } from "./direct-storage-upload";

vi.mock("./direct-storage-upload", () => ({ uploadSignedFile: vi.fn() }));
const meta = {
  folderId: "folder",
  name: "PRUEBA-UX-02",
  referenceType: "internal",
  validityStatus: "current",
} as const;
const file = (size: number, i = 0) =>
  new File([new Uint8Array(size * 1024 * 1024)], "test-" + i + ".pdf", {
    type: "application/pdf",
  });

function backend(failRegistration = false) {
  const stored = new Set<string>();
  const tickets = new Map<
    string,
    { id: string; batchId: string; total: number; ordinal: number }
  >();
  const registered = new Set<string>();
  vi.mocked(uploadSignedFile).mockImplementation(
    async (item, grant, progress) => {
      progress(item.size);
      stored.add(grant.path);
    },
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url, init: RequestInit) => {
      const body = JSON.parse(String(init.body));
      const result = (value: unknown, status = 200) =>
        Response.json(value, { status });
      if (body.action === "resumeUpload")
        return result({
          tickets: tickets.has(body.originalName)
            ? [tickets.get(body.originalName)]
            : [],
        });
      if (body.action === "prepareUpload") {
        tickets.set(body.originalName, body);
        return result({
          path: body.id,
          uploaded: stored.has(body.id),
          batchCode: body.batchId,
        });
      }
      if (body.action === "registerUpload") {
        if (failRegistration) {
          failRegistration = false;
          return result({ error: "Registro temporalmente indisponible" }, 503);
        }
        expect(stored.has(body.id)).toBe(true);
        registered.add(body.id);
        return result({ ok: true });
      }
      return result({ ok: false });
    }),
  );
  return registered;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});
describe("registro de Información General tras la transferencia", () => {
  it.each([5, 10, 15, 25, 49])(
    "confirma %i MiB después del registro",
    async (size) => {
      const registered = backend();
      const phases = vi.fn();
      const result = await uploadGeneralInformation(
        [file(size)],
        [meta],
        phases,
      );
      expect(result.successCount).toBe(1);
      expect(registered.size).toBe(1);
      expect(phases).toHaveBeenLastCalledWith(100, "Carga completada");
    },
  );
  it("registra un lote de 51 MiB archivo por archivo", async () => {
    const registered = backend();
    const result = await uploadGeneralInformation(
      [file(25), file(26, 1)],
      [meta, meta],
    );
    expect(result.successCount).toBe(2);
    expect(registered.size).toBe(2);
  });
  it("recupera un registro fallido sin duplicar la transferencia", async () => {
    const registered = backend(true);
    const phases = vi.fn();
    const item = file(1);
    expect(
      (await uploadGeneralInformation([item], [meta], phases)).failureCount,
    ).toBe(1);
    expect(phases).toHaveBeenLastCalledWith(100, "Error de carga");
    expect(registered.size).toBe(0);
    expect((await uploadGeneralInformation([item], [meta])).successCount).toBe(
      1,
    );
    expect(uploadSignedFile).toHaveBeenCalledTimes(1);
    expect(registered.size).toBe(1);
  });
});
