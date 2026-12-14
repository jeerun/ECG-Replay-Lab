// The target generated depth planes in a separate run. This viewer interpolates
// them on the host. Both surfaces use the same settings and pixel coordinates.
import {$,put,number} from "./continuity-display.js";
import {surfaceBytes} from "./organ-assets.js";
import {durationReview} from "./continuity-scan.js";
import {frameAt,displayImpact} from "./continuity-data.js";
import {projectionFile,projectionSize as N,windows,unpackProjection,projectionPhase,
  projectionEngine,filmDifference,differenceRGB,filmProfile,rejoined,pixelGate} from "./projection.js";

const paths=["E","P"],limit=x=>Math.max(0,Math.min(x,N-1));
const signed=x=>x>0?"+"+x:String(x);
const count=x=>x.toLocaleString("en-US");
const coord=i=>[i%N,Math.floor(i/N)];
const pressed=(id,value)=>$(id).setAttribute("aria-pressed",String(value));
const title={surface:"Surface",skeleton:"Shoulders & spine",muscle:"Muscle",mediastinum:"Central vessels & esophagus",
  ribs:"Ribs & sternum",diaphragm:"Diaphragm",heart:"Heart",lung:"Lobes",airways:"Airways",vessels:"Pulmonary vessels"};

const center=N/2*N+N/2;
function surface(key,lens){
  const el=$("film-"+key),cell=el.closest(".ct-film-cell"),mark=cell.querySelector("i");
  const ctx=el.getContext("2d",{alpha:false}),image=ctx.createImageData(N,N);
  function draw(a,b){
    if(b)differenceRGB(a,b,image.data);
    else for(let i=0,j=0;i<a.length;i++,j+=4){
      image.data[j]=image.data[j+1]=image.data[j+2]=a[i];image.data[j+3]=255;
    }
    ctx.putImageData(image,0,0);
  }
  function cursor(index){
    mark.hidden=index===null;
    if(mark.hidden)return;
    const [x,y]=coord(index);
    mark.style.left=((x+.5)*lens.zoom-lens.x)*100/N+"%";
    mark.style.top=((y+.5)*lens.zoom-lens.y)*100/N+"%";
  }
  return {el,cell,draw,cursor};
}

function currentFrames(ctx){
  return Object.fromEntries(paths.map(key=>[key,frameAt(ctx.run,key,ctx.ns)]));
}

function status(a,b,index){
  const [x,y]=coord(index);
  return [x+", "+y,"Pulse "+a[index],"Poll "+b[index],"Δ "+signed(a[index]-b[index])].join("   ·   ");
}

export function filmViewer({data,read,query,sync,onReady,compare,show,showScan,download}){
  const lens={zoom:[2,3].includes(+query.get("zoom"))?+query.get("zoom"):1,x:0,y:0};
  const films={E:surface("E",lens),P:surface("P",lens),D:surface("D",lens)};
  const style={bones:query.get("bones")!=="0",
    window:Object.hasOwn(windows,query.get("window"))?query.get("window"):"standard"};
  const param=query.get("pixel"),limitText=query.get("pixel_limit");
  let allowance=limitText==="off"?null:/^\d{1,3}$/.test(limitText)&&+limitText<256?+limitText:0;
  let probe=/^\d{1,6}$/.test(param)&&+param<N*N?+param:null;
  let subtract=query.get("subtract")==="1",request,result,err,view=null;
  let last={},metrics=null,rejoin,peak;
  let returning=null;
  let anchor=/^\d{1,6}$/.test(query.get("anchor"))&&+query.get("anchor")<N*N?+query.get("anchor"):probe??center;
  const cache=new Map();

  function load(){
    if(request)return request;
    request=Promise.all([read(projectionFile),surfaceBytes("./projection.bin")])
      .then(([text,bytes])=>unpackProjection(text,bytes))
      .then(({manifest,planes})=>{
        const render=projectionEngine(planes);
        result={manifest,render};
        controls();onReady();
        return result;
      }).catch(error=>{
        request=null;err=error;onReady();return null;
      });
    return request;
  }

  function pixels(frame){
    // The input validator already checked the payload for every sequence.
    // Cache by model frame and shared display settings, never by receipt time.
    const key=frame.seq+"/"+style.window+"/"+style.bones;
    const hit=cache.get(key);
    if(hit){cache.delete(key);cache.set(key,hit);return hit;}
    const out=result.render(projectionPhase(data,frame),style);
    cache.set(key,out);
    if(cache.size>8)cache.delete(cache.keys().next().value);
    return out;
  }

  function focus(point=anchor){
    anchor=point;
    const [x,y]=coord(point),z=lens.zoom;
    const bound=v=>Math.max(0,Math.min((z-1)*N,Math.round(v*z-N/2)));
    lens.x=bound(x);lens.y=bound(y);
    for(const {el,cursor} of Object.values(films)){
      el.style.transform=`translate(${-lens.x*100/N}%,${-lens.y*100/N}%) scale(${z})`;
      cursor(probe);
    }
    $("film").dataset.zoom=z;
    put("film-zoom",z+"×");
    $("film-zoom").setAttribute("aria-label","Zoom "+z+"×. Change to "+(z%3+1)+"×.");
  }
  function zoom(){
    lens.zoom=lens.zoom%3+1;
    focus(lens.zoom===1?center:probe??anchor);sync();
  }
  $("film-zoom").onclick=zoom;
  $("film-rejoin").onclick=()=>{
    if(!view||!peak||!rejoin)return;
    compare(view.ns===rejoin.ns?peak.ns:rejoin.ns);
  };
  function readout(){
    if(!view||!last.E&&!last.P)return;
    const {paired,id}=view;
    for(const f of Object.values(films))f.cursor(probe);
    const sub=paired&&subtract;
    if(probe!==null)put("film-readout",paired?status(last.E,last.P,probe):
      "Pixel "+coord(probe).join(", ")+"   ·   Brightness "+last[id][probe]+" / 255");
    else if(sub)put("film-readout",count(metrics.changed)+" pixels differ   ·   Peak |Δ| "+metrics.peak+" / 255");
    else put("film-readout",paired?"Tap either film to compare the same pixel":"Tap to inspect a pixel  ·  8-bit brightness");
  }

  function redraw(){
    if(!view||!result)return;
    const {paired,id}=view;
    const sub=paired&&subtract,frames=currentFrames(view);
    if(paired&&rejoin&&peak){
      const match=view.ns===rejoin.ns;
      put("film-rejoin",match?"← Peak gap":"First match →");
      $("film-rejoin").title=match?"Largest right lung ΔV gap":"First shared sequence on both backups · "+number(rejoin.seq);
    }
    const a=paired||id==="E"?pixels(frames.E):null,b=paired||id==="P"?pixels(frames.P):null;
    if(last.E===a&&last.P===b&&last.sub===sub)return;
    for(const k of paths){
      const active=!sub&&(paired||id===k),p=k==="E"?a:b;
      films[k].cell.hidden=!active;
      if(active&&(p!==last[k]||last.sub))films[k].draw(p);
      if(p)films[k].el.dataset.sequence=frames[k].seq;
    }
    films.D.cell.hidden=!sub;
    $("film").dataset.subtract=String(sub);
    if(sub){
      films.D.draw(a,b);
      metrics=filmDifference(a,b);
      films.D.el.dataset.peak=metrics.peak;
      films.D.el.dataset.mean=metrics.mean.toFixed(5);
      put("film-state","Pulse − poll");
    }else put("film-state","512 × 512");
    last={E:a,P:b,sub};readout();
  }

  function controls(){
    pressed("bones",style.bones);pressed("subtract",!!view?.paired&&subtract);
    $("window").value=style.window;
    $("subtract").disabled=!view?.gap;
    $("subtract").title=view?.paired?"Pulse brightness minus poll brightness":"Compare at the largest right lung ΔV gap";
    $("film-tools").hidden=$("film").hidden=!view;
    $("film").dataset.pair=String(!!view?.paired);
    $("film-grid").hidden=!result;
    if(!view)return;
    if(returning&&(style.window!==returning.window||style.bones!==returning.bones))returning=null;
    $("film-return").hidden=!returning;
    $("film-rejoin").hidden=!!returning||!view.paired||!peak||!rejoin;
    focus();
    if(!result){err=null;load();}
    else redraw();
  }

  function update(ctx,explicit=false){
    const was=view;
    view=ctx;
    if(returning&&(!ctx?.paired||ctx.run!==returning.run||ctx.ns!==returning.ns||
        style.window!==returning.window||style.bones!==returning.bones)){
      returning=null;$("film-return").hidden=true;
      $("film-rejoin").hidden=!ctx?.paired||!peak||!rejoin;
    }
    if(!view&&!was)return;
    if(view&&was?.run!==view.run){peak=displayImpact(view.run).peak[3];rejoin=rejoined(view.run);}
    if(!view||!was||explicit||view.paired!==was.paired||view.run!==was.run)controls();
    else redraw();
  }

  function reset(){
    returning=null;style.window="standard";style.bones=true;subtract=false;probe=null;last={};anchor=center;lens.zoom=1;
    controls();sync();
  }
  function state(){
    if(!view)return {};
    const out={};
    if(style.window!=="standard")out.window=style.window;
    if(!style.bones)out.bones=0;
    if(subtract&&view.paired)out.subtract=1;
    if(probe!==null)out.pixel=probe;
    if(allowance!==0)out.pixel_limit=allowance??"off";
    if(lens.zoom>1){out.zoom=lens.zoom;out.anchor=anchor;}
    return out;
  }
  $("bones").onclick=()=>{style.bones=!style.bones;controls();sync();};
  $("window").onchange=()=>{style.window=$("window").value;controls();sync();};
  $("render").onclick=show;
  $("subtract").onclick=()=>{
    if(!view?.paired){subtract=true;compare();return;}
    subtract=!subtract;controls();sync();
  };
  for(const {el} of Object.values(films)){
    let dragging=null;
    function point(e){
      const rect=el.getBoundingClientRect();
      const x=limit(Math.floor(N*(e.clientX-rect.left)/rect.width));
      const y=limit(Math.floor(N*(e.clientY-rect.top)/rect.height));
      probe=x+y*N;readout();
    }
    el.onpointerdown=e=>{
      if(e.button!==0||!e.isPrimary)return;
      const w=el.getBoundingClientRect().width;
      dragging={id:e.pointerId,x:e.clientX,y:e.clientY,s:N/w,pan:false,
        cx:(N/2+lens.x)/lens.zoom,cy:(N/2+lens.y)/lens.zoom};
      el.setPointerCapture(e.pointerId);
      if(lens.zoom===1)point(e);
    };
    el.onpointermove=e=>{
      const d=dragging;
      if(!d||d.id!==e.pointerId)return;
      if(lens.zoom===1){point(e);return;}
      const x=d.x-e.clientX,y=d.y-e.clientY;
      if(!d.pan&&Math.hypot(x,y)<4)return;
      d.pan=true;
      focus(limit(Math.round(d.cx+x*d.s))+N*limit(Math.round(d.cy+y*d.s)));
    };
    el.onpointerup=e=>{if(dragging?.id===e.pointerId&&!dragging.pan)point(e);};
    el.onlostpointercapture=()=>{dragging=null;sync();};
    el.ondblclick=zoom;
    el.onkeydown=e=>{
      if(e.key==="Escape"&&probe!==null)probe=null;
      else if(e.key==="Enter")probe=probe===null?Math.floor(N/2)*(N+1):null;
      else if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.key)){
        const [x,y]=coord(probe??Math.floor(N/2)*(N+1)),d=e.shiftKey?10:1;
        probe=limit(x+(e.key==="ArrowRight"?d:e.key==="ArrowLeft"?-d:0))
          +N*limit(y+(e.key==="ArrowDown"?d:e.key==="ArrowUp"?-d:0));
        if(lens.zoom>1)focus(probe);
      }else return;
      e.preventDefault();e.stopPropagation();readout();sync();
    };
  }

  function snapshot(key,diff=false){
    if(!view||!result||!last[key])throw Error("Wait for the projection to load.");
    const k=diff&&last.sub?"D":key;
    const out=document.createElement("canvas");out.width=N;out.height=N+(diff?128:64);
    const g=out.getContext("2d");
    g.fillStyle="#050b10";g.fillRect(0,0,N,out.height);
    g.drawImage(films[k].el,0,30);
    // In subtraction mode the report still shows both original images.
    if(last.sub&&k!=="D"){
      films[k].draw(last[k]);g.drawImage(films[k].el,0,30);
    }
    const frames=currentFrames(view);
    const name=k==="D"?"Pulse "+number(frames.E.seq)+" − poll "+number(frames.P.seq):
      (k==="E"?"Pulse ":"Poll ")+number(frames[k].seq);
    g.fillStyle="#e1edf3";g.font="15px monospace";
    g.fillText("Synthetic projection",12,20);
    g.textAlign="right";g.fillText(name,N-12,20);
    g.font="bold 18px monospace";g.fillText("L",N-14,58);
    g.textAlign="left";g.fillText("R",14,58);
    g.font="14px monospace";
    g.fillText(style.window+"  ·  bones "+(style.bones?"on":"off"),12,N+52);
    g.textAlign="right";g.fillText(k==="D"?"Blue − / orange +":"512 × 512",N-12,N+52);
    if(diff){
      g.textAlign="left";g.fillStyle="#a9bfcb";g.font="12px sans-serif";
      g.fillText("Synthetic model · No clinical use · CC BY 4.0",12,N+75);
      g.fillText("BodyParts3D © The Database Center for Life Science  ·  HuBMAP HRA",12,N+95);
      g.fillText("K. Browne & H. Schlehlein  ·  github.com/jeerun/ECG-Replay-Lab",12,N+115);
    }
    return out;
  }

  async function proof(body,ctx,close){
    const root=document.createElement("section");
    root.className="ct-projection";
    root.textContent="Checking the compressed planes and both QNX runs…";body.replaceChildren(root);
    const loaded=await load();
    if(!root.isConnected)return;
    if(!loaded){root.textContent=err?.message||"Projection unavailable.";return;}
    const m=loaded.manifest,frames=currentFrames(ctx);
    const a=pixels(frames.E),b=pixels(frames.P),delta=filmDifference(a,b);
    const peak=displayImpact(ctx.run).peak[3],match=rejoined(ctx.run);
    const checkMatch=!!(match&&delta.changed);
    const reference=delta.changed?delta:peak?filmDifference(pixels(peak.a),pixels(peak.b)):null;
    let index=probe??(reference?.changed?reference.index:center);
    const totals=k=>m.layers.reduce((s,t)=>s+t[k],0);
    const ms=n=>(n/1e6).toFixed(2);
    const name="QNX-"+ctx.study.recording+"-"+ctx.run.name+"-"+ctx.ns;
    root.innerHTML=`<div class="ct-proj-lead">
        <div><h3>Native planes verified</h3>
        <p>Two QNX runs and the host agree on all 18,350,080 bytes.</p></div>
        <button type="button" id="ct-film-jump" class="primary">${checkMatch?"Check first match":peak?"Compare peak gap":"Show projection"}</button>
      </div>
      <p>QNX 8 produced depth planes from ${count(totals("triangles"))} triangles in a separate job.
        The host blends those planes for the last message each display received. This is a synthetic view.</p>
      <h3>Display check · ${number(frames.E.seq)} vs ${number(frames.P.seq)}</h3>
      <p>${delta.changed?count(delta.changed)+" pixels differ. "+(frames.E.seq>frames.P.seq?"Polling":"Pulse")+" holds the older sample.":
        "Both films have the same brightness at every pixel."}</p>
      <div class="ct-proj-profile">
        <div><b>Brightness along row <span id="ct-row"></span></b>
          <span>${style.window} · bones ${style.bones?"on":"off"}</span></div>
        <svg id="ct-profile" role="img" aria-label="Brightness by horizontal pixel, zero to 255" viewBox="0 0 512 95" preserveAspectRatio="none">
          <path d="M0 1H512 M0 47H512 M0 94H512 M128 0V95 M256 0V95 M384 0V95" stroke="#24424f" stroke-width="1"/>
          <path id="ct-line-poll" fill="none" stroke="#ffbe7b" stroke-width="2.4" />
          <path id="ct-line-pulse" fill="none" stroke="#65e0c3" stroke-width="1.55" />
          <path id="ct-line-probe" stroke="#e9f3fa" stroke-width="1" />
        </svg>
        <input id="ct-profile-x" type="range" min="0" max="511" step="1" aria-label="Horizontal pixel">
        <div class="ct-proj-line"><span id="ct-probe-x"></span>
          <b id="ct-probe-a"></b><b id="ct-probe-b"></b><b id="ct-probe-d"></b></div>
        <div class="ct-files">
          <button type="button" id="ct-film-pixel">Show pixel</button>
          <button type="button" id="ct-film-profile">Row CSV</button>
          <span>Mean |Δ| ${delta.mean.toFixed(2)} · peak ${delta.peak} / 255</span>
        </div>
      </div>
      <div class="ct-photometry" role="group" aria-label="Image regression test">
        <label for="ct-limit">Allowed |Δ|</label>
        <input id="ct-limit" type="number" step="1" min="0" max="255" placeholder="off" aria-describedby="ct-rule">
        <output id="ct-fresult" for="ct-limit" role="status"></output>
        <button id="ct-fxml" type="button">JUnit</button>
        <button id="ct-run-scan" type="button">Scan recording →</button>
      </div>
      <p id="ct-rule">Test the largest brightness difference at this instant. Set 0 for an exact match or clear to skip.</p>
      <h3>Target time per layer</h3>
      <p>CLOCK_MONOTONIC around each layer, including mesh reads and plane writes. Runs use the same executable on one VM. Network and browser time are excluded.</p>
      <table><thead><tr><th>Layer</th><th>Planes</th><th>Run 1 · ms</th><th>Run 2 · ms</th></tr></thead>
        <tbody>${m.layers.map(t=>`<tr><th>${title[t.name]}</th><td>${t.phases}</td>
          <td>${ms(t.elapsed_ns)}</td><td>${ms(t.repeat_ns)}</td></tr>`).join("")}</tbody>
        <tfoot><tr><th>Layer sum</th><td>70</td><td>${ms(totals("elapsed_ns"))}</td><td>${ms(totals("repeat_ns"))}</td></tr></tfoot>
      </table>
      <details><summary>Reproduce and check SHA-256</summary>
        <p>Depth planes · both QNX runs and the host</p><code>${m.planes_sha256}</code>
        <p>Cross-built QNX executable</p><code>${m.elf_sha256}</code>
        <p>Check the planes and export the same pair from the repository.</p>
        <pre></pre>
      </details>
      <div class="ct-files">
        <button id="ct-proj-json">QNX record</button>
        <a href="https://github.com/jeerun/ECG-Replay-Lab/blob/main/native/projection.c" target="_blank" rel="noopener">C source ↗</a>
      </div>`;
    $("run-scan").onclick=showScan;
    const field=$("limit");
    field.value=allowance??"";
    function gate(){
      if(!field.validity.valid||field.value!==""&&!/^\d{1,3}$/.test(field.value)){
        $("fxml").disabled=true;$("fresult").dataset.check="invalid";
        put("fresult","Use 0–255");root.querySelector("pre").textContent="Enter a valid pixel limit.";return;
      }
      allowance=field.value===""?null:Number(field.value);
      const {pass,xml}=pixelGate({recording:ctx.study.recording,which:ctx.run.name,
        seqE:frames.E.seq,seqP:frames.P.seq,peak:delta.peak,changed:delta.changed,max:allowance});
      $("fxml").disabled=false;
      $("fresult").dataset.check=allowance===null?"off":pass?"pass":"fail";
      put("fresult",allowance===null?"Limit off":(pass?"PASS  ":"FAIL  ")+delta.peak+(pass?" ≤ ":" > ")+allowance);
      $("fxml").onclick=()=>download(xml,name+"-pixels.junit.xml","application/xml");
      root.querySelector("pre").textContent=ctx.study.bundled?
        "node tools/check_projection.mjs --recording "+ctx.study.recording+" --case "+ctx.run.name+
        " --ns "+ctx.ns+" --row "+coord(index)[1]+" --window "+style.window+(style.bones?"":" --no-bones")+
        (allowance===null?"":" --max-pixel-delta "+allowance)+" --out film":
        "node tools/check_projection.mjs\nThe CLI replays bundled recordings only.";
    }
    field.oninput=()=>{gate();sync();};
    gate();
    $("proj-json").onclick=()=>download(JSON.stringify(m,null,2)+"\n",projectionFile,"application/json");
    const row=coord(index)[1];
    function curve(k,p){
      const xy=[];
      for(let x=0;x<N;x++)xy.push(x+","+(94-93*p[row*N+x]/255).toFixed(2));
      $(k).setAttribute("d","M"+xy.join("L"));
    }
    put("row",row);curve("line-pulse",a);curve("line-poll",b);
    function set(x){
      index=row*N+x;$("profile-x").value=x;
      $("line-probe").setAttribute("d","M"+x+" 0V95");
      put("probe-x","x "+x);
      put("probe-a","Pulse "+number(frames.E.seq)+" · "+a[index]);
      put("probe-b","Poll "+number(frames.P.seq)+" · "+b[index]);
      put("probe-d","Δ "+signed(a[index]-b[index]));
    }
    set(index%N);
    $("profile-x").oninput=e=>set(+e.target.value);
    $("profile").onclick=e=>{
      const rect=e.currentTarget.getBoundingClientRect();
      set(limit(Math.floor((e.clientX-rect.left)*N/rect.width)));
    };
    $("film-profile").onclick=()=>download(filmProfile(a,b,row,frames.E.seq,frames.P.seq),
      name+"-"+style.window+(style.bones?"":"-soft-only")+"-row-"+row+".csv","text/csv");
    $("film-jump").onclick=()=>{
      close();probe=index;subtract=!!peak;
      compare(checkMatch?match.ns:peak?.ns??ctx.ns);readout();
      if(peak)show();
    };
    $("film-pixel").onclick=()=>{close();probe=index;subtract=false;focus(index);compare(ctx.ns);readout();};
  }
  function inspectGap(){
    style.window="standard";style.bones=true;lens.zoom=1;anchor=center;
    probe=null;subtract=true;last={};compare();controls();
  }
  let resume=false;
  $("film-return").onclick=()=>{resume=!!returning;showScan();};
  const review=durationReview({load,pixels,style,query,download,inspect:(ns,index,clock=false)=>{
    $("drawer").close();
    probe=index;subtract=true;lens.zoom=clock?3:1;anchor=clock?index:center;
    compare(ns);returning={run:view?.run,ns,...style};put("film-return",clock?"← Refresh":"← Scan");
    controls();readout();
  }});
  function scan(body,context){
    const restore=resume;resume=false;
    review(body,context,restore);
  }
  return {update,reset,state,snapshot,proof,inspectGap,scan,status:()=>result?"yes":err?"error":"loading"};
}
