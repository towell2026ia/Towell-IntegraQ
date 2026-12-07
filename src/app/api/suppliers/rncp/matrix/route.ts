import { mayReadSupplier } from "@/lib/rncp/read-access";
import { NextResponse } from "next/server";
import { buildMatrixDashboard, isOfficialRncp, matchesFilters } from "@/lib/rncp/analytics";
import { generateSupplierAlerts, semanticAlerts, validateAlertRules } from "@/lib/rncp/alerts";
import { emptyMatrixFilters, type MatrixFilters } from "@/lib/rncp/model";
import { loadMatrixOriginalCounts, loadMatrixReports, readRncpSettings, rncpContext, RncpError } from "@/lib/rncp/server";
import { configuredSemanticProvider } from "@/lib/rncp/semantic-provider";
import { signAlertReview } from "@/lib/rncp/review-signature";
import { exportMatrix } from "@/lib/rncp/export";
import { selectedAlertPeriod } from "@/lib/rncp/alert-period";

export const maxDuration = 30;
export async function GET(request: Request) {
  try {
    const started = performance.now();
    const phases: string[] = [];
    const record = (phase: string, ms: number) => { phases.push(phase + ";dur=" + ms.toFixed(1)); };
    const headers = () => ({ "Cache-Control": "private, no-store", "Server-Timing": [...phases, "total;dur=" + (performance.now() - started).toFixed(1)].join(", ") });
    const context = await rncpContext("view", false, record);
    const query = new URL(request.url).searchParams;
    const readPermission = query.has("reportId") && query.get("part") !== "pdfCounts" ? "consultar_expedientes" : "consultar_dashboards";
    if (!mayReadSupplier(context.session,readPermission,"consultar_rncp")) throw new RncpError("Consulta RNCP no autorizada.",403);
    if (query.get("part") === "pdfCounts") {
      const ids = query.has("ids") ? query.get("ids")!.split(",") : undefined;
      if (ids && (ids.length > 30 || ids.some(id => !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)))) {
        throw new RncpError("Selecciona una página válida.");
      }
      return NextResponse.json({ counts: await loadMatrixOriginalCounts(context, ids) }, { headers: headers() });
    }
    const reportId = query.get("reportId");
    if (reportId !== null) {
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reportId)) throw new RncpError("Selecciona un expediente válido.");
      const [report] = await loadMatrixReports(context, reportId, false, record);
      return NextResponse.json({ report }, { headers: headers() });
    }
    const filters = { ...emptyMatrixFilters };
    for (const key of Object.keys(filters) as Array<keyof MatrixFilters>) filters[key] = query.get(key) ?? "";
    if (filters.year && !/^20\d{2}$/.test(filters.year) || filters.month && !/^(0?[1-9]|1[012])$/.test(filters.month) || filters.day && !/^(0?[1-9]|[12]\d|3[01])$/.test(filters.day)) throw new RncpError("Segmentación de fecha inválida.");
    if ([filters.from, filters.to].some(value => value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value)))) || filters.from && filters.to && filters.from > filters.to) throw new RncpError("Rango de fechas inválido.");
    const alertsOnly = query.get("part") === "alerts";
    const exporting = ["csv", "xlsx"].includes(query.get("format") ?? "");
    const [reports, configuration, inspector] = await Promise.all([
      loadMatrixReports(context, undefined, alertsOnly || query.get("part") === "list", record),
      readRncpSettings(context),
      alertsOnly || exporting ? null : context.supabase.rpc("iq_rncp_is_inspector", { p_organization_id: context.organizationId }),
    ]);
    const now = new Date().toISOString();
    const computation = performance.now();
    const dashboard = buildMatrixDashboard(reports, filters, now);
    if (context.profile.user_type === "administrator") dashboard.deletedReports = reports.filter(report => report.deletedAt);
    record("kpi", performance.now() - computation);
    const format = query.get("format");
    if (format === "csv" || format === "xlsx") {
      if (!mayReadSupplier(context.session,"exportar")) throw new RncpError("Exportación no autorizada.", 403);
      return exportMatrix({...dashboard,reports:dashboard.reports.filter(isOfficialRncp)}, format);
    }
    const rules = validateAlertRules(configuration.settings.alertRules);
    const dateFree = { ...filters, year: "", month: "", day: "", from: "", to: "" };
    const candidates = reports.filter(r => isOfficialRncp(r) && matchesFilters(r, dateFree, now));
    const range = selectedAlertPeriod(filters, dashboard.reports.filter(isOfficialRncp), now);
    dashboard.alerts = generateSupplierAlerts(candidates, now, rules, configuration.reviews, range);
    const provider = configuredSemanticProvider();
    // No service call occurs unless both deployment configuration and recorded admin consent exist.
    const semantic = await semanticAlerts(dashboard.reports.filter(isOfficialRncp), provider, configuration.settings.semanticAiApproved,
      range ?? { from: new Date(Date.parse(now) - (rules.periodDays - 1) * 86_400_000).toISOString().slice(0, 10), to: now.slice(0, 10) });
    dashboard.aiStatus = semantic.status;
    dashboard.alerts.push(...semantic.alerts.map(alert => ({ ...alert, review: configuration.reviews[alert.key] })));
    dashboard.alerts = dashboard.alerts.map(alert => ({ ...alert, reviewToken: signAlertReview(context.organizationId, alert.key) }));
    if (query.get("part") === "alerts") return NextResponse.json({ alerts: dashboard.alerts, aiStatus: dashboard.aiStatus }, { headers: headers() });
    return NextResponse.json({ ...dashboard, settings: configuration.settings, settingsRevision: configuration.settingsRevision,
      reviewsRevision: configuration.reviewsRevision, isInspector: inspector?.data === true,
      aiConfigured: Boolean(provider), notificationsEnabled: false }, { headers: headers() });
  } catch (error) { return NextResponse.json({ error: error instanceof RncpError ? error.message : "No se pudo consultar el dashboard. Reintenta." }, { status: error instanceof RncpError ? error.status : 503 }); }
}
