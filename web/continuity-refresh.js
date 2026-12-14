// A clock the user can move without changing the QNX evidence. This is
// a synchronized host sampling model, independent of requestAnimationFrame.
import {refreshRates,refreshOffset,refreshModel,refreshExample,sampleRefresh,refreshReport,refreshCSV,
  phaseCSV,refreshRGB} from "./projection-refresh.js";
import {frameAt} from "./continuity-data.js";
import {projectionSize as N} from "./projection.js";

const show=n=>n.toLocaleString("en-US");
const within=(t,max)=>typeof t==="string"&&/^(0|[1-9]\d{0,12})$/.test(t)&&+t<=max;
const clamp=(a,b,n)=>Math.min(b,Math.max(a,n));
const point=i=>(i%N)+", "+Math.floor(i/N);
const markup=`<div class="ct-scan-title">
  <div><h3>Screen refresh <span>Host model</span></h3>
    <p>Both screens sample the latest QNX frames together. A hit is a refresh with any pixel over the limit.</p></div>
  <button id="ct-clock-back">← Duration map</button>
</div>
<div id="ct-clock-options">
  <label>Rate <select id="ct-clock-hz">${refreshRates.map(h=>`<option value="${h}">${h} Hz</option>`).join("")}</select></label>
  <label>Range <select id="ct-clock-scope"><option value="after">After first match</option><option value="run">Entire run</option></select></label>
  <div class="ct-scan-budget">
    <label for="ct-clock-allowed" title="Maximum refreshes over the brightness limit at any clock offset">Allow up to</label>
    <input id="ct-clock-allowed" type="text" inputmode="numeric" autocomplete="off" placeholder="Off" aria-describedby="ct-clock-hint">
    <span>ticks</span><output id="ct-clock-verdict" role="status"></output>
  </div>
</div>
<div id="ct-clock-hint"></div>
<div class="ct-scan-grid">
  <div>
    <div class="ct-scan-wrap" id="ct-clock-film">
      <canvas width="512" height="512" id="ct-clock-image" tabindex="0" role="img" aria-label="Brightness differences at this refresh. Click or move the probe with arrow keys."></canvas>
      <span id="ct-clock-label"></span>
      <i id="ct-clock-dot"></i>
      <div id="ct-clock-magnifier" aria-hidden="true">
        <canvas id="ct-clock-lens" width="25" height="25"></canvas><i></i>
        <b id="ct-clock-xy"></b>
      </div>
    </div>
    <div class="ct-clock-key"><b>Pulse brighter</b><b>Poll brighter</b><span id="ct-clock-limit"></span></div>
    <div class="ct-scan-readout">
      <span id="ct-clock-pixel"></span>
      <button id="ct-clock-next-pixel">Next pixel</button>
      <button id="ct-clock-loupe" aria-pressed="true" title="Toggle the 25 × 25 pixel detail">Detail</button>
    </div>
  </div>
  <div>
    <div class="ct-scan-counts">
      <div><span>Offsets with a hit</span><strong id="ct-clock-share"></strong></div>
      <div><span>Worst offset</span><strong id="ct-clock-worst"></strong></div>
      <div><span>At this offset</span><strong id="ct-clock-total"></strong></div>
    </div>
    <p id="ct-clock-summary"></p>
    <div class="ct-scan-overview">
      <div><b>Hits by clock offset</b><span id="ct-clock-offset"></span></div>
      <canvas width="1200" height="116" id="ct-clock-plot" role="img" aria-label="Refreshes above the limit for every clock offset"></canvas>
      <div><span>0 ms</span><span id="ct-clock-period"></span></div>
    </div>
    <div class="ct-scan-choices">
      <button id="ct-clock-before" title="Align one refresh one nanosecond before the selected QNX receipt">1 ns earlier</button>
      <button id="ct-clock-receipt" title="Align one refresh exactly on the selected QNX receipt">On receipt</button>
      <button id="ct-clock-min" title="Choose a clock offset with the fewest hits"><span>Fewest hits</span><b>Min</b></button>
      <button id="ct-clock-max" title="Choose a clock offset with the most hits"><span>Most hits</span><b>Max</b></button>
    </div>
    <div class="ct-clock-rail">
      <button id="ct-clock-prev" aria-label="Previous refresh">←</button>
      <div id="ct-clock-ticks" role="group" aria-label="Refresh ticks showing pulse and polling sequences"></div>
      <button id="ct-clock-next" aria-label="Next refresh">→</button>
    </div>
    <input type="range" id="ct-clock-range" aria-label="Refresh tick">
    <div id="ct-clock-sample" aria-live="polite"></div>
    <div id="ct-clock-time"></div>
    <div class="ct-scan-actions">
      <button id="ct-clock-open" class="primary">Inspect tick →</button>
      <button id="ct-clock-copy">Copy link</button>
      <button id="ct-clock-csv">Ticks</button>
      <button id="ct-clock-phase">Offsets</button>
      <button id="ct-clock-json">JSON</button>
      <button id="ct-clock-junit">JUnit</button>
    </div>
  </div>
</div>
<input id="ct-clock-link" readonly aria-label="Copy the web link" hidden>
<details class="ct-scan-notes">
  <summary>Clock model and CI command</summary>
  <p id="ct-clock-method"></p>
  <p>A hit is one refresh where any pixel exceeds the brightness limit. The percentage measures how much of the offset range gives at least one hit. Each offset is fixed for the entire window. The gate uses the largest count across all offsets, even when the selected clock misses every difference.</p>
  <p>Ticks start at the run epoch plus the offset. Both screens take their last received frames on each tick, including a receipt at the exact tick. The host assumes immediate updates, a common clock and no jitter, GPU delay or scanout. This is a sensitivity test. The VM did not measure a physical display or establish nanosecond timing accuracy.</p>
  <p id="ct-clock-units"></p><p id="ct-clock-source"></p>
  <pre id="ct-clock-command"></pre>
</details>`;

function explanation(model,choice,sample,row){
  if(!sample)return "No refresh occurs at this offset during the selected window.";
  if(!model.max_hits)return "No clock offset samples a pair over this brightness limit.";
  if(!sample.remainder&&sample.ns===model.anchor_ns-1&&!row.over)
    return "This tick comes 1 ns before the QNX receipt. The test still checks all other offsets.";
  if(row.over){
    const length=row.end_ns-row.start_ns,period=model.period_units/model.rate_numerator;
    if(length<period&&sample.tick<choice.samples.at(-1).tick){
      const dt=length<1000?length+" ns":length<1e6?(length/1e3).toFixed(3)+" µs":(length/1e6).toFixed(3)+" ms";
      return "This pair lasts "+dt+" at the QNX receiver. The screens hold it for "+(period/1e6).toFixed(3)+" ms.";
    }
  }
  if(!choice.hits)return "This clock misses every gap. The test still checks all other offsets.";
  if(model.min_hits===model.max_hits)return "All offsets give "+model.max_hits+(model.max_hits===1?" hit.":" hits.");
  return "The test checks every offset. The hit count ranges from "+model.min_hits+" to "+model.max_hits+".";
}

function sweep(canvas,m,offset){
  const ctx=canvas.getContext("2d"),{width:w,height:h}=canvas;
  const x=p=>2+(w-4)*p/m.period_units;
  const y=hits=>h-6-(h-19)*hits/Math.max(1,m.max_hits);
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle="#2a424d";
  ctx.fillRect(0,h-6,w,2);
  for(let i=0;i<=4;i++)ctx.fillRect(Math.floor(i*(w-2)/4),0,2,h);
  for(const s of m.segments){
    if(!s.hits)continue;
    ctx.fillStyle="#ecb56e";
    ctx.fillRect(x(s.start),y(s.hits),Math.max(2,x(s.end)-x(s.start)),h-6-y(s.hits));
  }
  const active=m.segments.find(s=>s.start<=offset&&offset<s.end);
  ctx.fillStyle="#7de9ce";
  ctx.fillRect(x(offset)-1.5,0,3,h);
  ctx.beginPath();ctx.arc(x(offset),y(active.hits),6,0,Math.PI*2);ctx.fill();
}

export function clockReview(root,{scan,study,run,link,settings,manifest,pixels,params,inspect,back,download}){
  root.innerHTML=markup;
  const el=k=>root.querySelector("#ct-clock-"+k),put=(k,t)=>{el(k).textContent=t;};
  const {first_match_ns:match,limit}=scan.summary;
  const rate=el("hz"),scope=el("scope"),target=el("allowed"),slider=el("range"),plot=el("plot");
  const canvas=el("image"),ctx=canvas.getContext("2d"),image=ctx.createImageData(N,N);
  const lens=el("lens").getContext("2d");
  const max=params.get("max_hits");
  target.value=within(max,3840)?max:"";
  el("back").onclick=back;
  el("copy").hidden=!link;
  rate.value=refreshRates.includes(params.get("refresh_hz"))?params.get("refresh_hz"):"60";
  const after=match!==null&&match<scan.summary.end_ns;
  scope.querySelector('[value="after"]').disabled=!after;
  scope.value=after&&params.get("scope")!=="run"?"after":"run";
  put("limit","|Δ| > "+limit);
  let model,choice,allowed,sample,row,probe=null,a,b,valid,loupe=true;
  const outputs=["csv","phase","json","junit"];
  const coord=v=>clamp(0,N-1,v);
  const setting=()=>({refresh_hz:model.hz,scope:model.scope,offset:choice.offset,
    max_hits:allowed??"off",...(sample?{tick:sample.tick,refresh_pixel:probe}:{})});
  const report=()=>refreshReport(scan,model,choice,{study,run,style:settings,allowed,planesHash:manifest.planes_sha256});
  function resetLink(){
    put("copy","Copy link");el("link").hidden=true;el("link").value="";
  }
  function validate(){
    resetLink();
    valid=target.value===""||within(target.value,3840);
    allowed=valid&&target.value!==""?+target.value:null;
    target.setAttribute("aria-invalid",String(!valid));
    for(const k of ["copy",...outputs])el(k).disabled=!valid;
    put("hint",valid?"":"Allow 0 to 3840 ticks or leave the field empty to measure only.");
    const pass=valid&&allowed!==null?model.max_hits<=allowed:null;
    put("verdict",!valid?"":pass===null?"Measured":pass?"PASS":"FAIL");
    el("verdict").dataset.check=pass===false?"fail":pass?"pass":"off";
    const cmd="node tools/check_projection.mjs --scan --recording "+study.recording+" --case "+run.name+
      " --window "+settings.window+(settings.bones?"":" --no-bones")+" --max-pixel-delta "+limit+
      " --refresh-hz "+model.hz+" --refresh-scope "+model.scope+
      (allowed===null?"":" --max-refresh-hits "+allowed)+" --offset-units "+choice.offset+
      (sample?" --tick "+sample.tick:"")+" --out refresh-check";
    put("command",!valid?"":study.bundled?cmd:"This recording is local. Save the results with JSON.");
  }
  target.oninput=validate;
  for(const k of outputs)el(k).onclick=()=>{
    if(!valid)return;
    const name=`QNX-${study.recording}-${run.name}-${model.hz}Hz-${model.scope}`;
    if(k==="csv")return download(refreshCSV(scan,choice),name+"-ticks.csv","text/csv");
    if(k==="phase")return download(phaseCSV(model),name+"-offsets.csv","text/csv");
    if(k==="json")return download(report().json,name+".json","application/json");
    download(report().xml,name+".junit.xml","application/xml");
  };
  if(link)el("copy").onclick=async()=>{
    if(!valid)return;
    const url=new URL(link);
    url.search=new URLSearchParams({view:"continuity",recording:study.recording,case:run.name,camera:"film",compare:1,
      window:settings.window,bones:+settings.bones,test:"scan",scan_limit:limit,ns:sample?.ns??model.start_ns,...setting()});
    try{await navigator.clipboard.writeText(url.href);put("copy","Copied");}
    catch{
      const input=el("link");
      input.hidden=false;input.value=url.href;input.focus();input.select();
    }
  };
  el("open").onclick=()=>{if(sample)inspect(sample.ns,probe,setting());};

  function readPixel(index){
    resetLink();
    probe=index;
    const dot=el("dot"),box=el("magnifier");
    dot.hidden=!sample;box.hidden=!sample||!loupe;
    el("loupe").setAttribute("aria-pressed",String(loupe));
    if(!sample){put("pixel","");return;}
    const x=index%N,y=Math.floor(index/N);
    dot.style.left=(x+.5)*100/N+"%";dot.style.top=(y+.5)*100/N+"%";
    box.dataset.side=x>255?"left":"right";
    box.dataset.edge=y<260?"bottom":"top";
    const d=a[index]-b[index];
    put("pixel",a[index]+" − "+b[index]+" = "+(d>0?"+":"")+d);
    put("xy",point(index));
    el("pixel").title="Pulse minus poll at ("+point(index)+")";
    if(loupe){
      lens.fillStyle="#0c2433";lens.fillRect(0,0,25,25);
      lens.drawImage(canvas,12-x,12-y);
    }
  }
  el("loupe").onclick=()=>{loupe=!loupe;readPixel(probe);};
  el("next-pixel").onclick=()=>{
    if(!row?.over)return;
    for(let step=1;step<=N*N;step++){
      const i=(probe+step)%(N*N);
      if(Math.abs(a[i]-b[i])>limit){readPixel(i);return;}
    }
  };
  canvas.onclick=e=>{
    if(!sample)return;
    const box=canvas.getBoundingClientRect();
    readPixel(coord(Math.floor((e.clientX-box.left)*N/box.width))+coord(Math.floor((e.clientY-box.top)*N/box.height))*N);
  };
  canvas.onkeydown=e=>{
    if(!sample)return;
    const step=e.shiftKey?10:1;
    let x=probe%N,y=Math.floor(probe/N);
    if(e.key==="ArrowRight")x+=step;
    else if(e.key==="ArrowLeft")x-=step;
    else if(e.key==="ArrowUp")y-=step;
    else if(e.key==="ArrowDown")y+=step;
    else return;
    e.stopPropagation();e.preventDefault();readPixel(coord(x)+N*coord(y));
  };
  function select(n,index){
    const ticks=choice.samples,total=ticks.length;
    sample=ticks[n];row=sample?scan.rows[sample.row]:null;
    choice.selected_tick=sample?.tick??null;
    put("summary",explanation(model,choice,sample,row));
    slider.disabled=total<2;slider.max=Math.max(0,total-1);slider.value=Math.max(0,n);
    el("prev").disabled=n<=0;el("next").disabled=n>=total-1;
    el("open").disabled=!sample;el("next-pixel").disabled=!row?.over;
    el("loupe").disabled=!sample;
    const rail=el("ticks");
    rail.replaceChildren();
    const first=clamp(0,Math.max(0,total-5),n-2);
    for(let k=first;k<Math.min(first+5,total);k++){
      const btn=document.createElement("button"),t=ticks[k],r=scan.rows[t.row];
      btn.innerHTML=`<span>${t.tick}</span><b>${r.pulse} / ${r.poll}</b>`;
      btn.setAttribute("aria-label",`Tick ${t.tick}, pulse ${r.pulse}, poll ${r.poll}, ${r.over} pixels over`);
      btn.setAttribute("aria-pressed",String(k===n));
      btn.dataset.hit=String(r.over>0);
      btn.onclick=()=>{select(k);rail.querySelector('[aria-pressed="true"]')?.focus({preventScroll:true});};
      rail.append(btn);
    }
    validate();
    if(!sample){
      ctx.clearRect(0,0,N,N);readPixel(null);
      put("label","No sample");put("sample","No refresh inside this time range.");
      put("time","Select a different offset.");put("source","");
      slider.setAttribute("aria-valuetext","No tick in range");return;
    }
    a=pixels(frameAt(run,"E",sample.ns));b=pixels(frameAt(run,"P",sample.ns));
    refreshRGB(a,b,limit,image.data);ctx.putImageData(image,0,0);
    const anchor=scan.rows.find(r=>r.start_ns===model.anchor_ns);
    readPixel(index??(row.over?row.index:null)??anchor?.index??row.index??(N*N/2+N/2));
    const ns=sample.ns,tail=sample.remainder?" + "+sample.remainder+"/"+model.rate_numerator+" ns":"";
    put("label","Pulse #"+row.pulse+"   /   Poll #"+row.poll);
    put("sample",`Tick ${sample.tick}   ·   ${show(row.over)} ${row.over===1?"pixel":"pixels"} over   ·   Peak |Δ| ${row.peak}`);
    el("sample").dataset.hit=String(row.over>0);
    const when=(ns/1e9).toFixed(9)+" s"+tail;
    put("time",when+"   ·   QNX lines "+row.pulse_line+" and "+row.poll_line);
    slider.setAttribute("aria-valuetext",`Tick ${sample.tick} at ${when}, ${row.over} pixels over`);
    put("source",`Receipt interval [${row.start_ns}, ${row.end_ns}) ns. The tick uses pulse #${row.pulse} and poll #${row.poll}. ${settings.window} window, bones ${settings.bones?"on":"off"}. The inset shows 25 × 25 pixels. Next pixel steps through differences above the limit.`);
  }
  slider.oninput=()=>select(+slider.value);
  el("prev").onclick=()=>select(+slider.value-1);
  el("next").onclick=()=>select(+slider.value+1);

  function choose(offset,tick,index){
    const {period_units:period,rate_numerator:num,anchor_ns:anchor}=model;
    try{choice=sampleRefresh(scan,model,{offset,tick});}
    catch(error){
      // A hand-edited deep link can name a tick outside this window.
      if(tick===undefined)throw error;
      choice=sampleRefresh(scan,model,{offset});
    }
    sweep(plot,model,choice.offset);
    put("offset",(choice.offset/num/1e6).toFixed(6)+" ms");
    put("total",choice.hits+" / "+choice.samples.length);
    for(const [key,t] of [["before",anchor-1],["receipt",anchor]]){
      const btn=el(key);
      btn.disabled=anchor===null||t<model.start_ns;
      btn.setAttribute("aria-pressed",String(!btn.disabled&&choice.offset===refreshOffset(model,t)));
      btn.onclick=()=>choose(refreshOffset(model,t),Math.floor(t*num/period));
    }
    for(const key of ["min","max"]){
      const btn=el(key),p=refreshExample(model,key);
      btn.setAttribute("aria-pressed",String(p===choice.offset));
      btn.disabled=model.min_hits===model.max_hits;
      btn.onclick=()=>choose(p);
    }
    put("units",`One ns is ${num} clock units. Each period has ${period} units. ${model.exposed_units} units of offset expose a hit. Selected offset ${choice.offset}. ${model.hz==="59.94"?"59.94 Hz uses 60000/1001 Hz.":""} In ticks.csv, add remainder_units / ${num} ns to whole_ns. Receipt row numbers start at zero in the JSON intervals array.`);
    select(choice.samples.findIndex(r=>r.tick===choice.selected_tick),index);
  }
  plot.onclick=e=>{
    const rect=plot.getBoundingClientRect(),p=(e.clientX-rect.left)/rect.width;
    let offset=clamp(0,model.period_units-1,Math.floor(p*model.period_units));
    // Thin ranges are drawn with a minimum stroke. Make that stroke clickable.
    const radius=3*model.period_units/rect.width;
    if(model.min_hits!==model.max_hits&&!model.segments.some(r=>r.hits>model.min_hits&&offset>=r.start&&offset<r.end)){
      const distance=r=>Math.max(0,r.start-offset,offset-r.end);
      const near=model.segments.filter(r=>r.hits>model.min_hits&&distance(r)<radius).sort((a,b)=>distance(a)-distance(b))[0];
      if(near)offset=Math.floor((near.start+near.end)/2);
    }
    choose(offset);
  };
  function setRate(restore=false){
    model=refreshModel(scan,{hz:rate.value,scope:scope.value});
    put("share",+(100*model.exposed_units/model.period_units).toFixed(6)+"%");
    el("share").title=`${model.exposed_units} of ${model.period_units} offset units`;
    put("worst",model.max_hits+(model.max_hits===1?" tick":" ticks"));
    put("period",(model.period_units/model.rate_numerator/1e6).toFixed(6)+" ms");
    const offset=params.get("offset"),tick=params.get("tick"),pixel=params.get("refresh_pixel");
    put("method",`The test covers [${model.start_ns}, ${model.end_ns}) ns. ${model.anchor_ns===null?"No interval exceeds the limit.":("On receipt selects the "+(model.scope==="after"?"longest interval over the limit after the first match":"first interval over the limit")+" at "+model.anchor_ns+" ns.")} The graph marks narrow offset ranges with a minimum stroke. Counts use the exact interval boundaries.`);
    choose(restore&&within(offset,model.period_units-1)?+offset:undefined,
      restore&&within(tick,3840)?+tick:undefined,restore&&within(pixel,N*N-1)?+pixel:undefined);
  }
  scope.onchange=rate.onchange=()=>setRate();
  setRate(true);
}
