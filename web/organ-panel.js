import {channels} from "./organ-data.js";

const settings={
  heart:{layers:["Cutaway","Surface"],peer:"lv_mmhg",secondary:"Ventricle",jump:"Aortic peak"},
  lungs:{layers:["Airways","Surface"],peer:"left_ml",secondary:"Left volume",jump:"Volume gap"},
  brain:{layers:["Vessels","Section"],peer:"ao_mmhg",secondary:"Aortic inlet",jump:"Brain peak"}
};

export function element(tag,text) {
  const el=document.createElement(tag);el.textContent=text;return el;
}
export function button(text,action) {
  const el=element("button",text);el.type="button";el.onclick=action;return el;
}
export function pressed(el,value){el.setAttribute("aria-pressed",String(value));}

function series(chart,rows,key,peer){
  const values=rows.flatMap(row=>[row[key],row[peer]]);
  const lo=Math.min(...values),hi=Math.max(...values);
  const x=i=>6+388*i/(rows.length-1);
  const y=value=>80-72*(value-lo)/(hi-lo || 1);
  const signal=chart.querySelector(".mark.signal"),other=chart.querySelector(".mark.other");
  for(const [name,field] of [["signal",key],["other",peer]]){
    chart.querySelector(".wave."+name).setAttribute("d","M"+rows.map((r,i)=>x(i).toFixed(2)+","+y(r[field]).toFixed(2)).join("L"));
  }
  const line=chart.querySelector(".cursor"),old=chart.querySelector(".old");
  function move(l,px){ l.setAttribute("x1",px);l.setAttribute("x2",px); }
  return (index,sourceIndex)=>{
    move(line,x(index));
    old.style.visibility=sourceIndex===index?"hidden":"visible";
    move(old,x(sourceIndex));
    for(const [dot,field] of [[signal,key],[other,peer]]){
      dot.setAttribute("cx",x(sourceIndex));dot.setAttribute("cy",y(rows[sourceIndex][field]));
    }
  };
}

export function mountPanel(key,actions){
  const spec=channels[key],cfg=settings[key];
  const card=document.getElementById("panel").content.firstElementChild.cloneNode(true);
  const q=s=>card.querySelector(s);
  const host=q(".organ"),title=q("h2"),clock=q(".time"),input=q(".scrub"),drawer=q(".settings");
  const layerList=q(".layers"),zoom=q(".zoom"),back=q(".back"),next=q(".next"),note=q(".model-note");
  const alt=q(".secondary strong"),val=q(".measures strong"),jump=q(".jump");
  let graph,previousRows,previousIndex,stale,scene,layer=0,select,orbit;
  const section=q(".section-tools");
  if(key!=="brain")section.remove();
  else{
    const depth=section.querySelector("input");
    depth.oninput=()=>{section.querySelector("output").textContent=depth.value+" mm";scene?.setPlane(+depth.value);};
  }
  card.dataset.name=key;card.setAttribute("aria-labelledby",key+"-title");
  title.id=key+"-title";title.textContent=spec.name;
  host.id=key+"-scene";host.setAttribute("aria-label",spec.name+" atlas");
  host.setAttribute("role","group");
  q(".quantity").textContent=spec.metric;q(".secondary .quantity").textContent=cfg.secondary;
  for(const unit of card.querySelectorAll(".measures small"))unit.textContent=spec.units;
  const pattern=q("pattern");pattern.id="grid-"+key;
  q(".chart rect").setAttribute("fill","url(#grid-"+key+")");
  input.setAttribute("aria-label",spec.name+" sample time");
  input.min=0;input.max=key==="lungs"?250:210;
  input.oninput=()=>actions.seek(key,Number(input.value)*spec.step);
  input.onpointerdown=()=>actions.pause();
  back.setAttribute("aria-label",spec.name+" previous sample");
  next.setAttribute("aria-label",spec.name+" next sample");
  back.onclick=()=>actions.seek(key,(Number(input.value)-1)*spec.step);
  next.onclick=()=>actions.seek(key,(Number(input.value)+1)*spec.step);
  jump.textContent=cfg.jump;jump.onclick=()=>actions.jump(key);
  zoom.onclick=()=>actions.focus(key);
  layerList.setAttribute("aria-label",spec.name+" view");

  function setLayer(value){
    layer=value;
    Array.from(layerList.children).forEach((b,i)=>pressed(b,i===value));
    if(key==="brain"){
      section.hidden=!value;
      scene?.setOrbit(false);
      scene?.setView(value?"section":"vessels");
      scene?.reset();note.textContent="";
    }else if(key==="lungs")scene?.showAirways(!value);
    else scene?.setMode(value?"surface":"section");
  }
  for(const [i,text] of cfg.layers.entries())layerList.append(button(text,()=>setLayer(i)));
  setLayer(0);
  if(key==="heart"){
    drawer.append(element("span","Beat 8 · 145% afterload"));
    const heart=button("Valve event",()=>actions.valve());
    heart.title="First published sample after aortic opening";drawer.append(heart);
  }else{
    const lung=key==="lungs";
    const label=lung?"Left resistance":"Compliance";
    select=document.createElement("select");select.id=key+"-setting";
    const el=element("label",label);el.htmlFor=select.id;
    for(const [id,text] of lung?[["symmetric","1× · Symmetric"],["obstructed","4× · Obstructed"]]:
      [["low","0.08 mL/mmHg"],["high","0.32 mL/mmHg"]])select.add(new Option(text,id));
    select.onchange=()=>actions.setting(key,select.value);
    if(!lung){
      orbit=button("Orbit",()=>scene?.setOrbit(orbit.getAttribute("aria-pressed")!=="true"));
      orbit.title="Rotate brain independently of playback";orbit.disabled=true;pressed(orbit,false);
      drawer.append(orbit);
    }
    drawer.append(el,select);
  }
  document.getElementById("models").append(card);
  // Borrow the existing canvas for inspection. This keeps the same camera and
  // WebGL context, even when a phone normally hides two of the three panels.
  const stage=host.parentElement;
  let inspection;
  function previewSample(){
    if(!inspection)return;
    const {row,run}=inspection;
    if(key==="heart")scene?.seek(row.time_ms);
    else if(key==="lungs")scene?.seek(row,run.preset);
    else host.dataset.timeMs=String(row.time_ms);
  }
  function preview(slot,run,row){
    if(slot){
      if(host.parentElement!==slot)slot.append(host);
      inspection={run,row};
      previewSample();
    }else if(inspection){
      stage.prepend(host);inspection=null;previousIndex=null;
    }
  }
  async function mount(data){
    if(key==="heart"){
      const {createPumpHeart}=await import("./pump-heart.js");
      scene=createPumpHeart(host,null,{zoom:.94,aorticOnly:true,tissueTexture:true});
      scene.setCase(data.pulse.heart.beats[7]);
    }else if(key==="lungs"){
      const {mountLungs}=await import("./organ-lungs.js");
      scene=await mountLungs(host);
      if(host.dataset.renderer==="projection")note.textContent="2D projection";
    }else{
      const {mountTheatreBrains}=await import("./replay-theatre-brain.js");
      scene=await mountTheatreBrains({previous:host,
        onOrbit(active){pressed(orbit,active);orbit.textContent=active?"Stop":"Orbit";},
        onProbe(hit){
          note.textContent=hit?hit.label+" · "+hit.coordinates.map(n=>n.toFixed(1)).join(" / ")+" mm":"";
        }});
      scene.setPlane(Number(section.querySelector("input").value));
      orbit.disabled=false;
    }
    setLayer(layer);previousIndex=null;previewSample();
  }
  function update({run,rows,index,sourceIndex,expected,shown}){
    if(card.hidden || inspection){previousIndex=null;return;}
    if(previousRows===rows && previousIndex===index && stale===(index!==sourceIndex))return;
    if(previousRows!==rows){
      graph=series(q(".chart"),rows,spec.field,cfg.peer);
      if(select)select.value=key==="lungs"?run.preset:run.compliance_milli===80?"low":"high";
    }
    stale=index!==sourceIndex;previousIndex=index;previousRows=rows;
    graph(index,sourceIndex);
    card.classList.toggle("stale",stale);
    card.dataset.row=String(sourceIndex);card.dataset.pid=String(run.receipt.worker_pid);
    card.dataset.requestedMs=String(expected.time_ms);card.dataset.displayedMs=String(shown.time_ms);
    card.dataset.waveform=run.receipt.waveform_sha256;
    card.dataset.value=String(shown[spec.field]);
    val.textContent=shown[spec.field].toFixed(1);
    alt.textContent=shown[cfg.peer].toFixed(1);
    input.value=index;
    clock.textContent=expected.time_ms+" ms";
    input.setAttribute("aria-valuetext",expected.time_ms+" milliseconds, "+spec.metric+" "+val.textContent+" "+spec.units);
    back.disabled=!index;next.disabled=index===rows.length-1;
    if(key==="heart"){
      scene?.seek(shown.time_ms);
      note.textContent=shown.aortic_open?"Ejection":shown.mitral_open?"Filling":"Valves closed";
    }else if(key==="lungs"){
      scene?.seek(shown,run.preset);
      jump.textContent=run.preset==="symmetric"?"At 540 ms":"Largest gap";
      note.textContent=(shown.time_ms<run.inspiration_ms?"Inspiration":"Expiration")+(host.dataset.renderer==="projection"?" · 2D":"");
    }else{
      // The pressure is a lumped measurement. Atlas vessel colours are static.
      host.dataset.timeMs=String(shown.time_ms);
    }
  }
  function show(visible,focused){
    card.hidden=!visible;
    if(!visible && key==="brain")scene?.setOrbit(false);
    zoom.setAttribute("aria-label",focused?"Show all organs":"Expand "+spec.name);
    zoom.title=zoom.getAttribute("aria-label");
    zoom.querySelector("use").setAttribute("href",focused?"#compress":"#expand");
  }
  function reset(){
    if(key==="brain"){
      const range=section.querySelector("input");
      range.value=15;range.oninput();
    }
    setLayer(0);scene?.reset();
  }
  function failed(){note.textContent="Atlas unavailable";host.dataset.unavailable="true";}
  function observe(position){
    if(card.hidden)return [];
    const d=card.dataset;
    const signal=key==="heart"?key:key+"/"+position[key==="brain"?"arm":"preset"];
    return [{signal,requested_ms:position[spec.clock],text:val.textContent,
      shown:{pid:Number(d.pid),waveform:d.waveform,index:Number(d.row),
        time_ms:Number(d.displayedMs),value:Number(d.value)}}];
  }
  return {card,show,update,mount,reset,failed,observe,preview,stopOrbit(){if(key==="brain")scene?.setOrbit(false);}};
}
