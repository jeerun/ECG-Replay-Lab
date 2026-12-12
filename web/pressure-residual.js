import {pressureResidual, pressureUnits, formatPressure, residualGate, verifyPressureStudies} from "./pressure-residual-data.js";

const channels = {brain:"Cerebral bed", aorta:"Aortic"};
const arms = [75,145];
const phases = ["Baseline","Afterload step","Recovery"];
const phase = beat => beat<=3 ? 0 : beat<=8 ? 1 : 2;
const duration = ns => String(Number((ns/1e6).toFixed(6)))+" ms";
const signed = units => (units>0 ? "+" : "")+formatPressure(units);
const node = (tag,cls,text) => {
  const el=document.createElement(tag);
  if(cls) el.className=cls;
  if(text!==undefined) el.textContent=text;
  return el;
};

// Use the same signed axis for the two protocol arms. On narrow screens each
// arm wraps into two beat ranges with its own ticks so all cells stay reachable.
function scaleTop(peak) {
  if(!peak) return 1;
  const power=10**Math.floor(Math.log10(peak));
  return ([1,2,5,10].find(v=>v*power>=peak) ?? 10)*power;
}

export function createPressureResidual(host,{openFrame,download,onChange,getStudies,onReady}) {
  host.innerHTML=`<header class="pr-header"><div><h2>Pressure residuals</h2>
    <p>Compare the pressure shown by two displays while their aortic valve states agree.</p></div>
    <button type="button" id="pr-export" disabled>Export residual JSON</button></header>
    <p id="pr-message" role="status">Opening receiver study…</p><button type="button" id="pr-retry" hidden>Retry pressure recordings</button>
    <div id="pr-work" hidden>
      <div class="pr-toolbar">
        <label for="pr-channel">Pressure channel<select id="pr-channel"><option value="brain">Cerebral bed</option><option value="aorta">Aorta</option></select></label>
        <div><span>CI gate</span><output id="pr-gate"></output></div><div><span>Cells over limit</span><output id="pr-count"></output></div>
        <form id="pr-form"><label for="pr-limit">Allowed |Δ| (mmHg)</label><div><input id="pr-limit" value="0" type="text" inputmode="decimal" required autocomplete="off"><button id="pr-apply" type="submit">Apply</button></div></form>
      </div>
      <div class="pr-main"><section id="pr-profile" class="pr-profile" aria-labelledby="pr-plot-title">
        <div class="pr-chart-head"><div><h3 id="pr-plot-title">Signed peak by beat</h3><p>Retimed − original · mmHg</p></div>
          <button type="button" id="pr-peak">Select largest |Δ|</button></div>
        <div id="pr-cells"></div>
        <p class="pr-chart-key">Each bar shows the largest absolute difference in that beat, plotted with its sign.</p>
      </section>
      <section class="pr-detail" aria-labelledby="pr-detail-title">
        <div class="pr-detail-head"><h3 id="pr-detail-title"></h3><span id="pr-phase"></span></div>
        <div class="pr-reading"><div><span>Peak difference</span><strong id="pr-delta"></strong> <small>mmHg</small></div><output id="pr-state"></output></div>
        <table class="pr-samples"><thead><tr><th scope="col">Display</th><th scope="col">Source frame</th><th scope="col">mmHg</th></tr></thead><tbody id="pr-pair"></tbody></table>
        <dl class="pr-times"><div><dt>Peak hold</dt><dd id="pr-hold"></dd></div><div><dt>Matching valve states</dt><dd id="pr-matched"></dd></div><div><dt>Unequal pressure during match</dt><dd id="pr-nonzero"></dd></div></dl>
        <div class="pr-actions"><button id="pr-open" type="button"></button><button id="pr-lineage" type="button">Trace frames ↗</button></div>
      </section></div>
      <footer class="pr-source"><span id="pr-context"></span><output id="pr-proof"></output></footer>
    </div>`;
  const el = key=>host.querySelector("#pr-"+key);
  const small = matchMedia("(max-width:580px)");
  let channel="brain", limit=0, beat=null, load=null, data=null, selected=null;
  let linked=null, inputs=null, visible=false, locked=true, revision=0;
  const buttons=new Map();
  const checkedStudies=new WeakMap();
  function controls() {
    const unavailable=locked || !data;
    for(const key of ["export","channel","limit","apply"]) el(key).disabled=unavailable;
    el("peak").disabled=unavailable || !data.channels[channel].peak;
    el("lineage").disabled=el("open").disabled=unavailable || !selected?.channels[channel].peak;
    for(const btn of buttons.values()) btn.disabled=unavailable;
  }
  function select(b,a,notify=true) {
    beat=b;load=a;
    selected=data.cells.find(cell=>cell.beat===beat && cell.load===load);
    for(const [key,btn] of buttons){
      const active=key===beat+"-"+load;
      btn.tabIndex=active?0:-1;
      btn.setAttribute("aria-pressed",String(active));
    }
    const v=selected.channels[channel], peak=v.peak;
    el("detail-title").textContent="Beat "+beat+" · "+load+"% arm";
    el("phase").textContent=phases[phase(beat)];
    el("delta").textContent=peak ? signed(peak.deltaUnits) : "—";
    el("state").textContent=peak ? (peak.open?"Both open":"Both closed") : "No matched hold";
    el("state").dataset.open=String(!!peak?.open);
    const rows=[];
    for(const [name,key] of [["Original","original"],["Retimed","adjusted"]]) {
      const tr=node("tr"), th=node("th",null,name);th.scope="row";
      tr.append(th,node("td",null,peak?"#"+peak[key+"Slot"]+" · "+peak[key+"Ms"]+" ms":"—"),
        node("td",null,peak?formatPressure(peak[key+"Units"]):"—"));
      rows.push(tr);
    }
    el("pair").replaceChildren(...rows);
    el("hold").textContent=peak ? duration(peak.startNs)+" – "+duration(peak.endNs) : "—";
    el("matched").textContent=duration(selected.matchedNs);
    el("nonzero").textContent=selected.matchedNs ? duration(v.nonzeroNs) : "—";
    el("open").textContent=channel==="brain" ? "Open brain section ↗" : "Open paired valves ↗";
    controls();if(notify) onChange();
  }
  function chart() {
    const parent=el("cells");parent.replaceChildren();buttons.clear();
    if(!data) return;
    const maximum=scaleTop((data.channels[channel].peak?.absUnits ?? 0)/1e8);
    const ranges=small.matches ? [[1,6],[7,13]] : [[1,13]];
    for(const [lo,hi] of ranges) {
      const group=node("div","pr-grid");group.style.setProperty("--beats",hi-lo+1);
      group.append(node("span","pr-label","Beat"));
      for(let i=lo;i<=hi;) {
        const ph=phase(i),end=Math.min([3,8,13][ph],hi);
        const title=node("span","pr-phase-label",phases[ph]);title.style.gridColumn="span "+(end-i+1);
        group.append(title);i=end+1;
      }
      group.append(node("span","pr-label"));
      for(let b=lo;b<=hi;b++)group.append(node("span","pr-beat-label",String(b)));
      for(const arm of arms) {
        const axis=node("div","pr-y-axis");
        axis.append(node("span",null,"+"+maximum),node("b",null,arm+"%"),node("span",null,"−"+maximum));group.append(axis);
        for(let b=lo;b<=hi;b++) {
          const c=data.cells.find(item=>item.beat===b&&item.load===arm), peak=c.channels[channel].peak;
          const btn=node("button","pr-bar-cell");btn.type="button";btn.dataset.beat=b;btn.dataset.load=arm;
          const label="Beat "+b+", "+arm+"% arm, "+(peak?signed(peak.deltaUnits)+" mmHg":"no matching valve state");
          btn.setAttribute("aria-label",label);btn.title=label;
          const mark=node("span",peak?"pr-bar":"pr-missing",peak?undefined:"×");
          if(peak) {
            const fraction=Math.abs(peak.deltaUnits)/1e8/maximum;
            mark.style.height=peak.deltaUnits===0?"2px":"max(2px,"+fraction*45+"%)";
            mark.style[peak.deltaUnits<0?"top":"bottom"]="50%";
          }
          btn.append(mark);btn.onclick=()=>select(b,arm);
          btn.onkeydown=event=>{
            if(locked)return;
            const next={ArrowLeft:[Math.max(1,b-1),arm],ArrowRight:[Math.min(13,b+1),arm],
              ArrowUp:[b,75],ArrowDown:[b,145],Home:[1,arm],End:[13,arm]}[event.key];
            if(!next)return;
            event.preventDefault();select(...next);buttons.get(next.join("-")).focus();
          };
          group.append(btn);buttons.set(b+"-"+arm,btn);
        }
      }
      parent.append(group);
    }
  }
  function gate() {
    const group=data.channels[channel],over=data.cells.filter(c=>(c.channels[channel].peak?.absUnits??0)>limit).length;
    const state=["pass","fail","unscored"][residualGate(data,channel,limit)];
    el("gate").dataset.state=state;el("gate").textContent=state.toUpperCase();
    el("count").textContent=over+" / "+group.scoredCells+" scored";
  }
  function render() {
    el("work").hidden=false;el("message").hidden=true;el("retry").hidden=true;
    el("channel").value=channel;
    const peak=data.channels[channel].peak;
    if(!arms.includes(load) || beat===null){beat=peak?.beat??1;load=peak?.load??75;}
    host.dataset.ready="true";host.dataset.channel=channel;
    el("context").textContent=(data.runId==="reference"?"Reference receiver":"Stalled receiver")+" · "+(data.policy==="latest"?"Keep latest":"FIFO")+" · "+duration(data.comparedNs)+" of paired display time per beat";
    el("proof").dataset.state=data.native?"verified":"modeled";
    el("proof").textContent=data.native?"QNX worker verified both queue inputs":"Host replay on recorded QNX inputs";
    el("proof").title=data.native?"Receipt SHA-256 "+data.native.stdoutSha256:"";
    chart();gate();select(beat,load,false);
  }
  function message(state,text,retry=false) {
    data=null;selected=null;linked=null;host.dataset.ready=state;
    el("work").hidden=true;el("message").textContent=text;el("message").hidden=false;el("retry").hidden=!retry;
    controls();onReady?.();
  }
  async function refresh() {
    const id=++revision;
    if(!inputs?.report?.candidate || inputs.audit?.stdoutSha256!==inputs.report.auditSha256){
      message("unavailable","Select an audited receiver run with an available retimed input.");return;
    }
    if(!visible && location.hash!=="#fb-pressure-residual" && new URLSearchParams(location.search).get("fromScan")!=="pressure") {
      message("deferred","Pressure recordings will open with this inspector.");return;
    }
    const {sweep,report,proof}=inputs;
    let studies;
    message("loading","Checking the linked cardiac and cerebral recordings…");
    try {
      const pair=await getStudies();
      let checked=checkedStudies.get(pair);
      if(!checked){
        checked=verifyPressureStudies(pair);
        checkedStudies.set(pair,checked);
        checked.catch(()=>checkedStudies.delete(pair));
      }
      studies=await checked;
    } catch(error) {
      if(id===revision)message("error","Could not open the pressure recordings. "+error.message,true);
      return;
    }
    if(id!==revision)return;
    try{
      const covered=proof?.matches(report) && proof.at(report.challenger.readNs,0) && proof.at(report.atNs,0);
      data=pressureResidual(sweep.clock,report,studies,covered?proof:null);
      linked=studies;render();onReady?.();
    }catch(error){message("unavailable","Pressure audit unavailable. "+error.message);}
  }
  new IntersectionObserver(entries=>{
    visible=entries[0].isIntersecting;
    if(visible && inputs && host.dataset.ready==="deferred")refresh();
  },{rootMargin:"140px"}).observe(host);
  el("retry").onclick=refresh;
  el("channel").onchange=()=>{
    channel=el("channel").value;
    render();onChange();
  };
  el("form").onsubmit=event=>{
    event.preventDefault();
    if(locked||!data)return;
    try{limit=pressureUnits(el("limit").value);}
    catch(error){el("limit").setCustomValidity(error.message);el("limit").reportValidity();return;}
    el("limit").value=formatPressure(limit);gate();onChange();
  };
  el("limit").oninput=()=>el("limit").setCustomValidity("");
  el("peak").onclick=()=>{
    const peak=data?.channels[channel].peak;
    if(peak) select(peak.beat,peak.load);
  };
  el("open").onclick=()=>{
    const peak=selected?.channels[channel].peak;
    if(peak) openFrame(beat,load,peak.startNs,channel==="brain"?"section":"valve");
  };
  el("lineage").onclick=()=>{
    const peak=selected?.channels[channel].peak;
    if(peak)openFrame(beat,load,peak.startNs,"lineage");
  };
  el("export").onclick=()=>{if(data)download("pressure-residual.json",JSON.stringify(data)+"\n","application/json");};
  small.addEventListener("change",()=>{if(data){chart();select(beat,load,false);}});
  return {update(sweep,report,audit,proof=null){inputs={sweep,report,audit,proof};refresh();},
    restore(params){
      channel=Object.hasOwn(channels,params.get("prChannel"))?params.get("prChannel"):"brain";
      const b=Number(params.get("prBeat")),a=Number(params.get("prLoad"));
      if(Number.isInteger(b)&&b>=1&&b<=13&&arms.includes(a)){beat=b;load=a;}
      else {beat=null;load=null;}
      try{limit=pressureUnits(params.get("prLimit")??"0");}catch{limit=0;}
      el("limit").value=formatPressure(limit);
      if(data)render();
    },
    link(params){
      params.set("prChannel",channel);params.set("prLimit",formatPressure(limit));
      if(beat!==null){params.set("prBeat",String(beat));params.set("prLoad",String(load));}
    },
    get selection(){
      return selected && linked ? {beat,load,channel,peak:selected.channels[channel].peak,report:inputs.report,study:linked[load]} : null;
    },
    setLocked(value){locked=value;controls();}
  };
}

