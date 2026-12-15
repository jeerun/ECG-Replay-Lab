import {replyQuestion,replyAnswer,replyTrainingSize,validReplyPlan,limitLabel} from "./reply-assistant.js";

const questions=["Why did this pass or fail?","Compare both runs","Was the same packet late twice?",
  "What if the limit were 2 ms?","Were late replies also wrong?","What did QNX do?","How do I run this in CI?"];
const remoteOrigins=["https://ecg-replay-lab.pages.dev","https://ecg-replay-judges.ember-hosted-preview.workers.dev"];
export const replyAssistantPane=`
  <dialog id="dv-bk-ra" aria-labelledby="dv-bk-ra-title">
    <div class="ra-heading">
      <div><div class="dv-source" id="dv-bk-ra-info"></div><h3 id="dv-bk-ra-title">Ask about this reply</h3></div>
      <button id="dv-bk-ra-close" type="button" autofocus>Close</button>
    </div>
    <div id="dv-bk-ra-modes" class="bk-buttons" role="group" aria-label="AI mode">
      <button type="button" data-source="local">Local AI</button>
      <button type="button" data-source="demo" hidden>Demo AI</button>
      <button type="button" data-source="personal" hidden>My API key</button>
    </div>
    <p id="dv-bk-ra-note"></p>
    <label id="dv-bk-ra-auth" hidden>OpenAI key for one request
      <input id="dv-bk-ra-key" type="password" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Used once and cleared">
    </label>
    <form id="dv-bk-ra-form">
      <input id="dv-bk-ra-question" type="text" maxlength="300" autocomplete="off" aria-label="Question about QNX replies" placeholder="Ask about a packet or a limit…" required>
      <button class="sm-primary" id="dv-bk-ra-send">Ask</button>
    </form>
    <div id="dv-bk-ra-prompts" class="bk-buttons" aria-label="Questions to try"></div>
    <div id="dv-bk-ra-answer" role="status" aria-live="polite"></div>
  </dialog>`;

export function mountReplyAssistant({$,state,select,apply,command,message}){
  const el=k=>$("ra-"+k),dialog=$("ra"),output=el("answer"),input=el("question"),key=el("key");
  const modes=[...el("modes").children];
  let mode="local",request=null;
  const remote=()=>["guard","trial"].includes(state().variant)&&
    !document.documentElement.hasAttribute("data-offline-start")&&remoteOrigins.includes(location.origin);
  const make=(tag,text)=>{
    const node=document.createElement(tag);
    node.textContent=text;return node;
  };
  function cancel(){
    request?.abort();request=null;
    el("send").disabled=false;output.removeAttribute("aria-busy");
  }
  function setMode(next){
    cancel();mode=remote()?next:"local";key.value="";
    input.value="";output.replaceChildren();el("auth").hidden=mode!=="personal";
    for(const b of modes){
      b.hidden=b.dataset.source!=="local"&&!remote();
      b.setAttribute("aria-pressed",String(b.dataset.source===mode));
    }
    el("note").textContent=mode==="local"?
      (state().variant?"On-device classifier · "+replyTrainingSize+" example questions. ":"Local files stay on this device. ")+
      "Answers use the two verified logs. No network.":
      "OpenAI selects topics from your question. Calculations stay here. Avoid personal information. "+
      (mode==="demo"?"The host covers demo usage.":"Your key goes through this site’s Worker. Your account pays for this question.");
  }
  function go(action){
    if(!dialog.open)return;
    dialog.close();
    if(action.kind==="instructions"){
      $("rp-how").open=true;$("rp-how").querySelector("summary").focus();return;
    }
    if(action.kind==="limit")apply(action.ns,null);
    else select(action.pos);
    if(action.kind==="trace"){message(action.run);return;}
    $("rp").focus({preventScroll:true});
    $("rp-detail").scrollIntoView({block:"nearest"});
  }
  function present(cards,source){
    output.replaceChildren(make("small",source));
    for(const {title,body,links,code,buckets} of cards){
      const section=document.createElement("section");
      section.append(make("h4",title),make("p",body));
      if(code)section.append(make("pre",code));
      if(buckets){
        const table=make("table","");
        table.setAttribute("aria-label","Reply timing against display correctness");
        const headers=table.createTHead().insertRow();
        for(const caption of ["Display","On time","Late"]){
          const th=make("th",caption);th.scope="col";headers.append(th);
        }
        const body=table.createTBody();
        for(const [i,label] of ["Correct","Wrong"].entries()){
          const row=body.insertRow(),name=make("th",label);
          name.scope="row";row.append(name);
          for(const c of buckets.slice(2*i,2*i+2)){
            const cell=row.insertCell();
            if(c.first){
              const text=c.count.toLocaleString("en-US"),b=make("button",text+" ↗");
              b.type="button";b.setAttribute("aria-label",c.title+" · "+text+" · Open first trace");
              b.onclick=()=>go(c.first);cell.append(b);
            }else cell.textContent="0";
          }
        }
        section.append(table);
      }
      if(links.length){
        const bar=document.createElement("div");
        bar.className="bk-buttons";
        for(const action of links){
          const b=make("button",action.title);
          b.type="button";b.onclick=()=>go(action);bar.append(b);
        }
        section.append(bar);
      }
      output.append(section);
    }
    if(dialog.open)output.scrollIntoView({block:"nearest"});
  }
  async function ask(){
    if(request||!dialog.open)return;
    const q=input.value.trim(),token=mode==="personal"?key.value.trim():"";
    key.value="";input.value="";
    const context=state(),query=replyQuestion(context,q);
    if(query.direct){present([query.direct],"Checked on this device · No request sent");return;}
    const render=(plan,source)=>present(replyAnswer(context,query.pos,plan,command(),query.run),source);
    if(mode==="local"||!remote()){render(query.plan(),"Local AI · Verified records");return;}
    if(mode==="personal"&&!/^[!-~]{1,512}$/.test(token)){
      input.value=q;output.textContent="Enter your key in the private field or choose Local AI.";key.focus();return;
    }
    const task=request=new AbortController();
    const timer=setTimeout(()=>task.abort(),51000);
    el("send").disabled=true;output.setAttribute("aria-busy","true");
    output.textContent="Selecting evidence for this question…";
    const headers={"Content-Type":"application/json","X-Replay-Mode":mode};
    if(mode==="personal")headers.Authorization="Bearer "+token;
    try{
      const res=await fetch("/api/replay-ai/debug",{method:"POST",credentials:"omit",redirect:"error",
        cache:"no-store",mode:"same-origin",referrerPolicy:"strict-origin",headers,signal:task.signal,
        body:JSON.stringify({tool:"reply",question:q})});
      if(request!==task)return;
      if(!res.ok)throw Error(String(res.status));
      const data=await res.json();
      if(request!==task)return;
      if(!validReplyPlan(data?.plan)||typeof data.model!=="string"||!/^gpt-[a-z0-9.-]{1,45}$/i.test(data.model))throw Error("Invalid selection");
      render(data.plan,"OpenAI · "+data.model+" · Numbers checked locally");
    }catch(e){
      if(request!==task)return;
      const note=e.message==="401"?"The key or model was not accepted.":"Cloud answer unavailable.";
      render(query.plan(),note+" Showing Local AI.");
    }finally{
      clearTimeout(timer);
      if(request===task)cancel();
    }
  }
  function clear(){
    cancel();input.value="";key.value="";mode="local";
    output.replaceChildren();el("info").textContent="";
  }
  function reset(){if(dialog.open)dialog.close();clear();}
  function open(){
    const {pair,check,pos}=state();
    if(!pair||dialog.open)return;
    setMode("local");
    el("info").textContent="Packet #"+pair.traces[0].run.rows[pos].seq+" · "+limitLabel(check.summary.limit_ns)+" limit";
    dialog.showModal();dialog.scrollTop=0;
  }
  for(const b of modes)b.onclick=()=>setMode(b.dataset.source);
  for(const q of questions){
    const b=make("button",q);
    b.type="button";b.onclick=()=>{
      if(request)return;
      input.value=q;
      if(mode==="local")ask();else el("send").focus();
    };
    el("prompts").append(b);
  }
  dialog.oncancel=()=>cancel();
  dialog.onclose=()=>{if(!dialog.open)clear();};
  el("close").onclick=reset;
  el("form").onsubmit=e=>{e.preventDefault();ask();};
  return {open,reset};
}
