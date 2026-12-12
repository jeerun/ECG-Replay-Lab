const ruleSymbols={absolute:"|Δ| ≥ ",above:"Δ ≥ +",below:"Δ ≤ −"};
const describe=rule=>ruleSymbols[rule.direction]+rule.thresholdMmhg+" mmHg · "+rule.holdMs+" ms";
const signed=value=>(value>0?"+":"")+value.toFixed(2);

export function createBreakpointView(root,{onRule,onContinue,onSelect,onStop,onSave,onOpen,onScope}){
  const tools=root.querySelector("#bp-tools");
  tools.hidden=false;
  tools.innerHTML='<button id="bp-settings" type="button" aria-haspopup="dialog" aria-controls="bp-dialog">Breakpoints</button><span id="bp-status" role="status"></span><button id="bp-continue" type="button">Continue ↦</button>';
  const dialog=document.createElement("dialog");
  dialog.id="bp-dialog";dialog.className="bp-dialog";dialog.setAttribute("aria-labelledby","bp-title");
  dialog.innerHTML=`
    <header><h2 id="bp-title">Replay breakpoints</h2><button id="bp-close" type="button" autofocus>Close</button></header>
    <form id="bp-form">
      <div class="bp-fields">
        <label for="bp-direction">Pressure difference<select id="bp-direction">
          <option value="absolute">Absolute |Δ|</option><option value="above">High above low (+Δ)</option><option value="below">High below low (−Δ)</option>
        </select></label>
        <label for="bp-threshold">Threshold <small>mmHg</small><input id="bp-threshold" required type="number" max="300" step="any"></label>
        <label for="bp-hold">Minimum hold <small>ms</small><input id="bp-hold" required type="number" min="0" max="840" step="1"></label>
        <button id="bp-apply" type="submit">Apply rule</button>
      </div>
      <p>Δ is high minus low cerebral bed pressure. The hold starts again on each beat.</p>
      <p id="bp-error" role="alert" hidden></p>
    </form>
    <p id="bp-notice" role="status" hidden></p>
    <section id="bp-native" aria-label="QNX cross-check" hidden></section>
    <div class="bp-result-heading"><h3>Confirmed stops</h3><span id="bp-count"></span><button type="button" id="bp-scope">Open trigger scope</button></div>
    <div class="bp-scroll" tabindex="0" aria-label="Confirmed stops across thirteen beats">
      <table id="bp-table"><thead><tr><th scope="col">Beat</th><th scope="col">Start</th><th scope="col">Stop</th><th scope="col">End</th><th scope="col">Δ at stop</th></tr></thead><tbody></tbody></table>
    </div>
    <footer><span id="bp-units">Times in ms · Δ in mmHg</span><div><button type="button" id="bp-open">Open report</button><button type="button" id="bp-save">Save report</button></div></footer>`;
  root.append(dialog);
  const find=id=>root.querySelector("#bp-"+id);
  const settings=find("settings"),run=find("continue"),status=find("status"),body=find("table").tBodies[0];
  const direction=find("direction"),threshold=find("threshold"),hold=find("hold"),save=find("save");
  let result=null,state={},rows=[],active=-1;
  function ruleInput(){
    return {direction:direction.value,thresholdMmhg:threshold.valueAsNumber,holdMs:hold.valueAsNumber};
  }
  function syncInputs(){
    if(!result)return;
    direction.value=result.rule.direction;threshold.value=result.rule.thresholdMmhg;hold.value=result.rule.holdMs;
    find("error").hidden=true;save.disabled=false;
  }
  function message(text){
    if(!dialog.open)return;
    const notice=find("notice");notice.textContent=text;notice.hidden=!text;
  }
  function open(note=""){
    if(!result || dialog.open)return;
    onStop();syncInputs();dialog.showModal();message(typeof note==="string"?note:"");
    if(active>=0)rows[active]?.scrollIntoView({block:"nearest"});
  }
  settings.onclick=open;
  find("scope").onclick=()=>{dialog.close();onScope();};
  find("close").onclick=()=>dialog.close();
  function select(index){dialog.close();onSelect(index);}
  function list(){
    rows=[];active=-1;body.replaceChildren();find("count").textContent=result.hits.length+" across 13 beats";
    const fragment=document.createDocumentFragment();
    for(const [index,hit] of result.hits.entries()){
      const row=document.createElement("tr");
      const jump=document.createElement("button");jump.type="button";jump.dataset.hit=index;
      jump.setAttribute("aria-label","Inspect stop "+(index+1)+", beat "+hit.beat+", "+hit.triggerMs+" milliseconds");
      jump.textContent=String(hit.beat)+" ↗";
      row.insertCell().append(jump);
      for(const value of [hit.startMs,hit.triggerMs,hit.endMs,signed(hit.triggerDeltaMmhg)])row.insertCell().textContent=value;
      row.onclick=()=>select(index);rows.push(row);fragment.append(row);
    }
    body.append(fragment);
    if(!rows.length){
      const cell=body.insertRow().insertCell();cell.colSpan=5;cell.className="bp-empty";
      cell.textContent="No interval satisfies this rule in the 13-beat protocol.";
    }
  }
  function render(value,cursorState={}){
    const changed=value!==result;result=value;state=cursorState;
    settings.disabled=!result;
    if(!result){run.disabled=true;status.textContent="Waiting for paired study";return;}
    if(changed){list();if(dialog.open)syncInputs();}
    const {running=false,nextIndex=-1,selectedIndex=-1}=state;
    const selected=result.hits[selectedIndex],next=result.hits[nextIndex];
    if(selectedIndex!==active){
      if(rows[active])delete rows[active].dataset.current;
      if(rows[selectedIndex])rows[selectedIndex].dataset.current="true";
      active=selectedIndex;
    }
    const text=running?"Replaying…":selected?"Hit "+(selectedIndex+1)+"/"+result.hits.length+" · "+selected.triggerMs+" ms":
      !result.hits.length?"No hits":next?result.hits.length+" hits · "+result.rule.holdMs+" ms hold":"No later stop";
    if(status.textContent!==text)status.textContent=text;
    tools.dataset.state=running?"playing":selected?"hit":"ready";
    run.disabled=!running && !next;run.textContent=running?"Pause":"Continue ↦";
    run.title=running?"Pause breakpoint replay":next?"Replay to beat "+next.beat+" at "+next.triggerMs+" ms":
      !result.hits.length?"Adjust the breakpoint rule to find matches.":"Select an earlier cursor position or a confirmed stop.";
    settings.title=describe(result.rule)+" · configure and inspect all stops";
  }
  run.onclick=()=>state.running?onStop():onContinue();
  find("form").oninput=()=>{
    const edited=ruleInput();
    save.disabled=!result || Object.keys(edited).some(key=>result.rule[key]!==edited[key]);
    find("error").hidden=true;
  };
  find("form").onsubmit=event=>{
    event.preventDefault();
    try{onRule(ruleInput());syncInputs();}
    catch(error){const feedback=find("error");feedback.textContent=error.message;feedback.hidden=false;}
  };
  save.onclick=()=>onSave();
  find("open").onclick=()=>{dialog.close();onOpen();};
  render(null);
  return {render,open,message};
}
