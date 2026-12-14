// Compare like quantities. Only the two delayed loopbacks have a known
// one-to-one numerical map. A beat or breath join compares time and source.
import {channels,step,joins,sourceMs,opticalAt,linkLabels,blocked,PREROLL} from "./signal-link-data.js";
import {human} from "./organ-sensor-data.js";

export const pairOrder=[0,3,1,4,2];
const seconds=ms=>(ms/1000).toFixed(3)+" s";

// Search two whole beats. The same support is used for every candidate.
// Neither the declared lag, row IDs nor guard masks participate in scoring.
// This is intentionally an exact copy test, not correlation on patient data.
export function copyLags(rows,k){
  if(k!==4&&k!==5)throw Error("Only aortic loopbacks have a copy delay.");
  const seq=rows.filter(r=>r.ms>=1680&&r.ms%channels[k].step===0&&r.seen[k]);
  let best=-1;
  const peaks=[];
  for(let lag=0;lag<1680;lag+=step){
    let matches=0;
    for(const r of seq){
      const a=rows[(r.ms-lag)/step].seen[1];
      if(a&&a.q===r.seen[k].q)matches++;
    }
    if(matches>best){peaks.length=0;best=matches;}
    if(matches===best)peaks.push(lag);
  }
  return {channel:channels[k].id,count:seq.length,exact:best,delays_ms:peaks};
}

function label(r,k){
  const p=r.seen[k];
  return p?human(p.q)+" "+channels[k].units:"Missing";
}

export function pairsAt(rows,r){
  const {ms,seen:s,results:v,o}=r;
  const a=opticalAt(ms),wrist=rows[a/step].seen[4];
  const at=(k,t,name,value,detail)=>({k,t,name,value,detail});
  const head=[at(1,ms,"Aorta",label(r,1),s[1].row*4+" ms into beat"),
    at(0,ms,"Brain",label(r,0),s[0].row*4+" ms into beat"),
    v[0]?"Beat pair held":"Same phase","840 ms beat · 71.4/min"];
  const lungs=[at(2,ms,"Left lung",label(r,2),"Breath row #"+s[2].row),
    at(3,ms,"Right lung",label(r,3),"Breath row #"+s[3].row),
    v[3]?"Sum withheld":human(s[2].q+s[3].q)+" mL total","5 s breath · 12/min"];
  const peripheral=k=>{
    const source=sourceMs(ms,k),t=source+channels[k].lag;
    const actual=source<0?null:rows[source/step];
    const result=v[k===4?1:2];
    return [at(1,source,"Aorta",actual?label(actual,1):"No history",seconds(source)),
      at(k,t,k===4?"Wrist":"Ankle",label(r,k),seconds(t)),
      !result?"Exact copy":result===PREROLL?"First cycle":"Copy held",channels[k].lag+" ms test delay"];
  };
  const oxygen=[at(4,a,"Wrist",wrist?"ID #"+wrist.seq:"Missing",seconds(a)),
    at(6,ms,"Wrist SpO₂",o.valid?o.pct+"%":"—",o.valid?"Tag #"+o.wristId:"Quality off"),
    v[4]===2?Math.abs(o.wristId-r.ref.wristId)*12+" ms too old":v[4]?"Pair held":"Tag matches","84 ms update"];
  return [head,peripheral(4),peripheral(5),lungs,oxygen].map(([left,right,title,info],i)=>({
    left,right,title,info,id:joins[i].id,index:i,result:v[i],status:linkLabels[v[i]]
  }));
}

export const pairLayout=`<div id="sl-pairs" hidden>
  <div class="sl-pair-list">${pairOrder.map(i=>`<div class="sl-relation" data-relation="${i}">
    ${["left","right"].map(side=>`<button data-side="${side}"><span></span><b></b><small></small></button>`).join("")}
    <div><strong></strong><small></small></div>
  </div>`).join("")}</div>
  <div class="sl-ambiguity"><p id="sl-dupes"></p><button id="sl-find">Why two delays?</button></div>
</div>`;

export function pairView(root,choose){
  const cells=Array.from(root.querySelectorAll("[data-relation]"),el=>{
    const buttons=Array.from(el.querySelectorAll("button"),b=>{
      const item={b,fields:[...b.children]};
      b.onclick=()=>choose(item.sample.t,item.sample.k);
      return item;
    });
    return {el,buttons,index:+el.dataset.relation,title:el.querySelector("strong"),detail:el.querySelector(":scope > div > small")};
  });
  const set=(el,value)=>{if(el.textContent!==value)el.textContent=value;};
  return (run,row,slot)=>{
    const pairs=pairsAt(run.rows,row);
    for(const {el,buttons,index,title,detail} of cells){
      const p=pairs[index];
      el.dataset.status=blocked(p.result)?"bad":p.result?"wait":"ok";
      set(title,p.title);set(detail,p.info);
      [p.left,p.right].forEach((v,k)=>{
        const item=buttons[k];item.sample=v;
        [v.name,v.value,v.detail].forEach((s,j)=>set(item.fields[j],s));
        item.b.dataset.selected=Number(v.k===slot&&v.t===row.ms);
        item.b.disabled=v.t<0;
        item.b.title=v.t<0?"No history":"Go to "+v.name+" at "+seconds(v.t);
        item.b.style.setProperty("--ink",channels[v.k].color);
      });
    }
  };
}
