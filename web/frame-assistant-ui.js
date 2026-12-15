import {frameGuard,frameMoment,frameLocalPlan,frameTopics,validFramePlan,frameTarget,locateFrame,
  frameContext,frameAnswer,frameTime,lungStudy} from "./frame-assistant.js";
import {pairReceipt,verifyPairLog} from "./simulation-pairs.js";

const origins=new Set(["https://ecg-replay-lab.pages.dev","https://ecg-replay-judges.ember-hosted-preview.workers.dev"]);
const make=(tag,text,cls)=>{
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  if(cls)node.className=cls;
  return node;
};
const button=(text,fn,cls)=>{
  const b=make("button",text,cls);b.type="button";b.onclick=fn;return b;
};
const same=(a,b)=>a&&a.mode===b.mode&&a.ms===b.ms&&a.slot===b.slot;

export function mountFrameAssistant({root,proof,read,localOnly,move,open}){
  const remote=!localOnly&&origins.has(location.origin)&&!document.documentElement.hasAttribute("data-offline-start");
  const $=name=>root.querySelector("#fa-"+name);
  root.innerHTML=`
    <div class="fa-top">
      <div><b id="fa-time"></b><small id="fa-run"></small></div>
      <select id="fa-mode" aria-label="Question processing"><option value="local">Local AI</option></select>
    </div>
    <div id="fa-scroll">
      <div id="fa-answer" role="status" aria-live="polite" aria-atomic="true"></div>
    </div>
    <div class="fa-controls">
      <div id="fa-prompts" aria-label="Suggested questions"></div>
      <form id="fa-form">
        <input id="fa-key" type="password" autocomplete="off" spellcheck="false" maxlength="512" hidden
          aria-label="OpenAI key for this one question" placeholder="OpenAI key · cleared after one use">
        <div><input id="fa-input" type="text" maxlength="300" autocomplete="off" required
          aria-label="Ask about this simulation" placeholder="Ask about a signal or find a fault…">
          <button id="fa-send" type="submit" class="sm-primary">Ask</button></div>
      </form>
      <small id="fa-note"></small>
    </div>`;
  const mode=$("mode"),input=$("input"),key=$("key"),go=$("send"),answer=$("answer"),note=$("note");
  if(remote)for(const [id,name] of [["demo","Demo AI"],["personal","My API key"]]){
    const opt=make("option",name);opt.value=id;mode.append(opt);
  }
  let active=null,topic="explain",request=null,nativeCheck=null,generation=0;
  const hint=()=>{
    key.hidden=mode.value!=="personal";
    note.textContent=mode.value==="local"?"Local AI · Questions stay on this device.":
      mode.value==="demo"?"Host pays · Only your question goes to OpenAI. Avoid personal details.":
        "Your account pays · Key and question pass through the site’s Worker.";
  };
  function cancel(){
    request?.abort();request=null;go.disabled=false;
    $("prompts").querySelectorAll("button").forEach(b=>{b.disabled=false;});
    answer.removeAttribute("aria-busy");generation++;
  }
  function prompts(){
    const special=active.index===3?"Would the total pass?":active.index===4?"How can I fix this?":"Find hidden faults";
    const all=[special,"What did QNX do?",active.issue?"When does it recover?":"Find the swapped lungs"];
    if(topic==="rules")all[0]="Compare with clean";
    if(topic==="scan")all[0]="Why this value?";
    $("prompts").replaceChildren(...all.map(q=>button(q,()=>{
      input.value=q;
      if(mode.value==="personal"&&!key.value){key.focus();return;}
      $("form").requestSubmit();
    })));
  }
  function render(current,plan,source,question="",target=null){
    const token=++generation;
    const selected=locateFrame(current,target,plan[0],frameMoment(question));
    const fixed=same(current,selected);
    const card=frameAnswer(selected,plan[0]);
    topic=fixed?plan[0]:"explain";
    const where=fixed?card.label:"Found at "+frameTime(selected.ms)+" · "+(selected.mode==="clean"?"Clean run":"Fault run")+" · "+card.label;
    const head=make("div",where,"fa-label");
    const body=make("p",card.body);
    answer.replaceChildren();
    if(question)answer.append(make("div",question,"fa-question"));
    answer.append(head,make("h2",card.title),body);
    if(card.metrics.length){
      const data=make("div",null,"fa-details");
      for(const [k,v] of card.metrics){
        const item=make("div");item.append(make("small",k),make("b",v));data.append(item);
      }
      answer.append(data);
    }
    if(card.bars){
      const bars=make("div",null,"fa-bars");
      bars.append(make("small",card.caption));
      for(const v of card.bars){
        const row=v.position?button(null,()=>move(v.position)):make("div");
        const value=v.value+" / "+v.of;
        row.className="fa-bar";
        const rail=make("span"),fill=make("i");
        fill.style.width=(v.of?100*v.value/v.of:0)+"%";rail.append(fill);
        row.append(make("span",v.label),rail,make("b",value+(v.position?" ↗":" ✓")));
        if(v.position)row.title="Open "+frameTime(v.position.ms)+" in the fault run";
        else row.classList.add("fa-pass");
        bars.append(row);
      }
      answer.append(bars);
    }
    const area=make("div",null,"fa-links");
    if(!fixed)area.append(button("Show "+frameTime(selected.ms)+" on model",()=>move({
      ms:selected.ms,mode:selected.mode,slot:selected.slot,topic:plan[0]}),"fa-action"));
    for(const act of card.actions){
      if(!fixed&&act.id!=="frame")continue;
      if(!fixed&&act.position?.ms===selected.ms)continue;
      area.append(button(act.label,()=>{
        if(act.id==="frame")move(act.position);
        else if(frameTopics.includes(act.id)){
          cancel();render(active,[act.id],"Checked on this device");
        }else open(act.id,active);
      },!area.children.length?"fa-action":""));
    }
    const origin=make("small",source,"fa-source");
    answer.append(area,origin);
    if(card.native&&!localOnly){
      nativeCheck??=read(pairReceipt).then(text=>verifyPairLog(text,lungStudy(proof))).then(()=>true,()=>false);
      nativeCheck.then(ok=>{
        if(generation===token)origin.textContent=source+(ok?" · QNX C results matched":" · Host calculation only");
      });
    }
    $("scroll").scrollTop=0;
    prompts();
  }
  function activate(state,start="explain",preserve=false){
    cancel();
    if(!preserve){mode.value="local";input.value="";}
    key.value="";hint();
    active=frameContext(proof,state);
    $("time").textContent=active.name;
    $("run").textContent=frameTime(active.ms)+" · "+(active.mode==="clean"?"Clean run":"Fault run")+" · Paused";
    render(active,[frameTopics.includes(start)?start:"explain"],"Verified recording · Local analysis");
  }
  function close(){
    cancel();active=null;input.value="";key.value="";mode.value="local";
    answer.replaceChildren();$("prompts").replaceChildren();
  }
  mode.onchange=()=>{
    if(active){cancel();key.value="";hint();render(active,[topic],"Verified recording · Local analysis");}
  };
  async function submit(){
    if(request||!active)return;
    const current=active,q=input.value.trim(),credential=mode.value==="personal"?key.value.trim():"";
    key.value="";
    const guard=frameGuard(q);
    if(guard==="private"){
      input.value="";note.textContent="Enter a short question without personal details or credentials.";input.focus();return;
    }
    hint();
    const local=source=>{
      const plan=frameLocalPlan(q);
      render(current,plan,source,q,frameTarget(q,plan[0]));
    };
    if(guard==="limits"){
      input.value="";render(current,["limits"],"Engineering questions only · No request sent");return;
    }
    const moment=frameMoment(q);
    if(moment?.error){
      generation++;
      answer.replaceChildren(make("h2","Check the replay time"),make("p",moment.error),
        make("small","No request sent","fa-source"));
      $("scroll").scrollTop=0;input.focus();return;
    }
    if(!remote||mode.value==="local"){input.value="";local("Local AI · Verified recording");return;}
    if(mode.value==="personal"&&!/^[!-~]{1,512}$/.test(credential)){
      note.textContent="Enter a key in the private field or choose Local AI.";key.focus();return;
    }
    input.value="";
    const task=request=new AbortController();
    const timer=setTimeout(()=>task.abort(),51000);
    const headers={"Content-Type":"application/json","X-Replay-Mode":mode.value};
    if(mode.value==="personal")headers.Authorization="Bearer "+credential;
    go.disabled=true;$("prompts").querySelectorAll("button").forEach(b=>{b.disabled=true;});
    generation++;
    answer.setAttribute("aria-busy","true");
    answer.replaceChildren(make("div",q,"fa-question"),make("p","Selecting the relevant check…"));
    try{
      const res=await fetch("/api/replay-ai/debug",{method:"POST",mode:"same-origin",credentials:"omit",
        referrerPolicy:"strict-origin",redirect:"error",cache:"no-store",signal:task.signal,headers,
        body:JSON.stringify({question:q,tool:"frame"})});
      if(!res.ok)throw Error(String(res.status));
      const result=await res.json();
      if(task!==request)return;
      if(!validFramePlan(result?.plan)||typeof result.model!=="string"||!/^gpt-[a-z0-9.-]{1,45}$/i.test(result.model))
        throw Error("Invalid evidence selection");
      render(current,result.plan,"OpenAI · "+result.model+" · Checked locally",q,result.target);
    }catch(e){
      if(request===task)local((e.message==="401"?"Key not accepted":"Cloud unavailable")+" · Showing Local AI");
    }finally{
      clearTimeout(timer);
      if(request===task){request=null;go.disabled=false;answer.removeAttribute("aria-busy");}
    }
  }
  $("form").onsubmit=e=>{e.preventDefault();submit();};
  return {activate,close,get topic(){return topic;}};
}
