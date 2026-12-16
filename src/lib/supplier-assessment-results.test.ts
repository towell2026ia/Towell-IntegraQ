import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";
import { createSupplierAssessment } from "./supplier-assessment-data";
import { matchesSourceType, sourceMime, validateSourceFile } from "./supplier-assessment-source";

const migration = readFileSync(join(process.cwd(), "supabase/migrations/202610080006_supplier_assessment_results.sql"), "utf8").toLocaleLowerCase();
const route = readFileSync(join(process.cwd(), "src/app/api/suppliers/assessments/route.ts"), "utf8");
const fileRoute = readFileSync(join(process.cwd(), "src/app/api/suppliers/assessments/[assessmentId]/file/route.ts"), "utf8");
const moduleSource = readFileSync(join(process.cwd(), "src/components/modules/suppliers-module.tsx"), "utf8");
const portalSource = readFileSync(join(process.cwd(), "src/components/modules/stakeholder-portal-module.tsx"), "utf8");
const dashboardRoute = readFileSync(join(process.cwd(), "src/app/api/suppliers/dashboard/route.ts"), "utf8");

describe("supplier assessment results contract", () => {
  it("stores a structured result separately from its source document", () => {
    expect(migration).toContain("create table public.supplier_assessments");
    for (const field of ["supplier_id", "site_id", "assessment_type", "assessment_date", "evaluator_name", "score", "classification", "observations", "source_file_id"]) expect(migration).toContain(field);
    expect(migration).toContain("supplier_assessment_source");
  });

  it("accepts spreadsheets and PDF attachments without automatic extraction", () => {
    for (const mime of ["application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "text/csv"]) expect(migration).toContain(mime);
    expect(route).toContain("allowed_mime_types.includes(mimeType)");
    expect(route).toContain("matchesSourceType(mimeType");
    expect(route).toContain("await verifyAuditPdf(bytes)");
    expect(route).not.toMatch(/extract.*score|parse.*excel|openai/i);
  });

  it("requires supplier update permission for writes", () => {
    expect(route).toContain('canPerformModuleAction(session, "suppliers", "update")');
    expect(migration).toContain("public.has_module_permission('suppliers', 'update')");
    expect(migration).not.toContain("for delete");
  });

  it("restricts provider visibility by company, site and explicit publication", () => {
    expect(migration).toContain("assessment.portal_visible");
    expect(migration).toContain("has_external_organization_scope('supplier', assessment.supplier_id)");
    expect(migration).toContain("has_external_site_scope(assessment.site_id)");
    expect(route).toContain('.eq("portal_visible", true)');
    expect(portalSource).toContain("Auditorías y evaluaciones autorizadas");
  });

  it("keeps files private and rechecks private downloads", () => {
    expect(route).toContain('const privateBucket = "integraq-private"');
    expect(migration).toContain("supplier_assessment_file_immutable");
    expect(migration).toContain("supplier_assessment_source_invalid");
    expect(fileRoute).toContain("privateDownload(request,createAdminClient(),file.data");
    expect(fileRoute).toContain("descargar_documentos");
    expect(fileRoute).not.toContain("getPublicUrl");
  });

  it("surfaces new records in the supplier history and production UI", () => {
    expect(dashboardRoute).toContain('from("supplier_assessments")');
    expect(dashboardRoute).toContain("scopedAssessments");
    expect(moduleSource).toContain("El resultado capturado es la fuente maestra");
    expect(moduleSource).toContain('accept=".xlsx,.xls,.csv,.pdf,application/pdf"');
    expect(moduleSource).toContain("Vista previa");
    expect(moduleSource).toContain("Descargar");
  });
});

describe("Archivo fuente de evaluaciones", () => {
  it("limita Quitar a la selección temporal y la limpia también al cerrar o cancelar", () => {
    const capture = moduleSource.split("function SupplierAssessmentResults(")[1].split("</form>")[0];
    const clear = capture.split("function clearSourceFile() {")[1].split("}")[0];
    expect(clear).toContain('sourceInput.current.value = ""');
    expect(clear).toContain("setFile(undefined)");
    expect(clear).not.toContain(".reset(");
    expect(capture).toContain("ref={sourceInput}");
    expect(capture).toMatch(/\{file \? <button [^>]*type="button"[^>]*onClick=\{clearSourceFile\}>Quitar<\/button>/);
    expect(capture).toMatch(/function closeCapture\(\) \{\s*clearSourceFile\(\)/);
    expect(capture).toContain("creating ? closeCapture :");
    expect(capture).toContain('onClick={closeCapture} type="button">Cancelar');
  });

  it("envía los datos de la evaluación sin adjunto cuando se quita el archivo", async () => {
    const fields = {
      supplierId: "proveedor", siteId: "sucursal", assessmentType: "quality_evaluation",
      assessmentDate: "2026-12-16", evaluatorName: "QA", score: "89.25",
      classification: "Prueba", observations: "Mantener la captura", portalVisible: true,
    } as const;
    const request = vi.spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ assessment: { id: "qa" } }, { status: 201 }));
    try {
      await createSupplierAssessment({ ...fields, file: undefined });
      expect(request).toHaveBeenCalledTimes(1);
      const body = request.mock.calls[0][1]?.body;
      expect(body).toBeInstanceOf(FormData);
      expect(Object.fromEntries(body as FormData)).toEqual({ ...fields, portalVisible: "true" });
    } finally {
      request.mockRestore();
    }
  });

  const pdf = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
  it.each([
    ["Informe.PDF", "application/pdf"], ["Informe.pdf", ""], ["Informe.pdf", "application/octet-stream"],
  ])("reconoce %s con MIME %s y comprueba sus bytes", async (name, type) => {
    const file = new File([pdf], name, { type });
    expect(sourceMime(file)).toBe("application/pdf");
    await expect(validateSourceFile(file)).resolves.toBeUndefined();
  });

  it.each([
    ["ejemplo.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    ["anterior.XLS", "application/vnd.ms-excel"], ["evaluacion.csv", "text/csv"],
    ["evaluacion.csv", "application/vnd.ms-excel"],
  ])("mantiene %s con MIME %s", async (name, type) => {
    const file = new File(["sin extracción"], name, { type });
    await expect(validateSourceFile(file)).resolves.toBeUndefined();
    expect(sourceMime(file)).toBe(name.endsWith(".csv") ? "text/csv" : type);
  });

  it.each([
    ["falso.pdf", "application/pdf", "sin cabecera"], ["truncado.pdf", "application/pdf", "%PDF-1.4"],
    ["archivo.pdf.exe", "application/pdf", pdf], ["archivo.pdf", "text/csv", pdf],
    ["archivo.csv", "text/csv", pdf], ["imagen.png", "image/png", "PNG"],
  ])("rechaza %s antes de cargar", async (name, type, content) => {
    await expect(validateSourceFile(new File([content], name, { type }))).rejects.toThrow("Formato no permitido");
  });

  it("respeta el límite de 20 MiB y rechaza PDF vacíos", async () => {
    const limit = 20 * 1024 * 1024;
    const file = new File(["%PDF-1.7", new Uint8Array(limit - 13), "%%EOF"], "tope.pdf", { type: "application/pdf" });
    await expect(validateSourceFile(file)).resolves.toBeUndefined();
    await expect(validateSourceFile(new File([file, " "], "exceso.pdf"))).rejects.toThrow("20 MB");
    await expect(validateSourceFile(new File([], "vacio.pdf"))).rejects.toThrow("Selecciona un archivo válido");
    expect(matchesSourceType("application/pdf", new Uint8Array(8), new Uint8Array(1))).toBe(false);
  });
});
