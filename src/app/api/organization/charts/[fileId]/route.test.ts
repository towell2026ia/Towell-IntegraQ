import { beforeEach, expect, it, vi } from "vitest";
import { GET } from "./route";
import { organizationChartFileUrl } from "@/lib/organization-chart-file-url";

const { lookup, download, filters } = vi.hoisted(() => ({
  lookup: vi.fn(), download: vi.fn(), filters: vi.fn(),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const query = { select: () => query, eq: (key: string, value: string) => {
      filters(key, value); return query;
    }, is: () => query, maybeSingle: lookup };
    return { from: () => query, storage: { from: () => ({ download }) } };
  },
}));
const id = "00cb97f2-4735-494f-8549-939878073ec6";
const file = { bucket_id: "integraq-private", object_path: "original", preview_path: "preview",
  original_name: "organigrama.png", mime_type: "image/png" };
const read = (target: "preview" | "original" = "original") => GET(
  new Request(new URL(organizationChartFileUrl(id, target), "https://test.invalid")), { params: Promise.resolve({ fileId: id }) });
beforeEach(() => {
  vi.clearAllMocks(); lookup.mockResolvedValue({ data: file });
  download.mockResolvedValue({ data: new Blob(["fixture"], { type: file.mime_type }) });
});
it.each(["original","preview"] as const)("checks the current session on each %s request", async target => {
  const response = await read(target);
  expect(response.status).toBe(200);
  expect(await response.text()).toBe("fixture");
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(filters).toHaveBeenCalledWith("resource_type","process_organization_chart");
  expect(filters).toHaveBeenCalledWith("id",id);
  expect(download).toHaveBeenCalledWith(target);
  lookup.mockResolvedValue({ data: null });
  expect((await read(target)).status).toBe(404);
  expect(download).toHaveBeenCalledTimes(1);
});
it("honors a Storage rejection after metadata was read", async () => {
  download.mockResolvedValue({ data: null, error: {} });
  expect((await read()).status).toBe(404);
});
