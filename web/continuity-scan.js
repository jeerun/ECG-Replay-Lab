// Whole-recording review. The CLI and this view use the same receipt
// intervals, pixel test, duration map, CSV, JSON and JUnit report.
import {clockReview} from "./continuity-refresh.js";
import {number} from "./continuity-display.js";
import {frameAt} from "./continuity-data.js";
import {projectionSize as N} from "./projection.js";
import {scanProjection,scanCSV,scanReport,durationRGB,milliseconds,parseMilliseconds} from "./projection-scan.js";

const count=n=>n.toLocaleString("en-US");
const short=ns=>ns===0?"0 ms":ns<1000?ns+" ns":ns<1000000?(ns/1000).toFixed(3)+" µs":(ns/1000000).toFixed(3)+" ms";
const at=ns=>(ns/1e9).toFixed(9)+" s";
const pixelText=index=>(index%N)+", "+Math.floor(index/N);
const limitOf=text=>/^(0|[1-9]\d{0,2})$/.test(text)&&+text<=255?+text:null;
const between=(n,max)=>Math.max(0,Math.min(max,n));
const pause=()=>new Promise(resolve=>setTimeout(resolve,0));

const template=`<div id="ct-scan-main"><div class="ct-scan-title">
  <div><h3>Display differences over time</h3>
  <p>Each display holds its last sample. The host counts time when any pixel exceeds the brightness limit.</p></div>
  <div class="ct-scan-nav"><span id="ct-scan-mode"></span>
    <button id="ct-scan-refresh" type="button" disabled>Screen refresh →</button></div>
</div>
<form id="ct-scan-options" novalidate>
  <label for="ct-scan-limit">Allow |Δ|</label>
  <input id="ct-scan-limit" type="text" inputmode="numeric" title="Allowed absolute change in 8-bit brightness, 0 to 255" autocomplete="off" aria-describedby="ct-scan-hint">
  <button id="ct-rescan" type="submit">Apply</button>
  <div id="ct-scan-presets" role="group" aria-label="Quick brightness limits">
    <button type="button" data-limit="0">Exact</button>
    <button type="button" data-limit="8">8</button>
    <button type="button" data-limit="16">16</button>
  </div>
  <div class="ct-scan-budget">
    <label for="ct-scan-ms">Allowed time</label>
    <input type="text" id="ct-scan-ms" inputmode="decimal" placeholder="Off" autocomplete="off" aria-describedby="ct-scan-hint">
    <span>ms</span>
    <output id="ct-scan-verdict" role="status"></output>
  </div>
</form>
<div id="ct-scan-hint"></div>
<div id="ct-scan-status" role="status"><progress id="ct-scan-progress" aria-label="Comparing receipt intervals"></progress>
<span id="ct-scan-progress-text">Checking QNX projections…</span></div>
<div id="ct-scan-results" hidden>
  <div class="ct-scan-grid">
    <div>
      <div class="ct-scan-wrap">
        <span>Time over limit per pixel</span>
        <canvas width="512" height="512" id="ct-scan-map" tabindex="0" role="img"
          aria-label="Duration above the limit at each pixel. Select a pixel or use arrow keys."></canvas>
        <i id="ct-scan-dot" hidden></i>
      </div>
      <div class="ct-scan-legend"><span>0 ms</span><i></i><span id="ct-scan-top"></span></div>
      <div class="ct-scan-readout">
        <span id="ct-scan-point"></span><b id="ct-scan-time"></b>
        <button type="button" id="ct-scan-hot" title="Select the pixel with the longest total duration">Longest</button>
      </div>
    </div>
    <div class="ct-scan-summary">
      <div class="ct-scan-counts">
        <div><span>Time over limit</span><strong id="ct-scan-total"></strong></div>
        <div><span>Longest stretch</span><strong id="ct-scan-long"></strong></div>
        <div><span>After first match</span><strong id="ct-scan-after"></strong></div>
      </div>
      <p id="ct-scan-hits"></p>
      <div class="ct-scan-overview">
        <div><b>Peak |Δ| by receipt time</b><span id="ct-scan-scale"></span></div>
        <canvas width="1024" height="164" id="ct-scan-plot" role="img" aria-label="Peak absolute difference across the recording"></canvas>
        <div><span id="ct-scan-axis"></span><span id="ct-scan-tally"></span></div>
      </div>
      <div class="ct-scan-choices">
        <button id="ct-scan-first">First over</button>
        <button id="ct-scan-area">Largest area</button>
        <button id="ct-scan-later" title="Longest individual receipt interval over the limit after the first matching backup frame">After match</button>
      </div>
      <div class="ct-scan-cursor">
        <button id="ct-scan-prev" aria-label="Previous interval over limit">←</button>
        <input type="range" min="0" id="ct-scan-range" aria-label="Intervals over limit">
        <button id="ct-scan-next" aria-label="Next interval over limit">→</button>
      </div>
      <div id="ct-scan-pair"></div>
      <div id="ct-scan-detail"></div>
      <div class="ct-scan-actions">
        <button id="ct-scan-open" class="primary">Inspect pair →</button>
        <button id="ct-scan-share" title="Copy a link to this check on the public monitor">Copy link</button>
        <button id="ct-scan-csv">CSV</button>
        <button id="ct-scan-json">JSON</button>
        <button id="ct-scan-junit">JUnit</button>
      </div>
    </div>
  </div>
  <input id="ct-scan-link" readonly aria-label="Copy the web link" hidden>
  <details class="ct-scan-notes"><summary>How the host measures time</summary>
    <p>QNX recorded the supervisor’s receipt times. The host compares the two synthetic projections from each receipt until the next one, including short intervals after both backups start. Equal sequences use identical input. No physical monitor refresh is measured.</p>
    <p>Color shows the total time above the limit at each pixel, over a dim polling image. A point on the map selects the first interval with its largest brightness change. The plot shows the peak at each receipt, including intervals narrower than one screen pixel.</p>
    <p id="ct-scan-lines"></p>
    <p id="ct-scan-exact"></p>
    <pre id="ct-scan-command"></pre>
  </details>
</div></div><div id="ct-refresh-view" hidden></div>`;

function timeline(canvas,scan,index){
  const ctx=canvas.getContext("2d"),{width:w,height:h}=canvas;
  const s=scan.summary;
  const x=t=>2+(w-4)*(t-s.start_ns)/(s.end_ns-s.start_ns);
  const y=v=>h-5-v*(h-14)/Math.max(s.peak_absolute,1);
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle="#29414f";
  for(let i=0;i<=4;i++)ctx.fillRect(Math.floor(i*(w-2)/4),0,2,h);
  ctx.fillRect(0,h-5,w,2);
  for(const r of scan.rows){
    if(!r.peak)continue;
    ctx.fillStyle=r.over?"#efb66e":"#587e92";
    ctx.fillRect(x(r.start_ns),y(r.peak),Math.max(2,x(r.end_ns)-x(r.start_ns)),h-5-y(r.peak));
  }
  if(s.limit>0&&s.limit<=s.peak_absolute){
    ctx.fillStyle="#becad2";
    for(let i=0;i<w;i+=14)ctx.fillRect(i,y(s.limit),7,2);
  }
  if(index>=0){
    const row=scan.rows[index];
    ctx.fillStyle="#91f2de";
    ctx.fillRect(x(row.start_ns)-1,0,2,h);
    ctx.beginPath();ctx.arc(x(row.start_ns),y(row.peak),6,0,Math.PI*2);ctx.fill();
  }
}

export function durationReview({load,pixels,style,query,download,inspect}){
  let last,limit=limitOf(query.get("scan_limit"))??0,budget=parseMilliseconds(query.get("duration_ms"));
  let pinned=query.get("test")==="scan",resume;
  // Keep an inspection's cursor only for the exact study, run and style it used.
  function open(body,{study,run,link},returning=false){

    const root=document.createElement("section");
    root.id="ct-scan";root.innerHTML=template;
    body.replaceChildren(root);
    const el=key=>root.querySelector("#ct-scan-"+key);
    const put=(key,s)=>{el(key).textContent=s;};
    const active=()=>root.isConnected&&root.closest("dialog")?.open;
    const submit=root.querySelector("#ct-rescan");
    const settings={window:style.window,bones:style.bones};
    const field=el("limit"),target=el("ms");
    const restore=returning&&resume?.run===run&&resume?.study===study&&resume.window===settings.window&&
      resume.bones===settings.bones&&resume.limit===limit?resume:null;
    field.value=limit;
    target.value=budget===null?"":milliseconds(budget);
    put("mode",settings.window+" · bones "+(settings.bones?"on":"off"));
    let scan,manifest,report,busy=false,canExport=false;
    const actions=["csv","json","junit","share"];
    el("share").hidden=!link;
    function resetShare(){
      put("share","Copy link");el("link").hidden=true;el("link").value="";
    }
    const buttons=el("presets").querySelectorAll("button");
    for(const b of buttons)b.onclick=()=>{
      field.value=b.dataset.limit;runScan();
    };
    const name=()=>`QNX-${study.recording}-${run.name}-duration-${limit}`;
    function validate(){
      const next=limitOf(field.value);
      const ns=parseMilliseconds(target.value);
      const valid=next!==null&&(target.value===""||ns!==null);
      const changed=next!==limit;
      if(valid)budget=ns;
      submit.disabled=busy||!valid||!!scan&&!changed;
      resetShare();
      for(const b of buttons){
        const chosen=+b.dataset.limit===next&&!changed;
        b.setAttribute("aria-pressed",String(chosen));b.disabled=busy||chosen;
      }
      field.setAttribute("aria-invalid",String(next===null));
      target.setAttribute("aria-invalid",String(target.value!==""&&ns===null));
      canExport=valid&&!changed&&!busy&&!!scan;
      for(const k of actions)el(k).disabled=!canExport;
      el("refresh").disabled=!canExport;
      el("results").hidden=!scan||changed||busy;
      put("hint",next===null?"Use a whole brightness value from 0 to 255.":
        !valid?"Enter 0–16000 ms with up to six decimal places, or clear the time limit.":
        changed?"Select Apply to scan with the new brightness limit.":"");
      let state="",verdict="";
      if(canExport){
        const actual=scan.summary.over_ns;
        state=budget===null?"off":actual>budget?"fail":"pass";
        verdict=state==="off"?"Measured":state==="pass"?"PASS":"FAIL +"+short(actual-budget);
        el("verdict").title=budget===null?"No time limit":milliseconds(actual)+" ms total, "+milliseconds(budget)+" ms allowed";
        const limitArg=" --max-pixel-delta "+limit;
        const budgetArg=budget===null?"":" --max-duration-ms "+milliseconds(budget);
        put("command",study.bundled?"node tools/check_projection.mjs --scan --recording "+study.recording+
          " --case "+run.name+" --window "+settings.window+(settings.bones?"":" --no-bones")+
          limitArg+budgetArg+" --out display-scan":"The CLI uses bundled recordings. Export this local result with JSON.");
        put("exact","Total "+milliseconds(actual)+" ms."+(budget===null?" Time limit off.":
          " Allowed "+milliseconds(budget)+" ms. "+milliseconds(Math.abs(actual-budget))+" ms "+(actual>budget?"over":"remaining")+"."));
      }
      put("verdict",verdict);el("verdict").dataset.check=state;
      report=null;
      return valid;
    }
    target.oninput=field.oninput=validate;
    for(const key of ["csv","json","junit"])el(key).onclick=()=>{
      if(!canExport)return;
      if(key==="csv")return download(scanCSV(scan),name()+".csv","text/csv");
      report??=scanReport(scan,{study,run,style:settings,budget,planesHash:manifest.planes_sha256});
      if(key==="json")download(report.json,name()+".json","application/json");
      else download(report.xml,name()+".junit.xml","application/xml");
    };
    function render(){
      const {summary:s,rows}=scan;
      const hits=rows.map((r,i)=>r.over?i:-1).filter(i=>i>=0);
      for(const [key,ns] of [["total",s.over_ns],["long",s.longest_ns],["after",s.after_match_ns],["top",s.max_pixel_ns]]){
        put(key,ns===null?"No match":short(ns));
        el(key).title=ns===null?"No common backup sample":milliseconds(ns)+" ms";
      }
      put("hits",count(s.touched_pixels)+" pixels exceeded |Δ| "+limit+" at least once."+
        (s.first_match_ns===null?"":" Backups first matched at "+number(s.first_match_sequence)+"."));
      put("tally",hits.length+" of "+rows.length+" intervals over");
      put("axis",(s.start_ns/1e9).toFixed(3)+" – "+(s.end_ns/1e9).toFixed(3)+" s");
      put("scale",s.peak_absolute+" / 255");
      const canvas=el("map"),ctx=canvas.getContext("2d");
      const image=ctx.createImageData(N,N);
      durationRGB(scan,pixels(frameAt(run,"P",rows[Math.max(0,scan.widest)].start_ns)),image.data);
      ctx.putImageData(image,0,0);
      const slider=el("range"),dot=el("dot"),plot=el("plot");
      const presets=[["first",scan.first],["area",scan.widest],["later",scan.post]];
      slider.max=Math.max(0,hits.length-1);slider.disabled=hits.length<2;
      el("hot").disabled=scan.index<0;
      let point=-1,selected=-1;
      function readPixel(index){
        point=index;
        dot.hidden=point<0;
        if(point<0){put("point","Select a pixel");put("time","");return;}
        dot.style.left=(point%N+.5)*100/N+"%";
        dot.style.top=(Math.floor(point/N)+.5)*100/N+"%";
        put("point","("+pixelText(point)+")");
        put("time",short(scan.time[point]));
        el("time").title=milliseconds(scan.time[point])+" ms · Peak |Δ| "+scan.high[point];
      }
      function pick(i,probe=rows[i]?.index??-1){
        const row=rows[i],position=hits.indexOf(i);
        selected=i;
        resetShare();
        readPixel(probe);
        for(const [key,value] of presets){
          el(key).disabled=value<0;
          el(key).setAttribute("aria-pressed",String(value>=0&&i===value));
        }
        slider.value=Math.max(0,position);
        el("prev").disabled=position<=0;
        el("next").disabled=position+1>=hits.length;
        el("open").disabled=!row;
        timeline(plot,scan,i);
        if(!row){
          put("lines","");slider.setAttribute("aria-valuetext","No interval selected");
          put("pair",hits.length?"This pixel stayed within the limit.":"No interval exceeded the limit.");
          put("detail",hits.length?"Select another point or use the interval controls.":"Try a lower brightness limit to see smaller differences.");
          return;
        }
        put("pair","Pulse "+number(row.pulse)+"   ·   Poll "+number(row.poll)+"   ·   "+short(row.end_ns-row.start_ns));
        put("detail",at(row.start_ns)+"   ·   "+count(row.over)+" pixels over   ·   Peak "+row.peak);
        put("lines","Selected interval ["+row.start_ns+", "+row.end_ns+") ns. The pulse and poll samples come from transcript lines "+
          row.pulse_line+" and "+row.poll_line+".");
        slider.setAttribute("aria-valuetext",(position+1)+" of "+hits.length+" at "+at(row.start_ns));
      }
      function selectPoint(index){
        pick(scan.time[index]?scan.when[index]:-1,index);
      }
      el("hot").onclick=()=>selectPoint(scan.index);
      for(const [key,i] of presets)el(key).onclick=()=>pick(i);
      slider.oninput=()=>pick(hits[+slider.value]);
      el("prev").onclick=()=>pick(hits[hits.indexOf(selected)-1]);
      el("next").onclick=()=>pick(hits[hits.indexOf(selected)+1]);
      const remember=extra=>{resume={study,run,...settings,limit,point,selected,extra,scan};};
      el("open").onclick=()=>{
        if(selected<0)return;
        remember(null);inspect(rows[selected].start_ns,point);
      };
      const main=el("main"),clock=root.querySelector("#ct-refresh-view");
      function launch(params){
        main.hidden=true;clock.hidden=false;body.scrollTop=0;
        clockReview(clock,{scan,study,run,link,settings,manifest,pixels,params,download,
          inspect:(ns,pixel,extra)=>{remember(extra);inspect(ns,pixel,true);},
          back:()=>{
            clock.hidden=true;main.hidden=false;body.scrollTop=0;el("refresh").focus({preventScroll:true});
          }});
      }
      el("refresh").onclick=()=>launch(new URLSearchParams());
      canvas.onclick=e=>{
        const box=canvas.getBoundingClientRect();
        const x=between(Math.floor(N*(e.clientX-box.left)/box.width),N-1);
        const y=between(Math.floor(N*(e.clientY-box.top)/box.height),N-1);
        selectPoint(y*N+x);
      };
      canvas.onkeydown=e=>{
        const step=e.shiftKey?10:1,p=point<0?N*N/2+N/2:point;
        let x=p%N,y=Math.floor(p/N);
        if(e.key==="ArrowLeft")x-=step;
        else if(e.key==="ArrowRight")x+=step;
        else if(e.key==="ArrowUp")y-=step;
        else if(e.key==="ArrowDown")y+=step;
        else return;
        e.preventDefault();selectPoint(between(y,N-1)*N+between(x,N-1));
      };
      plot.onclick=e=>{
        if(!hits.length)return;
        const box=plot.getBoundingClientRect();
        const t=s.start_ns+(s.end_ns-s.start_ns)*(e.clientX-box.left)/box.width;
        const distance=i=>Math.max(0,rows[i].start_ns-t,t-rows[i].end_ns);
        pick(hits.reduce((a,b)=>distance(a)<=distance(b)?a:b));
      };
      if(link)el("share").onclick=async()=>{
        if(!canExport)return;
        const url=new URL(link);
        const params=new URLSearchParams({view:"continuity",recording:study.recording,case:run.name,camera:"film",
          compare:1,window:settings.window,bones:+settings.bones,test:"scan",scan_limit:limit,
          duration_ms:budget===null?"off":milliseconds(budget)});
        if(selected>=0)params.set("ns",rows[selected].start_ns);
        if(point>=0)params.set("scan_pixel",point);
        url.search=params;
        try{
          await navigator.clipboard.writeText(url.href);
          put("share","Copied");
        }catch{
          const input=el("link");
          input.hidden=false;input.value=url.href;input.focus();input.select();
        }
      };
      const ns=query.get("ns"),pixel=query.get("scan_pixel");
      const row=pinned&&ns!==null?hits.find(i=>rows[i].start_ns===Number(ns)):undefined;
      if(restore&&restore.limit===limit&&restore.scan===scan)pick(restore.selected,restore.point);
      else if(pinned&&/^\d{1,6}$/.test(pixel)&&+pixel<N*N){
        if(row!==undefined)pick(row,+pixel);
        else selectPoint(+pixel);
      }else pick(row??scan.widest);
      if(restore?.extra&&restore.scan===scan)launch(new URLSearchParams(restore.extra));
      else if(pinned&&query.has("refresh_hz"))launch(query);
      pinned=false;
    }
    async function runScan(){
      if(busy||!validate()||submit.disabled)return;
      limit=+field.value;
      busy=true;scan=null;field.disabled=true;validate();
      el("status").hidden=false;
      el("progress").hidden=false;
      el("progress").removeAttribute("value");
      try{
        const data=await load();
        if(!active())return;
        if(!data)throw Error("Missing QNX projections.");
        manifest=data.manifest;
        const same=last&&last.run===run&&last.limit===limit&&last.window===settings.window&&last.bones===settings.bones;
        let updated=0;
        async function progress(n,total){
          if(!active())throw Error("Closed");
          const now=performance.now();
          if(n>0&&n<total&&now-updated<25)return;
          updated=now;
          el("progress").max=total;el("progress").value=n;
          put("progress-text","Checking "+n+" of "+total+" intervals…");
          await pause();
          if(!active())throw Error("Closed");
        }
        scan=same?last.scan:await scanProjection(run,pixels,{limit,progress});
        if(!active())return;
        last={run,limit,...settings,scan};
        render();el("status").hidden=true;
      }catch{
        if(!active())return;
        scan=null;
        put("progress-text","Could not finish this scan. Try again or reopen the recording.");
        el("progress").hidden=true;
      }finally{
        if(active()){busy=false;field.disabled=false;validate();}
      }
    }
    el("options").onsubmit=e=>{e.preventDefault();runScan();};
    runScan();
  }
  return open;
}
