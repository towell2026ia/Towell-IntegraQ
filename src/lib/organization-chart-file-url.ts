export function organizationChartFileUrl(id: string, target: "original" | "preview" = "original") {
  return `/api/organization/charts/${encodeURIComponent(id)}${target === "preview" ? "?preview=1" : ""}`;
}
