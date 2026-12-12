import {scanBeats,beatScanJUnit} from "./beat-scan-data.js";

const arms = [75,145];
const phases = [{name:"Baseline",end:3}, {name:"Afterload step",end:8}, {name:"Recovery",end:13}];
const svgNS = "http://www.w3.org/2000/svg";
const ms = ns => String(Number((ns / 1e6).toFixed(6)));
const duration = ns => ns > 0 && ns < 10000 ? "<0.01" : String(Number((ns / 1e6).toFixed(2)));

function element(tag,text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function svgElement(tag,attrs,text) {
  const node = document.createElementNS(svgNS,tag);
  for (const [key,value] of Object.entries(attrs)) node.setAttribute(key,String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

function readInteger(value, fallback) {
  return /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : fallback;
}

function valveTrace(frames, samples, stepMs, load) {
  const points = [];
  let last;
  for (const frame of frames) {
    const open = samples[frame.sourceMs/stepMs]["open"+load];
    if (open !== last) points.push({ns:frame.finishNs,open});
    last = open;
  }
  return points;
}

// Preserve the opening and closing edge of every held state, including steps
// that share the same SVG pixel. The numeric interval readout keeps ns precision.
function drawValves(svg, data, report, clock, cell, cursorNs, interval, zoom) {
  const width = Math.max(240,svg.clientWidth), height = 154;
  const left = width<530 ? 55 : 80, right = width-14;
  const padding = Math.max(12e6, Math.min(65e6, (interval?.endNs - interval?.startNs || 0)*2));
  const lo = zoom && interval ? Math.max(0,interval.startNs-padding) : 0;
  const hi = zoom && interval ? Math.min(data.beatEndNs,interval.endNs+padding) : data.beatEndNs;
  const x = t => left+(t-lo)*(right-left)/(hi-lo);
  const children = [];
  const add = (tag,attrs,text) => children.push(svgElement(tag,attrs,text));
  svg.setAttribute("viewBox", "0 0 "+width+" "+height);
  svg.setAttribute("aria-label","Displayed valve states on beat "+cell.beat+" for the "+cell.load+"% arm, from "+ms(lo)+" to "+ms(hi)+" milliseconds.");
  for (const event of cell.intervals) {
    const start=Math.max(lo,event.startNs), end=Math.min(hi,event.endNs);
    if (end>start) add("rect",{x:x(start),y:10,width:Math.max(1,x(end)-x(start)),height:106,class:"bs-event"});
  }
  const nTicks = width<500 ? 2 : 4;
  for (let i=0;i<=nTicks;i++) {
    const t=lo+(hi-lo)*i/nTicks, xx=x(t);
    add("line",{x1:xx,x2:xx,y1:10,y2:124,class:"bs-tick"});
    add("text",{x:xx,y:143,"text-anchor":i===0?"start":i===nTicks?"end":"middle",class:"bs-axis"},
      String(Number((t/1e6).toFixed(2)))+" ms");
  }
  const samples = clock.beats[cell.beat-1].samples;
  for (const [i,[label,frames]] of [["Original",report.baseline.frames],["Retimed",report.candidate.frames]].entries()) {
    const top=19+i*54, floor=top+30, y=open=>open?top:floor;
    add("line",{x1:left,x2:right,y1:floor,y2:floor,class:"bs-baseline"});
    add("text",{x:2,y:top+17,class:"bs-lane-label"},label);
    const changes=valveTrace(frames,samples,clock.stepMs,cell.load);
    const prior=changes.findLast(entry=>entry.ns<=lo);
    let d=prior?"M"+left+","+y(prior.open):"";
    for(const point of changes) {
      if(point.ns<=lo || point.ns>hi) continue;
      d+=(d?" H"+x(point.ns)+" V":" M"+x(point.ns)+",")+y(point.open);
    }
    if(d) add("path",{d:d+" H"+right,fill:"none",class:"bs-step bs-lane-"+i});
  }
  if (cursorNs !== null && cursorNs >= lo && cursorNs<=hi) {
    add("line",{x1:x(cursorNs),x2:x(cursorNs),y1:8,y2:124,class:"bs-cursor"});
    add("path",{d:"M"+(x(cursorNs)-3)+",8 h6 l-3,5 z",class:"bs-marker"});
  }
  svg.replaceChildren(...children);
}

export function createBeatScan(host,{openFrame,download,onChange}) {
  host.innerHTML = `<header class="bs-head"><div><h2>Beat scan</h2>
    <p>Aortic valve disagreement between original and retimed displays across the 13-beat protocol.</p></div>
    <div class="bs-downloads"><button type="button" id="bs-export" disabled>Export scan JSON</button><button type="button" id="bs-junit" disabled>Export JUnit</button></div></header>
    <p id="bs-message" role="status">Opening receiver study…</p>
    <div id="bs-work" hidden>
      <div class="bs-summary"><div><span>CI gate</span><strong id="bs-gate" role="status"></strong></div>
        <div><span>Cells over limit</span><output id="bs-count"></output></div>
        <div><span>Peak per cell</span><output id="bs-peak"></output></div>
        <form id="bs-form"><label for="bs-limit">Allowed per cell (ns)</label><div><input id="bs-limit" inputmode="numeric" pattern="[0-9]+" value="0" required autocomplete="off"><button id="bs-apply">Apply</button></div></form>
      </div>
      <div class="bs-matrix-wrap"><div class="bs-matrix-head"><h3>Disagreement by beat</h3><span>Held valve states differ · ms per cell</span></div>
        <div id="bs-matrix"></div></div>
      <div class="bs-detail"><div class="bs-plot"><div class="bs-plot-head"><div><h3 id="bs-title"></h3><span id="bs-phase"></span></div>
        <label>Window <select id="bs-zoom"><option value="event">Around interval</option><option value="beat">Full beat</option></select></label></div>
        <svg id="bs-wave" role="img"></svg><div class="bs-key"><span>High = open · low = closed</span><span class="bs-shade">Disagreement</span><span class="bs-cursor-key">Review cursor</span></div>
      </div><aside class="bs-inspect"><div class="bs-outcome"><span>Total disagreement</span><strong id="bs-total"></strong></div>
        <label for="bs-interval">Review interval</label><select id="bs-interval"></select>
        <p id="bs-readout"></p><div class="bs-actions"><button type="button" id="bs-valve">Open paired valves ↗</button><button type="button" id="bs-lineage">Trace frames ↗</button></div></aside></div>
      <footer class="bs-source"><span id="bs-context"></span><output id="bs-proof"></output></footer>
    </div>`;
  const el = id => host.querySelector("#bs-"+id);
  const narrow=matchMedia("(max-width:760px)");
  let data,report,clock,locked=true,cell,span,reviewNs,limit=0,beat=4,load=75,spanIndex=0;
  const buttons = new Map();

  function matrix() {
    const container=el("matrix");
    container.replaceChildren();buttons.clear();
    if (!data) return;
    const groups = narrow.matches ? [[1,7],[8,data.beatCount]] : [[1,data.beatCount]];
    for (const [start,end] of groups) {
      const table = element("table");
      table.setAttribute("aria-label","Valve disagreement time for beats "+start+" through "+end+", in milliseconds");
      const head=table.createTHead();
      const phaseRow=head.insertRow(), beatRow=head.insertRow();
      phaseRow.append(element("th"));beatRow.append(element("th","Step arm"));
      let first=start;
      for(const phase of phases) {
        const last=Math.min(end,phase.end);
        if(last < first) continue;
        const group=element("th",phase.name);
        group.className="bs-phase";group.colSpan=last-first+1;group.scope="colgroup";phaseRow.append(group);
        first=last+1;
      }
      for(let b=start;b<=end;b++){const th=element("th",String(b));th.scope="col";beatRow.append(th);}
      const body=table.createTBody();
      for(const a of arms) {
        const row=body.insertRow(),name=element("th",a+"%");name.scope="row";row.append(name);
        for(let b=start;b<=end;b++) {
          const entry=data.cells.find(c=>c.beat===b && c.load===a);
          const td=row.insertCell(),button=element("button",duration(entry.totalNs));button.type="button";
          button.dataset.beat=b;button.dataset.load=a;
          button.title="Beat "+b+" · "+a+"% arm · "+entry.totalNs+" ns";
          button.setAttribute("aria-label",button.title);
          button.onclick=()=>select(b,a);
          button.onkeydown=event=>{
            const dir={ArrowLeft:[Math.max(1,b-1),a],ArrowRight:[Math.min(data.beatCount,b+1),a],
              ArrowUp:[b,75],ArrowDown:[b,145],Home:[1,a],End:[data.beatCount,a]}[event.key];
            if(!dir || locked)return;
            event.preventDefault();select(...dir);buttons.get(dir.join("-")).focus();
          };
          td.append(button);buttons.set(b+"-"+a,button);
        }
      }
      container.append(table);
    }
    highlight();
  }

  function select(b,a) {
    beat=b;load=a;spanIndex=0;detail();highlight();onChange();
  }
  function highlight() {
    if(!data)return;
    for(const c of data.cells) {
      const b=buttons.get(c.beat+"-"+c.load);if(!b)continue;
      const selected=c.beat===beat && c.load===load;
      b.setAttribute("aria-pressed",String(selected));
      b.dataset.outcome=c.totalNs>limit ? "over" : c.totalNs>0 ? "within" : "equal";
      b.tabIndex=selected?0:-1;b.disabled=locked;
    }
  }
  function gate() {
    const over=data.cells.filter(c=>c.totalNs>limit).length;
    el("gate").textContent=over?"FAIL":"PASS";
    el("gate").dataset.state=over?"fail":"pass";
    el("count").textContent=over+" / "+data.cellCount;
    el("peak").textContent=ms(data.peakNs)+" ms";
  }
  function controls() {
    el("export").disabled=el("junit").disabled=locked||!data;
    for(const name of ["limit","apply"])el(name).disabled=locked||!data;
    el("interval").disabled=locked||!cell?.intervals.length;
    el("zoom").disabled=locked||!span;
    el("valve").disabled=el("lineage").disabled=locked||!data||reviewNs==null;
  }
  function draw() {
    if(data && cell)drawValves(el("wave"),data,report,clock,cell,reviewNs,span,el("zoom").value==="event");
  }
  function detail() {
    cell=data.cells.find(c=>c.beat===beat && c.load===load);
    spanIndex=Math.min(Math.max(spanIndex,0),Math.max(0,cell.intervals.length-1));
    span=cell.intervals[spanIndex];
    reviewNs=span?.startNs ?? Math.max(data.firstComparedNs,Math.min(report.atNs,data.beatEndNs-1));
    el("title").textContent="Beat "+beat+" · "+load+"% arm";
    el("phase").textContent=phases.find(p=>beat<=p.end).name+" · "+(report.policy==="latest"?"Keep latest":"FIFO")+" · "+ms(report.costUs*1000)+" ms paint";
    el("total").textContent=ms(cell.totalNs)+" ms";
    const select=el("interval");
    select.replaceChildren(...cell.intervals.map((s,i)=>new Option(ms(s.startNs)+" – "+ms(s.endNs)+" ms",String(i))));
    if(!span)select.add(new Option("No differing interval","0"));
    select.value=String(spanIndex);
    if(span) {
      el("readout").textContent="At "+ms(reviewNs)+" ms · Original "+(span.originalOpen?"open":"closed")+" / Retimed "+(span.adjustedOpen?"open":"closed");
    } else {
      el("readout").textContent="Both displays agree throughout the compared time. Review at "+ms(reviewNs)+" ms.";
    }
    if(!span)el("zoom").value="beat";
    draw();controls();
  }
  function unavailable(message) {
    data=null;cell=null;span=null;reviewNs=null;buttons.clear();
    el("message").textContent=message;el("message").hidden=false;el("work").hidden=true;
    el("gate").dataset.state="unavailable";host.dataset.ready="unavailable";controls();
  }
  function update(sweep,next,audit,proof=null) {
    clock=sweep?.clock;report=next;
    if(!report?.candidate || audit?.stdoutSha256 !== report.auditSha256) {
      unavailable("A matching receiver audit and a following read are required to scan the protocol.");return;
    }
    try {
      const covered=proof?.matches(report) && proof.at(report.challenger.readNs,0) && proof.at(report.atNs,0);
      data=scanBeats(clock,report,covered ? proof : null);
      el("message").hidden=true;el("work").hidden=false;host.dataset.ready="true";
      el("context").textContent=(report.runId==="reference"?"Reference receiver":"Stalled receiver")+" · "+ms(data.comparedNs)+" ms compared per cell";
      const evidence=el("proof");
      evidence.dataset.state=data.native?"verified":"modeled";
      evidence.textContent=data.native?"QNX worker verified both queue inputs":"Host replay on recorded QNX inputs";
      if(data.native) evidence.title="Worker PIDs "+data.native.original.workerPid+" and "+data.native.adjusted.workerPid+" · Receipt SHA-256 "+data.native.stdoutSha256;
      else evidence.removeAttribute("title");
      matrix();gate();detail();
    } catch(error) {
      unavailable("Scan unavailable. "+error.message);
    }
  }
  el("form").onsubmit=event=>{
    event.preventDefault();if(locked || !data)return;
    const next=readInteger(el("limit").value,null);
    if(next===null){el("limit").setCustomValidity("Enter a nonnegative whole number of nanoseconds within the safe integer range.");el("limit").reportValidity();return;}
    limit=next;el("limit").value=String(limit);gate();highlight();onChange();
  };
  el("limit").oninput=()=>el("limit").setCustomValidity("");
  el("interval").onchange=()=>{spanIndex=Number(el("interval").value);detail();onChange();};
  el("zoom").onchange=draw;
  el("valve").onclick=()=>openFrame(beat,load,reviewNs,"valve");
  el("lineage").onclick=()=>openFrame(beat,load,reviewNs,"lineage");
  el("export").onclick=()=>download("beat-scan.json",JSON.stringify(data)+"\n","application/json");
  el("junit").onclick=()=>download("beat-scan.junit.xml",beatScanJUnit(data,limit),"application/xml");
  narrow.addEventListener("change",matrix);
  new ResizeObserver(draw).observe(el("wave"));
  return {update,setLocked(value){locked=value;controls();highlight();},restore(params) {
    beat=readInteger(params.get("scanBeat"),4);if(beat<1||beat>13)beat=4;
    load=Number(params.get("scanLoad"));if(!arms.includes(load))load=75;
    limit=readInteger(params.get("scanLimit"),0);spanIndex=readInteger(params.get("scanSpan"),0);
    el("limit").value=String(limit);
    if(data){gate();detail();highlight();}
  },link(params) {
    if(!data)return;
    for(const [k,v] of [["scanBeat",beat],["scanLoad",load],["scanLimit",limit],["scanSpan",spanIndex]])params.set(k,String(v));
  }};
}
