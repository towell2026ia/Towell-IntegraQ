import ExcelJS from "exceljs";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/auth-session", () => ({
  getAuthenticatedSession: async () => ({ userId: "USR-1", authUserId: "auth-1", name: "Admin", shortName: "Admin", initials: "A", position: "Administrador", department: "Calidad", company: "Towell", userType: "Administrador", assignedProcessIds: [] }),
}));
vi.mock("@/ai/core/legacy-adapter", () => ({
  authorizeLegacyAiRequest: () => ({ allowed: true, reason: "Autorizado.", grantedPermissions: [] }),
  logLegacyAiRequest: async () => undefined,
}));

vi.mock("@/lib/supabase/server",()=>({createClient:async()=>({rpc:async()=>({data:{forms:[],designProcesses:["P-01"]}})})}));
vi.mock("@/lib/supabase/admin",()=>({createAdminClient:()=>({})}));
vi.mock("server-only",()=>({}));

import { POST } from "./route";

describe("form import API", () => {
  it("reads a real XLSX workbook and returns an editable draft", async () => {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Registro");
    sheet.addRow(["Towell", "F-PR-18"]);
    sheet.addRow(["Registro de liberación de producto"]);
    sheet.addRow([]);
    sheet.addRow(["Fecha", "Lote", "Cantidad", "Resultado", "Observaciones"]);
    sheet.addRow(["2026-08-17", "L-100", 20, "Conforme", "Liberado"]);
    const binary = await workbook.xlsx.writeBuffer();
    const file = new File(
      [Uint8Array.from(binary as unknown as Uint8Array)],
      "F-PR-18.xlsx",
      { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" },
    );
    const formData = new FormData();
    formData.set("processId","P-01");
    formData.set("file", file);

    const response = await POST(
      new Request("http://localhost/api/ai/form-import", {
        method: "POST",
        body: formData,
      }),
    );
    const payload = (await response.json()) as {
      draft: { registrationNumber: string; fields: Array<{ label: string }> };
    };

    expect(response.status).toBe(200);
    expect(payload.draft.registrationNumber).toBe("F-PR-18");
    expect(payload.draft.fields.map((field) => field.label)).toContain("Resultado");
  });

  it("does not fabricate a photo interpretation when visual AI is unavailable", async () => {
    vi.stubEnv("INTEGRAQ_FORM_IMPORT_AI_ENDPOINT", "");
    vi.stubEnv("OPENAI_API_KEY", "");
    const formData = new FormData();
    formData.set("processId","P-01");
    formData.set(
      "file",
      new File([new Uint8Array([137, 80, 78, 71])], "formulario.png", {
        type: "image/png",
      }),
    );

    const response = await POST(
      new Request("http://localhost/api/ai/form-import", {
        method: "POST",
        body: formData,
      }),
    );
    const payload = (await response.json()) as { error: string };

    expect(response.status).toBe(502);
    expect(payload.error).toContain("requiere configurar");
    vi.unstubAllEnvs();
  });
});
describe("scoped form designer",()=>{
  const send=(input:Record<string,string>,file?:File)=>{
    const body=new FormData();
    for(const [k,v] of Object.entries(input)) body.set(k,v);
    if(file)body.set("file",file);
    return POST(new Request("http://localhost/api/ai/form-import",{method:"POST",body}));
  };
  it("reads the selected sheet beyond column 18, resolves Excel lists and warns of unsupported features",async()=>{
    const book=new ExcelJS.Workbook();
    book.addWorksheet("Ejemplos").addRow(["Ignorar","Otra"]);
    const sheet=book.addWorksheet("Formato");
    sheet.addRow(["PRUEBA-FOR-03"]);
    sheet.addRow(["Resultado",...Array.from({length:24},(_,i)=>"Campo "+i),"Firma"]);
    sheet.getCell("A3").dataValidation={type:"list",formulae:['"Alta,Baja"']};
    sheet.getCell("B3").value={formula:"1+1",result:2};
    const file=new File([Uint8Array.from(await book.xlsx.writeBuffer() as unknown as Uint8Array)],"PRUEBA-FOR-03.xlsm");
    const response=await send({processId:"P-01",sheet:"Formato"},file);
    const {draft}=await response.json();
    expect(response.status).toBe(200);expect(draft.fields.length).toBe(25);
    expect(draft.fields[0].options).toEqual(["Alta","Baja"]);
    expect(draft.fields[24].label).toBe("Campo 23");
    expect(draft.warnings.join(" ")).toMatch(/Fórmula en B3/);
    expect(draft.warnings.join(" ")).toMatch(/Firma/);
    expect((await send({processId:"P-01"},file)).ok).toBe(false);
  });
  it("rejects a foreign process, inaccessible resource and publication on a new proposal",async()=>{
    expect((await send({mode:"create",processId:"P-99",instruction:"Prueba"})).status).toBe(403);
    expect((await send({mode:"modify",fid:crypto.randomUUID(),processId:"P-01"})).status).toBe(403);
    expect((await send({mode:"check",status:"Activo",processId:"P-01"})).status).toBe(403);
  });
  it("accepts a description without model-assigned code, authorizations or records",async()=>{
    vi.stubEnv("OPENAI_API_KEY","test");
    const output={registrationNumber:"F-FAKE",status:"Activo",records:[{}],fields:[{label:"Lote",type:"text",required:true,section:"",unit:"",options:[]}],warnings:[]};
    const mock=vi.fn(async()=>Response.json({output:[{content:[{type:"output_text",text:JSON.stringify(output)}]}]}));
    vi.stubGlobal("fetch",mock);
    try {
      const result=await send({mode:"create",processId:"P-01",instruction:"Lote obligatorio"});
      const {draft}=await result.json();
      expect(draft.registrationNumber).toBe("");expect(draft.records).toBeUndefined();expect(draft.status).toBeUndefined();
      expect(draft.fields[0].label).toBe("Lote");
      expect(mock).toHaveBeenCalledTimes(1);
    } finally {vi.unstubAllEnvs();vi.unstubAllGlobals();}
  });
});
