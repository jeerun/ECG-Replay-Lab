import {channels,samples} from "./organ-data.js";
import {element,button,pressed} from "./organ-panel.js";
import {panelNames} from "./organ-order.js";

const $=id=>document.getElementById("or-"+id);
const put=(id,text)=>{$(id).textContent=text;};
export const label=id=>channels[panelNames[id%3]].name+" "+(id<3?"A":"B");
const time=value=>(Number(value)/1000).toFixed(3)+" µs";
const ns=value=>Number(value).toLocaleString("en-US")+" ns";

function signal(canvas,series,on,row){
  const w=canvas.clientWidth,h=canvas.clientHeight;
  if(!w||!h)return;
  const scale=Math.min(devicePixelRatio,3),ctx=canvas.getContext("2d");
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);ctx.scale(scale,scale);
  const values=series.flat(),min=Math.min(...values),range=Math.max(...values)-min||1;
  const x=i=>5+(w-10)*i/(series[0].length-1),y=v=>5+(h-10)*(1-(v-min)/range);
  ctx.fillStyle="#233b48";
  for(let a=1;a<5;a++)ctx.fillRect(w*a/5,2,.7,h-4);
  for(const side of [1-on,on]){
    ctx.beginPath();
    series[side].forEach((value,i)=>i?ctx.lineTo(x(i),y(value)):ctx.moveTo(x(i),y(value)));
    ctx.lineWidth=side===on?1.8:1.1;
    ctx.strokeStyle=side===on?side?"#7de5cd":"#ffb57d":"#7294a7";
    ctx.setLineDash(side===on?[]:[4,3]);ctx.stroke();
  }
  ctx.fillStyle="#8caabb";ctx.fillRect(x(row)-.5,0,1,h);
  ctx.beginPath();ctx.arc(x(row),y(series[on][row]),3.4,0,2*Math.PI);
  ctx.fillStyle=on?"#7de5cd":"#ffb57d";ctx.fill();ctx.strokeStyle="#03141a";ctx.lineWidth=1.2;ctx.stroke();
}

export function screenPlots(data,panels){
  let active=false;
  const records=[[data.pulse.heart,data.pulse.heart],
    [data.ventilation.symmetric,data.ventilation.obstructed],[data.pulse.high,data.pulse.low]];
  const cards=panelNames.map((key,i)=>{
    const spec=channels[key],box=element("div",""),stage=element("div","");
    const head=element("div",""),mark=element("b",""),numbers=element("div","");
    const detail=element("span",""),value=element("strong",""),graph=element("canvas","");
    box.className="or-organ";box.dataset.panel=key;
    head.className="or-name";stage.className="stage";numbers.className="or-values";
    head.append(element("h3",spec.name),mark);
    const caption=element("div",["Aortic pressure","Right volume","Cerebral pressure"][i]);
    caption.append(value);
    numbers.append(caption,detail);
    box.append(head,stage,numbers,graph);$("models").append(box);
    const field=i===1?"left_ml":spec.field;
    const series=records[i].map(run=>samples(run).map(s=>s[field]));
    let selected=0,at=0;
    function draw(){if(active)signal(graph,series,selected,at);}
    new ResizeObserver(draw).observe(graph);
    return (study,letter)=>{
      selected=Number(letter==="B");
      const record=study.rows[i+selected*3],run=records[i][selected];
      at=record.shown.index;
      const row=samples(run)[at];
      panels[key].preview(stage,run,row);
      box.dataset.frame=letter;mark.textContent="Frame "+letter;
      value.textContent=record.text+" "+spec.units;
      const extra=i===0?row.time_ms+" ms":i===1?row.left_ml.toFixed(1)+" mL":row.bed_mmhg.toFixed(5)+" mmHg";
      const measure=["Sample time","Left volume","More digits"][i];
      detail.replaceChildren(element("span",measure),element("b",extra));
      const title=(i===1?"Left volume":spec.metric)+" · "+row.time_ms+" ms · "+record.signal;
      graph.setAttribute("aria-label",title);graph.setAttribute("role","img");graph.title=title;
      draw();
    };
  });
  return {
    show(study,frame){active=true;cards.forEach((draw,i)=>draw(study,frame[i]));},
    clear(){if(active)for(const key of panelNames)panels[key].preview(null);active=false;}
  };
}

export function orderMap(select){
  const canvas=$("chart");
  let number,errors,closest,cols=30;
  function draw(){
    if(!errors || !canvas.clientWidth)return;
    const width=canvas.clientWidth,height=canvas.clientHeight;
    const ratio=Math.min(3,devicePixelRatio);
    canvas.width=Math.round(width*ratio);canvas.height=Math.round(height*ratio);
    const ctx=canvas.getContext("2d");ctx.scale(ratio,ratio);
    cols=width<400?24:30;
    const dx=width/cols,dy=height/(720/cols);
    for(let i=0;i<720;i++){
      const x=(i%cols)*dx,y=Math.floor(i/cols)*dy;
      const focus=number===i+1;
      ctx.fillStyle=errors[i]?focus?"#ffd4aa":"#e58c60":focus?"#a9feed":"#34a195";
      ctx.fillRect(x+1,y+1,dx-2,dy-2);
      if(closest===i+1){
        ctx.fillStyle="#061623";ctx.beginPath();ctx.arc(x+dx*.5,y+dy*.5,Math.max(1,Math.min(dx,dy)*.21),0,Math.PI*2);ctx.fill();
      }
      if(focus){
        ctx.strokeStyle="#fff";ctx.lineWidth=2;ctx.strokeRect(x+1,y+1,dx-2,dy-2);
        ctx.fillStyle="#0b1822";ctx.fillRect(x+2.5,y+2.5,dx-5,dy-5);
      }
    }
  }
  new ResizeObserver(draw).observe(canvas);
  canvas.onclick=e=>{
    const rect=canvas.getBoundingClientRect();
    const col=Math.max(0,Math.min(cols-1,Math.floor((e.clientX-rect.x)*cols/rect.width)));
    const row=Math.max(0,Math.min(720/cols-1,Math.floor((e.clientY-rect.y)*720/cols/rect.height)));
    select(1+row*cols+col);
  };
  canvas.onkeydown=e=>{
    const moves={ArrowRight:1,ArrowLeft:-1,ArrowUp:-cols,ArrowDown:cols,Home:1-number,End:720-number};
    if(!Object.hasOwn(moves,e.key))return;
    e.preventDefault();select(Math.min(720,Math.max(1,number+moves[e.key])));
  };
  return (n,failed,other)=>{
    number=n;errors=failed;closest=other;
    canvas.setAttribute("aria-valuenow",String(n));
    canvas.setAttribute("aria-valuetext","Order "+n+", "+(errors[n-1]?"failed":"passed")+" this check");
    draw();
  };
}

export function timingPlot(study,trial,step,select){
  const {calls,start,end}=trial;
  const total=Number(end-start);
  put("duration",time(total)+" total");
  put("end",time(total));
  put("server","Server PID "+study.server+" · Channel "+study.channel+" · "+study.hash.slice(0,12)+"…");
  const current=Math.max(0,step-1);
  const c=calls[current];
  const labels=["To server","Held","To client","To echo"];
  const values=call=>[call.received-call.sent,call.release-call.received,call.returned-call.release,call.observed-call.returned];
  $("calls").replaceChildren(...calls.map((call,j)=>{
    const item=button("",()=>select(j+1));
    pressed(item,current===j);
    const track=element("span",""),title=label(call.slot);
    const block=element("span","");
    for(const [i,v] of values(call).entries()){
      const piece=element("i","");
      piece.style.width=(100*Number(v)/total)+"%";
      piece.title=labels[i]+" · "+ns(v);block.append(piece);
    }
    block.firstElementChild.style.marginLeft=(100*Number(call.sent-start)/total)+"%";
    track.append(block);
    item.append(element("b",(j+1)+" · "+title),track);
    item.title=title+" · client "+call.client+" · MsgSend "+time(call.returned-call.sent);
    return item;
  }));
  put("call",label(c.slot)+" · PID "+c.client);
  put("rank","Received "+(trial.accepted.indexOf(String(c.slot))+1)+" of 6 · Released "+(current+1)+" of 6");
  const parts=[["MsgSend",time(c.returned-c.sent)],...values(c).map((v,i)=>[labels[i],ns(v)]),
    ["Receive ID",c.rcvid],["Echo ID",c.echo]];
  $("clocks").replaceChildren(...parts.map(([key,value])=>{
    const row=element("div","");row.append(element("span",key),element("b",value));return row;
  }));
}
