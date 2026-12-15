import {localPlan,answerPlan,safeQuestion,verifyPlan,trainingSize} from "./motion-assistant.js";
import {organNames} from "./motion-data.js";

const prompts=["What failed at frame 300?","What did QNX do?","Which worker replied?",
  "Why are the timings different?","What drives the movement?","How do I reproduce this?","Did polling miss a valve opening?"];
const layout=`<dialog id="mv-ai" class="mv-modal" aria-labelledby="mv-ai-title">
  <div class="mv-modal-title">
    <div><span id="mv-ai-where"></span><h2 id="mv-ai-title">Debug Copilot</h2></div>
    <button type="button" id="mv-ai-close">Close</button>
  </div>
  <div class="mv-ai-body">
    <div id="mv-ai-source" role="group" aria-label="Question processing">
      <button type="button" data-mode="local">Local AI</button>
      <button type="button" data-mode="demo">Demo AI</button>
      <button type="button" data-mode="personal">My API key</button>
    </div>
    <p id="mv-ai-note"></p>
    <label id="mv-ai-personal" hidden>OpenAI key for this request
      <input type="password" id="mv-ai-key" autocomplete="off" spellcheck="false" maxlength="512" placeholder="Used once and cleared">
    </label>
    <form id="mv-ai-form">
      <label for="mv-ai-input">Ask about this QNX recording</label>
      <div>
        <input type="text" id="mv-ai-input" autocomplete="off" maxlength="300" placeholder="Which process handled this frame?" required>
        <button type="submit" id="mv-ai-send">Ask</button>
      </div>
    </form>
    <div id="mv-prompts" aria-label="Suggested questions"></div>
    <div id="mv-ai-result" role="status" aria-live="polite"></div>
    <small>Engineering evidence only. Synthetic inputs and illustrative motion.</small>
  </div>
</dialog>`;
const $=id=>document.getElementById("mv-ai-"+id);
const make=(name,text,cls)=>{
  const el=document.createElement(name);
  if(text)el.textContent=text;if(cls)el.className=cls;
  return el;
};
// A hosted build may add one explicit HTTPS origin for the same Worker.
// Keep personal and demo requests relative to the site the visitor opened.
const remoteOrigins=["https://ecg-replay-lab.pages.dev","https://ecg-replay-judges.ember-hosted-preview.workers.dev"];
const remoteHost=()=>remoteOrigins.includes(location.origin);

export function mountMotionCopilot({offline,proof,trial,policy}){
  document.getElementById("ct-shell").insertAdjacentHTML("beforeend",layout);
  const modal=document.getElementById("mv-ai"),suggestions=document.getElementById("mv-prompts");
  const result=$("result"),input=$("input"),key=$("key");
  const remote=!offline&&remoteHost();
  let mode="local",context,controller;
  const buttons=[...$("source").children];
  for(const el of buttons){
    if(!remote&&el.dataset.mode!=="local")el.hidden=true;
    el.onclick=()=>pick(el.dataset.mode);
  }
  function cancel(){
    controller?.abort();controller=null;
    $("send").disabled=false;result.removeAttribute("aria-busy");
  }
  function pick(next){
    cancel();mode=next;key.value="";result.replaceChildren();
    for(const el of buttons)el.setAttribute("aria-pressed",String(el.dataset.mode===mode));
    $("personal").hidden=mode!=="personal";
    $("note").textContent=mode==="local"?
      "On-device text classifier · "+trainingSize+" example questions. No network. Answers use verified records.":
      "OpenAI chooses the evidence topics. Only your question, organ and replay state go to the demo service. "+
        (mode==="demo"?"Demo usage is covered by the host.":"Your key is sent through this Worker and charged to your account. Do not paste it in the question.");
    for(const b of suggestions.children)b.title=mode==="local"?"Answer locally":"Fill the question, then press Ask";
  }
  function present(plan,engine){
    result.replaceChildren(make("p",engine,"mv-model"));
    for(const item of answerPlan(context,plan)){
      const card=make("section"),links=make("div",null,"mv-cites");
      card.append(make("h3",item.title),make("p",item.body));
      for(const [page,label,target] of item.refs){
        const link=make("button",label);link.type="button";
        link.onclick=()=>{modal.close();proof(page,undefined,target);};
        links.append(link);
      }
      if(item.action){
        const fix=item.action==="guard";
        const go=make("button",context.incident?(fix?"View accepted retry":"View rejected reply"):"Replay fault");
        go.type="button";go.className="mv-action";
        go.onclick=()=>{modal.close();if(context.incident)policy(!fix);else trial();};
        links.append(go);
      }
      if(links.children.length)card.append(links);
      result.append(card);
    }
    if(modal.open)result.scrollIntoView({block:"nearest"});
  }
  async function ask(){
    if(controller)return;
    const question=input.value.trim();
    const token=mode==="personal"?key.value.trim():"";key.value="";
    if(!safeQuestion(question)){
      result.textContent="Ask a short engineering question without contact details or API credentials.";
      input.value="";return;
    }
    if(mode==="local"){present(localPlan(question),"Local AI · grounded in this capture");return;}
    if(!remote||mode==="personal"&&!/^[!-~]{1,512}$/.test(token)){
      result.textContent="Enter your key in the private field or use Local AI.";return;
    }
    const task=controller=new AbortController();
    const timeout=setTimeout(()=>task.abort(),51000);
    const headers={"Content-Type":"application/json","X-Replay-Mode":mode};
    if(mode==="personal")headers.Authorization="Bearer "+token;
    result.setAttribute("aria-busy","true");result.textContent="Selecting relevant evidence…";
    $("send").disabled=true;
    try{
      const res=await fetch("/api/replay-ai/debug",{method:"POST",headers,cache:"no-store",credentials:"omit",
        mode:"same-origin",referrerPolicy:"strict-origin",redirect:"error",signal:task.signal,body:JSON.stringify({
          question,organ:context.organ,state:context.incident?context.unsafe?"wrong":"retry":context.hold?"held":"normal"})});
      if(task!==controller)return;
      if(!res.ok)throw Error(String(res.status));
      const output=await res.json();
      if(task!==controller)return;
      if(!verifyPlan(output?.plan)||typeof output.model!=="string"||!/^gpt-[a-z0-9.-]{1,45}$/i.test(output.model))throw Error("Invalid plan");
      present(output.plan,"OpenAI · "+output.model+" · evidence checked locally");
    }catch(e){
      if(task!==controller)return;
      const note=e.message==="401"?"The key or model was not accepted.":"Cloud answer unavailable.";
      present(localPlan(question),note+" Showing Local AI instead.");
    }finally{
      clearTimeout(timeout);
      if(task===controller)cancel();
    }
  }
  for(const s of prompts){
    const b=make("button",s);b.type="button";
    b.onclick=()=>{input.value=s;if(mode==="local")ask();else input.focus();};
    suggestions.append(b);
  }
  $("form").onsubmit=e=>{e.preventDefault();ask();};
  $("close").onclick=()=>modal.close();
  modal.addEventListener("close",()=>{cancel();key.value="";input.value="";result.replaceChildren();});
  return {
    open(c){
      context=c;
      $("where").textContent=organNames[c.organ]+" · #"+c.f.seq+" · paused";
      pick("local");modal.showModal();
      const plan=c.incident?[c.unsafe?"fault":"guard"]:c.hold?["delivery"]:["worker"];
      present(plan,"Local evidence · selected frame");
      modal.querySelector(".mv-ai-body").scrollTop=0;
    }
  };
}
