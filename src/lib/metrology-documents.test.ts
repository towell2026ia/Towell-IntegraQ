import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { calculateMetrologyNextDueDate, formatMetrologyDate, publicReportForAsset, type CalibrationValues, type MetrologyWorkspaceState, type MetrologyReport } from "@/lib/metrology-report-data";
import type { MeasurementAsset } from "@/lib/types";
import { GET } from "@/app/api/metrology/public/[token]/report/route";

const mock = vi.hoisted(() => ({ read: vi.fn(), admin: vi.fn() }));
vi.mock("@/lib/metrology-workspace-server", () => ({ readMetrologyWorkspace: mock.read }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mock.admin }));
const asset = { id: "equipment-tow-lon-011", code: "TOW-LON-011", activity: "verification", frequencyMonths: 2, frequencyDays: 60, publicToken: "test-token" } as MeasurementAsset;
const file = { id: "file-1", storageObjectPath: "test/metrology/example.pdf" };
const calibration = { id: "report", assetId: asset.id, assetCode: asset.code, template: "CALIBRATION", completedAt: "2026-01-10", values: { certificates: [file] } } as unknown as MetrologyReport;
const other = { ...calibration, template: "F-CA-53", completedAt: "2026-01-12" } as MetrologyReport;
const endpoint = (token = "test-token", id = "") => GET(new Request("http://localhost/report" + (id ? "?adjunto=" + id : "")), { params: Promise.resolve({ token }) });

describe("Edición del catálogo y consulta por QR", () => {
  beforeEach(() => vi.resetAllMocks());
  it.each(["", "pendiente", "2026-02-31", "2026-99-99"])("mantiene editable una fecha incompleta o inválida (%s)", date => {
    expect(calculateMetrologyNextDueDate(asset, date)).toBe("");
    expect(formatMetrologyDate(date)).toBe("Sin fecha");
  });
  it("conserva los plazos en días y meses", () => {
    expect(calculateMetrologyNextDueDate(asset, "2026-11-27")).toBe("2027-01-26");
    expect(calculateMetrologyNextDueDate({ ...asset, frequencyDays: undefined, frequencyMonths: 3 }, "2026-11-27")).toBe("2027-02-27");
  });
  it("elige los certificados para patrones incluso con una verificación histórica posterior", () => {
    expect(publicReportForAsset([calibration, other], { ...asset, isReferenceStandard: true })).toBe(calibration);
    expect(publicReportForAsset([calibration, other], asset)).toBe(other);
  });
  it.each([{ activity: "calibration" }, { isReferenceStandard: true }])("entrega el PDF original del adjunto autorizado", async fields => {
    mock.read.mockResolvedValue({ values: { assets: [{ ...asset, ...fields }], reports: [calibration, other] } });
    const row = { select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), is: vi.fn().mockReturnThis(), maybeSingle: vi.fn().mockResolvedValue({ data: { object_path: file.storageObjectPath, mime_type: "application/pdf" } }) };
    const bytes = new Uint8Array([37, 80, 68, 70, 45, 49, 46, 55]);
    const download = vi.fn().mockResolvedValue({ data: new Blob([bytes]) });
    mock.admin.mockReturnValue({ from: () => row, storage: { from: () => ({ download }) } });
    const res = await endpoint();
    expect(res.headers.get("content-type")).toBe("application/pdf");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
    expect(row.eq).toHaveBeenCalledWith("category", asset.code);
    expect(download).toHaveBeenCalledWith(file.storageObjectPath);
    expect((await endpoint("test-token", "other-file")).status).toBe(404);
    expect((await endpoint("other-token")).status).toBe(404);
    expect(download).toHaveBeenCalledTimes(1);
  });
  it("muestra un mensaje para un cierre sin adjunto o una desconexión", async () => {
    mock.read.mockResolvedValue({ values: { assets: [{ ...asset, activity: "calibration" }], reports: [{ ...calibration, values: {} }] } });
    expect((await endpoint()).status).toBe(404);
    expect(mock.admin).not.toHaveBeenCalled();
    mock.read.mockRejectedValue(new Error("unavailable"));
    expect((await endpoint()).status).toBe(503);
  });
});

const snapshot = process.env.IQ_MET_TEST_SNAPSHOT;
if (snapshot) it("relee cada PDF del respaldo a través de la ruta pública y compara su SHA-256", async () => {
  const archived = JSON.parse(readFileSync(snapshot, "utf8")) as {
    record: { values: MetrologyWorkspaceState };
    file_objects: Array<{ id: string; object_path: string; mime_type: string; sha256: string; category: string; resource_type: string; bucket_id: string; module_id: string; deleted_at: string | null }>;
  };
  const workspace = archived.record.values;
  mock.read.mockResolvedValue({ values: workspace });
  let checked = 0;
  for (const item of workspace.assets) {
    const report = publicReportForAsset(workspace.reports, item);
    if (!item.publicToken || report?.template !== "CALIBRATION") continue;
    for (const attachment of (report.values as CalibrationValues).certificates ?? []) {
      const archivedFile = archived.file_objects.find(file => file.id === attachment.id);
      if (!archivedFile || archivedFile.mime_type !== "application/pdf") throw new Error("El respaldo requiere un PDF registrado.");
      const source = readFileSync(join(dirname(snapshot), archivedFile.id + ".bin"));
      const filters: Record<string, unknown> = {};
      const query = { select: () => query, eq: (key: string, value: unknown) => { filters[key] = value; return query; },
        is: (key: string, value: unknown) => { filters[key] = value; return query; },
        maybeSingle: () => ({ data: archived.file_objects.find(file => Object.entries(filters).every(([key,value]) => file[key as keyof typeof file] === value)) }) };
      mock.admin.mockReturnValue({ from: () => query, storage: { from: () => ({ download: (objectPath: string) => ({ data: objectPath === archivedFile.object_path ? new Blob([new Uint8Array(source)]) : null }) }) } });
      const response = await endpoint(item.publicToken, attachment.id);
      expect(response.status).toBe(200);
      expect(response.headers.get("Content-Type")).toBe("application/pdf");
      expect(createHash("sha256").update(Buffer.from(await response.arrayBuffer())).digest("hex")).toBe(archivedFile.sha256);
      checked++;
    }
  }
  expect(checked).toBeGreaterThan(0);
  console.info("PDF de la última calibración comprobados por SHA-256:", checked);
});
