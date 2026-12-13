import {channels,samples,selectRuns,defaults} from "./organ-data.js";
import {element,pressed} from "./organ-panel.js";
import {keys} from "./organ-trace.js";
import {mapCase,mapFile,mapPosition,mapSummary,mapXML,readCacheMap,widgets} from "./organ-cache-map.js";
import {keyNames,signals,writeSequence} from "./organ-reducer-data.js";

const $=id=>document.getElementById("cm-"+id);
const put=(id,text)=>{$(id).textContent=text;};
const number=n=>n.toLocaleString("en-US");
const short=signal=>signals[signal].split(" · ").at(-1);
const caption=r=>short(r.signal)+" "+r.requested_ms+" ms";
const clamp=(i,n)=>Math.max(0,Math.min(i,n-1));

// Draw the field once per policy and resolution. The interactive layer
// moves a crosshair over those exact cells without resampling the input.
function field(plane,key,size,dpr){
  const {readings,sources,n,step,rows,mask,failures}=plane;
  const margin=Math.max(32,Math.round(size*.1)),width=size-margin-6,scale=width/n;
  const off=document.createElement("canvas");
  off.width=off.height=Math.round(size*dpr);
  const ctx=off.getContext("2d");
  ctx.scale(dpr,dpr);
  const at=i=>margin+(i+.5)*scale;
  const span=width/sources.length;
  ctx.fillStyle="#071821";ctx.fillRect(margin,margin,width,width);
  if(sources.length===2){
    ctx.fillStyle="#0c222e";
    ctx.fillRect(margin+span,margin,span,span);
    ctx.fillRect(margin,margin+span,span,span);
  }
  ctx.lineWidth=1;
  for(let i=0;i<=sources.length*4;i++){
    const p=margin+i*span/4;
    ctx.beginPath();ctx.moveTo(margin,p);ctx.lineTo(size-6,p);
    ctx.moveTo(p,margin);ctx.lineTo(p,size-6);
    ctx.strokeStyle=i%4?"#12303c":"#3e6272";
    ctx.stroke();
  }
  const values=readings.map(a=>a.shown.value);
  const min=Math.min(...values),range=Math.max(...values)-min||1;
  function profile(){
    ctx.textAlign="center";ctx.font=(size<350?"10px":"11px")+" system-ui";
    for(const [k,s] of sources.entries()){
      const color=k?"#a4afff":"#7ac4ee";
      const x=margin+span*(k+.5);
      ctx.fillStyle=color;
      ctx.fillText(short(s)+" · 0–"+(rows-1)*step+" ms",x,11,span-3);
      ctx.beginPath();
      for(let i=k*rows;i<(k+1)*rows;i++){
        const y=margin-4-(margin-20)*(values[i]-min)/range;
        if(i===k*rows)ctx.moveTo(at(i),y);else ctx.lineTo(at(i),y);
      }
      ctx.strokeStyle=color;ctx.lineWidth=1.35;ctx.stroke();
    }
  }
  profile();
  ctx.save();ctx.transform(0,1,1,0,0,0);
  // Reflect each glyph back to keep vertical labels upright.
  ctx.textAlign="center";ctx.font=(size<350?"10px":"11px")+" system-ui";
  for(const [k,s] of sources.entries()){
    const color=k?"#a4afff":"#7ac4ee";
    ctx.save();ctx.translate(margin+span*(k+.5),10);ctx.scale(-1,1);
    ctx.fillStyle=color;ctx.fillText(short(s)+" · 0–"+(rows-1)*step+" ms",0,0,span-3);ctx.restore();
    ctx.beginPath();
    for(let i=k*rows;i<(k+1)*rows;i++){
      const y=margin-4-(margin-20)*(values[i]-min)/range;
      if(i===k*rows)ctx.moveTo(at(i),y);else ctx.lineTo(at(i),y);
    }
    ctx.strokeStyle=color;ctx.lineWidth=1.35;ctx.stroke();
  }
  ctx.restore();
  const dot=Math.max(1.15,scale*1.04);
  ctx.fillStyle="#4687b5";
  for(let i=0;i<mask.length;i++)if(mask[i]&1)
    ctx.fillRect(at(i%n)-dot*.5,at(Math.floor(i/n))-dot*.5,dot,dot);
  const spots=failures[key],rare=spots.length<20;
  for(const pos of spots){
    const x=at(pos%n),y=at(Math.floor(pos/n));
    ctx.fillStyle="#ffa169";
    if(rare){
      ctx.beginPath();ctx.arc(x,y,3.6,0,2*Math.PI);ctx.fill();
      ctx.beginPath();ctx.arc(x,y,6.5,0,2*Math.PI);ctx.strokeStyle="#ff985c99";ctx.stroke();
    }else{
      const side=spots.length>1000?dot:2.5;
      ctx.fillRect(x-side/2,y-side/2,side,side);
    }
  }
  ctx.beginPath();ctx.moveTo(margin,margin);ctx.lineTo(size-6,size-6);
  ctx.strokeStyle="#70e7c8";ctx.lineWidth=1.6;ctx.stroke();
  return {off,margin,width,at,scale,key,plane,size,dpr};
}

export function pairExplorer(data,panels,actions){
  const dialog=document.getElementById("cache-map"),canvas=$("plot");
  let bundled,serial=0,local=false,map,plane,key,point,layer,preview;
  function release(){
    preview?.preview(null);preview=null;
  }
  function stamp(){
    if(local){actions.stamp(null);return;}
    const params={test:"map",widget:point.widget,key,x:point.x+1,y:point.y+1};
    actions.stamp(actions.locationFor(new URLSearchParams(params)));
  }
  function draw(){
    if(!map || !point || !dialog.open || $("body").hidden)return;
    const size=canvas.clientWidth,dpr=Math.min(3,Math.max(2,devicePixelRatio));
    if(!size)return;
    if(!layer || layer.plane!==plane || layer.key!==key || layer.size!==size || layer.dpr!==dpr){
      layer=field(plane,key,size,dpr);
      canvas.width=canvas.height=layer.off.width;
    }
    const {off,at,margin,width}=layer;
    const ctx=canvas.getContext("2d");
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,off.width,off.height);ctx.drawImage(off,0,0);
    ctx.scale(dpr,dpr);
    const x=at(point.x),y=at(point.y);
    ctx.beginPath();ctx.moveTo(x,margin);ctx.lineTo(x,margin+width);
    ctx.moveTo(margin,y);ctx.lineTo(margin+width,y);
    ctx.lineWidth=1;ctx.strokeStyle="#fff8caac";ctx.stroke();
    ctx.beginPath();ctx.arc(x,y,8,0,Math.PI*2);
    ctx.lineWidth=2.2;ctx.strokeStyle="#fff4c1";ctx.stroke();
    ctx.beginPath();ctx.arc(x,y,3.2,0,Math.PI*2);
    ctx.fillStyle=point.passed?"#e5fffb":"#ff9951";ctx.fill();
  }
  function describe(x,y){
    const label=caption(plane.readings[x])+" → "+caption(plane.readings[y]);
    put("position",label);return label;
  }
  function hit(event){
    if(!layer || !map)return;
    const rect=canvas.getBoundingClientRect(),{scale,margin}=layer;
    const coordinate=d=>clamp(Math.floor((d-margin)/scale),plane.n);
    const x=event.clientX-rect.left,y=event.clientY-rect.top;
    // A sparse failure has a ring larger than its subpixel cell. Match
    // the visible ring, including finger taps on narrow screens.
    const spots=plane.failures[key];
    if(spots.length<20)for(const i of spots){
      const a=i%plane.n,b=Math.floor(i/plane.n);
      if(Math.hypot(x-layer.at(a),y-layer.at(b))<=(event.pointerType==="touch"?14:8))return [a,b];
    }
    return [coordinate(x),coordinate(y)];
  }
  canvas.onpointermove=e=>{const pos=hit(e);if(pos)describe(...pos);};
  canvas.onpointerleave=()=>{if(point)describe(point.x,point.y);};
  canvas.onclick=e=>{
    const pos=hit(e);
    if(pos)select(pos[1]*plane.n+pos[0]);
  };
  canvas.onkeydown=e=>{
    if(!point)return;
    const {x,y}=point,step=e.shiftKey?10:1;
    const moves={ArrowUp:[x,y-step],ArrowDown:[x,y+step],ArrowLeft:[x-step,y],ArrowRight:[x+step,y],
      Home:[0,y],End:[plane.n-1,y]};
    if(!Object.hasOwn(moves,e.key))return;
    e.preventDefault();
    const [a,b]=moves[e.key];
    select(clamp(b,plane.n)*plane.n+clamp(a,plane.n));
  };
  new ResizeObserver(draw).observe(canvas);

  function rows({first,target,reply}){
    const body=$("table").tBodies[0];body.replaceChildren();
    for(const [label,r] of [["First",first],["Target",target],["Reply",reply]]){
      const tr=document.createElement("tr"),th=element("th",label);
      th.scope="row";tr.append(th);
      const values=s=>[short(s.signal),s.requested_ms+" ms",s.shown.value.toFixed(8),String(s.shown.pid)];
      const wanted=values(target);
      for(const [i,v] of values(r).entries()){
        const cell=element("td",v);
        if(i===3)cell.title=r.shown.waveform;
        if(label==="Reply" && v!==wanted[i])cell.className="cm-different";
        tr.append(cell);
      }
      body.append(tr);
    }
  }
  function proof(){
    const {record,batch,pair,pid,widget}=point;
    put("batch","Batch "+(batch+1)+" · pair "+number(pair+1)+" · PID "+pid);
    put("mode","Slot "+(point.reused?"reused":"replaced"));
    const overall=mapSummary(map,key);
    put("summary",number(map.total)+" ordered pairs across three widgets. Each pair uses two messages per key "+
      "(one write and one lookup), for "+number(6*map.total)+" messages. "+
      keyNames[key]+" gives "+number(overall.wrong)+" wrong bindings. "+
      "The batch PID belongs to the cache process. The table shows the original signal workers.");
    put("raw",record.header.join("\n")+"\nstdout SHA-256 "+record.stdout_sha256+
      "\nPair "+(pair+1)+" · writer digit "+record.writers[pair]);
    const verify=local?" --verify qnx-cache-map.json":"";
    put("command","node tools/check_cache_map.mjs"+verify+" --key "+key+" --widget "+widget+" --junit map.xml\n"+
      "node tools/replay_cache.mjs --replay requests.json --key "+key);
  }

  function select(position){
    const {widget,failures,mask}=plane;
    point=mapCase(map,widget,key,position);
    const {x,y,passed,first,target,reply,reused}=point;
    const wrong=failures[key],ix=wrong.indexOf(position);
    const spec=channels[widget];
    const summary=number(wrong.length)+" wrong "+(wrong.length===1?"binding":"bindings");
    $("message").hidden=true;
    for(const b of $("widgets").children)pressed(b,b.dataset.widget===widget);
    for(const b of $("keys").children){
      const count=failures[b.dataset.key].length;
      pressed(b,b.dataset.key===key);
      b.lastElementChild.dataset.ok=!count;b.lastElementChild.textContent=number(count);
      b.setAttribute("aria-label",keyNames[b.dataset.key]+", "+number(count)+" wrong bindings");
    }
    put("heading",number(mask.length)+" "+(widget==="lungs"?"lung":widget)+" pairs");
    put("note",summary+" with "+keyNames[key]+". Each test starts empty.");
    put("count",ix>=0?"Mismatch "+number(ix+1)+" / "+number(wrong.length):wrong.length?summary:"All pairs pass");
    $("prev").disabled=$("next").disabled=!wrong.length;
    $("swap").disabled=x===y;
    canvas.setAttribute("aria-label",spec.name+" pair map. "+describe(x,y)+". "+(passed?"Pass.":"Wrong binding."));
    draw();
    if(preview && preview!==panels[widget])release();
    preview=panels[widget];
    const choice=reply.signal.split("/")[1];
    const run=selectRuns(data,{...defaults,...(widget==="lungs"?{preset:choice}:widget==="brain"?{arm:choice}:{})})[widget];
    preview.preview($("stage"),run,samples(run)[reply.shown.index]);
    put("metric",spec.metric+" · Reply");
    put("value",reply.text+" "+spec.units);
    $("finding").dataset.ok=passed;
    const cross=reply.shown.pid!==target.shown.pid;
    put("finding",passed?reused?"Pass · Same row":"Pass · Fresh row":cross?"Fail · Wrong worker":"Fail · Wrong row");
    const equal=first.text===target.text;
    let why=passed?reused?"The same signal and row were requested twice.":
      equal?"The key changed despite an identical label. The correct row loaded.":"The second request loaded the correct row.":
      first.requested_ms===target.requested_ms?"Same time and label. The reply came from the first signal.":
      "Both labels read "+target.text+". The first row stayed in the cache.";
    if(!passed && cross && widget==="lungs"){
      const left=r=>data.ventilation[r.signal.split("/")[1]].samples[r.shown.index].left_ml.toFixed(1);
      if(left(reply)!==left(target))why="The left volume is "+left(reply)+" mL instead of "+left(target)+" mL.";
    }
    put("why",why);
    rows(point);proof();stamp();
  }

  function jump(direction){
    const list=plane.failures[key],at=point.position;
    if(!list.length)return;
    if(direction>0)select(list.find(i=>i>at)??list[0]);
    else{
      let j=list.length-1;
      while(j>=0 && list[j]>=at)j--;
      select(list[j]??list.at(-1));
    }
  }
  function initial(widget,mode,position=-1){
    plane=map.planes[widget];key=mode;
    const fallback=plane.failures[mode][0]??plane.failures.time[0]??plane.failures.text[0]??0;
    select(position>=0 && position<plane.mask.length?position:fallback);
  }
  for(const b of $("widgets").children)b.onclick=()=>initial(b.dataset.widget,key);
  for(const b of $("keys").children)b.onclick=()=>{
    // Keep the selected pair visible across fixes. Next mismatch can
    // then take the user to any remaining failure of the new key.
    key=b.dataset.key;select(point.position);
  };
  $("prev").onclick=()=>jump(-1);
  $("next").onclick=()=>jump(1);
  $("swap").onclick=()=>select(point.x*plane.n+point.y);
  $("design").onclick=()=>{
    release();
    actions.design(key,plane.widget,()=>{
      if(dialog.open){select(point.position);$("design").focus({preventScroll:true});}
    });
  };
  $("open").onclick=()=>{
    release();
    actions.replay({input:point.input,mode:key},()=>{
      if(dialog.open){select(point.position);$("open").focus({preventScroll:true});}
    });
  };
  function save(file,body,message,type="application/json"){
    actions.download(body,file,type);
    put("message",message);$("message").hidden=false;
  }
  $("save").onclick=()=>save("requests.json",writeSequence(point.input),"Saved these two input requests.");
  $("xml").onclick=()=>save(plane.widget+"-"+key+".xml",mapXML(mapSummary(map,key,plane.widget)),
    "Saved the complete "+plane.widget+" check with "+keyNames[key]+".","application/xml");
  $("file").onclick=()=>save(mapFile,map.text,"Saved all three widgets and the 95 QNX output fingerprints.");
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{
    ++serial;release();point=map=plane=layer=null;actions.stamp();
  });

  async function open(params=new URLSearchParams(),raw=null,input=null){
    const token=++serial;
    actions.pause();release();
    point=map=plane=layer=null;local=raw!==null;
    if(!dialog.open)dialog.showModal();
    dialog.scrollTop=0;
    $("body").hidden=true;$("evidence").open=false;
    $("status").hidden=false;put("status","Checking QNX pair records…");
    put("origin",local?"Local file":"QNX 8.0.0");
    for(const b of $("widgets").children)b.disabled=true;
    try{
      const progress=(i,n)=>{
        if(serial===token && i%5===0)put("status","Checking QNX inputs · "+i+" / "+n+" batches");
      };
      const load=(s,builtIn)=>readCacheMap(data,s,builtIn,undefined,progress);
      const result=local?await load(raw,false):await (bundled??=actions.read(mapFile)
        .then(text=>load(text,true)).catch(err=>{bundled=null;throw err;}));
      if(serial!==token)return;
      map=result;
      const name=params.get("widget"),mode=params.get("key");
      const widget=widgets.includes(name)?name:"brain";
      const grid=map.planes[widget],x=Number(params.get("x"))-1,y=Number(params.get("y"))-1;
      const valid=[x,y].every(v=>Number.isInteger(v) && v>=0 && v<grid.n);
      const position=input?mapPosition(grid,input):valid?y*grid.n+x:-1;
      put("origin",(local?"Local · ":"QNX 8.0.0 · ")+number(map.total)+" pairs verified");
      $("status").hidden=true;$("body").hidden=false;
      for(const b of $("widgets").children)b.disabled=false;
      initial(widget,keys.includes(mode)?mode:"time",position);
    }catch{
      if(serial!==token)return;
      release();point=map=layer=plane=null;
      $("body").hidden=true;$("status").hidden=false;
      put("status","Could not verify this map. Use an original recording and matching organ data.");
    }
  }
  $("launch").onclick=()=>open();$("launch").disabled=false;
  return {open,fromPair:(input,key)=>open(new URLSearchParams({widget:input.requests[0].signal.split("/")[0],key}),null,input)};
}
