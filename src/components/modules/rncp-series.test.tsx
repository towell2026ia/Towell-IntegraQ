// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RncpSeries } from "./rncp-series";
import { rncpRequest } from "@/lib/rncp/client";

vi.mock("@/lib/rncp/client",()=>({rncpRequest:vi.fn()}));

it("reviews nine fictitious reports and requires a separate decision for a conflicting issued report",async()=>{
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT",true);
  const div=document.createElement("div");
  document.body.append(div);
  const root=createRoot(div), changed=vi.fn().mockResolvedValue(undefined);
  const rows=["draft","draft","rectify","test","insert","insert","insert","insert","insert"].map((kind,i)=>({
    kind,folio:"RNCP00"+(51+i),sequence:51+i,supplierName:"Synthetic supplier",system:"Fixture",issue:kind,
    pdf:{reportDate:"2025-01-01",filename:"fixture.pdf",supplier:"Synthetic supplier"}
  }));
  const state={paused:false,next:"RNCP0055",verified:0,version:"first"};
  const api=vi.mocked(rncpRequest);
  api.mockResolvedValueOnce(state)
    .mockResolvedValueOnce({...state,rows,duplicates:0,errors:[],fingerprint:"first-sheet"})
    .mockResolvedValueOnce({...state,next:"RNCP0060",id:"receipt",total:9});
  const button=(label:string)=>[...div.querySelectorAll("button")].find(b=>b.textContent?.includes(label))!;
  const click=(el:HTMLElement)=>act(async()=>el.click());
  const type=(input:HTMLInputElement,value:string)=>act(async()=>{
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")!.set!.call(input,value);
    input.dispatchEvent(new Event("input",{bubbles:true}));
  });
  try {
    await act(async()=>{root.render(<RncpSeries onChanged={changed}/>);});
    await type(div.querySelector("input[placeholder]")!,"Approved synthetic case replacement");
    const file=div.querySelector<HTMLInputElement>('input[accept=".xlsx"]')!;
    Object.defineProperty(file,"files",{value:[new File(["fixture"],"fixture.xlsx")]});
    await act(async()=>{file.dispatchEvent(new Event("change",{bubbles:true}));});
    await click(button("Revisar sin aplicar"));
    const boxes=[...div.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
    expect(boxes).toHaveLength(10);
    expect(boxes.every(b=>!b.checked)).toBe(true);
    await click(boxes[8]);
    expect(div.textContent).toContain("falta respaldar RNCP0055");
    for(const b of boxes.slice(0,8))await click(b);
    expect(boxes[9].disabled).toBe(true);
    const input=div.querySelector<HTMLInputElement>('input[autocomplete="off"]')!;
    await type(input,"RNCP0052");
    expect(boxes[9].disabled).toBe(true);
    await type(input,"RNCP0053");
    expect(boxes[9].disabled).toBe(false);
    await click(boxes[9]);
    await click(button("Aplicar y verificar"));
    const request=api.mock.calls[2][1]!.body as FormData;
    expect(request.get("next")).toBe("RNCP0060");
    expect(request.get("ruling:RNCP0053")).toBe("RNCP0053");
    expect(request.getAll("release")).toEqual(rows.slice(0,4).map(r=>r.folio));
    expect(request.getAll("selected")).toHaveLength(9);
    expect(div.textContent).toContain("9 expedientes verificados. Próximo RNCP0060");
    expect(changed).toHaveBeenCalledOnce();
  } finally {
    await act(async()=>root.unmount());
    div.remove();
    vi.unstubAllGlobals();
  }
});
