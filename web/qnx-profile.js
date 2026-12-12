import {applyProfileLimit} from "./qnx-profile-data.js";

const host = document.getElementById("qnx-profile");
const get = id => document.getElementById("qp-" + id);
const arms = ["heart","low","high"];
const labels = {heart:"Cardiac",low:"Cerebral · low C",high:"Cerebral · high C"};
const laneNames = {heart:"Cardiac · ventricular afterload",low:"Cerebral · C 0.08 mL/mmHg",high:"Cerebral · C 0.32 mL/mmHg"};
const hues = {heart:"#f4b391",low:"#7bdbc4",high:"#b5afea"};
const intervals = [
  ["dispatch_ns","Send → receive"],["compute_ns","Receive → done"],
  ["return_ns","Done → reply"],["roundtrip_ns","Round trip"]
];
const clocks = [["send_ns","Caller send"],["receive_ns","Worker receive"],["done_ns","Worker done"],["reply_ns","Caller reply"]];
const ms = new Intl.NumberFormat("en-US",{minimumFractionDigits:3,maximumFractionDigits:3});
const ns = new Intl.NumberFormat("en-US",{maximumFractionDigits:2});
const msLabel = value => ms.format(value / 1e6);
const event = (name,detail) => document.dispatchEvent(new CustomEvent("circulation:profile-"+name,{detail}));
let profile=null, analysis=null, report=null, run=1, arm="heart", geometry=null, initial=true;
let state={available:false,busy:true,capturing:false,count:0,target:12,message:"Opening guest recordings…"};

host.innerHTML = `<header class="qp-head"><div><h3>QNX timing profile</h3><p id="qp-overview">Round-trip timing across repeated native acquisitions</p></div>
  <div class="qp-tools"><button id="qp-open" type="button">Open measured profile</button><button id="qp-capture" type="button" disabled>Capture 12 on QNX</button>
  <button id="qp-stop" type="button" hidden>Stop after this run</button><button id="qp-import" type="button">Import profile</button>
  <input id="qp-file" type="file" accept=".json,application/json" hidden></div></header>
  <div class="qp-status"><span id="qp-count" aria-label="Complete acquisitions"></span><span id="qp-message" role="status"></span></div>
  <div id="qp-results" hidden><div class="qp-grid"><section class="qp-scope" aria-labelledby="qp-chart-title">
    <div class="qp-pane-title"><div><h4 id="qp-chart-title">Round trip by acquisition</h4><p id="qp-scale-note">Shared scale in ms · dashed line marks each median</p></div>
      <button type="button" id="qp-slowest">Inspect slowest</button></div>
    <svg xmlns="http://www.w3.org/2000/svg" id="qp-plot" tabindex="0" role="slider" aria-label="Measured QNX round trip by acquisition and transaction" aria-describedby="qp-keys" aria-valuemin="1" aria-valuenow="1"></svg>
    <p id="qp-keys">← → select run · ↑ ↓ change transaction · Home / End first or last run</p>
    <div class="qp-limit"><label for="qp-limit">Round-trip limit <span><input type="number" min="0" step="1" inputmode="numeric" id="qp-limit" aria-describedby="qp-verdict"> µs</span></label><span id="qp-verdict" role="status"></span></div>
  </section>
  <div class="qp-side"><section id="qp-metrics" aria-labelledby="qp-stats-title"><div class="qp-pane-title"><div>
    <h4 id="qp-stats-title">Observed distribution</h4><p>Median absolute deviation (MAD) · ms</p></div></div>
    <table class="qp-stats"><thead><tr><th scope="col">Transaction</th><th scope="col">Median</th><th scope="col">MAD</th><th scope="col">Max</th></tr></thead><tbody>
      ${arms.map(k=>`<tr data-arm="${k}"><th scope="row">${labels[k]}</th><td></td><td></td><td><button type="button" data-max="${k}"></button></td></tr>`).join("")}
    </tbody></table></section>
    <section id="qp-detail" aria-labelledby="qp-selected"><div class="qp-sel"><h4 id="qp-selected"></h4><b id="qp-roundtrip"></b></div>
    <p id="qp-pids"></p><dl class="qp-durations">${intervals.map(([key,label])=>`<div><dt>${label}</dt><dd id="qp-${key}"></dd></div>`).join("")}</dl>
    <button type="button" id="qp-inspect">Open acquisition in waterfall</button></section></div></div>
    <details class="qp-original"><summary>Selected call’s guest timestamps · CLOCK_MONOTONIC</summary><dl>
      ${clocks.map(([key,label])=>`<div><dt>${label}</dt><dd id="qp-${key}"></dd></div>`).join("")}</dl></details>
    <div class="qp-files"><span id="qp-scope-note"></span><div><button type="button" id="qp-save">Save compact profile</button> <button type="button" id="qp-report">Save CI report</button></div></div>
  </div>`;

const prefsKey="ecgReplayLab.qnxProfile.preferences.v1";
function limitValue() {
  const input=get("limit");
  if (!input.validity.valid) throw Error("Enter a nonnegative whole number of microseconds.");
  if (input.value==="") return null;
  if (!Number.isSafeInteger(input.valueAsNumber)) throw Error("Enter a whole number within JavaScript’s safe integer range.");
  return input.valueAsNumber;
}
try {
  const saved=JSON.parse(sessionStorage.getItem(prefsKey));
  if (Number.isInteger(saved?.run) && saved.run>=1 && saved.run<=12) run=saved.run;
  if (arms.includes(saved?.arm)) arm=saved.arm;
  if (Number.isSafeInteger(saved?.limit) && saved.limit>=0) get("limit").value=String(saved.limit);
} catch {}
window.addEventListener("pagehide",()=>{
  try {sessionStorage.setItem(prefsKey,JSON.stringify({run,arm,limit:limitValue()}));} catch {}
});

function syncControls() {
  const locked=state.busy || state.capturing;
  get("open").disabled=locked || !state.ready;
  get("capture").disabled=locked || !state.available;
  get("capture").title=state.available ? "Collect up to 12 complete three-call acquisitions." : "Connect a QNX guest to acquire new timings.";
  get("capture").hidden=state.capturing;
  get("stop").hidden=!state.capturing;
  get("stop").disabled=Boolean(state.stopping);
  get("stop").textContent=state.stopping ? "Finishing this run…" : "Stop after this run";
  get("import").disabled=locked || !state.ready;
  get("inspect").disabled=locked || !analysis;
  get("count").textContent=(state.capturing ? state.count : (analysis?.run_count ?? 0))+" / "+state.target+" runs";
  get("message").textContent=state.message;
}

function setLimit() {
  if (!analysis) return;
  try {
    report=applyProfileLimit(analysis,limitValue());
    get("limit").setAttribute("aria-invalid","false");
    host.dataset.verdict=report.verdict;
    get("verdict").textContent=report.verdict==="VERIFIED" ? "No limit set" : report.over_count ?
      report.over_count+" / "+report.call_count+" over limit" : "All "+report.call_count+" within limit";
  } catch (e) {
    report=null; host.dataset.verdict="invalid";
    get("limit").setAttribute("aria-invalid","true");get("verdict").textContent=e.message;
  }
  get("report").disabled=!report;
  draw();
}

function summary() {
  for (const key of arms) {
    const row=host.querySelector('.qp-stats tr[data-arm="'+key+'"]');
    const stats=analysis.arms[key], fields=row.querySelectorAll("td");
    for (const [i,stat] of ["median_ns","mad_ns"].entries()){
      fields[i].textContent=msLabel(stats[stat]);fields[i].title=ns.format(stats[stat])+" ns";
    }
    const button=fields[2].querySelector("button");
    button.textContent=msLabel(stats.max_ns);
    button.title="Run "+stats.max_run+" · "+ns.format(stats.max_ns)+" ns";
    button.setAttribute("aria-label","Inspect "+labels[key]+" maximum in run "+stats.max_run);
  }
  get("overview").textContent=analysis.run_count+" acquisitions · "+analysis.call_count+" native calls · "+profile.step_pct+"% afterload";
  get("scope-note").textContent=analysis.run_count+" measured runs · elapsed time in the guest";
}

function showPoint(nextRun,nextArm) {
  if (!analysis) return;
  run=Math.max(1,Math.min(analysis.run_count,nextRun));arm=nextArm;
  host.dataset.run=String(run);host.dataset.arm=arm;
  const observation=analysis.arms[arm].values[run-1],receipt=profile.runs[run-1][arm];
  get("selected").textContent="Run "+run+" · "+labels[arm];
  get("roundtrip").textContent=msLabel(observation.roundtrip_ns)+" ms";
  get("pids").textContent="Caller PID "+observation.caller_pid+" → worker "+observation.worker_pid;
  for (const [field] of intervals) get(field).textContent=ns.format(observation[field])+" ns";
  for (const [field] of clocks) get(field).textContent=receipt[field]+" ns";
  const plot=get("plot");
  plot.setAttribute("aria-valuemax",String(analysis.run_count));plot.setAttribute("aria-valuenow",String(run));
  plot.setAttribute("aria-valuetext","Run "+run+" of "+analysis.run_count+", "+labels[arm]+", round trip "+ns.format(observation.roundtrip_ns)+" nanoseconds.");
  for (const key of arms) host.querySelector('.qp-stats tr[data-arm="'+key+'"]').dataset.selected=String(key===arm);
  draw();
}

// Every lane shares the same native-duration range. Round the visible bounds outward.
function domain() {
  const min=Math.min(...arms.map(k=>analysis.arms[k].min_ns)),max=analysis.max.roundtrip_ns;
  const rough=Math.max(1000,(max-min)/3);
  const power=10**Math.floor(Math.log10(rough));
  const step=([1,2,2.5,5,10].find(n=>n*power>=rough))*power;
  const bottom=Math.max(0,Math.floor(min/step)*step);
  return [bottom,Math.max(bottom+step,Math.ceil(max/step)*step)];
}
const shortMs=value=>Number((value/1e6).toFixed(6)).toLocaleString("en-US",{maximumFractionDigits:6});
function draw() {
  if (!analysis || get("results").hidden) return;
  const plot=get("plot"),width=Math.round(plot.getBoundingClientRect().width);
  if (width<30) return;
  const left=width<420 ? 42 : 52,right=width-17,top=5,laneHeight=78,height=top+3*laneHeight+29;
  const target=12, [lo,hi]=domain();
  const x=i=>left+(right-left)*(i-1)/(target-1);
  const selectedX=x(run);
  const threshold=report?.max_roundtrip_us;
  const visibleThreshold=threshold!=null && threshold>=lo/1000 && threshold<=hi/1000 ? threshold*1000 : null;
  get("scale-note").textContent = "Shared scale in ms · dashed medians" + (threshold==null ? "" :
    visibleThreshold==null ? " · limit outside plotted range" : " · dash-dot limit");
  geometry={left,right,top,laneHeight,width,height,target};
  plot.setAttribute("viewBox",`0 0 ${width} ${height}`);plot.setAttribute("height",String(height));
  const out=[`<title>Native QNX round trips by acquisition, in milliseconds</title>`];
  for (let a=0;a<arms.length;a++) {
    const key=arms[a], data=analysis.arms[key],base=top+laneHeight*a,end=base+68,begin=base+21;
    const y=n=>end-(n-lo)/(hi-lo)*(end-begin);
    out.push(`<text x="6" y="${base+12}" class="qp-lane-name" fill="${hues[key]}">${laneNames[key]}</text>`);
    out.push(`<rect class="qp-graph-bg" x="${left}" y="${begin-1}" width="${right-left}" height="${end-begin+2}" rx="2"/>`);
    out.push(`<text class="qp-axis" x="${left-6}" y="${begin+3}" text-anchor="end">${shortMs(hi)}</text><text class="qp-axis" x="${left-6}" y="${end+3}" text-anchor="end">${shortMs(lo)}</text>`);
    for (let i=1;i<=target;i++) out.push(`<path class="qp-gridline" d="M${x(i)} ${begin}V${end}"/>`);
    out.push(`<path class="qp-median" d="M${left} ${y(data.median_ns)}H${right}" stroke="${hues[key]}"/>`);
    if (visibleThreshold!=null) out.push(`<path class="qp-limit-line" d="M${left} ${y(visibleThreshold)}H${right}"/>`);
    out.push(`<path class="qp-cross" d="M${selectedX} ${begin}V${end}"/>`);
    const points=data.values.map(value=>x(value.run)+","+y(value.roundtrip_ns)).join(" ");
    out.push(`<polyline class="qp-trend" points="${points}" stroke="${hues[key]}"/>`);
    for (const value of data.values) {
      const cx=x(value.run),cy=y(value.roundtrip_ns),chosen=value.run===run && key===arm;
      const over=threshold!=null && BigInt(value.roundtrip_ns)>BigInt(threshold)*1000n;
      if (over) out.push(`<circle class="qp-over-point" cx="${cx}" cy="${cy}" r="5.2"/>`);
      if (chosen) out.push(`<circle class="qp-selection" cx="${cx}" cy="${cy}" r="7.2"/>`);
      out.push(`<circle class="qp-point" data-run="${value.run}" data-arm="${key}" cx="${cx}" cy="${cy}" r="${chosen?3.6:2.8}" fill="${hues[key]}"><title>Run ${value.run} · ${labels[key]} · ${ns.format(value.roundtrip_ns)} ns</title></circle>`);
    }
  }
  for (let i=1;i<=target;i++) out.push(`<text class="qp-axis ${i===run?"qp-current-tick":""}" x="${x(i)}" y="${height-13}" text-anchor="middle">${i}</text>`);
  out.push(`<text class="qp-axis" x="5" y="${height-13}">Run</text>`);
  plot.innerHTML=out.join("");
}

get("plot").addEventListener("click",e=>{
  if (!analysis || !geometry) return;
  const bounds=e.currentTarget.getBoundingClientRect(),g=geometry;
  const x=(e.clientX-bounds.left)*g.width/bounds.width,y=(e.clientY-bounds.top)*g.height/bounds.height;
  const i=Math.round((x-g.left)/(g.right-g.left)*(g.target-1))+1;
  const index=Math.floor((y-g.top)/g.laneHeight);
  if (i<1 || i>analysis.run_count || index<0 || index>=arms.length) return;
  showPoint(i,arms[index]);
});
get("plot").addEventListener("keydown",e=>{
  if (!analysis) return;
  const i=arms.indexOf(arm);
  const choices={ArrowLeft:[run-1,arm],ArrowRight:[run+1,arm],ArrowUp:[run,arms[Math.max(0,i-1)]],
    ArrowDown:[run,arms[Math.min(2,i+1)]],Home:[1,arm],End:[analysis.run_count,arm]};
  if (choices[e.key]) {e.preventDefault();showPoint(...choices[e.key]);}
});
new ResizeObserver(draw).observe(get("plot"));

get("slowest").addEventListener("click",()=>{if(analysis)showPoint(analysis.max.run,analysis.max.arm);});
get("metrics").addEventListener("click",e=>{
  const key=e.target.closest("button[data-max]")?.dataset.max;
  if (key && analysis) showPoint(analysis.arms[key].max_run,key);
});
get("inspect").addEventListener("click",()=>event("inspect",{run,arm}));
get("limit").addEventListener("input",setLimit);
for (const [control,name] of [["open","open"],["capture","start"],["stop","stop"]]) get(control).addEventListener("click",()=>event(name));
get("import").addEventListener("click",()=>get("file").click());
get("file").addEventListener("change",async e=>{
  const file=e.target.files[0];e.target.value="";if(!file) return;
  try {
    if (file.size>4*1024*1024) throw Error("Choose a compact profile up to 4 MiB.");
    let payload;try{payload=JSON.parse(await file.text());}catch{throw Error("Choose a valid JSON profile.");}
    event("import",payload);
  } catch (error) {get("message").textContent=error.message;}
});
function save(which) {
  const value=which==="report" ? report : profile;
  if (!value) return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
  const anchor=document.createElement("a");anchor.href=url;
  anchor.download="qnx-timing-profile-"+(which==="report"?"report-":"")+profile.step_pct+"-"+profile.runs[0].heart.worker_pid+".json";
  anchor.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
get("save").addEventListener("click",()=>save("profile"));
get("report").addEventListener("click",()=>save("report"));
document.addEventListener("circulation:profile-status",e=>{state=e.detail;syncControls();});
document.addEventListener("circulation:profile-update",e=>{
  const follow=state.capturing && analysis && run===analysis.run_count;
  profile=e.detail.profile;analysis=e.detail.analysis;
  get("results").hidden=!analysis;host.dataset.ready=String(Boolean(analysis));
  if (analysis){summary();setLimit();showPoint(follow?analysis.run_count:run,arm);}
  else {report=null;geometry=null;}
  syncControls();
});
document.addEventListener("circulation:study",()=>{
  host.hidden=false;syncControls();
  if (initial && location.hash==="#qnx-profile") requestAnimationFrame(()=>host.scrollIntoView({block:"start"}));
  initial=false;
});

