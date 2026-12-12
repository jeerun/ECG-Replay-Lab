import {createRacePressure} from "./race-pressure-view.js";

const svgNS = "http://www.w3.org/2000/svg";
const ms = ns => Number((ns/1e6).toFixed(6)) + " ms";

function svg(tag, attributes) {
  const node = document.createElementNS(svgNS,tag);
  for (const [name,value] of Object.entries(attributes)) node.setAttribute(name,String(value));
  return node;
}

export function createExposureStrip(host, openAt, getStudies, onLineageChange) {
  host.classList.add("rr-exposure");
  host.innerHTML = `<header><h3>Valve disagreement over the beat</h3><span class="rr-duration-key">Time on display</span></header>
    <div class="rr-exposure-rows"></div><p class="rr-interval-links"></p>`;
  const rowsHost = host.querySelector(".rr-exposure-rows");
  const links = host.querySelector(".rr-interval-links");
  const pressureHost=document.createElement("div");host.append(pressureHost);
  const pressure=createRacePressure(pressureHost,getStudies,openAt,onLineageChange);
  return {openLineage:pressure.openLineage, setProof:pressure.setProof, link:pressure.link, update(report,clock) {
    pressure.update(report,clock);
    host.hidden = !report?.exposure;
    if (host.hidden) return;
    const end = report.beatEndNs;
    rowsHost.replaceChildren();
    links.replaceChildren();
    const intervalButtons = [];
    for (const load of [75,145]) {
      const {intervals,durationNs} = report.exposure[load];
      const row = document.createElement("div");
      row.className = "rr-exposure-row";
      const label = document.createElement("span"), total = document.createElement("output");
      label.textContent = load + "% resistance";
      total.textContent = ms(durationNs);
      total.dataset.load = load;
      const rail = svg("svg",{viewBox:"0 0 1000 16", preserveAspectRatio:"none",role:"img",
        "aria-label":load+"% resistance, differing valve states for "+ms(durationNs)+" in the "+ms(end)+" beat"});
      rail.append(svg("rect",{x:0,y:4,width:1000,height:8,fill:"#34484e"}));
      for (let i=1;i<4;i++) rail.append(svg("line",{x1:i*250,x2:i*250,y1:2,y2:14,stroke:"#65787d","stroke-width":1}));
      for (const interval of intervals) {
        const x = interval.startNs/end*1000, span = (interval.endNs-interval.startNs)/end*1000;
        rail.append(svg("rect",{x,y:3,width:Math.max(1,span),height:10,fill:"#f0b979"}));
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = load + "% · " + ms(interval.startNs) + " – " + ms(interval.endNs);
        button.setAttribute("aria-label","Inspect "+load+"% resistance interval from "+ms(interval.startNs)+" to "+ms(interval.endNs));
        button.addEventListener("click",()=>openAt(interval.startNs,load));
        intervalButtons.push(button);
      }
      row.append(label,rail,total);
      rowsHost.append(row);
    }
    const axis = document.createElement("div");
    axis.className = "rr-exposure-axis";
    const start = document.createElement("span"), endLabel = document.createElement("span");
    start.textContent = "0 ms"; endLabel.textContent = ms(end);
    axis.append(start,endLabel);rowsHost.append(axis);
    if (intervalButtons.length) {
      links.append("Inspect interval",...intervalButtons);
    } else {
      links.textContent = "No interval with opposing valve states while both displays hold a frame.";
    }
  }};
}
