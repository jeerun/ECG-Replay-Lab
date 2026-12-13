import {button,element,pressed} from "./organ-panel.js";
import {label} from "./organ-order-plots.js";
import {samples} from "./organ-data.js";
import {adapterBody} from "./organ-order-c.js";
import {compareBuilds,buildDelta,swapWitness,swapSource,differentAt,revisionPatch,patchFile} from "./organ-order-patch.js";
import {patchKit} from "./organ-order-kit.js";

const $=id=>document.getElementById("op-"+id);
const put=(key,text)=>{$(key).textContent=text;};
const number=n=>n.toLocaleString("en-US");
const grade=(key,value,ok)=>{put(key,value);$(key).dataset.ok=String(ok);};
const activeSide=(state,pair)=>pair?.side??(state.policy==="batch"?"before":"after");

function describe(item,step,side,pair,frames,control){
  const screen=frames[step-1],expected=control[step-1],prior=step>1?frames[step-2]:"AAA";
  if(pair){
    const kind=item.steps[step-1];
    const before=pair.before.results[item.n-1].frames[step-1],after=pair.after.results[item.n-1].frames[step-1];
    const title={fixed:"The second build fixes this screen",regressed:"A new difference in the second build",
      unresolved:"Both builds differ from QNX",matches:"Both builds match this screen"};
    return [title[kind],"Before "+before+" · After "+after+" · QNX "+expected+". Each letter tracks one panel in heart, lungs, brain order."];
  }
  if(screen!==expected)return ["Reply 6 brings back frame A",
    "B was visible at reply 5. The last reply completes A and overwrites all three panels."];
  if(side==="after"&&item.steps[step-1]==="fixed")return ["Frame B stays on screen",
    "The final reply completes A. The revision check rejects it because B is newer."];
  if(step===5&&item.steps[5]==="fixed")return ["The first five replies match",
    side==="before"?"B is complete, but one older reply is still in flight. Select reply 6 to see what it changes.":
    "B is complete. Select reply 6 to see the guard reject the late A frame."];
  if(step===6)return ["Both versions pass this order",
    "B finished last. Swap replies to test the same renderer with an older frame arriving last."];
  if(screen==="BBB")return ["Frame B is complete",prior==="AAA"?
    "All three B replies have arrived. The display can publish the newer frame.":"The newer frame is still visible."];
  return ["Waiting for frame B","A is the starting frame. Heart, lungs and brain must all finish B before it can replace A."];
}

function groupButton(slot,choose){
  const name=label(slot),head=element("span",""),count=element("b",""),dots=element("span","");
  const row=button("",null);
  head.append(element("span",name),count);dots.className="op-dots";
  row.append(head,dots);$("groups").append(row);
  const cells=Array.from({length:120},(_,i)=>{
    const cell=element("i","");cell.dataset.index=i;dots.append(cell);return cell;
  });
  let group,at=0;
  row.onclick=e=>choose(group.trials[Number(e.target.dataset.index??at)]);
  row.onkeydown=e=>{
    const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:-20,ArrowDown:20,Home:-120,End:120};
    if(!Object.hasOwn(delta,e.key))return;
    e.preventDefault();choose(group.trials[Math.max(0,Math.min(119,at+delta[e.key]))]);
  };
  return (g,rows,selected,side)=>{
    group=g;
    const current=group.trials.indexOf(selected),active=current!==-1;
    at=active?current:0;
    const passing=120-g[side];
    count.textContent=passing+" / 120";
    row.dataset.ok=String(passing===120);
    pressed(row,active);
    row.setAttribute("aria-label",name+" last, "+passing+" of 120 match. "+(active?"Order "+selected+". ":"")+
      "Choose an order with the arrow keys.");
    for(const [i,n] of group.trials.entries()){
      const item=rows[n-1],mismatch=item.unresolved+(side==="before"?item.fixed:item.regressed)>0;
      const cell=cells[i],status=String(mismatch);
      if(cell.dataset.bad!==status){
        cell.dataset.bad=status;
        cell.title="Order "+n+" · "+(mismatch?"Differs":"Matches")+" · "+name+" last";
      }
      cell.classList.toggle("current",active&&i===at);
    }
  };
}

export function mountPatch(actions){
  const {data,change,download,message}=actions;
  function measure(study,current,expected){
    let panel=1;
    if(current[1]===expected[1])panel=current[0]!==expected[0]?0:current[2]!==expected[2]?2:1;
    const values=word=>{
      const recent=word[panel]==="B",row=study.rows[panel+(recent?3:0)].shown;
      if(panel===0)return row.time_ms+" ms";
      if(panel===2)return row.value.toFixed(5);
      const lung=recent?data.ventilation.obstructed:data.ventilation.symmetric;
      return samples(lung)[row.index].left_ml.toFixed(1)+" mL";
    };
    put("metric",["Heart sample","Left lung","Brain · mmHg"][panel]);
    grade("host",values(current),current[panel]===expected[panel]);put("target",values(expected));
  }
  let context=null,cached=null,busy=false;
  const steps=Array.from({length:6},(_,j)=>{
    const row=button("",()=>change({step:j+1}));
    row.append(element("span",""),element("b",""));$("steps").append(row);return row;
  });
  const groups=[0,1,2,3,4,5].map(slot=>{
    const update=groupButton(slot,trial=>{
      const {delta,side}=context,item=delta.rows[trial-1];
      const j=item.steps.findIndex((_,i)=>differentAt(item,side,i));
      change({trial,step:j<0?6:j+1});
    });
    return update;
  });
  put("old","− "+adapterBody("batch").split("\n")[2].trim());
  put("new","+ "+adapterBody("versioned").split("\n")[2].trim());

  const playLabel=active=>{
    $("play").querySelector("use").setAttribute("href",active?"#pause":"#play");
    $("play").lastElementChild.textContent=active?"Stop":"Play both";
    $("play").setAttribute("aria-label",active?"Stop playback":"Play both builds at one second per reply");
    $("play").title=active?"Stop at this reply":"Replay both builds at one second per reply";
  };
  function pause(){
    playLabel(false);
    for(const row of steps)row.removeAttribute("data-pending");
    if(context){
      const {side,pair,delta}=context;
      put("build",side==="before"?"Before":"After");
      put("impact",impactText(side,pair,delta));
    }
  }
  function impactText(side,pair,delta){
    const count=delta.summary[side].screens;
    if(pair)return "Showing "+side+" · "+number(count)+(count===1?" mismatch":" mismatches");
    return side==="before"?"Only publish a newer frame":number(delta.total.fixed)+" fixed · "+delta.total.regressed+" new errors";
  }
  function show({study,state,references,proof,proofText,pair,playing}){
    const {trial,step}=state,ref=references[study.capture];
    const before=pair?.before??ref.batch.report,after=pair?.after??ref.versioned.report;
    if(cached?.before!==before||cached?.after!==after)
      cached={before,after,delta:compareBuilds(study,before,after,ref.versioned)};
    const {delta}=cached,side=activeSide(state,pair);
    context={study,state,pair,ref,before,after,delta,side,proofText};
    const item=delta.rows[trial-1],stats=delta.summary[side],current=cached[side];
    const frames=current.results[trial-1].frames,control=ref.versioned.report.results[trial-1].frames;
    const other=side==="before"?"after":"before";
    const editor=document.getElementById("or-patch");
    playLabel(playing);
    editor.dataset.side=side;
    editor.dataset.local=pair?"yes":"no";
    const demo=state.scenario==="shift";
    document.getElementById("or-description").textContent=demo?
      "Both builds pass all four rules in 720 orders. Select Fixed or New errors to find the delayed screen.":
      pair?
      "Two local builds compared with the same recorded QNX C renderer.":
      "A is the original frame. B is newer. Can a late reply undo an update?";
    for(const [j,row] of steps.entries()){
      const name=label(item.order[j]),bad=differentAt(item,side,j);
      row.firstChild.textContent=(j+1)+" · "+name;
      row.lastChild.textContent=frames[j];row.dataset.bad=String(bad);
      row.dataset.pending=String(playing&&j>=step);
      row.setAttribute("aria-label","Reply "+(j+1)+", "+name+", "+frames[j]+(bad?", expected "+control[j]:", matches QNX"));
      pressed(row,j===step-1);
    }
    const call=study.trials[trial-1].calls[step-1];
    const duration=(Number(call.returned-call.sent)/1000).toFixed(1);
    put("input","Reply "+step+" · MsgSend "+duration+" µs ↗");
    $("input").title=label(call.slot)+" · Client PID "+call.client+" · Open measured QNX timing";
    $("input").setAttribute("aria-label","Reply "+step+", "+label(call.slot)+", MsgSend "+duration+
      " microseconds. Inspect QNX timing for client "+call.client+".");
    const adj=delta.adjacent;
    const peer=adj&&[adj.regressed,adj.fixed].includes(trial);
    const witness=peer?{...adj,trial:trial===adj.regressed?adj.fixed:adj.regressed}:
      swapWitness(delta.rows,trial,side)??swapWitness(delta.rows,trial,other);
    $("swap").hidden=!witness;
    $("swap").onclick=null;
    if(witness){
      put("swap","Swap "+witness.left+" & "+witness.right);
      $("swap").title="Open recorded order "+witness.trial;
      const next=delta.rows[witness.trial-1].steps.findIndex(k=>k!=="matches")+1;
      $("swap").onclick=()=>change({trial:witness.trial,step:witness.step||next||step});
    }
    $("reset").hidden=!pair&&trial===36&&step===6;
    put("reset",pair?"C example":"Order 36");
    $("source").hidden=!!pair;$("file-summary").hidden=!pair;
    put("path",demo?"Simulated delay":pair?"Local recordings":"renderer.c  /  deliver()");
    put("build",(side==="before"?"Before":"After")+(playing?" · "+step+"/6":""));
    if(pair){
      put("fixed",number(delta.total.fixed));put("regressed",number(delta.total.regressed));
      put("remain",number(delta.total.unresolved));
      $("regressed").dataset.ok=String(!delta.total.regressed);
      $("remain").dataset.ok=String(!delta.total.unresolved);
      for(const [key,which] of [["fixed","before"],["regressed","after"],["unresolved","after"]]){
        const id=key==="unresolved"?"remain":key,btn=$("to-"+id);
        const target=adj&&key!=="unresolved"?{trial:adj[key],step:adj.step}:delta.first[key];
        btn.disabled=!target;
        btn.title=target?"Inspect order "+target.trial+", reply "+target.step:"";
        btn.onclick=target?()=>actions.choose(which,{trial:target.trial,step:target.step}):null;
        pressed(btn,!!target&&trial===target.trial&&step===target.step);
      }
    }
    const [title,reason]=describe(item,step,side,pair,frames,control);
    put("result",title);put("reason",reason);
    measure(study,frames[step-1],control[step-1]);
    $("result").dataset.ok=String(!differentAt(item,side,step-1));
    const original=side==="before";
    put("toggle",pair?(original?"Show after":"Show before"):(original?"Apply guard":"Undo guard"));
    $("toggle").classList.toggle("primary",original);
    put("impact",playing?"Replay · 1 s per reply":impactText(side,pair,delta));
    const score=limit=>frames.slice(0,limit).filter((s,i)=>s===control[i]).length;
    grade("five",score(5)+" / 5",score(5)===5);grade("six",score(6)+" / 6",score(6)===6);
    grade("all",number(4320-stats.screens)+" / 4,320",stats.screens===0);
    grade("total",(720-stats.orders)+" / 720 orders match QNX",!stats.orders);
    const rule=stats.pattern;
    put("pattern",adj?"Orders "+adj.fixed+" and "+adj.regressed+" trade errors when replies "+adj.left+" and "+adj.right+" swap.":
      rule?"All "+rule.orders+" orders with "+rule.revision+" at reply "+rule.reply+" differ. All others match.":
      stats.orders?number(stats.screens)+" screens differ from QNX C.":
      pair?"Every screen matches the QNX C reference.":"Both QNX runs agree on every screen.");
    groups.forEach((update,i)=>update(delta.groups[i],delta.rows,trial,side));
    put("selected","Order "+trial+" · "+label(item.order[5])+" last");
    $("runs").hidden=!!pair&&!demo;
    [...$("runs").children].forEach((b,i)=>pressed(b,i===study.capture));
    $("kit").lastElementChild.textContent=pair?"Save comparison":"Save patch kit";
    $("patch").hidden=!!pair;
    evidence(study,pair,proof[study.capture],ref,trial,demo);
    $("case").hidden=!adj;
    if(adj){
      put("export","Save swap-repro.c. Before fails on order "+adj.fixed+". After fails on "+adj.regressed+
        ". The QNX C reference matches both. The two builds replay observations only.");
      put("command","cc -std=c11 swap-repro.c -o swap\n./swap --until "+(adj.step-1)+
        "\n./swap --before\n./swap --after\n./swap --reference");
      if(demo){
        const swap=proof[study.capture].swap;
        put("method","QNX replayed the two simulated host histories and ran the reference C adapter. Both builds match through reply 4. Each misses one different fifth reply.");
        put("output",swap.checks.map(c=>"$ ./swap "+c.args+"   exit "+c.exit+
          (c.exit?"\n"+c.stdout.split("\n").find(s=>s.endsWith("DIFF")):"")).join("\n")+
          "\n\nELF SHA-256\n"+swap.executable_sha256);
      }
    }
    return frames[step-1];
  }

  function evidence(study,pair,proof,ref,n,demo){
    put("system","QNX 8.0 · Run "+(study.capture+1)+" · Server "+study.server);
    put("method",demo?
      "The host delays one paint in each build. The QNX inputs and C reference are unchanged.":
      pair?
      "Only the reference ran on QNX. Both builds are local observations from this capture.":
      "Six clients sent requests to one QNX server. The host replays recorded replies. The guard switches between two C builds previously run on QNX.");
    put("output",pair?"Reference ELF SHA-256\n"+ref.versioned.row.guest_elf_sha256+"\n"+ref.versioned.row.stdout:
      "Order 36 · original renderer\n"+proof.prefix.checks.map((c,i)=>
        "$ ./replay"+[" --until 5",""," --reference"][i]+"   exit "+c.exit+"\n"+c.stdout.trim().split("\n").at(-1)).join("\n")+
      "\n\nBefore · "+proof.before.stdout.trim().split("\n").at(-1)+
      "\nAfter  · "+proof.after.stdout.trim().split("\n").at(-1)+"\nELF SHA-256 · after\n"+proof.after.executable_sha256);
    put("record",pair&&!demo?"Save QNX reference":"Save QNX record");
    put("export",pair?"Save the comparison and extract it. Run the command from the repository with paths to your two JSON files.":
      "Extract the patch kit. The short replay uses order "+n+". The full test checks all 720 orders. The patch also updates the adapter name.");
    put("command",pair?"node tools/compare_frames.mjs --before before.json --after after.json":
      "cc -std=c11 frame-repro.c -o replay\n./replay\n\ncc -std=c11 renderer.c -o before\n./before\n"+
      "git -c core.autocrlf=false apply --no-index revision.patch\ncc -std=c11 renderer.c -o after\n./after");
  }
  function importer(open){
    $("import").hidden=!open;$("files").setAttribute("aria-expanded",String(open));
    put("files",open?"Cancel":"Compare files");
    $("left").value="";$("right").value="";$("load").disabled=true;
    $("warning").hidden=true;
  }
  $("files").onclick=()=>{actions.pause();importer($("import").hidden);};
  for(const id of ["left","right"])$(id).onchange=()=>{
    $("warning").hidden=true;
    $("load").disabled=!$("left").files.length||!$("right").files.length;
  };
  $("load").onclick=async()=>{
    const current=context;
    $("load").disabled=true;
    try{
      const docs=await Promise.all(["left","right"].map(async id=>{
        const file=$(id).files[0];
        if(!file||file.size>1048576)throw Error();
        return JSON.parse((await file.text()).replace(/^\uFEFF/,""));
      }));
      if(current!==context||$("import").hidden)return;
      actions.compare(docs);
      importer(false);
    }catch{
      if(current!==context||$("import").hidden)return;
      $("warning").hidden=false;
      put("warning","Choose two complete frames.json files from the same run, up to 1 MiB each. The previous result is unchanged.");
      $("load").disabled=false;
    }
  };
  $("play").onclick=actions.playBoth;
  $("input").onclick=()=>change({tab:"timing"});
  $("toggle").onclick=()=>actions.choose(context.side==="before"?"after":"before");
  $("diff").onclick=()=>{
    const {state,ref,side}=context;
    const row=r=>r.results[state.trial-1].frames[state.step-1];
    const host=row(context[side]),target=row(ref.versioned.report);
    const organ=host[1]!==target[1]?"lungs":host[0]!==target[0]?"heart":host[2]!==target[2]?"brain":"lungs";
    change({tab:"diff",against:"versioned",organ});
  };
  $("equal").onclick=()=>actions.example();
  $("reset").onclick=()=>actions.reset();
  [...$("runs").children].forEach((b,i)=>b.onclick=()=>actions.run(i));
  $("record").onclick=()=>{
    if(context.pair&&context.state.scenario!=="shift")download(JSON.stringify({system:"QNX 8.0.0 x86pc",...context.ref.versioned.row})+"\n",
      "qnx-reference.json","application/json");
    else download(context.proofText,patchFile,"application/json");
  };
  $("case").onclick=()=>download(swapSource(context.study,context.pair,context.ref.versioned),
    "swap-repro.c","text/plain;charset=utf-8");
  $("patch").onclick=()=>download(revisionPatch(context.study),"revision.patch","text/plain;charset=utf-8");
  async function exportFile(kit){
    if(!context||busy)return;
    actions.pause();
    const current=context,{study,state,pair,ref,before,after}=current;
    busy=true;$("kit").disabled=$("changes").disabled=true;
    try{
      const file=kit?await patchKit(study,ref,state.trial,pair):await buildDelta(study,before,after,ref.versioned);
      if(current!==context)return;
      if(kit)download(file,pair?"Frame-comparison.zip":"Revision-guard.zip","application/zip");
      else download(file,"changes.json","application/json");
    }catch{
      if(current===context)message("Could not verify the files. Reopen the lab and try again.");
    }finally{busy=false;$("kit").disabled=$("changes").disabled=false;}
  }
  $("kit").onclick=()=>exportFile(true);
  $("changes").onclick=()=>exportFile(false);
  return {show,pause,clear(){
    context=cached=null;
    if(!$("import").hidden)importer(false);
    $("evidence").open=false;
  }};
}
