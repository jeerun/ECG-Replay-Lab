import {policyIntervals} from "./policy-intervals.js";
import {policyIntervalTrace} from "./policy-perfetto.js";
import {downloadTrialJson} from "./policy-trial.js";

const svgNS="http://www.w3.org/2000/svg";
const ms=ns=>String(ns/1_000_000);
const stamp=ns=>ms(ns)+" ms";
const cost=us=>(us/1000).toFixed(2)+" ms";

function svg(name,attrs,text) {
  const element=document.createElementNS(svgNS,name);
  for (const [key,value] of Object.entries(attrs)) element.setAttribute(key,value);
  if (text!==undefined) element.textContent=text;
  return element;
}

export function createIntervalView(host,{seek,show,onZoom}) {
  const panel=document.createElement("section");
  panel.className="pwi-panel";
  panel.setAttribute("aria-labelledby","pwi-title");
  panel.innerHTML=`<header class="pwi-head"><div><h3 id="pwi-title">Valve disagreement timeline</h3>
      <p><span id="pwi-count"></span> · <span id="pwi-total"></span> total disagreement</p></div>
    <div class="pwi-files"><button id="pwi-open" type="button">Open trace…</button><button id="pwi-export" type="button">Export Perfetto trace</button></div></header>
    <div class="pwi-scope"><div class="pwi-legend"><span>High step · valve open</span><span>Low step · valve closed</span><span>Disagreement</span></div><svg id="pwi-timeline" role="slider" tabindex="0" aria-label="Shared display cursor in nanoseconds. Arrow keys step one nanosecond."></svg></div>
    <div class="pwi-inspector"><div class="pwi-nav"><label>Disagreement <select id="pwi-select" aria-label="Valve disagreement interval"></select></label>
      <div><button id="pwi-prev" type="button" aria-label="Previous disagreement">Previous</button>
      <button id="pwi-next" type="button" aria-label="Next disagreement">Next</button>
      <button id="pwi-longest" type="button">Longest</button>
      <button id="pwi-zoom" type="button" aria-pressed="false">Zoom to interval</button></div></div>
      <dl class="pwi-metrics"><div><dt>Start</dt><dd id="pwi-start">—</dd></div><div><dt>End (exclusive)</dt><dd id="pwi-end">—</dd></div>
      <div><dt>Duration</dt><dd id="pwi-duration">—</dd></div></dl></div>
    <p id="pwi-current"></p><p id="pwi-message" role="status" hidden></p>`;
  host.querySelector(".ra-header").after(panel);
  const jobs=host.querySelector("#pwa-rows").closest("details");
  panel.append(jobs);
  jobs.classList.remove("ra-tools");
  jobs.classList.add("pwi-jobs");
  const el=id=>panel.querySelector("#pwi-"+id);
  const graph=el("timeline"), choice=el("select"), current=el("current");
  let left,right,report,cursorNs,activeIndex=-1,previousIndex=-1,nextIndex=-1,layout,marker,zoomIndex=null;
  function renderChart() {
    if (!report || !graph.clientWidth) return;
    const width=graph.clientWidth, leftX=72, rightX=width-13;
    const focused=report.intervals[zoomIndex];
    // Keep one interval duration on either side so its opening and closing edges stay visible.
    const start=focused?Math.max(report.startNs,focused.startNs-focused.durationNs):report.startNs;
    const end=focused?Math.min(report.endNs,focused.endNs+focused.durationNs):report.endNs;
    const height=focused?123:100,step=focused?40:29;
    const lastTrack=focused?89:66;
    const x=ns=>leftX+(ns-start)*(rightX-leftX)/(end-start);
    layout={x,leftX,rightX,start,end};
    graph.style.height=height+"px";
    graph.setAttribute("viewBox","0 0 "+width+" "+height);
    graph.dataset.startNs=start;graph.dataset.endNs=end;
    const elements=[], curves=[], tags=[];
    for (const [i,key] of ["left","right"].entries()) {
      const base=16+i*step,high=base+2,low=base+16;
      const rowClass="pwi-lane-"+key;
      elements.push(svg("rect",{x:leftX,y:base-2,width:rightX-leftX,height:focused?33:22,class:"pwi-track"}));
      elements.push(svg("text",{x:3,y:base+12,class:rowClass},cost(i?report.rightCostUs:report.leftCostUs)));
      let d="",lastState=null;
      const holds=[];
      for (const segment of report.segments) {
        const from=Math.max(start,segment.startNs),to=Math.min(end,segment.endNs);
        if (to<=from) continue;
        const {open,slot}=segment[key];
        if (focused) {
          if (holds.at(-1)?.slot===slot) holds.at(-1).end=to;
          else holds.push({start:from,end:to,slot});
        }
        if (lastState!==open) {
          const level=open?high:low, edge=x(from);
          d+=lastState===null ? "M"+edge+" "+level : "H"+edge+"V"+level;
          lastState=open;
        }
      }
      curves.push(svg("path",{d:d+"H"+rightX,class:"pwi-state "+rowClass}));
      for(const hold of holds) {
        const l=x(hold.start),r=x(hold.end);
        if(r-l>=30) tags.push(svg("text",{x:(l+r)/2,y:base+29,"text-anchor":"middle",class:"pwi-tag "+rowClass},"#"+hold.slot));
      }
    }
    for (const [index,interval] of report.intervals.entries()) {
      const from=Math.max(interval.startNs,start),to=Math.min(interval.endNs,end);
      if(to<=from)continue;
      const region=svg("rect",{x:x(from),y:12,width:Math.max(1,x(to)-x(from)),height:lastTrack-12,
        class:"pwi-band","data-interval":index});
      region.append(svg("title",{},"Interval "+(index+1)+" · "+stamp(interval.startNs)+" to "+stamp(interval.endNs)));
      elements.push(region);
    }
    const ticks=width<550?2:4;
    for (let i=0;i<=ticks;i++) {
      const px=leftX+(rightX-leftX)*i/ticks, ns=start+(end-start)*i/ticks;
      elements.push(svg("line",{x1:px,y1:12,x2:px,y2:lastTrack+4,class:"pwi-grid"}));
      elements.push(svg("text",{x:px,y:lastTrack+18,"text-anchor":i===0?"start":i===ticks?"end":"middle",class:"pwi-tick"},
        Number((ns/1e6).toFixed(focused?4:2))+" ms"));
    }
    marker=svg("line",{y1:8,y2:lastTrack+3,class:"pwi-marker"});
    elements.push(...curves,...tags,marker);
    graph.replaceChildren(...elements);
    markCursor();
  }
  function markCursor() {
    if (!marker || !report || !Number.isSafeInteger(cursorNs)) return;
    const px=layout.x(cursorNs);
    marker.setAttribute("x1",px);marker.setAttribute("x2",px);
    for (const rect of graph.querySelectorAll("[data-interval]"))
      rect.classList.toggle("pwi-selected",Number(rect.dataset.interval)===activeIndex);
  }
  function setCursor(ns) {
    if (!report) return;
    cursorNs=ns;
    const intervals=report.intervals;
    activeIndex=intervals.findIndex(interval=>interval.startNs<=ns && ns<interval.endNs);
    const active=intervals[activeIndex];
    if (zoomIndex!==null && (activeIndex!==zoomIndex && activeIndex>=0 || ns<layout.start || ns>=layout.end)) {
      zoomIndex=activeIndex>=0?activeIndex:null;
      renderChart();
    }
    const zoom=el("zoom");
    zoom.disabled=!active && zoomIndex===null;
    zoom.textContent=zoomIndex===null?"Zoom to interval":"Full beat";
    zoom.setAttribute("aria-pressed",String(zoomIndex!==null));
    previousIndex=active?activeIndex-1:intervals.findLastIndex(interval=>interval.endNs<=ns);
    nextIndex=intervals.findIndex(interval=>interval.startNs>ns);
    choice.value=active ? String(activeIndex) : "";
    el("prev").disabled=previousIndex<0;
    el("next").disabled=nextIndex<0;
    el("start").textContent=active?stamp(active.startNs):"—";
    el("end").textContent=active?stamp(active.endNs):"—";
    el("duration").textContent=active?stamp(active.durationNs):"—";
    const description=active ? "Disagreement "+(activeIndex+1)+" of "+intervals.length : "Valves agree";
    current.textContent="Cursor "+stamp(ns)+" · "+description;
    current.dataset.cursorNs=String(ns);current.dataset.interval=active?String(activeIndex+1):"";
    graph.setAttribute("aria-valuenow",String(ns));graph.setAttribute("aria-valuetext",stamp(ns)+". "+description);
    markCursor();
  }
  function go(index) {
    const interval=report?.intervals[index];
    if (!interval) return;
    seek(interval.startNs);show();
  }
  function prepare(a,b,policy,beat,load) {
    left=a;right=b;zoomIndex=null;report=policyIntervals(a,b,policy,beat,load);
    const intervals=report.intervals;
    el("count").textContent=intervals.length+" interval"+(intervals.length===1?"":"s");
    el("total").textContent=stamp(report.totalNs);
    const placeholder=new Option(intervals.length?"Outside interval":"None in this beat","");
    placeholder.disabled=true;
    choice.replaceChildren(placeholder,...intervals.map((interval,i)=>new Option((i+1)+" · "+stamp(interval.startNs),String(i))));
    choice.disabled=!intervals.length;el("longest").disabled=!intervals.length;
    graph.setAttribute("aria-valuemin",report.startNs);graph.setAttribute("aria-valuemax",report.endNs-1);
    graph.setAttribute("aria-label","Shared cursor in nanoseconds. Upper steps indicate an open valve. Arrow keys step one nanosecond.");
    el("message").hidden=true;
    renderChart();panel.dataset.ready="true";
    return {startNs:report.startNs,endNs:report.endNs,first:intervals[0]??null};
  }
  choice.onchange=()=>{if(choice.value!=="")go(Number(choice.value));};
  el("prev").onclick=()=>go(previousIndex);el("next").onclick=()=>go(nextIndex);
  el("longest").onclick=()=>go(report?.longestIndex);
  el("zoom").onclick=()=>{
    if(!report || (zoomIndex===null && activeIndex<0))return;
    zoomIndex=zoomIndex===null?activeIndex:null;
    renderChart();setCursor(cursorNs);onZoom?.();
  };
  el("open").onclick=()=>document.getElementById("pw-open").click();
  el("export").onclick=()=>{
    if (!report) return;
    try {
      const trace=policyIntervalTrace(left,right,report.policy,report.beat,report.load,cursorNs);
      downloadTrialJson("valve-timeline.trace.json",trace);
      el("message").textContent="Exported trace at "+stamp(cursorNs)+".";
    } catch (error) {
      el("message").textContent="Could not export trace. "+error.message;
    }
    el("message").hidden=false;
  };
  graph.onclick=event=>{
    if (!report || !layout) return;
    const region=event.target.closest("[data-interval]");
    if (region && zoomIndex===null) {go(Number(region.dataset.interval));return;}
    const fraction=(event.clientX-graph.getBoundingClientRect().left-layout.leftX)/(layout.rightX-layout.leftX);
    seek(Math.round(layout.start+Math.max(0,Math.min(1,fraction))*(layout.end-1-layout.start)));
  };
  graph.onkeydown=event=>{
    if (!report) return;
    const step=event.shiftKey?1e6:1;
    const actions={ArrowLeft:cursorNs-step,ArrowRight:cursorNs+step,Home:report.startNs,End:report.endNs-1};
    if (!Object.hasOwn(actions,event.key)) return;
    event.preventDefault();seek(Math.max(report.startNs,Math.min(report.endNs-1,actions[event.key])));
  };
  new ResizeObserver(renderChart).observe(graph);
  return {
    prepare,setCursor,
    get zoomed(){return zoomIndex!==null;},
    zoomToCursor(){
      if(activeIndex<0)return;
      zoomIndex=activeIndex;renderChart();setCursor(cursorNs);
    },
    clear(){left=right=report=null;cursorNs=null;zoomIndex=null;panel.dataset.ready="false";}
  };
}
