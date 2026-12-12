import {validBudget,patternAt,patternJUnit,priorityBands,bandsCSV,priorityRepeat} from "./organ-priority-data.js";

const $=key=>document.getElementById("sweep-"+key);
const format=n=>n.toLocaleString("en-US");
const span=(first,last)=>first<=last?format(first)+"–"+format(last)+" µs":"none";
const count=(study,errors)=>study.items.length-errors;
const pct=n=>100*n+"%";
const names={original:"Original",repeat:"Repeat"};
const colors={original:"#7cddff",repeat:"#ffb579"};

function graph(pair,bands,lo,hi){
  const chart=$("chart"),xAxis=$("x");
  chart.replaceChildren();xAxis.replaceChildren();
  const visible=bands.filter(b=>b.first<=hi && b.last>=lo);
  const rate=(b,key)=>count(pair[key],b[key])/pair[key].items.length;
  const bottom=hi-lo<19999?Math.max(0,Math.min(...visible.flatMap(b=>
    [rate(b,"original"),rate(b,"repeat")]))-.004):0;
  const x=n=>1000*(n-lo)/(hi-lo);
  const y=ratio=>176*(1-ratio)/(1-bottom);
  function shape(tag,attr){
    const node=document.createElementNS("http://www.w3.org/2000/svg",tag);
    for(const [k,v] of Object.entries(attr))node.setAttribute(k,v);
    chart.append(node);
  }
  const start=Math.max(lo,pair.low),end=Math.min(hi,pair.high+1);
  if(start<end)shape("rect",{x:x(start),width:x(end)-x(start),height:176,fill:"#154047",opacity:.8});
  for(let i=0;i<=4;i++){
    const n=hi-lo===19999&&i?i*5000:Math.round(lo+(hi-lo)*i/4),tick=document.createElement("span");
    tick.textContent=format(n)+(i===4?" µs":"");xAxis.append(tick);
    document.querySelectorAll(".sweep-y span")[i].textContent=((1-(1-bottom)*i/4)*100).toFixed(bottom>.95?2:bottom?1:0)+"%";
    shape("path",{d:"M0 "+44*i+"H1000 M"+250*i+" 0V176",stroke:"#587887",opacity:.36,"stroke-width":1});
  }
  for(const key of ["original","repeat"]){
    let d="M0 "+y(rate(visible[0],key));
    for(const b of visible)d+="H"+x(Math.max(lo,b.first))+"V"+y(rate(b,key));
    shape("path",{d:d+"H1000",fill:"none",stroke:colors[key],"stroke-width":key==="original"?3.5:2.6,
      "stroke-dasharray":key==="repeat"?"6 5":"none","vector-effect":"non-scaling-stroke"});
  }
  $("range").min=lo;$("range").max=hi;
  return {lo,hi,bottom};
}

function describe(pair){
  const source=$("source");
  source.replaceChildren();
  for(const [field,value] of [
    ["Guest ELF SHA-256",pair.original.study.elf],
    ["Original process IDs",pair.original.study.runs.map(r=>r.pid).join(", ")],
    ["Repeat process IDs",pair.repeat.study.runs.map(r=>r.pid).join(", ")],
    ["Time order","Every repeat process starts after the last original event. No process IDs overlap."],
    ["Origin",pair.bundled?"Two archived QNX 8.0.0 recordings":"Local repeat · Origin unverified. Clocks and IDs cannot prove the source of a file."]
  ]){
    const dt=document.createElement("dt"),dd=document.createElement("dd");
    dt.textContent=field;dd.textContent=value;source.append(dt,dd);
  }
}

export function budgetSweep({inspect,stamp,locationFor,download,experimentReport}){
  let pair,bands,budget,focus,axes,exception,selected,feedback,link;
  const selection=()=>({test:"priority",record:"pair",budget,focus,exception});
  function address(){
    clearTimeout(feedback);$("link").textContent="Copy link";$("address").hidden=true;
    if(!pair.bundled){stamp(null);return;}
    link=locationFor(new URLSearchParams(selection()));stamp(link);
  }
  function redraw(){
    let lo=1,hi=20000;
    if(focus==="edge"){
      const a=pair.original.last,b=pair.repeat.last,pad=Math.max(30,Math.min(500,Math.abs(a-b)));
      lo=Math.max(1,Math.min(a,b)-pad);hi=Math.min(20000,Math.max(a,b)+pad);
      if(hi-lo<10 || budget<lo || budget>hi){focus="all";lo=1;hi=20000;}
    }
    axes=graph(pair,bands,lo,hi);
    $("span").textContent=focus==="edge"?"Upper edges · enlarged":"All 20,000 budgets";
    $("zoom").hidden=focus!=="edge";
  }
  function show(save=true){
    const result=patternAt(pair,budget),errors=result.exceptions,n=errors.length;
    const fail=new Set(errors);
    if(!Number.isInteger(exception) || exception<1 || exception>n)exception=1;
    const {lo,hi,bottom}=axes;
    const ratio=(budget-lo)/(hi-lo),cross=$("cross");
    $("range").value=budget;$("input").value=budget;
    $("range").setAttribute("aria-valuetext",format(budget)+" microseconds, "+n+" exceptions");
    cross.style.left=pct(ratio);
    cross.firstChild.textContent=format(budget)+" µs";
    cross.firstChild.style.transform="translateX("+(-100*ratio)+"%)";
    $("content").classList.toggle("differs",n>0);
    $("verdict").textContent=n?n+" exception"+(n===1?"":"s"):pair.items.length+" / "+pair.items.length+" match";
    for(const [i,key] of ["original","repeat"].entries()){
      const group=pair[key],box=$(key),passes=count(group,result[key]);
      box.querySelector("strong").textContent=passes+" / "+group.items.length;
      box.querySelector("span").textContent="match";
      box.classList.toggle("exception",result[key]>0);
      box.querySelector("p").textContent="Matching range · "+span(Math.max(1,group.first),Math.min(20000,group.last));
      const marks=box.querySelector(".sweep-marks").children;
      for(let j=0;j<marks.length;j++)marks[j].classList.toggle("bad",fail.has(group.items[j]));
      cross.children[i+1].style.top=pct((1-passes/group.items.length)/(1-bottom));
    }
    $("prev").hidden=$("next").hidden=n<2;
    $("prev").disabled=exception<=1;$("next").disabled=exception>=n;
    if(n){
      selected=errors[exception-1];
      const {key,call:c,run,expectLate}=selected;
      $("finding").textContent="Exception "+exception+" / "+n+" · "+names[key]+" run "+run+
        " · "+(c.policy==="fixed"?"Fixed":"Inherit")+(c.peer?" with load":" without load");
      const delta=Math.abs(c.total-budget*1000),time=delta?format(delta)+" ns "+(expectLate?"early":"late"):"exactly on budget";
      $("why").textContent="Expected "+(expectLate?"a miss":"an on-time reply")+". The call returned "+
        time+" ("+format(c.total)+" ns).";
      $("inspect").textContent="Inspect run "+run;
    }else{
      const delta=item=>Math.abs(item.call.total-budget*1000);
      selected=pair.items.reduce((a,b)=>delta(a)<=delta(b)?a:b);
      const {call:c,run,key}=selected;
      const offset=delta(selected)?format(delta(selected))+" ns "+(c.total>budget*1000?"late":"early"):"exactly on budget";
      $("finding").textContent="The pattern holds in both captures.";
      $("why").textContent="Closest call · "+names[key]+" run "+run+" · "+
        (c.policy==="fixed"?"Fixed":"Inherit")+(c.peer?" with load":" without load")+" · "+offset+".";
      $("inspect").textContent="Inspect run "+run;
    }
    $("cli").textContent="node tools/check_priority.mjs --record pair"+
      (pair.bundled?"":" --verify "+priorityRepeat)+" --budget-us "+budget+" --junit pattern.xml --csv bands.csv";
    if(save)address();
  }
  function choose(value,mode=focus,save=true){
    if(!validBudget(value))return;
    budget=value;exception=1;
    if(mode!==focus || value<axes.lo || value>axes.hi){focus=mode;redraw();}
    show(save);
  }
  $("input").onchange=()=>{
    const value=$("input").valueAsNumber;
    if(validBudget(value))choose(value);
    else $("input").value=budget;
  };
  $("input").onkeydown=e=>{if(e.key==="Enter")$("input").blur();};
  $("range").oninput=()=>choose(Number($("range").value),focus,false);
  $("range").onchange=address;
  $("reset").onclick=()=>choose(4000,"all");
  $("edge").onclick=()=>choose(pair.original.last,"edge");
  $("shared").onclick=()=>choose(pair.high,"edge");
  $("zoom").onclick=()=>choose(budget,"all");
  $("prev").onclick=()=>{exception--;show();};
  $("next").onclick=()=>{exception++;show();};
  $("inspect").onclick=()=>inspect(pair,selected,budget);
  $("csv").onclick=()=>download(bandsCSV(pair),"budget-bands.csv","text/csv");
  $("xml").onclick=()=>download(patternJUnit(pair,budget).xml,"pattern-"+budget+".xml","application/xml");
  $("link").onclick=async()=>{
    if(!pair.bundled)return;
    address();const current=link;
    try{
      await navigator.clipboard.writeText(current.href);
      if(link!==current || $("content").hidden)return;
      $("link").textContent="Copied";feedback=setTimeout(()=>{$("link").textContent="Copy link";},1800);
    }catch{
      if(link!==current || $("content").hidden)return;
      $("address").hidden=false;$("address").value=current.href;$("address").select();
    }
  };
  experimentReport("sweep",()=>({study:pair,view:selection()}));
  return {
    open(study,params,value){
      pair=study;budget=value;focus=params.get("focus")==="edge"?"edge":"all";
      exception=Number(params.get("exception"))||1;
      $("proof").open=false;$("notice").hidden=true;$("link").hidden=!pair.bundled;
      $("shared").hidden=pair.low>pair.high;
      $("shared").title="Highest budget common to both captures";
      $("overlap").textContent=pair.low>pair.high?"No common budget":"Both match · "+span(pair.low,pair.high);
      $("edge").title="Highest matching budget in the original capture, "+format(pair.original.last)+" µs";
      $("content").hidden=false;
      for(const key of ["original","repeat"]){
        const dots=$(key).querySelector(".sweep-marks");
        if(pair[key].items.length>128)dots.style.gap="0";else dots.style.gap="";
        dots.replaceChildren(...pair[key].items.map(()=>document.createElement("i")));
      }
      bands=priorityBands(pair);describe(pair);redraw();show();
    },
    close(){link=null;clearTimeout(feedback);$("content").hidden=true;},
    selection
  };
}
