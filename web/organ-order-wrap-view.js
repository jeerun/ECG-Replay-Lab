import {button,element,pressed} from "./organ-panel.js";
import {samples} from "./organ-data.js";
import {label} from "./organ-order-plots.js";
import {byteOK,inspectRollover,pairCheck,rollover,readCounterDump,counterDump,rolloverRules} from "./organ-order-wrap.js";
import {counterSelection,selectedCounter,candidateSource,counterJUnit,counterKit} from "./organ-order-wrap-tools.js";

const $=id=>document.getElementById("ow-"+id);
const put=(id,value)=>{$(id).textContent=value;};
const grade=(id,value,ok)=>{put(id,value);$(id).dataset.ok=String(ok);};
const number=n=>n.toLocaleString("en-US");
const wrap=n=>(256+n)%256;
const directions={ArrowRight:[1,0],ArrowLeft:[-1,0],ArrowDown:[0,1],ArrowUp:[0,-1]};
const description="delta = (uint8_t)(incoming − current)";

function pairMap(change){
  const canvas=$("map"),ctx=canvas.getContext("2d");
  let bitmap,last;
  canvas.onclick=e=>{
    const box=canvas.getBoundingClientRect();
    const index=x=>Math.max(0,Math.min(255,Math.floor(x*256)));
    change({from:index((e.clientY-box.top)/box.height),to:index((e.clientX-box.left)/box.width)});
  };
  canvas.onkeydown=e=>{
    if(!Object.hasOwn(directions,e.key))return;
    e.preventDefault();
    const [x,y]=directions[e.key];
    change({from:wrap(+canvas.dataset.from+y),to:wrap(+canvas.dataset.to+x)});
  };
  return (r,from,to)=>{
    canvas.dataset.from=from;canvas.dataset.to=to;
    canvas.title="Current "+from+" · Incoming "+to+". Click to inspect. Arrow keys move one ID.";
    if(!ctx)return;
    if(last!==r.table){
      last=r.table;
      bitmap=ctx.createImageData(512,512);
      const data=bitmap.data;
      for(let i=0;i<65536;i++){
        const y=i>>8,x=i&255,d=wrap(x-y);
        const wrong=last[i]!==+(d>0&&d<128);
        const red=wrong?255:last[i]?56:20,green=wrong?151:last[i]?181:70,blue=wrong?93:last[i]?164:85;
        const offset=(y*512+x)*8;
        for(const k of [offset,offset+4,offset+2048,offset+2052]){
          data[k]=red;data[k+1]=green;data[k+2]=blue;data[k+3]=255;
        }
      }
    }
    ctx.putImageData(bitmap,0,0);
    const x=to*2+1,y=from*2+1;
    for(const [color,w] of [["#05141ee0",8],["#ffffff",3]]){
      ctx.beginPath();ctx.strokeStyle=color;ctx.lineWidth=w;
      ctx.moveTo(x,0);ctx.lineTo(x,512);ctx.moveTo(0,y);ctx.lineTo(512,y);ctx.stroke();
      ctx.beginPath();ctx.arc(x,y,14,0,2*Math.PI);ctx.stroke();
    }
  };
}

function explain(r,c,step){
  const s=c.steps[step-1],a=c.current,b=c.incoming;
  if(!s.pass){
    if(c.steps[step-2]?.word==="BBB")return ["The screen went backwards",
      "Frame "+b+" was visible. The last reply completed the older frame "+a+" and the guard let it through."];
    const why=a===255&&r.rule==="plain"?"0 > 255 is false. ":s.decision?"The guard rejected frame "+b+". ":"";
    return ["Stuck on frame "+a,why+"Frame "+b+" was complete at reply "+
      (c.steps.findIndex(t=>t.reference==="BBB")+1)+", but all three panels still show A."];
  }
  if(s.word==="AAA")return ["Waiting for frame "+b,
    "Frame "+a+" stays visible until all three B panels have replied. Step through the six calls."];
  if(!r.failed&&r.unsafe)return ["Replay passes. The guard still fails.",
    r.rule==="next"?"Skip one ID and a newer frame is rejected. Inspect the pair test below.":
    r.rule==="inclusive"?"A delta of 128 can point either way. This rule accepts all 256 ambiguous pairs.":
      number(r.unsafe)+" decisions fail outside the visible replay. Inspect a pair below."];
  if(s.decision&&!s.decision.actual&&s.id===a)return ["Frame "+b+" stays on screen",
    "The late reply completes frame "+a+". It is one step older, so the guard holds frame "+b+"."];
  return ["Frame "+b+" is on screen",r.failed?"This step matches. Choose Show failure to find a mismatch.":
    "All three panels advanced together. The guard accepts only forward distances of 1–127."];
}

export function mountRollover(actions){
  const {change,download,pause,message,data}=actions;
  const drawMap=pairMap(change);
  let context,active,previous,identity,dirty=false,serial=0,busy=false;
  const selectStart=start=>{
    const {state:s}=context;
    change({start,...(s.from===s.start&&s.to===wrap(s.start+1)?{from:start,to:wrap(start+1)}:{})});
  };
  for(const id of ["a","b"])for(let i=0;i<8;i++)$(id).append(element("i",""));
  function bits(id,n){
    for(const [i,el] of [...$(id).children].entries())el.dataset.on=String(!!(n&(128>>i)));
  }
  const steps=Array.from({length:6},(_,j)=>{
    const b=button("",()=>change({step:j+1}));
    b.append(element("span",""),element("b",""));$("steps").append(b);
    return b;
  });
  const tiles=Array.from({length:256},(_,i)=>{
    const b=button("",()=>selectStart(i));
    b.onkeydown=e=>{
      if(!Object.hasOwn(directions,e.key))return;
      e.preventDefault();
      const [x,y]=directions[e.key],cols=getComputedStyle($("starts")).gridTemplateColumns.split(" ").length;
      const target=wrap(i+x+y*cols);
      selectStart(target);tiles[target].focus();
    };
    $("starts").append(b);return b;
  });
  const shortcuts=[...document.querySelectorAll("#or-wrap [data-delta]")];
  for(const b of shortcuts)b.onclick=()=>change({to:wrap(context.state.from+Number(b.dataset.delta))});
  for(const key of ["start","from","to"]){
    const field=$(key);
    field.onkeydown=e=>{if(e.key==="Enter")field.blur();};
    field.onchange=()=>{
      const id=field.valueAsNumber;
      if(!byteOK(id)){
        field.value=context.state[key];message("Choose a whole number from 0 to 255.");return;
      }
      if(key==="start")selectStart(id);
      else change({[key]:id});
    };
  }
  $("prev").onclick=()=>selectStart(wrap(context.state.start-1));
  $("next").onclick=()=>selectStart(wrap(context.state.start+1));
  $("first").onclick=()=>{
    const f=active.first;
    if(f)change({start:f.current,trial:f.order,step:f.step});
  };
  $("counterexample").onclick=()=>{
    const {from,to}=context.state;
    for(let i=1;i<=256;i++){
      const v=wrap(i+to);
      if(!pairCheck(active,from,v).pass){change({to:v});return;}
    }
    if(active.firstPair)change({from:active.firstPair.current,to:active.firstPair.incoming});
  };
  [...$("runs").children].forEach((b,i)=>b.onclick=()=>actions.run(i));
  $("play").onclick=actions.play;
  $("timing").onclick=()=>change({tab:"timing"});
  function use(r,keepPair=false){
    dirty=false;
    const selection=counterSelection(r);
    if(keepPair)Object.assign(selection,{from:context.state.from,to:context.state.to});
    actions.choose(r.study,{...selection,step:6});
  }
  const preset=(key,keep=false)=>use(context.proof.proofs[active.study.capture][key].result,keep);
  $("fix").onclick=()=>preset(active.rule==="half"?"plain":"half",true);
  $("break").onclick=()=>preset(active.rule==="next"?"inclusive":"next");
  $("presets").onchange=()=>preset($("presets").value);
  $("expr").onfocus=pause;
  $("expr").oninput=()=>{
    dirty=true;$("error").hidden=true;$("expr").removeAttribute("aria-invalid");
    put("hint","Press Enter to grade. Results still show the last test.");
  };
  $("expr").onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();$("test").click();}};
  $("test").onclick=()=>{
    if(active.rule==="imported")return;
    let r;
    try{r=rollover(active.study,$("expr").value);}
    catch(err){
      $("expr").setAttribute("aria-invalid","true");
      $("error").hidden=false;put("error",err.message);$("expr").focus();return;
    }
    use(r,true);
  };
  $("load").onclick=()=>{pause();$("file").click();};
  $("file").onchange=async e=>{
    const file=e.target.files[0],id=serial;
    e.target.value="";
    if(!file)return;
    try{
      if(file.size>202000)throw Error("Choose the text file created by counter --dump.");
      const text=await file.text();
      if(id!==serial||!context)return;
      const r=readCounterDump(context.studies,text);
      use(r);
      message("Loaded a local trace. All 1,105,920 screens agree with its decision table.");
    }catch(error){if(id===serial)message(error.message||"Check the selected trace.");}
  };
  $("kit").onclick=async()=>{
    if(busy)return;
    const id=serial;
    try{
      busy=true;$("kit").disabled=true;pause();
      const zip=await counterKit(active,{...context.state},context.proof);
      if(id===serial)download(zip,"rollover.zip","application/zip");
    }catch{if(id===serial)message("Could not verify the files for this kit.");}
    finally{busy=false;$("kit").disabled=false;}
  };
  $("proof").onclick=()=>{pause();download(context.proof.text,"qnx-rollover.json","application/json");};
  $("source").onclick=()=>{pause();download(candidateSource(active),"counter.c","text/plain;charset=utf-8");};
  $("trace").onclick=()=>{pause();download(counterDump(active),"trace.txt","text/plain;charset=utf-8");};
  function summary(r,proof){
    const imported=r.rule==="imported",row=proof.proofs[r.study.capture][r.rule]?.row;
    $("presets").value=r.rule;
    $("expr").disabled=imported;$("test").disabled=imported;
    $("expr").value=r.expression??"Loaded decision table";
    $("error").hidden=true;$("expr").removeAttribute("aria-invalid");
    put("hint",imported?"Select a preset to edit a guard.":description);
    put("scope",row?"Recorded QNX C":imported?"Local trace":"Local model");
    $("scope").dataset.verified=String(!!row);
    put("fix",r.rule==="half"?"Reset to >":"Apply fix");
    put("break",r.rule==="next"?"Try +128":"Try next only");
    grade("total",number(184320-r.failed)+" / 184,320 pass",r.failed===0);
    grade("passed",number(65536-r.unsafe)+" / 65,536 pass",r.unsafe===0);
    $("first").disabled=!r.failed;put("first",r.failed?"Show failure":"All pass");
    $("counterexample").disabled=!r.unsafe;put("counterexample",r.unsafe?"Find error":"All pass");
    for(const [i,b] of tiles.entries()){
      const mode=r.starts[i],ok=!mode.bad;
      b.dataset.good=String(ok);
      b.title=i+" → "+wrap(i+1)+" · "+(720-mode.bad)+" of 720 orders pass";
      b.setAttribute("aria-label",b.title);
    }
    put("native",row?proof.system+" · Run "+(r.study.capture+1):imported?"Imported observations":"Local expression");
    put("note",(row?"Source and all output bits match the saved QNX C run.":
      imported?"All screens match the supplied guard table. Origin is unverified. The C export reproduces its decisions.":
        "This expression has no recorded QNX run. Download the C test and load its output.")+
      " The six calls and release orders were recorded on QNX. Frame IDs are synthetic. Playback is slowed.");
    put("hashes","Capture   "+r.study.hash+(row?"\nSource    "+row.source_sha256+
      "\nELF       "+row.executable_sha256+"\nDump      "+row.dump_sha256:""));
    for(const [i,b] of [...$("runs").children].entries()){
      b.disabled=imported&&i!==r.study.capture;
      b.title=b.disabled?"This trace belongs to the selected capture.":"Open QNX recording "+(i+1);
      pressed(b,r.study.capture===i);
    }
  }
  function displayPair(r,from,to){
    const p=pairCheck(r,from,to);
    $("from").value=from;$("to").value=to;
    const expectation=p.kind==="ambiguous"?"hold for resync":p.expected?"accept":"hold";
    grade("pair","Δ "+p.delta+" · "+p.kind+" · "+(p.actual?"Accepted":"Held")+
      (p.pass?" correctly":", expected "+expectation),p.pass);
    for(const b of shortcuts)pressed(b,p.delta===Number(b.dataset.delta));
    drawMap(r,from,to);
  }
  function stop(){
    $("play").lastElementChild.textContent="Play wrap";$("play").querySelector("use").setAttribute("href","#play");
    for(const row of steps)row.removeAttribute("data-pending");
  }
  function clear(){
    if(!context)return;
    ++serial;context=active=previous=identity=null;dirty=false;stop();
    $("evidence").open=false;
  }
  function show(args){
    context=args;
    const {study,state,proof,playing}=args;
    const {start,step,trial,guard,from,to,candidate}=state;
    const changed=!active||active.study!==study||guard!==active.rule||identity!==candidate;
    if(changed){
      ++serial;
      active=selectedCounter(study,state,proof);identity=candidate;dirty=false;
      summary(active,proof);
    }else if(!dirty&&$("expr").value!==(active.expression??"Loaded decision table")){
      summary(active,proof);
    }
    if(!dirty&&!changed){
      $("error").hidden=true;$("expr").removeAttribute("aria-invalid");
      put("hint",guard==="imported"?"Select a preset to edit a guard.":description);
    }
    const r=active,c=inspectRollover(r,start,trial),s=c.steps[step-1];
    const [title,why]=explain(r,c,step);
    grade("title",title,s.pass&&(!r.unsafe||!!r.failed));put("detail",why);
    $("start").value=start;put("end",c.incoming);bits("a",start);bits("b",c.incoming);
    if(previous!==start){
      if(previous!=null){pressed(tiles[previous],false);tiles[previous].tabIndex=-1;}
      else for(const b of tiles)b.tabIndex=-1;
      pressed(tiles[start],true);tiles[start].tabIndex=0;
      previous=start;
    }
    const mode=r.starts[start];
    grade("selected",start+" → "+c.incoming+" · "+(720-mode.bad)+"/720 pass",!mode.bad);
    put("wrong",number(r.wrong)+" wrong screens of 1,105,920");
    displayPair(r,from,to);
    for(const [i,row] of steps.entries()){
      const item=c.steps[i],name=label(item.slot);
      row.firstChild.textContent=(i+1)+" · "+name;
      row.lastChild.textContent="ID "+item.display;
      row.dataset.bad=String(!item.pass);row.dataset.pending=String(playing&&i>=step);
      row.title="Reply "+(i+1)+" · "+name+" · "+(!item.complete?"waiting":item.decision.actual?"accepted":"held")+
        " · Showing "+item.display+", expected "+item.expected;
      row.setAttribute("aria-label",row.title);pressed(row,i===step-1);
    }
    const call=study.trials[trial-1].calls[step-1],duration=(Number(call.returned-call.sent)/1000).toFixed(1);
    put("timing","MsgSend "+duration+" µs ↗");
    $("timing").title="Reply "+step+" · "+label(call.slot)+" · PID "+call.client+" · View QNX timing";
    const volume=word=>{
      const b=word==="BBB";
      return samples(b?data.ventilation.obstructed:data.ventilation.symmetric)[study.rows[b?4:1].shown.index].left_ml.toFixed(1);
    };
    grade("volume","Left lung "+volume(s.word)+(s.pass?"":" vs "+volume(s.reference))+" mL",s.pass);
    $("play").lastElementChild.textContent=playing?"Stop":"Play wrap";
    $("play").querySelector("use").setAttribute("href",playing?"#pause":"#play");
    return s.word;
  }
  return {show,stop,clear,junit:()=>counterJUnit(active)};
}
