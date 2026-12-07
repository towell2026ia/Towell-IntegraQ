import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/admin", () => ({}));
vi.mock("./redbooth-mcp-auth", () => ({
  ConnectionError: class extends Error {},
}));
import { readDelivery, verifiedPercentage } from "./redbooth-progress";
import { linked } from "./redbooth-operations";

it("only counts the linked children, including reopened tasks", () => {
  const ids = [11, 12, 13];
  for (const [count, expected] of [
    [0, 0],
    [1, 33.33],
    [2, 66.67],
    [3, 100],
    [2, 66.67],
    [0, 0],
  ]) {
    const rows = [...ids, 14].map((id, i) => ({
      id,
      task_id: 10,
      resolved: i < count || id === 14,
    }));
    expect(verifiedPercentage(ids, 10, rows)).toBe(expected);
    expect(() => verifiedPercentage(ids, 10, rows.slice(1))).toThrow();
    expect(() => verifiedPercentage(ids, 10, [...rows, rows[0]])).toThrow();
  }
});
it("requires confirmed task, child and delivery receipts and retains the last verified result", () => {
  const task = linked({ id: 10, project_id: 2233821, task_list_id: 6673813 });
  const saved = (key: string, value: typeof task) => ({
    correlation: "org:action:" + key + ":2233821:6673813",
    task: value,
    updated_at: "now",
  });
  const file = { ...task, id: 77, parentId: 10 };
  const rows = [
    saved("principal", { ...task, ...{ verifiedProgress: 33.33 } }),
    saved("11111111-2222-4444-8888-111111111111", {
      ...task,
      id: 11,
      parentId: 10,
    }),
    saved("pdf-" + "a".repeat(64), file),
  ];
  expect(readDelivery(rows)).toBeUndefined();
  expect(
    readDelivery([...rows, saved("attachment-" + "a".repeat(64), file)]),
  ).toMatchObject({ progress: 33.33, ids: [11], url: task.url });
});
