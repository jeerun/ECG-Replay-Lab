import {validateBreakpointRule} from "./studio-breakpoint-data.js";

function validateCursor(stepPct,beat,timeMs){
  if(![75,145].includes(stepPct) || !Number.isInteger(beat) || beat<1 || beat>13 ||
     !Number.isInteger(timeMs) || timeMs<0 || timeMs>840 || timeMs%4!==0)
    throw Error("The load comparison link needs a measured load and an exact native sample.");
}
export function casePanel(search){
  const values=new URLSearchParams(search).getAll("reviewPanel");
  return values.length===1 && values[0]==="delta" ? "delta" : null;
}
export function bindCaseReturn(anchor,search){
  const p=new URLSearchParams(search),id=p.get("caseId");
  if(p.getAll("returnTo").length!==1 || p.get("returnTo")!=="case" ||
     p.getAll("caseId").length!==1 || !/^[0-9a-f]{8}$/.test(id))return null;
  const delta=casePanel(search)==="delta";
  anchor.href="/regression-case?from=review&caseId="+id+(delta?"#case-delta":"");
  anchor.textContent=delta?"← Rule changes":"← Case review";
  return id;
}
function parameters(stepPct,beat,timeMs,rule,caseId,panel){
  validateCursor(stepPct,beat,timeMs);
  const {direction,thresholdMmhg,holdMs}=validateBreakpointRule(rule);
  const p=new URLSearchParams({load:stepPct,beat,ms:timeMs,direction,threshold:thresholdMmhg,hold:holdMs});
  if(caseId){
    p.set("returnTo","case");p.set("caseId",caseId);
    if(panel==="delta")p.set("reviewPanel","delta");
  }
  return p;
}
export function loadSampleUrl(stepPct,beat,timeMs,rule,caseId,panel){
  return "/studio?"+parameters(stepPct,beat,timeMs,rule,caseId,panel)+"#compare";
}
export function loadMapUrl(stepPct,beat,timeMs,rule,caseId,panel){
  return "/load-map?"+parameters(stepPct,beat,timeMs,rule,caseId,panel);
}
export function readLoadLink(search){
  const p=new URLSearchParams(search);
  if(!p.has("load"))return null;
  for(const key of ["load","beat","ms","direction","threshold","hold"]){
    if(p.getAll(key).length!==1 || !p.get(key).trim())throw Error("Incomplete or ambiguous load comparison link.");
  }
  const stepPct=Number(p.get("load")),beat=Number(p.get("beat")),timeMs=Number(p.get("ms"));
  validateCursor(stepPct,beat,timeMs);
  const rule=validateBreakpointRule({direction:p.get("direction"),thresholdMmhg:Number(p.get("threshold")),holdMs:Number(p.get("hold"))});
  return {stepPct,beat,timeMs,rule};
}
