// Only a pair of validated row ordinals can enter this viewer. The test
// function runs on the developer's machine and never crosses the URL.
import {channels,samples} from "./organ-data.js";
import {element,pressed} from "./organ-panel.js";

const el=id=>document.getElementById("kl-"+id);
const put=(id,v)=>{el(id).textContent=v;};
const signalNames={"heart":"Beat 8","lungs/symmetric":"Lungs 1×","lungs/obstructed":"Lungs 4×",
  "brain/high":"High compliance","brain/low":"Low compliance"};

export function mountCollision(panels,{sourceOf,seriesFor,draw,onSide}){
  let pair,side,preview,plots,timer;
  function plot(){
    if(pair)draw(el("pair-wave"),plots,pair,side);
  }
  new ResizeObserver(plot).observe(el("pair-wave"));
  function select(next){
    side=next;
    const r=pair[side],source=sourceOf(r),widget=r.signal.split("/")[0];
    const spec=channels[widget],sample=samples(source)[r.index];
    preview=panels[widget];
    preview.preview(el("pair-stage"),source,sample);
    const value=widget==="lungs"?sample.left_ml.toFixed(1):r.text;
    put("pair-side",(side==="left"?"First":"Next")+" · "+r.time_ms+" ms");
    el("pair-model").dataset.side=side;
    put("pair-value",value+" "+spec.units);
    put("pair-metric",widget==="lungs"?"Left volume":spec.metric);
    for(const id of ["left","right"])pressed(el(id),side===id);
    plot();
  }
  function stop(){
    clearInterval(timer);timer=null;
    put("flip","Alternate samples");pressed(el("flip"),false);
  }
  function clear(){
    stop();preview?.preview(null);preview=pair=plots=null;
  }
  function show(item,initial,keyName){
    pair=item;
    const {mode,left:a,right:b}=pair,original=mode==="original";
    const widget=a.signal.split("/")[0],spec=channels[widget];
    plots=seriesFor(pair);
    put("pair-title",spec.name+" · Compare samples");
    put("pair-origin",original?"Original workers":"Two replay workers");
    put("pair-field",widget==="lungs"?"Left volume · mL":spec.metric+" · "+spec.units);
    for(const [id,r,name] of [["left",a,"First"],["right",b,"Next"]]){
      const index=original?(r.call+1)/2:r.call;
      const number=name+" · "+(original?"Input":"Reply")+" #"+index.toLocaleString("en-US");
      el(id).replaceChildren(element("span",number),element("strong",r.time_ms+" ms"),element("span",signalNames[r.signal]));
    }
    const table=el("changes").tBodies[0];
    table.replaceChildren();
    const row=(name,take,show=String)=>{
      const tr=element("tr",""),heading=element("th",name);
      heading.scope="row";tr.append(heading);
      const same=take(a)===take(b);
      tr.dataset.same=String(same);
      for(const r of [a,b]){
        const cell=element("td",show(take(r)));
        cell.title=String(take(r));tr.append(cell);
      }
      table.append(tr);
    };
    row("Worker PID",r=>r.pid);
    row("Waveform",r=>r.waveform,v=>v.slice(0,9)+"…");
    row("Row",r=>r.index);
    row("Time",r=>r.time_ms,v=>v+" ms");
    row("Display",r=>r.text,v=>v+" "+spec.units);
    const wrap=a.index!==b.index && a.index%128===b.index%128 && a.pid===b.pid && a.waveform===b.waveform;
    if(wrap)row("7-bit row",r=>r.index%128);
    if(keyName!==null){
      put("insight",keyName==="None"?"An empty key reuses every sample.":keyName+" matches both samples.");
      put("pair-reason","The selected fields would reuse the first sample. Highlighted fields differ. Check them before choosing your key.");
    }else if(wrap){
      put("insight","Rows "+a.index+" and "+b.index+" both become "+a.index%128+" with a 7-bit counter.");
      put("pair-reason","The counter repeats after 128 rows. Compare the full row index with its last seven bits.");
    }else{
      put("insight","These records identify different samples.");
      put("pair-reason","Highlighted fields differ. The link selects recorded samples only. Check the key function in the originating test.");
    }
    select(initial);
  }
  for(const id of ["left","right"])el(id).onclick=()=>{stop();select(id);onSide(id);};
  el("flip").onclick=()=>{
    if(timer){stop();onSide(side);return;}
    const flip=()=>select(side==="left"?"right":"left");
    flip();timer=setInterval(flip,950);
    put("flip","Pause");pressed(el("flip"),true);
  };
  return {show,clear,stop,selected:()=>side};
}
