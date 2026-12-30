import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { compareSeries,parseSeriesMatrix,type SeriesReport,type SeriesState } from "./series";
import { pdfReportDate } from "./pdf";

const cells=[18,46023,"RNCP0018","Hilo","Proveedor de ejemplo",7,"Hilo roto","Acción inmediata","Cerrado"];
function matrix(rows:typeof cells[]){
  const book=XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(book,XLSX.utils.aoa_to_sheet(rows),"Listado");
  return new Uint8Array(XLSX.write(book,{type:"array",bookType:"xlsx"}));
}
const [row]=parseSeriesMatrix(matrix([cells]));
const doc={folio:row.folio,reportDate:row.reportDate,hash:"one",supplier:"Proveedor de ejemplo",supplierCode:"007",filename:"ejemplo.pdf"};
const supplier={id:"s1",name:"Proveedor de ejemplo",code:"007",active:true};
const match:SeriesReport={id:"a",folio:row.folio,legacy:null,supplier:supplier.name,supplierId:supplier.id,code:"7",status:"submitted",source:"native",submitted:true,protected:false,photos:6,pdfs:[],test:false,retired:false,date:row.reportDate,defect:row.defect};
function decision(report:Partial<SeriesReport>|null, docs=[doc]){
  const state:SeriesState={reports:report?[{...match,...report}]:[],version:"1",next:"RNCP0019",paused:false,verified:0};
  return compareSeries([row],"matrix",docs,state,[supplier])[0];
}
describe("Incremental reconciliation",()=>{
  it("checks the extract including the sequence and canonical duplicates",()=>{
    expect(row.folio).toBe("RNCP0018");
    expect(()=>parseSeriesMatrix(matrix([cells,[18,46023,"RNCP18"]]))).toThrow(/duplicado/);
    expect(()=>parseSeriesMatrix(matrix([[20,46023,"RNCP0018"]]))).toThrow(/Consecutivo/);
    expect(()=>parseSeriesMatrix(matrix([[18,"ayer","RNCP0018"]]))).toThrow(/fecha/);
  });
  it("matches the report date only, rejecting impossible and multiple dates",()=>{
    expect(pdfReportDate("Fecha de aprobación 07/07/2024 Fecha de reporte martes, 15 de septiembre de 2026")).toBe("2026-09-15");
    expect(pdfReportDate("Fecha de reporte 31/02/2026")).toBeNull();
    expect(pdfReportDate("Fecha de reporte 10/01/2026 Fecha de reporte 15/01/2026")).toBeNull();
  });
  it("never overwrites a different case, version, or supplier",()=>{
    expect(decision({}).kind).toBe("attach");
    expect(decision({pdfs:["one"]}).kind).toBe("same");
    expect(decision({pdfs:["other"]}).kind).toBe("blocked");
    expect(decision({supplierId:"s2",protected:true}).kind).toBe("blocked");
    expect(decision({supplierId:"s2",pdfs:["old"]}).kind).toBe("blocked");
    expect(decision({supplierId:"s2"},[]).kind).toBe("blocked");
    expect(decision({supplierId:"s2"}).kind).toBe("rectify");
    expect(decision({defect:"Other"}).kind).toBe("blocked");
    expect(decision(null,[{...doc,reportDate:"1990-01-01"}]).kind).toBe("blocked");
    expect(decision(null,[{...doc,supplierCode:"X"}]).kind).toBe("blocked");
    expect(decision(null,[doc,{...doc,hash:"other"}]).kind).toBe("blocked");
  });
  it("requires separate authorization for an unissued draft or a retired test",()=>{
    const draft={status:"draft",submitted:false,folio:null,legacy:row.folio,supplierId:"s2"};
    expect(decision(draft).kind).toBe("draft");
    expect(decision({...draft,protected:true}).kind).toBe("blocked");
    expect(decision({...draft,pdfs:["old"]}).kind).toBe("blocked");
    expect(decision({retired:true}).kind).toBe("blocked");
    expect(decision({retired:true,test:true}).kind).toBe("test");
    expect(decision({retired:true,test:true,protected:true}).kind).toBe("blocked");
    expect(decision(null).kind).toBe("insert");
  });
});
