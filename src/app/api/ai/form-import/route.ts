import ExcelJS from "exceljs";
import sharp from "sharp";
import { authorizeLegacyAiRequest, logLegacyAiRequest } from "@/ai/core/legacy-adapter";
import { checkWorkbook, fileLimit, interpretExcelGrid } from "@/lib/form-import-data";
import { checkedFields } from "@/lib/form-structure-changes";
import { propose } from "@/lib/form-structure-model";
import type { StudioList } from "@/lib/forms-studio";
import { readUploadRequest, scopedUploadId, signScopedUpload, verifyScopedUpload } from "@/lib/scoped-direct-upload-server";
import { isAdministrator } from "@/lib/session-data";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAuthenticatedSession } from "@/lib/supabase/auth-session";
import { createClient } from "@/lib/supabase/server";

const reject=(error:string,status=400)=>Response.json({error},{status});
const elapsed=(start:number)=>Math.round(performance.now()-start);

export async function POST(request: Request) {
  const session=await getAuthenticatedSession();
  if(!session) return reject("Inicia sesión para diseñar formularios.",401);
  if(Number(request.headers.get("content-length"))>4.2*1024*1024) return reject("Usa la transferencia privada para archivos mayores de 4 MB.",413);
  const reading=performance.now();
  const input=await readUploadRequest(request).catch(()=>null);
  const multipart=elapsed(reading);
  if(!input) return reject("Solicitud de formulario inválida.");
  const {form,file,direct}=input;
  const processId=String(form.get("processId")??"");
  const fid=String(form.get("fid")??"");
  const mode=String(form.get("mode")??"import");
  const administrator=isAdministrator(session);
  if(!processId || !["modify","import","create","check"].includes(mode) ||
    (fid && !/^[a-f0-9-]{36}$/i.test(fid)) || (direct && mode!=="import")) return reject("Indica una operación y un proceso válidos.");
  const access=authorizeLegacyAiRequest(session,"forms","ai.generate_draft",processId);
  if(!access.allowed || (mode==="import" && !administrator)) return reject("No tienes permiso para esta operación de IA.",403);
  // Use a single-form read under the user's session. A new structure needs only the allowed process list.
  const client=await createClient();
  const {data,error}=await client.rpc("iq_forms_read",{fid:fid||crypto.randomUUID()});
  if(error || !data) return reject("No se pudieron comprobar los permisos de diseño.",503);
  const studio=data as StudioList;
  const saved=studio.forms.find(f=>f.id===fid);
  if(!studio.designProcesses.includes(processId) || (fid && (!saved?.access?.design || saved.processId!==processId ||
    saved.templateId==="FORM-CA-25" || ["F-CA-25","F-CA-37"].includes(saved.registrationNumber)))) return reject("No tienes permiso para diseñar este formulario.",403);
  if(mode==="check") {
    if(form.get("status")==="Activo" && !saved?.access?.approve) return reject("No puedes publicar esta estructura.",403);
    return Response.json({allowed:true});
  }
  const instruction=String(form.get("instruction")??"").trim();
  const fields=String(form.get("fields")??"");
  if(mode!=="import" && (!instruction || instruction.length>4000 || fields.length>128*1024))
    return reject("Usa una instrucción de hasta 4000 caracteres y una estructura de hasta 128 mil caracteres.");
  const started=performance.now();
  const timing={transfer:0,extraction:0,ai:0};
  let temporary="";
  try {
    let binary:Uint8Array|undefined;
    let excel=false;
    if(mode==="import"){
      if(!file || !file.size || file.size>fileLimit) return reject("Selecciona un archivo de hasta 15 MB.",413);
      excel=/\.xls[xm]$/i.test(file.name);
      if(!excel && (!/\.(png|webp|jpe?g)$/i.test(file.name) || !["image/jpeg","image/png","image/webp"].includes(file.type))) return reject("Usa XLSX, XLSM, JPG, PNG o WEBP.",415);
      if(direct){
        const id=scopedUploadId(session.organizationId??"",session.authUserId??session.userId,processId,direct.id,direct.sha256,String(file.size));
        const path="forms/import/"+id;
        if(direct.step==="prepare") return await signScopedUpload(path);
        binary=await verifyScopedUpload(path,file.size,direct.sha256);
        temporary=path;
      } else if(file instanceof File) binary=new Uint8Array(await file.arrayBuffer());
      else return reject("El archivo no está disponible.");
      timing.transfer=elapsed(started)+multipart;
    }
    const extract=performance.now();
    const audit=logLegacyAiRequest({user:session,module:"forms",capability:"legacy.form_import",input:{mode,size:file?.size},context:{processId},
      recordType:"form_definition",recordId:fid||undefined,requiresApproval:true});
    if(excel && file && binary){
      const draft=await fromExcel(binary,file.name,String(form.get("sheet")??""));
      timing.extraction=elapsed(extract);
      await audit;
      return Response.json({draft,timing});
    }
    let image:File|undefined;
    if(mode==="import" && binary && file) {
      if(!process.env.OPENAI_API_KEY && !process.env.INTEGRAQ_FORM_IMPORT_AI_ENDPOINT)
        return reject("La lectura de imágenes requiere configurar el proveedor de IA.",502);
      const reader=sharp(binary,{limitInputPixels:40000000});
      const meta=await reader.metadata().catch(()=>null);
      if(!meta || !["jpeg","png","webp"].includes(meta.format) || (meta.pages??1)>1) return reject("Usa una imagen legible de hasta 40 megapíxeles, sin animación.");
      const pixels=await reader.rotate().resize(3000,3000,{fit:"inside",withoutEnlargement:true}).png().toBuffer();
      image=new File([Uint8Array.from(pixels)],"formato.png",{type:"image/png"});
    }
    const context=mode==="modify"?checkedFields(JSON.parse(fields)):[];
    timing.extraction=elapsed(extract);
    const ai=performance.now();
    const result=await propose({mode:mode==="import"?"image":mode==="create"?"create":"modify",instruction,fields:context,image,administrator,signal:request.signal});
    timing.ai=elapsed(ai);
    await audit;
    return Response.json({...result,timing});
  } catch(error) {
    if(error instanceof DOMException || request.signal.aborted) return reject("No se completó la consulta. Los cambios locales se conservan.",504);
    return reject(error instanceof Error && !(error instanceof SyntaxError) ? error.message:"No se pudo interpretar la estructura.",502);
  } finally {
    if(temporary) {
      const {error}=await createAdminClient().storage.from("integraq-private").remove([temporary]);
      if(error) console.warn("No se pudo retirar un archivo temporal de importación de Formularios.");
    }
  }
}

async function fromExcel(bytes:Uint8Array,sourceName:string,selection:string) {
  const workbook=new ExcelJS.Workbook();
  const data=Uint8Array.from(bytes).buffer;
  checkWorkbook(data);
  await workbook.xlsx.load(data,{ignoreNodes:["drawing","picture","extLst"]});
  const sheet=selection?workbook.worksheets.find(s=>s.name===selection):workbook.worksheets.length===1?workbook.worksheets[0]:undefined;
  if(!sheet) throw new Error("Selecciona una hoja del libro.");
  const grid:string[][]=[], warnings:string[]=[], lists:Record<string,string[]>={};
  let count=0;
  const seen=new Set<string>();
  sheet.eachRow((row,r)=>{
    const cells:string[]=[];
    row.eachCell((cell,c)=>{
      if(cell.isMerged && cell.master.address!==cell.address) return;
      if(++count>50000 || c>1024 || r>50000) throw new Error("La hoja supera 50 000 celdas con contenido o el rango de 50 000 filas por 1024 columnas.");
      if(cell.type===ExcelJS.ValueType.Formula){
        warnings.push("Fórmula en "+cell.address+" no admitida. Revisa el cálculo manualmente.");
        return;
      }
      cells[c-1]=cell.text.trim();
      if(!cells[c-1]) return;
      const adjacent=[[r+1,c],[r,c+1],[r,c]];
      for(const [a,b] of adjacent) {
        const key=a+":"+b;
        if(seen.has(key)) continue;
        seen.add(key);
        const target=sheet.getCell(a,b), validation=target.dataValidation;
        if(validation?.type!=="list") continue;
        const expr=String(validation.formulae?.[0]??"").replace(/^=/,"");
        let options:string[]=[];
        if(/^".*"$/.test(expr)) options=expr.slice(1,-1).split(/[,;]/);
        else {
          const range=expr.replaceAll("$","").match(/^(?:(?:'([^']+)'|([^!]+))!)?([A-Z]{1,3})(\d+):([A-Z]{1,3})(\d+)$/);
          if(range){
            const tab=range[1]||range[2], from=tab?workbook.getWorksheet(tab):sheet;
            if(from && range[3]===range[5] && Number(range[6])-Number(range[4])<1000){
              for(let n=Number(range[4]);n<=Number(range[6]);n++){
                const option=from.getCell(range[3]+n);
                if(option.type!==ExcelJS.ValueType.Formula) options.push(option.text);
              }
            }
          }
        }
        options=options.map(v=>v.trim()).filter(Boolean);
        if(!options.length) warnings.push("No se identificaron las opciones de lista en "+target.address+". Revisa su origen.");
        lists[(a-1)+":"+(b-1)]=options;
      }
    });
    if(cells.length) grid[r-1]=cells;
  });
  if(grid.length*sheet.columnCount>2000000) throw new Error("Selecciona un rango de hasta dos millones de posiciones.");
  return interpretExcelGrid({sourceName,sheetName:sheet.name,grid:Array.from(grid,row=>row??[]),lists,warnings});
}
