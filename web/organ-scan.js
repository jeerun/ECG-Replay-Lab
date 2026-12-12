import {channels,example,scanCSV,scanFrames} from "./organ-data.js";
import {element} from "./organ-panel.js";

const $=id=>document.getElementById(id);
const count=n=>n.toLocaleString("en-US");

export function frameScanner(download,apply){
  const dialog=$("scanner");
  let report,selection,rows;
  function choose(run,index){
    selection={run,index};
    const spec=channels[run.channel],item=run.pairs[index];
    const {expected,shown,sameDisplay}=item;
    const one=expected.value.toFixed(1),two=shown.value.toFixed(1);
    const comparison=sameDisplay?"Both show "+one+" "+spec.units:one+" vs "+two+" "+spec.units;
    const detail="Requested "+expected.time_ms+" ms · Displayed "+shown.time_ms+" ms · PID "+run.pid;
    $("scan-choice").textContent=run.label+" · "+comparison;
    $("scan-row").textContent=detail;
    for(const row of rows){
      const active=run===row.run;
      row.root.classList.toggle("selected",active);
      if(!active)continue;
      row.scrub.value=index;
      row.scrub.setAttribute("aria-valuetext",detail+" · "+comparison);
      row.cursor.style.left=(index+.5)/run.pairs.length*100+"%";
    }
  }
  function strip(run){
    const root=element("div",""),area=element("div",""),cursor=element("i","");
    const scrub=document.createElement("input");
    root.className="scan-row";area.className="strip";
    const name=element("button",run.label);
    name.type="button";
    const total=run.pairs.length,first=run.pairs.findIndex(p=>p.sameDisplay);
    name.onclick=()=>choose(run,Math.max(first,0));
    name.title="Inspect the first identical readout in this row";
    const ns="http://www.w3.org/2000/svg",svg=document.createElementNS(ns,"svg");
    svg.setAttribute("viewBox","0 0 "+total+" 20");
    svg.setAttribute("preserveAspectRatio","none");svg.setAttribute("aria-hidden","true");
    for(const same of [false,true]){
      const path=document.createElementNS(ns,"path");
      path.setAttribute("d",run.pairs.map((p,i)=>p.sameDisplay===same?"M"+(i+.5)+" "+(same?0:6)+"V20":"").join(""));
      path.setAttribute("stroke",same?"#ffad77":"#427180");path.setAttribute("stroke-width",".82");
      svg.append(path);
    }
    scrub.type="range";scrub.className="scrub";scrub.min=0;scrub.max=total-1;
    scrub.value=Math.max(first,0);
    scrub.setAttribute("aria-label","Inspect "+run.label+" · "+run.missed+" identical readouts of "+total);
    const select=()=>choose(run,Number(scrub.value));
    scrub.oninput=select;scrub.onfocus=select;scrub.onclick=select;
    const tally=element("span",run.missed+" / "+total);
    area.append(svg,cursor,scrub);root.append(name,area,tally);
    $("scan-strips").append(root);
    return {root,run,scrub,cursor};
  }
  function skip(sign){
    const {run,index}=selection;
    const n=run.pairs.length;
    for(let k=1;k<=n;k++){
      const i=(index+k*sign+n)%n;
      if(run.pairs[i].sameDisplay){choose(run,i);return;}
    }
  }
  $("prior-same").onclick=()=>skip(-1);
  $("next-same").onclick=()=>skip(1);
  $("close-scan").onclick=()=>dialog.close();
  $("inspect-frame").onclick=()=>{
    const {run,index}=selection,spec=channels[run.channel];
    dialog.close();
    apply({...run.options,[spec.clock]:run.pairs[index].expected.time_ms},run.channel);
  };
  $("scan-csv").onclick=()=>download(scanCSV(report),"qnx-stale-frame-scan.csv","text/csv");
  return (data,position,channel)=>{
    report=scanFrames(data);
    const {missed,runs,detected,clean,passed,twoDecimals}=report,n=count(report.count);
    $("scan-count").textContent=count(missed)+" / "+n;
    $("scan-note").textContent="If each worker readout fell one sample behind, checking the rounded value would miss "+
      (100*missed/report.count).toFixed(1)+"% of these cases. Even two decimals would miss "+twoDecimals+".";
    $("scan-result").textContent=(passed?"PASS":"FAIL")+" · Sample identity caught "+count(detected)+" of "+n+" stale frames";
    $("scan-result").classList.toggle("alert",!passed);
    $("scan-controls").textContent=count(clean)+" of "+n+" clean controls passed. Five recorded QNX workers.";
    $("scan-strips").replaceChildren();rows=runs.map(strip);
    const run=runs.find(r=>r.channel===channel && Object.entries(r.options).every(([k,v])=>v===position[k]));
    const spec=channels[channel];
    const target=position.fault===channel?position:example(data,position,channel);
    choose(run,target[spec.clock]/spec.step-1);
    dialog.showModal();dialog.scrollTop=0;
  };
}
