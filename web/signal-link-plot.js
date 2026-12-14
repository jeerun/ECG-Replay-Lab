// Draw all raw samples once per profile / resize. Only the cursor and
// aligned marker move during playback. Missing / invalid data leave gaps.
import {channels,linkOf,blocked,endMs,sourceMs,step} from "./signal-link-data.js";
import {unit,human} from "./organ-sensor-data.js";

export const order=[1,0,2,3,4,6,5];
export const names=["Brain","Aorta","Left lung","Right lung","Wrist","Ankle","Wrist SpO₂"];
const xid=ms=>100*ms/endMs;
const val=(r,k,ref=false)=>k===6?(ref?r.ref.pct:r.o.valid?r.o.pct:null):
  (ref?r.expected[k]:r.seen[k])?.q/unit;
const gap=(r,k)=>k===6?!r.o.valid:!r.seen[k];

export function plotRows(){
  return order.map(k=>`<button type="button" class="sl-row" id="sl-row-${k}" data-k="${k}" style="--ink:${channels[k].color}">
    <span class="sl-name"><b>${names[k]}</b><small>${k===4||k===5?"Loopback · ":k===6?"Sim · ":""}${channels[k].step} ms</small></span>
    <span class="sl-graph"><canvas aria-hidden="true"></canvas><i class="sl-source"></i><i class="sl-drift" hidden></i><i class="sl-mark"></i></span>
    <span class="sl-read"><b></b><small>${channels[k].units}</small></span>
    <span class="sl-state"></span></button>`).join("");
}

export function charts(panel,initial,select,seek){
  const cells=channels.map((_,k)=>{
    const el=panel.querySelector('[data-k="'+k+'"]');
    return {el,canvas:el.querySelector("canvas"),value:el.querySelector(".sl-read b"),flag:el.querySelector(".sl-state"),
      dot:el.querySelector(".sl-mark"),source:el.querySelector(".sl-source"),drift:el.querySelector(".sl-drift")};
  });
  let run=initial,selected,active,previous;
  for(const [k,{el,canvas}] of cells.entries()){
    el.onclick=event=>{
      const rect=canvas.getBoundingClientRect(),x=event.clientX-rect.left;
      if(event.detail&&x>=0&&x<=rect.width)seek(k,Math.round(x/rect.width*endMs/step)*step);
      else select(k);
    };
    el.onkeydown=e=>{
      if(e.key!=="ArrowUp"&&e.key!=="ArrowDown")return;
      e.preventDefault();
      const n=order[(order.indexOf(k)+(e.key==="ArrowUp"?6:1))%7];
      cells[n].el.focus();select(n);
    };
  }
  const limits=cells.map((_,k)=>{
    const a=initial.rows.map(row=>val(row,k,true));
    if(k===6)return [95,100];
    const lo=Math.min(...a),hi=Math.max(...a),pad=(hi-lo)*.13||1;
    return [lo-pad,hi+pad];
  });
  function level(v,k){
    const [lo,hi]=limits[k];
    return Math.max(.03,Math.min(.97,(hi-v)/(hi-lo)));
  }
  function draw(){
    const rows=run.rows,scale=Math.min(devicePixelRatio||1,2.5);
    for(const [k,{canvas}] of cells.entries()){
      const {width:w,height:h}=canvas.getBoundingClientRect();
      if(!w||!h)continue;
      canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);
      const c=canvas.getContext("2d");
      c.scale(canvas.width/w,canvas.height/h);
      const x=i=>i*w/(rows.length-1),y=(r,ref)=>level(val(r,k,ref),k)*h;
      for(let n=0;n<=32;n++){
        c.fillStyle=n%4?"#a4c7d20c":"#a4c7d220";c.fillRect(w*n*250/endMs,0,1,h);
      }
      c.fillStyle="#a4c7d211";
      for(const n of [.25,.5,.75])c.fillRect(0,h*n,w,.7);
      const bad=r=>r.masks[k]||blocked(r.results[linkOf[k]]);
      for(let i=0;i<rows.length;){
        const start=i++;
        if(!bad(rows[start]))continue;
        while(i<rows.length&&bad(rows[i]))i++;
        const width=Math.max(x(i-start),2);
        c.fillStyle="#ffa85821";c.fillRect(x(start),0,width,h);
        c.fillStyle="#ffc276";c.fillRect(x(start),h-2,width,2);
      }
      function trace(ref,color){
        c.beginPath();
        let last=null;
        for(let i=0;i<rows.length;i++){
          const r=rows[i];
          if(!ref&&gap(r,k)){last=null;continue;}
          const v=y(r,ref);
          if(last===null)c.moveTo(x(i),v);
          else if(k===6&&v!==last)c.lineTo(x(i),last);
          c.lineTo(x(i),v);last=v;
        }
        c.lineJoin="round";c.strokeStyle=color;c.lineWidth=ref?1.1:1.65;c.setLineDash(ref?[3,3]:[]);c.stroke();
      }
      trace(true,"#ebf2f88f");trace(false,channels[k].color);
    }
  }
  new ResizeObserver(draw).observe(panel);
  function update(next,row,focus,relation){
    if(run!==next||previous===undefined){run=next;draw();}
    const highlight=relation?.k;
    panel.style.setProperty("--cursor",xid(row.ms)+"%");
    for(const [k,cell] of cells.entries()){
      const {el,value,flag,dot,source}=cell;
      const status=row.results[linkOf[k]],missing=gap(row,k);
      const word=missing?(k===6?"No contact":"Missing"):row.masks[k]?"Invalid":blocked(status)?"Unlinked":status?"Waiting":"Match";
      const digits=missing?"—":k===6?String(row.o.pct):human(row.seen[k].q);
      if(word!==flag.textContent){
        flag.textContent=word;el.dataset.test=missing||row.masks[k]||blocked(status)?"bad":status?"wait":"ok";
      }
      if(value.textContent!==digits)value.textContent=digits;
      dot.hidden=missing;
      if(!missing)dot.style.top=level(val(row,k),k)*100+"%";
      if(selected!==focus)el.setAttribute("aria-pressed",String(k===focus));
      if(k===4){
        const delta=row.ref.wristId-row.o.wristId;
        cell.drift.hidden=focus!==6||delta<=0;
        if(!cell.drift.hidden){
          cell.drift.style.left=xid(row.o.wristId*12)+"%";
          cell.drift.style.width=xid(delta*12)+"%";
        }
      }
      const linked=highlight===k&&relation.ms>=0;
      if(active!==highlight||previous===undefined)el.classList.toggle("sl-related",highlight===k);
      source.hidden=!linked;
      if(linked)source.style.left=xid(relation.ms)+"%";
      el.title=names[k]+" · "+word+" · "+(missing?"No eligible sample":digits+" "+channels[k].units+" · reference at "+sourceMs(row.ms,k)+" ms");
    }
    active=highlight;selected=focus;previous=row;
  }
  return update;
}
