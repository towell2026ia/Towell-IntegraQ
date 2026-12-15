import { afterEach, expect, it, vi } from "vitest";
import { fieldErrors, parseGuestLink, saveGuest, type GuestAccess, type GuestWrite } from "./form-guest";

const access:GuestAccess = {generation:crypto.randomUUID(),key:"a".repeat(64),id:crypto.randomUUID(),proof:"b".repeat(64)};
const write:GuestWrite = {op:"submit",operation:crypto.randomUUID(),ticket:"c".repeat(64),version:2,revision:null,values:{qty:1}};
const saved = {id:access.id,number:"CAP-TEST-000001",version:2,operation:write.operation};
afterEach(()=>vi.unstubAllGlobals());

it("the QR cannot name a response without its private proof",()=>{
  const base="#"+access.generation+"."+access.key;
  expect(parseGuestLink(base).id).toBeUndefined();
  expect(()=>parseGuestLink(base+"."+access.id)).toThrow();
  expect(parseGuestLink(base+"."+access.id+"."+access.proof)).toEqual(access);
});

it("a lost acknowledgement is recovered with a single read and no second write",async()=>{
  const fetch=vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal("fetch",fetch);
  await expect(saveGuest(access,write,false)).rejects.toMatchObject({code:"network"});
  expect(await saveGuest(access,write,true)).toEqual(saved);
  expect(fetch.mock.calls.map(([,options])=>JSON.parse(options.body).op)).toEqual(["submit","read"]);
  expect(fetch.mock.calls.every(([url,options])=>url==="/api/formularios/captura" && options.credentials==="omit")).toBe(true);
});

it("only resends after a confirmed missing result and verifies the operation afterwards",async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({missing:true},{status:404}))
    .mockResolvedValueOnce(Response.json({id:access.id,operation:write.operation}))
    .mockResolvedValueOnce(Response.json(saved));
  vi.stubGlobal("fetch",fetch);
  expect(await saveGuest(access,write,true)).toEqual(saved);
  expect(fetch.mock.calls.map(([,options])=>JSON.parse(options.body).op)).toEqual(["read","submit","read"]);
});

it("a revoked, changed or unconfirmed result never triggers a blind re-send",async()=>{
  const fetch=vi.fn().mockResolvedValueOnce(Response.json({error:"access"},{status:403}))
    .mockResolvedValueOnce(Response.json({...saved,operation:crypto.randomUUID()}))
    .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch",fetch);
  for (const code of ["access","registered","network"])
    await expect(saveGuest(access,write,true)).rejects.toMatchObject({code});
  expect(fetch.mock.calls.map(([,options])=>JSON.parse(options.body).op)).toEqual(["read","read","read"]);
});

it("permits incomplete drafts and reports field errors before confirmation",()=>{
  const fields=[{type:"number",label:"Cantidad",id:"qty",required:true},
    {type:"date",label:"Fecha",id:"date",required:false},
    {type:"select",label:"Estado",id:"status",required:true,options:["Bien"]}] as const;
  const schema=[fields[0],fields[1],{...fields[2],options:["Bien"]}];
  expect(Object.keys(fieldErrors(schema,{},false))).toEqual([]);
  expect(Object.keys(fieldErrors(schema,{date:"2026-02-29",status:"Otro"},true))).toEqual(["qty","date","status"]);
  expect(Object.keys(fieldErrors(schema,{qty:0,date:"2028-02-29",status:"Bien"},true))).toEqual([]);
});
