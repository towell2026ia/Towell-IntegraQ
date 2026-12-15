import { afterEach, describe, expect, it, vi } from "vitest";

import { loadMetrologyWorkspace, saveMetrologyWorkspace } from "./metrology-workspace-storage";
import { displayNotice, operationMessage } from "./operation-message";

describe("Avisos operativos", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(["cargar", "guardar"])("separa el diagnóstico de la interfaz al %s", async (action) => {
    const detail = "Supabase SQL relation ejemplo_local does not exist";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(Response.json({ error: detail }, { status: 500 })));
    const operation = action === "cargar"
      ? loadMetrologyWorkspace()
      : saveMetrologyWorkspace({ assets: [], reports: [] }, "v1");
    const failure = await operation.catch((cause: unknown) => cause);
    expect(failure).toEqual(new Error(detail));
    const fallback = `No fue posible ${action} la información.`;
    expect(operationMessage(failure, fallback)).toBe(fallback);
  });

  it("distingue una desconexión de un rechazo o una revisión concurrente", () => {
    vi.stubGlobal("navigator", { onLine: false });
    const fallback = "No se pudo confirmar el guardado del ajuste.";
    expect(operationMessage(new TypeError("Failed to fetch"), fallback)).toContain("Sin conexión");
    const conflict = "El padrón se actualizó. Recarga el expediente antes de guardar.";
    expect(operationMessage(new Error(conflict), fallback)).toBe(conflict);
    expect(operationMessage(new Error("interno"), fallback)).toBe(fallback);
    vi.stubGlobal("navigator", { onLine: true });
    expect(operationMessage(new TypeError("Failed to fetch"), fallback)).toBe(fallback);
  });

  it("conserva validaciones y sustituye diagnósticos de transporte y almacenamiento", () => {
    const fallback = "No se pudo confirmar la operación.";
    const validation = "Faltan los datos del responsable.";
    expect(displayNotice(validation, fallback)).toBe(validation);
    expect(displayNotice("HTTP 504", fallback)).toContain("tiempo de espera");
    for (const detail of ["Failed to fetch", "Supabase", "SELECT clave FROM ejemplo", "Bearer ejemplo", "Respuesta JSON incompleta"]) {
      expect(displayNotice(detail, fallback)).toBe(fallback);
    }
  });
});
