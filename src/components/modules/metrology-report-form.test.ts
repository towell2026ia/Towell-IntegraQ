import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buildReportIdentity, normalizeMetrologyWorkspace, type MetrologyReport } from "@/lib/metrology-report-data";
import { renderMetrologyReportSvg } from "@/lib/metrology-report-svg";
import { activeSession } from "@/lib/session-data";
import type { MeasurementAsset } from "@/lib/types";
import { MetrologyReportForm } from "./metrology-report-form";

const pan = "Tipo de plato redondo / poligonal";
const scale: MeasurementAsset = {
  id: "scale", code: "QA", name: "Báscula", location: "Calidad", owner: "Calidad", activity: "verification",
  frequencyMonths: 2, lastCompletedAt: "2026-01-01", nextDueDate: "2026-03-01", evidenceCount: 0, standard: "Patrón",
};

describe("F-CA-51 · tipo de plato", () => {
  it("offers only the two pan shapes while preserving all other visual checks", () => {
    const form = renderToStaticMarkup(createElement(MetrologyReportForm, {
      asset: scale, assets: [scale], session: activeSession, onClose: () => {}, onSave: async () => {},
    }));
    const checks = [...form.matchAll(/<select aria-label="Resultado de ([^"]+)"[^>]*>(.*?)<\/select>/g)];
    expect(checks).toHaveLength(5);
    expect(checks[4][1]).toBe(pan);
    expect(checks[4][2]).toBe('<option value="round">Redondo</option><option value="polygonal">Poligonal</option>');
    for (const [, , options] of checks.slice(0, 4)) {
      expect(options.replace(/<[^>]*>/g, "")).toBe("✓ AceptableX No aceptableN/A No aplica");
    }
  });

  it.each([
    ["round", "Redondo"], ["polygonal", "Poligonal"],
    ["accepted", "✓ Aceptable"], ["not_accepted", "X No aceptable"], ["na", "N/A No aplica"],
  ] as const)("preserves %s after loading and rendering a report", (value, label) => {
    const report: MetrologyReport = {
      ...buildReportIdentity(scale, activeSession, "F-CA-51", "2026-01-01", "2026-03-01"),
      result: "accepted",
      values: {
        periodicity: "2 meses", inspector: "QA", visual: { Funciones: "accepted", [pan]: value },
        stabilization: [], eccentricityLoad: "", eccentricity: [], repeatability: [], indication: [], standards: "", observations: "",
      },
    };
    const saved = JSON.stringify({ assets: [scale], reports: [report] });
    const loaded = normalizeMetrologyWorkspace(JSON.parse(saved), []);
    expect(loaded.reports[0]).toEqual(report);
    expect(renderMetrologyReportSvg(scale, loaded.reports[0])).toContain(`<td>${pan}</td><td>${label}</td>`);
  });
});
