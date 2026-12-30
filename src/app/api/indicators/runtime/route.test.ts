import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { activeSession } from "@/lib/session-data";
import { GET, POST } from "./route";

const state = vi.hoisted(() => ({ rows: {} as Record<string, Record<string, unknown>[]>, rpc: vi.fn() }));
vi.mock("@/lib/supabase/auth-session", () => ({
  getAuthenticatedSession: async () => ({...activeSession, authUserId:"admin", userType:"Administrador", workspaceMode:"production"}),
}));
vi.mock("@/lib/supabase/admin", () => ({createAdminClient: () => ({rpc:state.rpc})}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({
  from(table: string) {
    let rows = state.rows[table] ?? [];
    const query = {
      select: () => query, order: () => query,
      eq(column: string, value: unknown) { rows = rows.filter(row => row[column] === value); return query; },
      in(column: string, values: unknown[]) { rows = rows.filter(row => values.includes(row[column])); return query; },
      maybeSingle: async () => ({data:rows[0]}),
      then: (cb: (value: unknown) => void) => cb({data:rows}),
    };
    return query;
  }
}) }));

const url = "http://localhost/api/indicators/runtime";
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2028-06-17T13:30:00Z"));
  state.rpc.mockReset().mockResolvedValue({data:{metrology:{calibrated:1,calibrations:1,verified:1,verifications:2},claims:0,standaloneActions:0}});
  const common = { active:true, organization_id:"one", workspace_mode:"production", periodicity:"quarterly", metric_label:">= 90%" };
  state.rows = {
    profiles:[{id:"admin",organization_id:"one",workspace_mode:"production",status:"active"}],
    indicator_definitions:[{...common,id:"m",code:"IND-003"},{...common,id:"c",code:"IND-006",organization_id:"other"}],
    indicator_periods:[{id:"q1",indicator_id:"m",year:2028,quarter:"Q1",scheduled_date:"2028-03-31"},
      {id:"q2",indicator_id:"m",year:2028,quarter:"Q2",scheduled_date:"2028-06-30"}],
    indicator_results:[{period_id:"q1","period.indicator_id":"m",value:91},{period_id:"q2","period.indicator_id":"m",value:99}],
  };
});
afterEach(() => vi.useRealTimers());

it("reads only the session's visible automatic metrics, preserving past results and never returning foreign data", async () => {
  const snapshot = await (await GET(new Request(url))).json();
  expect(snapshot.results["IND-003"]["2028"]).toMatchObject({Q1:{value:91},Q2:{value:66.67}});
  expect(snapshot.definitions[0].live.counts).toMatchObject({calibrations:1,verifications:2});
  expect(state.rpc).toHaveBeenCalledWith("iq_live_quality_indicators",{p_organization_id:"one",p_day:"2028-06-17"});
  const live = await (await GET(new Request(url+"?live=1&organization_id=other"))).json();
  expect(Object.keys(live)).toEqual(["IND-003"]);
  state.rows.profiles[0].workspace_mode = "demo";
  expect(await (await GET(new Request(url+"?live=1"))).json()).toEqual({});
  expect(state.rpc).toHaveBeenCalledTimes(2);
});

it("does not use a manual value as a substitute when the source fails or accept an override", async () => {
  state.rpc.mockResolvedValue({error:true});
  const snapshot = await (await GET(new Request(url))).json();
  expect(snapshot.results["IND-003"]["2028"].Q2).toBeUndefined();
  expect(snapshot.definitions[0].live.value).toBeNull();
  const response = await POST(new Request(url,{method:"POST",body:JSON.stringify({
    indicatorId:"IND-003",year:2028,quarter:"Q2",value:99,comments:"",adminOverrideReason:"test",
  })}));
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain("calcula directamente");
});
