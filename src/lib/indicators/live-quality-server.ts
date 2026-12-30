import { createAdminClient } from "@/lib/supabase/admin";
import { automaticCodes, businessPeriod, qualityReadings, type LiveReadings } from "./live-quality";

// Only project readings for definitions already authorized by the caller's RLS query.
export async function loadQualityReadings(organizationId: string, definitions: Array<Record<string, unknown>>, now = new Date()): Promise<LiveReadings> {
  const codes = automaticCodes.filter(code => definitions.some(row =>
    row.active === true && row.periodicity === "quarterly" && row.code === code));
  if (!codes.length) return {};
  try {
    const { data, error } = await createAdminClient().rpc("iq_live_quality_indicators", {
      p_organization_id: organizationId, p_day: businessPeriod(now).day,
    });
    if (!error && data) return qualityReadings(codes, data, now);
  } catch {
    // The rest of the indicator catalog and previous results must remain accessible.
  }
  console.error("No se pudo calcular el corte de calidad.");
  return qualityReadings(codes, null, now);
}
