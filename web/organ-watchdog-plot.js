// Two distinct clocks. A traced QNX request uses signed integer offsets from
// MsgReceive. The pressure strip uses the recorded synthetic model's 4 ms rows.
import {milliseconds as ms} from "./watchdog-data.js";
import {human} from "./organ-sensor-data.js";

export function extent({trial:t,pair:p}){
  const last=Math.max(t.returned,t.replied,p.shared.checked,p.separate.checked,p.due);
  return Math.ceil((last+3e6)/12e6)*12e6;
}
const ns=1_000_000;
const clamp=(a,b,c)=>Math.max(a,Math.min(b,c));

export function timeline(host,seek){
  const cursor=host.querySelector(".wd-cursor"),svg=host.querySelector("svg");
  let current,now=0,mapX,toX;
  function move(t){
    now=t;
    if(toX)cursor.style.transform=`translateX(${toX(now)}px)`;
  }
  function draw(result){
    current=result;
    if(!current||!host.clientWidth)return;
    const w=host.clientWidth,h=host.clientHeight,small=w<510;
    const {trial:t,pair:p,lane}=result;
    const left=small?74:106,right=w-(small?11:19),top=27,low=h-26;
    const max=extent(result),step=(low-top)/3,y=i=>top+(i+.5)*step;
    const x=toX=v=>left+(right-left)*clamp(0,v/max,1);
    mapX=pointer=>Math.round(clamp(0,(pointer-host.getBoundingClientRect().left-left)/(right-left),1)*max);
    const items=[];
    const add=(tag,attributes,content="")=>items.push("<"+tag+" "+attributes+">"+content+"</"+tag+">");
    const rect=(x,y,w,h,fill,extra="")=>add("rect",`x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}" rx="3" ${extra}`);
    const line=(x1,y1,x2,y2,color,extra="")=>add("line",`x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" ${extra}`);
    const label=(x,y,value,color,anchor="start",size=12,heavy=false)=>add("text",`x="${x}" y="${y}" fill="${color}" text-anchor="${anchor}" font-size="${size}" font-weight="${heavy?650:500}"`,value);
    const orange="#ffac78",mint="#6ee6ca",dim="#98b6c9",lilac="#d4adff";
    const bar=Math.min(23,step*.48),active=lane==="shared"?1:2;
    rect(0,y(active)-step/2+1,w,step-2,"#183549");
    for(let i=0;i<=3;i++)line(0,top+i*step,w,top+i*step,"#234050");
    const ticks=max<=48e6?12:w<410?36:w<700?24:12;
    for(let tick=0;tick<max/ns;tick+=ticks){
      const xx=x(tick*ns);
      if(right-xx<28)continue;
      line(xx,top,xx,low,"#345162",'stroke-dasharray="2 3"');
      label(xx,h-7,tick,dim,"middle",11);
    }
    label(right,h-7,"ms",dim,"end",11);
    const target=x(p.due);
    label(clamp(left+6,target,right-28),16,p.budget+" ms","#ffd898","middle",12,true);
    line(target,21,target,low,"#f9c77c",'stroke-dasharray="4 3" stroke-width="1.4"');
    for(const [i,name] of ["Display","Shared","Separate"].entries()){
      label(7,y(i)+(small?4:-1),name,i===0?lilac:i===active?"#f2fffd":"#abc6d6","start",small?12:13,i===active);
      if(!small)label(7,y(i)+13,["MsgSend","Handler","Watchdog"][i],dim,"start",10);
    }
    function span(i,a,b,fill,text,color){
      const start=x(a),length=x(b)-start;
      if(length<1)return;
      rect(start,y(i)-bar/2,length,bar,fill);
      if(length>text.length*6.85+9)label(start+length/2,y(i)+3.8,text,color,"middle",11.5,true);
    }
    span(0,0,t.returned,"#493866",small?"00279":"Holding 00279",lilac);
    span(0,t.returned,max,"#20564e","00280",mint);
    span(1,0,t.closed,"#4c3733",small?"Busy":"Handler occupied","#ffc298");
    const marker=(v,i,color,title)=>{
      const cx=x(v),cy=y(i);
      add("circle",`cx="${cx}" cy="${cy}" r="8" fill="${color}" opacity=".22"`);
      add("circle",`cx="${cx}" cy="${cy}" r="4.4" fill="${color}" stroke="#07121d" stroke-width="1.5"`,
        `<title>${title} +${ms(v,6)} ms</title>`);
    };
    marker(t.returned,0,lilac,"Client returned");
    for(const [i,key] of [[1,"shared"],[2,"separate"]]){
      const {checked,alarm}=p[key],lead=t.closed-checked;
      const color=t.hold!==84?(alarm?orange:dim):(!alarm||lead<12e6?orange:mint);
      if(i===2){
        line(left,y(i),x(checked),y(i),"#7199b1",'stroke-dasharray="3 3"');
        if(alarm)span(i,checked,t.closed,color===mint?"#15524b":"#573528",
          small?"Alert":ms(lead,1)+" ms warning",color);
        else if(x(checked)-left>76)label((left+x(checked))/2,y(i)-6,"No alert",dim,"middle",11);
      }
      marker(checked,i,color,key+" check");
    }
    if(x(t.closed)>left+1)line(x(t.closed),top,x(t.closed),low,"#beddea",'opacity=".6"');
    const closeX=x(t.closed);
    if(Math.abs(closeX-target)>74&&closeX>left+40)
      label(Math.min(closeX,right-22),16,"Close",dim,"middle",11);
    svg.setAttribute("viewBox",`0 0 ${w} ${h}`);
    svg.innerHTML=items.join("");
    move(now);
  }
  host.onpointerdown=e=>{if(mapX&&e.button===0){host.setPointerCapture(e.pointerId);seek(mapX(e.clientX));}};
  host.onpointermove=e=>{if(mapX&&host.hasPointerCapture(e.pointerId))seek(mapX(e.clientX));};
  new ResizeObserver(()=>draw(current)).observe(host);
  return {draw,move};
}

export function pressureStrip(host,tables){
  const canvas=host.querySelector("canvas"),ctx=canvas.getContext("2d");
  const label=host.querySelector("b"),values=tables.heart.values;
  const min=Math.min(...values),max=Math.max(...values),n=values.length;
  let last=-1,width=0;
  function paint(model){
    const w=canvas.clientWidth,h=canvas.clientHeight;
    if(!w||!h)return;
    const phase=Math.round(model/4)%n;
    if(phase===last&&width===w&&canvas.height===h*2)return;
    width=w;last=phase;
    if(canvas.width!==w*2||canvas.height!==h*2){canvas.width=w*2;canvas.height=h*2;}
    ctx.setTransform(2,0,0,2,0,0);ctx.clearRect(0,0,w,h);
    const gradient=ctx.createLinearGradient(0,0,w,0);
    gradient.addColorStop(0,"#ff9e6233");gradient.addColorStop(.7,"#ffc49b");gradient.addColorStop(1,"#ff9462");
    ctx.beginPath();ctx.lineWidth=1.65;ctx.strokeStyle=gradient;
    let x,y;
    for(let i=0;i<=n;i++){
      x=i/n*(w-6);y=5+(h-10)*(max-values[(i+phase)%n])/(max-min);
      if(i===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
    }
    ctx.stroke();ctx.beginPath();ctx.arc(x,y,3.2,0,2*Math.PI);
    ctx.fillStyle="#ffbe94";ctx.shadowColor="#ff8550";ctx.shadowBlur=8;ctx.fill();ctx.shadowBlur=0;
    label.textContent=human(values[phase]);
  }
  return paint;
}
