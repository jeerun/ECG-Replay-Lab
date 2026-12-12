import {createHostWaveforms} from "./host-waveforms.js";

const candidateSchema="ecg-circulation-candidate/v1", reportSchema="ecg-circulation-diff/v1";
const sides=["low","high"], channels=["heart",...sides];
const signal="ao_mmhg";
const requireValue=(condition,text)=>{if(!condition)throw Error(text);};
const exact=(obj,keys)=>obj && typeof obj==="object" && !Array.isArray(obj) && Object.keys(obj).length===keys.length && keys.every(k=>Object.hasOwn(obj,k));
const rowKey=(arm,beat,t)=>arm+"/"+beat+"/"+t;

export function hostCandidate(study,stale=false){
  const index=80,beat=8,target=study.low.beats[beat-1].samples[index],source=study.low.beats[beat-1].samples[index-(stale?1:0)];
  return {schema:candidateSchema,source_waveform_sha256:study.heart.receipt.waveform_sha256,
    samples:[{compliance_milli:80,beat,time_ms:target.time_ms,source_beat:beat,source_time_ms:source.time_ms,channel:signal,ao_mmhg:source.ao_mmhg}]};
}
function readCandidate(candidate,study){
  const keys=["compliance_milli","beat","time_ms","source_beat","source_time_ms","channel","ao_mmhg"];
  requireValue(exact(candidate,["schema","source_waveform_sha256","samples"]) && candidate.schema===candidateSchema &&
    typeof candidate.source_waveform_sha256==="string" && /^[0-9a-f]{64}$/.test(candidate.source_waveform_sha256) &&
    Array.isArray(candidate.samples) && candidate.samples.length<=study.heart.receipt.sample_count*2,"Invalid candidate header or sample count.");
  const edits=new Map(),max=study.heart.beats.length;
  for(const row of candidate.samples){
    requireValue(exact(row,keys)&&[80,320].includes(row.compliance_milli) &&
      [row.beat,row.source_beat].every(b=>Number.isInteger(b)&&b>=1&&b<=max) &&
      Number.isFinite(row.source_time_ms)&&row.source_time_ms>=0&&row.source_time_ms<=study.heart.period_ms &&
      Number.isFinite(row.time_ms)&&row.time_ms>=0&&row.time_ms<=study.heart.period_ms &&
      Number.isInteger(row.time_ms/study.low.receipt.cerebral_step_ms) &&
      typeof row.channel==="string" && /^[a-z][a-z0-9_]{0,47}$/.test(row.channel) &&
      Number.isFinite(row.ao_mmhg),"Invalid candidate coordinate, channel or pressure.");
    const key=rowKey(row.compliance_milli,row.beat,row.time_ms);
    requireValue(!edits.has(key),"Duplicate destination sample in candidate.");edits.set(key,row);
  }
  return edits;
}

export function compareHost(study,candidate=null,origin="native"){
  requireValue(["native","injected","file"].includes(origin) && (origin==="native")===(candidate===null),"Invalid source selection.");
  const edits=candidate?readCandidate(candidate,study):new Map();
  const source=study.heart.receipt.waveform_sha256,total=study.heart.receipt.sample_count*2;
  const native=Object.fromEntries(channels.map(key=>{
    const run=study[key],r=run.receipt;
    return [key,{mode:run.mode,worker_pid:r.worker_pid,send_ns:r.send_ns,reply_ns:r.reply_ns,
      waveform_sha256:r.waveform_sha256,guest_elf_sha256:r.guest_elf_sha256}];
  }));
  let first=null,mismatches=0;
  const foreign=candidate?.source_waveform_sha256;
  if(foreign && foreign!==source)first={reason:"source-digest",expected:source,actual:foreign};
  for(let b=0;b<study.heart.beats.length;b++){
    const src=study.heart.beats[b].samples;
    for(let i=0;i<src.length;i++)for(const side of sides){
      const run=study[side],base=run.beats[b].samples[i],expected=src[i],arm=run.compliance_milli;
      const row=edits.get(rowKey(arm,b+1,expected.time_ms)),sourceBeat=row?.source_beat??(b+1);
      const t=row?.source_time_ms??base.time_ms,actual=row?.ao_mmhg??base.ao_mmhg,channel=row?.channel??signal;
      const age=(b+1-sourceBeat)*study.heart.period_ms+expected.time_ms-t;
      const reason=run.source_waveform_sha256!==source?"source-digest":channel!==signal?"channel":
        sourceBeat!==b+1||t!==expected.time_ms?"timestamp":actual!==expected.ao_mmhg?"pressure":null;
      if(reason){mismatches++;first??={reason,compliance_milli:arm,beat:b+1,time_ms:expected.time_ms,
        source_beat:sourceBeat,source_time_ms:t,age_ms:age,channel,expected_mmhg:expected.ao_mmhg,actual_mmhg:actual};}
    }
  }
  return {schema:reportSchema,origin,step_pct:study.heart.step_pct,native,candidate,
    result:{verdict:first?"FAIL":"PASS",compared_rows:total,candidate_rows:edits.size,mismatched_rows:mismatches,first}};
}

function bindInspector(){
  const host=document.getElementById("circulation-diff");if(!host)return;
  host.innerHTML=`<header><div><h2>Host regression inspector</h2><p>Compare both cerebral inlet channels to the native aortic pressure, sample time and source digest.</p></div>
    <strong id="diff-verdict" aria-live="polite">Waiting</strong></header>
    <div id="diff-summary" role="status"></div><div id="diff-detail" hidden></div>
    <div class="diff-actions"><button id="diff-inject" type="button">Test one stale sample</button><button id="diff-reset" type="button">Clear candidate</button>
      <button id="diff-inspect" type="button">Inspect sample</button><button id="diff-open" type="button">Open candidate JSON</button>
      <input id="diff-file" hidden type="file" accept=".json,application/json"><button id="diff-save" type="button">Save report</button></div>
    <section id="host-waveforms" aria-label="Synchronized QNX and host waveforms"></section>
    <details><summary>Developer input format</summary><p>Start with a passing sample from this load. Replace the pressure, source channel or source clock in your host pipeline and open the file here. Entries override the indicated rows. Other rows retain their native values.</p>
      <button id="diff-template" type="button">Save candidate template</button></details><p id="diff-error" role="alert" hidden></p>`;
  const f=id=>document.getElementById("diff-"+id),ctrl=id=>document.getElementById("circulation-"+id);
  let study,report,epoch=0;
  function inspect(beat,time,arm){
    const selector=ctrl(arm===80?"low":"high");
    if(selector.getAttribute("aria-pressed")!=="true")selector.click();
    if(Number(ctrl("beat").value)!==beat){ctrl("beat").value=String(beat);ctrl("beat").dispatchEvent(new Event("change"));}
    ctrl("time").value=String(time);ctrl("time").dispatchEvent(new Event("input"));
  }
  const scope=createHostWaveforms(document.getElementById("host-waveforms"),inspect);
  host.querySelectorAll("button").forEach(b=>b.disabled=true);
  function show(candidate=null,origin="native"){
    const result=compareHost(study,candidate,origin);report=result;
    f("error").hidden=true;
    const r=result.result,m=r.first;
    host.dataset.verdict=r.verdict;host.dataset.origin=origin;
    f("verdict").textContent=r.verdict;
    const source={native:"Verified guest records",injected:"Injected host candidate",file:"Imported host candidate"}[origin];
    f("summary").textContent=source+" · "+r.compared_rows.toLocaleString("en-US")+" inlet rows checked · "+
      r.mismatched_rows.toLocaleString("en-US")+" sample differences"+(origin!=="native"?" · "+r.candidate_rows+" candidate rows":"");
    const detail=f("detail");detail.replaceChildren();detail.hidden=!m;
    if(m){
      if(m.reason==="source-digest"){detail.textContent="Source fingerprint mismatch. The candidate belongs to a different cardiac waveform.";}
      else{
        const items=[["First difference","Beat "+m.beat+" · "+m.time_ms+" ms · C "+(m.compliance_milli/1000).toFixed(2)],
          ["Source sample","Beat "+m.source_beat+" · "+m.source_time_ms+" ms"],
          ["Sample age",m.age_ms+" ms"],["Expected → received",m.expected_mmhg.toFixed(3)+" → "+m.actual_mmhg.toFixed(3)+" mmHg"],
          ["Channel",m.channel]];
        for(const [label,value] of items){const box=document.createElement("div"),s=document.createElement("small"),b=document.createElement("b");
          s.textContent=label;b.textContent=value;box.append(s,b);detail.append(box);}
      }
    }
    host.querySelectorAll("button").forEach(b=>b.disabled=false);
    f("reset").disabled=candidate===null;f("inspect").disabled=!m?.beat;
    scope.refresh(study,report);
  }
  function save(value,name){
    const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)],{type:"application/json"}));
    const a=document.createElement("a");a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),20000);
  }
  let firstStudy=true;
  document.addEventListener("circulation:study",event=>{epoch++;study=event.detail;show();
    if(firstStudy && location.hash==="#circulation-diff")requestAnimationFrame(()=>host.scrollIntoView({block:"start"}));
    firstStudy=false;
  });
  f("inject").onclick=()=>{epoch++;show(hostCandidate(study,true),"injected");};
  f("reset").onclick=()=>{epoch++;show();};
  f("inspect").onclick=()=>{
    const m=report.result.first;if(!m?.beat)return;
    inspect(m.beat,m.time_ms,m.compliance_milli);
    ctrl("time").focus({preventScroll:true});ctrl("time").scrollIntoView({block:"center"});
  };
  f("open").onclick=()=>f("file").click();
  f("file").onchange=async()=>{
    const file=f("file").files[0];f("file").value="";if(!file)return;
    const generation=++epoch;
    try{requireValue(file.size<=2*1024*1024,"Choose a candidate up to 2 MiB.");const input=JSON.parse(await file.text());
      if(generation===epoch)show(input,"file");}
    catch(e){if(generation!==epoch)return;f("error").textContent=e.message;f("error").hidden=false;}
  };
  f("save").onclick=()=>save(report,"host-regression-"+report.result.verdict.toLowerCase()+".json");
  f("template").onclick=()=>save(hostCandidate(study),"aortic-inlet-candidate.json");
}
if(typeof document!=="undefined")bindInspector();

