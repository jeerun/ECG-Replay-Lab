// Render the same ASCII tokens that the CLI and SARIF locations refer to.
// Keep only a small window in the DOM, including for a 26,250-row import.
import {probes,reference,observe,encodePacket,inspectPacket,reasonLabels} from "./organ-sensor-data.js";
import {findings,packetLocation} from "./organ-sensor-diagnostics.js";
import {frameCount,spanMs} from "./organ-body-data.js";
import {prettyMs} from "./organ-sensor-plot.js";

const fieldNames=["Channel","Source PID","Sequence","Source row","Payload"];
const count=n=>n.toLocaleString("en-US");
const $=key=>document.getElementById("sw-"+key);
const put=(id,s)=>{$(id).textContent=s;};

export function traceWindow(tables,mode,ms,slot,selected=-1){
  if(!Number.isInteger(ms)||ms%4||ms<0||ms>=spanMs||!Number.isInteger(slot)||!probes[slot]||
    !Number.isInteger(selected)||selected< -1||selected>4)throw Error("Choose a valid trace position.");
  const line=ms/4+1,first=Math.max(1,Math.min(frameCount-8,line-4));
  const rows=Array.from({length:9},(_,i)=>{
    const time=(first+i-1)*4;
    const packets=probes.map((_,k)=>observe(tables,time,mode,k));
    return {line:first+i,ms:time,packets,tokens:packets.map(encodePacket)};
  });
  const {packets,tokens}=rows[line-first];
  const observed=packets[slot],expected=reference(tables,ms,slot);
  const mask=inspectPacket(expected,observed);
  const mark=!observed?1:selected<0?(mask||2):2<<selected;
  const location=packetLocation(ms,slot,packets,mark);
  const {column,end}=location;
  const value=[ms,...tokens].join(" ").slice(column-1,end-1);
  // A sequence difference alone cannot establish provenance. Check every
  // field against the reference for the candidate publication first.
  let match=null;
  if(observed&&observed.seq!==expected.seq&&observed.slot===slot){
    const candidate=observed.seq*probes[slot].step;
    if(candidate<spanMs&&!inspectPacket(reference(tables,candidate,slot),observed))match=candidate;
  }
  return {line,ms,slot,rows,expected,observed,location,value,mask,match};
}

const template=`<dialog id="sw-modal" aria-labelledby="sw-title">
  <div class="sn-head">
    <h2 id="sw-title">Packet trace</h2><span id="sw-kind"></span>
    <button class="icon" id="sw-close" aria-label="Close packet trace"><svg aria-hidden="true"><use href="#close"/></svg></button>
  </div>
  <div class="sw-tools">
    <div class="sw-group">
      <button id="sw-prev" aria-label="Previous diagnostic">‹</button>
      <select id="sw-issue" aria-label="Jump to diagnostic"></select>
      <button id="sw-next" aria-label="Next diagnostic">›</button>
    </div>
    <div class="sw-group">
      <select id="sw-probe" aria-label="Inspect channel">${probes.map((p,k)=>`<option value="${k}">${p.name}</option>`).join("")}</select>
      <label for="sw-line">Line</label><input id="sw-line" inputmode="numeric" type="number" min="1" max="${frameCount}" step="1">
      <span>of ${count(frameCount)}</span>
    </div>
  </div>
  <div id="sw-context">
    <code id="sw-location"></code><span id="sw-clock"></span><strong id="sw-state"></strong>
  </div>
  <div id="sw-text" tabindex="0" role="region" aria-label="Packet lines. Use up and down arrows to move one line."></div>
  <div id="sw-fields" aria-label="Compare packet fields">
    <div class="sw-labels"><span>Field</span><span>Expected</span><span>Observed</span></div>
    ${fieldNames.map((title,i)=>`<button data-sw="${i}"><span>${title}</span><span></span><span></span></button>`).join("")}
  </div>
  <div class="sw-insight" aria-live="polite">
    <span id="sw-message"></span><button id="sw-origin" hidden></button>
  </div>
  <div class="sw-bottom">
    <button class="primary" id="sw-seek">Show in replay</button><button id="sw-guard">Test this packet</button>
    <button id="sw-save">Trace + SARIF</button><span id="sw-note" role="status"></span>
  </div>
</dialog>`;

function span(text,cls=""){
  const part=document.createElement("span");part.textContent=text;part.className=cls;return part;
}
export function traceView({tables,state,seek,guard,save}){
  document.body.insertAdjacentHTML("beforeend",template);
  const dialog=$("modal"),reader=$("text"),issue=$("issue");
  const fields=[...$("fields").querySelectorAll("button")];
  let items,view,origin=null,selected=-1;
  function rows(){
    const {line,slot,location}=view;
    const fragment=document.createDocumentFragment();
    for(const row of view.rows){
      const div=document.createElement("div");
      div.className="sw-line";div.dataset.line=row.line;
      if(row.line===line)div.classList.add("sw-current");
      div.append(span(row.line,"sw-num"),span(row.ms,"sw-ms"));
      for(const [k,token] of row.tokens.entries()){
        const part=span(token,k===slot?"sw-selected":"");
        part.dataset.slot=k;part.title=probes[k].name+" at "+prettyMs(row.ms);
        if(row.line===line&&k===slot){
          const index=location.rule-1;
          const start=index<=0?0:token.split(":").slice(0,index).join(":").length+1;
          const end=start+view.value.length;
          const mark=document.createElement("mark");mark.textContent=view.value;
          part.replaceChildren(token.slice(0,start),mark,token.slice(end));
        }
        div.append(" ",part);
      }
      fragment.append(div);
    }
    reader.replaceChildren(fragment);
    const mark=reader.querySelector("mark"),gutter=reader.querySelector(".sw-num").offsetWidth;
    const x=mark.getBoundingClientRect().left-reader.getBoundingClientRect().left+reader.scrollLeft;
    reader.scrollLeft=Math.max(0,Math.round(x+mark.offsetWidth/2-(reader.clientWidth+gutter)/2));
  }
  function show(ms,slot,field=-1,keep=false){
    if(!keep)origin=null;
    selected=field;
    view=traceWindow(tables,state.mode,ms,slot,field);
    const {line,location,observed,expected,mask,match}=view;
    const fieldId=location.rule-1;
    $("line").value=line;$("probe").value=slot;
    issue.value=String(items.findIndex(item=>item.ms===ms&&item.slot===slot));
    put("location",`packets.txt:${line}:${location.column}`);
    put("clock",prettyMs(ms));
    dialog.classList.toggle("sw-fault",!!mask);
    put("state",mask?reasonLabels(mask).join(" · "):"Match");
    rows();
    const ref=encodePacket(expected).split(":"),seen=encodePacket(observed).split(":");
    for(const [i,button] of fields.entries()){
      const b=observed?seen[i]:"—";
      button.children[1].textContent=ref[i];button.children[2].textContent=b;
      button.setAttribute("aria-label",fieldNames[i]+", expected "+ref[i]+", observed "+b);
      button.setAttribute("aria-pressed",String(i===fieldId));
      button.classList.toggle("sw-bad",ref[i]!==b);
      button.disabled=!observed;
    }
    const note=mask===1?"The dash represents a missing packet.":
      match!==null?`Every field matches the reference published ${count(Math.abs(expected.seq-observed.seq)*probes[slot].step)} ms ${match<ms?"earlier":"later"}.`:
      mask===0?"All five fields match. The publisher updates every "+probes[slot].step+" ms.":
      "Select a field to locate it in the trace. Payload uses 10⁻⁸ units.";
    put("message",note);
    $("origin").hidden=origin===null&&match===null;
    if(origin!==null)put("origin","Return to "+prettyMs(origin));
    else if(match!==null)put("origin","Go to "+prettyMs(match));
    put("seek","Show "+prettyMs(ms)+" in replay");
  }
  $("origin").onclick=()=>{
    if(origin!==null){show(origin,view.slot);return;}
    origin=view.ms;show(view.match,view.slot,2,true);
  };
  function jump(i){
    if(items.length){const pick=items[(i+items.length)%items.length];show(pick.ms,pick.slot);}
  }
  function advance(dir){
    const key=view.ms*6+view.slot;
    const i=items.findIndex(r=>r.ms*6+r.slot>key-(dir<0?1:0));
    jump((i<0?items.length:i)+(dir<0?-1:0));
  }
  $("prev").onclick=()=>advance(-1);
  $("next").onclick=()=>advance(1);
  issue.onchange=()=>{if(issue.value!=="-1")jump(+issue.value);};
  $("probe").onchange=()=>show(view.ms,+$("probe").value);
  $("line").onchange=()=>{
    const v=$("line").valueAsNumber;
    if(!Number.isInteger(v)||v<1||v>frameCount){$("line").value=view.line;return;}
    show(4*(v-1),view.slot);
  };
  $("line").onkeydown=e=>{if(e.key==="Enter"){$("line").blur();reader.focus({preventScroll:true});}};
  reader.onkeydown=e=>{
    const moves={ArrowUp:-1,ArrowDown:1,PageUp:-9,PageDown:9};
    if(!Object.hasOwn(moves,e.key))return;
    e.preventDefault();
    show(Math.max(0,Math.min(spanMs-4,view.ms+moves[e.key]*4)),view.slot,selected);
  };
  reader.onclick=e=>{
    if(window.getSelection()?.toString())return;
    const line=e.target.closest("[data-line]"),packet=e.target.closest("[data-slot]");
    if(line)show((+line.dataset.line-1)*4,packet?+packet.dataset.slot:view.slot);
  };
  for(const [i,b] of fields.entries())b.onclick=()=>show(view.ms,view.slot,i,true);
  $("close").onclick=()=>dialog.close();
  function sync(){dialog.close();seek(view.ms,view.slot);}
  $("seek").onclick=sync;
  $("guard").onclick=()=>{sync();guard();};
  $("save").onclick=async()=>{
    $("save").disabled=true;put("note","Saving…");
    try{await save();put("note","Saved packet-issues.zip");}
    catch{put("note","Export failed. Try again.");}
    finally{$("save").disabled=false;}
  };
  dialog.onclose=()=>{reader.replaceChildren();items=null;view=null;origin=null;};
  return {open(report,field=-1){
    const list=findings(tables,state.mode,report);
    items=list.entries;
    put("kind",typeof state.mode!=="string"?"Local observation":state.mode==="clean"?"Clean control":"Fault injection");
    put("note","");
    issue.replaceChildren(new Option((items.length<list.total?"First ":"")+count(items.length)+" diagnostics","-1"));
    issue.options[0].disabled=true;
    for(const [i,item] of items.entries()){
      issue.add(new Option("L"+item.line+" · "+probes[item.slot].name+" · "+reasonLabels(item.mask)[0],String(i)));
    }
    for(const el of [issue,$("prev"),$("next")])el.disabled=!items.length;
    dialog.showModal();dialog.scrollTop=0;
    show(state.ms,state.slot,field);
  }};
}
