// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { qualityReadings } from "./live-quality";
import { notifyQualityChange, readingSignature, watchQualityChanges } from "./quality-refresh";

afterEach(() => {vi.unstubAllGlobals(); vi.useRealTimers();});
it("sends a single invalidation across tabs without including source records", () => {
  const post = vi.fn();
  const close = vi.fn();
  vi.stubGlobal("BroadcastChannel", class {postMessage = post; close = close;});
  const event = vi.fn();
  window.addEventListener("integraq:quality-source-changed", event);
  notifyQualityChange();
  window.removeEventListener("integraq:quality-source-changed", event);
  expect(post).toHaveBeenCalledExactlyOnceWith("refresh");
  expect(close).toHaveBeenCalledOnce();
  expect(event).not.toHaveBeenCalled();
});
it("refreshes on an actual change, on successful writes and stops after leaving", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("BroadcastChannel",undefined);
  const now = new Date();
  const initial = qualityReadings(["IND-006"],{metrology:null,claims:0,standaloneActions:0},now);
  const changed = qualityReadings(["IND-006"],{metrology:null,claims:1,standaloneActions:0},now);
  const fetcher = vi.fn().mockResolvedValue({ok:true,json:async()=>initial});
  vi.stubGlobal("fetch",fetcher);
  const refresh = vi.fn();
  const stop = watchQualityChanges(readingSignature([{id:"IND-006",live:initial["IND-006"]}]),refresh);
  await vi.advanceTimersByTimeAsync(30000);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(refresh).not.toHaveBeenCalled();
  fetcher.mockResolvedValue({ok:true,json:async()=>changed});
  notifyQualityChange();
  await vi.advanceTimersByTimeAsync(1);
  expect(refresh).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(30000);
  expect(refresh).toHaveBeenCalledTimes(2);
  stop?.();
  notifyQualityChange();
  await vi.advanceTimersByTimeAsync(30000);
  expect(refresh).toHaveBeenCalledTimes(2);
});
