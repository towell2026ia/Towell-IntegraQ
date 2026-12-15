import { describe, expect, it } from "vitest";

import { interpretExcelGrid, normalizeFormImportDraft } from "./form-import-data";

describe("form import interpretation", () => {
  it("extracts form identity and typed fields from an Excel-like grid", () => {
    const draft = interpretExcelGrid({
      sourceName: "F-CA-77_Registro.xlsx",
      sheetName: "Formato",
      grid: [
        ["Towell", "F-CA-77"],
        ["Registro de inspección de proveedores"],
        [],
        ["Fecha", "Proveedor", "Cantidad rechazada", "Resultado", "Observaciones"],
        ["2026-08-17", "Textiles Centro", "12", "No conforme", "Variación de tono"],
      ],
    });

    expect(draft.registrationNumber).toBe("F-CA-77");
    expect(draft.name).toBe("Registro de inspección de proveedores");
    expect(draft.sheetName).toBe("Formato");
    expect(draft.fields.map((field) => field.label)).toEqual([
      "Fecha",
      "Proveedor",
      "Cantidad rechazada",
      "Resultado",
      "Observaciones",
    ]);
    expect(draft.fields.find((field) => field.label === "Fecha")?.type).toBe("date");
    expect(draft.fields.find((field) => field.label === "Cantidad rechazada")?.type).toBe("number");
    expect(draft.fields.find((field) => field.label === "Resultado")?.type).toBe("text");
    expect(draft.warnings.join(" ")).toContain("opciones");
  });

  it("normalizes an agent response and rejects empty visual structures", () => {
    const draft = normalizeFormImportDraft(
      {
        registrationNumber: "f-te-44",
        name: "Verificación visual",
        confidence: 0.83,
        fields: [
          { id: "fecha", label: "Fecha", type: "date", required: true, options: [], unit: "" },
          { id: "resultado", label: "Resultado", type: "select", required: true, options: ["Conforme", "No conforme"], unit: "" },
        ],
        warnings: [],
      },
      "foto.jpg",
      "image",
    );

    expect(draft?.registrationNumber).toBe("F-TE-44");
    expect(draft?.sourceType).toBe("image");
    expect(normalizeFormImportDraft({ fields: [] }, "foto.jpg", "image")).toBeNull();
  });
});

describe("Lectura parcial de fotografías", () => {
  it("conserva los campos legibles antes y después de la posición tapada sin inventar una pregunta", () => {
    const base = { section: "", type: "text", required: false, options: [], unit: "" };
    const draft = normalizeFormImportDraft({
      fields: [
        { ...base, label: "Fecha", type: "date", required: true },
        { ...base, label: "Lote", required: true },
        { ...base, label: "", options: [""] },
        { ...base, label: "Resultado", type: "select", options: ["Apto", "Revisar"] },
        { ...base, label: "Observaciones", type: "textarea" },
      ],
      warnings: ["Campo 3 con etiqueta tapada en línea 3"]
    }, "PRUEBA-FOR-03.png", "image");
    expect(draft?.fields.map(f=>f.label)).toEqual(["Fecha","Lote","Resultado","Observaciones"]);
    expect(draft?.fields[2].options).toEqual(["Apto","Revisar"]);
    expect(draft?.warnings.join(" ")).toContain("Campo 3");
    expect(normalizeFormImportDraft({ fields:[{ ...base, label: "Ilegible" }] }, "foto.png", "image")).toBeNull();
  });
});
