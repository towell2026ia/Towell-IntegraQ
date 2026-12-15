import {describe,it,expect} from "vitest";
import {applyChanges,mergeFields,dependencyWarnings,checkedFields} from "./form-structure-changes";
import {interpretExcelGrid,normalizeFormImportDraft} from "./form-import-data";
import {buildFormDashboard,createImportedAppForm, type AppFormField} from "./form-data";

const fields:AppFormField[]=[
  {id:"cantidad",type:"number",required:true,label:"Cantidad"},
  {id:"obs",type:"textarea",label:"Observaciones",required:true},
  {id:"lote",type:"text",label:"Lote",required:false},
];
const evidence="Agrega Cantidad rechazada como número obligatorio. Cambia Observaciones a Comentarios y déjalo opcional. No modifiques lo demás.";
const base={action:"rename",target:"obs",required:false,options:[],value:"Comentarios",position:0,evidence};
const ops=[{...base,action:"add",target:"number",required:true,value:"Cantidad rechazada"},base,{...base,action:"required",value:""}];

describe("PRUEBA-FOR-03",()=>{
  it("retains sections, explicit choices, order and the full field budget without sample values",()=>{
    const rows=[["Grupo","Campo","Tipo","Opciones","Obligatorio","Ejemplo"],
      ...Array.from({length:200},(_,i)=>["Grupo "+i,"Color","Lista","Azul | Verde",i===199?"Sí":"","Naranja"])];
    const draft=interpretExcelGrid({sourceName:"PRUEBA-FOR-03.xlsx",sheetName:"Formato",grid:rows});
    expect(draft.fields).toHaveLength(200);
    expect(new Set(draft.fields.map(f=>f.id)).size).toBe(200);
    expect(draft.fields[0]).toMatchObject({label:"Grupo 0 · Color",options:["Azul","Verde"],required:false});
    expect(draft.fields[199]).toMatchObject({label:"Grupo 199 · Color",required:true});
    expect(JSON.stringify(draft)).not.toContain("Naranja");
    expect(()=>interpretExcelGrid({sourceName:"x",sheetName:"y",grid:[...rows,rows[1]]})).toThrow(/201 campos/);
  });
  it("keeps incomplete lists editable without guessing an answer, code or required flag",()=>{
    const draft=normalizeFormImportDraft({fields:[{type:"select",label:"Resultado",unit:"",options:[],required:false}],
      warnings:["Etiqueta ilegible en fila 2"]},"a.png","image");
    expect(draft?.fields[0]).toMatchObject({type:"text",required:false});
    expect(draft?.registrationNumber).toEqual("");
    expect(draft?.warnings).toHaveLength(2);
  });
  it("applies just the requested patch, preserves IDs and merges manual changes forward and backward",()=>{
    const next=applyChanges(fields,ops,evidence,true).fields;
    expect(next[0]).toBe(fields[0]);expect(next[2]).toBe(fields[2]);
    expect(next[1]).toMatchObject({id:"obs",label:"Comentarios",required:false});
    expect(next[3]).toMatchObject({label:"Cantidad rechazada",required:true,type:"number"});
    const current=fields.map(f=>f.id==="obs"?{...f,label:"Manual"}:f);
    const result=mergeFields(fields,next,current);
    expect(result.skipped).toBe(true);
    expect(result.fields[1].label).toBe("Manual");
    const pending=result.fields.map(f=>f.id==="lote"?{...f,label:"Lote manual"}:f);
    const undo=mergeFields(result.fields,current,pending);
    expect(undo.fields.map(f=>f.label)).toEqual(["Cantidad","Manual","Lote manual"]);
    expect(undo.fields[1].required).toBe(true);
  });
  it("validates reordering and rejects unrelated or privileged mutations",()=>{
    const instruction="Mueve Lote al primer lugar";
    const op={...base,action:"move",target:"lote",position:1,evidence:instruction};
    expect(applyChanges(fields,[op],instruction,true).fields.map(f=>f.id)).toEqual(["lote","cantidad","obs"]);
    expect(()=>applyChanges(fields,[{...base,target:"lote"}],evidence,true)).toThrow();
    expect(()=>applyChanges(fields,[{...base,action:"sql"}],evidence,true)).toThrow();
    expect(()=>applyChanges(fields,[{...base,action:"remove",evidence:"Retira Observaciones"}],"Retira Observaciones",false)).toThrow();
    expect(()=>checkedFields([...fields,...fields])).toThrow();
  });
  it("keeps the previous calculation when data changes type",()=>{
    const form=createImportedAppForm({id:"a",name:"Prueba",registrationNumber:"PRUEBA-FOR-03",processId:"P-01",fields,createdAt:"2026-01-01"});
    const updated:AppFormField[]=[{...fields[0],type:"text"}];
    expect(dependencyWarnings(form,updated).length).toBeGreaterThan(0);
    const record={id:"1",fields,values:{cantidad:8},createdAt:"2026-10-05",status:"Registrado"};
    const snap=buildFormDashboard({...form,dashboard:{...form.dashboard,calculationFields:fields},fields:updated,records:[record,{...record,id:"2",fields:updated,values:{cantidad:"15"}}]});
    expect(snap.metricAverage).toBe(8);
    expect(snap.metricLabel).toBe("Cantidad");
  });
});
