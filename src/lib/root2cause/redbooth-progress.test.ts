import { expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
const {from}=vi.hoisted(()=>({from:vi.fn()}));
vi.mock("@/lib/supabase/admin", () => ({createAdminClient:()=>({from})}));
vi.mock("./redbooth-mcp-auth", () => ({
  ConnectionError: class extends Error {},
}));
import { readDelivery, receiptProgress, refreshProgress, verifiedPercentage } from "./redbooth-progress";
import { linked,redboothOperations,subtaskAssignment } from "./redbooth-operations";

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

it("only sends assignment and date when the advertised subtask contract supports them",async()=>{
  const remote=redboothOperations("test");
  expect(remote.verifyOwner).toBe(false);
  expect(remote.verifyDate).toBe(false);
  expect(subtaskAssignment({name:"Ana 2026-12-21",assigned_id:null})).toEqual({owners:[],date:undefined});
  const row={id:13,task_id:10};
  const callTool=vi.fn(async(args:unknown)=>({isError:false,args}));
  const adapter=redboothOperations("test",{catalog:[{name:"redbooth_update_subtask",inputSchema:{
    type:"object",required:["subtask_id"],properties:{subtask_id:{},name:{},resolved:{},assigned_user_id:{},due_on:{},urgent:{}}
  }}],client:{callTool}} as unknown as NonNullable<Parameters<typeof redboothOperations>[1]>);
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({id:10,project_id:2233821,task_list_id:6673813}))
    .mockResolvedValueOnce(Response.json([{...row,assigned_id:7,due_on:"2026-12-21"}])));
  try{
    const result=await adapter.completeAssignment(row,7,"2026-12-21");
    expect(callTool.mock.calls[0][0]).toMatchObject({arguments:{subtask_id:13,assigned_user_id:7,due_on:"2026-12-21"}});
    expect(subtaskAssignment(result)).toEqual({owners:[7],date:"2026-12-21"});
    await adapter.completeAssignment(result,7,"2026-12-21");
    expect(callTool).toHaveBeenCalledTimes(1);
  }finally{vi.unstubAllGlobals();}
});

it("preserves a real assignee and sends only an absent due date on the QTW contract",async()=>{
  const callTool=vi.fn(async(args:unknown)=>({isError:false,args}));
  const tools={catalog:[{name:"redbooth_update_subtask",inputSchema:{type:"object",required:["subtask_id"],
    properties:{subtask_id:{},name:{},resolved:{},assigned_user_id:{},due_on:{},urgent:{}}}}],client:{callTool}};
  const adapter=redboothOperations("test",tools as unknown as NonNullable<Parameters<typeof redboothOperations>[1]>);
  const row={id:16,task_id:10,assigned_user_id:9};
  vi.stubGlobal("fetch",vi.fn().mockResolvedValueOnce(Response.json({id:10,project_id:2233821,task_list_id:6673813}))
    .mockResolvedValueOnce(Response.json([{...row,due_on:"2026-12-11"}])));
  try{
    await adapter.completeAssignment(row,7,"2026-12-11");
    expect(callTool.mock.calls[0][0]).toEqual({name:"redbooth_update_subtask",arguments:{subtask_id:16,due_on:"2026-12-11"}});
  }finally{vi.unstubAllGlobals();}
});
it("does not reopen initial assignment after a confirmed repair or a later external change",()=>{
  const parent=linked({id:10,project_id:2233821,task_list_id:6673813});
  const receipt=(item:string,id:number)=>({correlation:"org:action:"+item+":2233821:6673813",updated_at:"now",
    task:{...parent,id,parentId:10,assignmentVerified:item.startsWith("assignment-")}});
  const plan="11111111-2222-4444-8888-111111111111";
  const rows=[receipt("principal",10),receipt(plan,11),receipt("pdf-"+"a".repeat(64),17),receipt("attachment-"+"a".repeat(64),17)];
  expect(readDelivery(rows)?.unverified).toHaveLength(1);
  expect(readDelivery([...rows,receipt("assignment-"+plan,11)])?.unverified).toHaveLength(0);
});

it("keeps absence of measurement distinct from a confirmed zero and dates legacy readings",()=>{
  const when="2026-12-04T17:00:00Z";
  const parent=linked({id:10,project_id:2233821,task_list_id:6673813});
  const receipt={correlation:"org:action:principal:2233821:6673813",task:parent,updated_at:when};
  expect(receiptProgress()).toMatchObject({linked:false,value:null,verifiedAt:null});
  expect(receiptProgress(receipt)).toMatchObject({linked:true,value:null,verifiedAt:null});
  expect(receiptProgress({...receipt,task:{...parent,verifiedProgress:0}})).toMatchObject({value:0,verifiedAt:when});
  expect(receiptProgress({...receipt,updated_at:"2026-12-05T17:00:00Z",
    task:{...parent,verifiedProgress:33.33,verifiedAt:when,progressUnavailable:true}})).toEqual({
    linked:true,value:33.33,verifiedAt:when,unavailable:true,
  });
});

it("preserves the cached value and its original time when access to the provider fails",async()=>{
  const when="2026-12-04T16:20:00Z";
  const task={...linked({id:10,project_id:2233821,task_list_id:6673813}),verifiedProgress:66.67};
  const parent={correlation:"org:case:principal:2233821:6673813",task,updated_at:when};
  const write=vi.fn();
  const query={eq:vi.fn().mockReturnThis(),error:null};
  write.mockReturnValue(query);
  from.mockReturnValue({update:write});
  await expect(refreshProgress({parent,ids:[11,12,13],url:task.url,progress:66.67,unverified:[]},
    async()=>{throw new Error("Sin conexión");})).rejects.toThrow("Sin conexión");
  expect(from.mock.calls).toEqual([["root2cause_redbooth_reservations"]]);
  expect(write).toHaveBeenCalledWith(expect.objectContaining({task:{...task,verifiedAt:when,progressUnavailable:true}}));
  expect(query.eq).toHaveBeenCalledWith("updated_at",when);
});
