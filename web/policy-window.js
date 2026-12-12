import {policyWindowDecision} from "./policy-window-data.js";
import {pressureUnits,formatPressure} from "./pressure-residual-data.js";

const labels={fifo:"FIFO",latest:"Keep latest"};
const policies=Object.keys(labels);
const costLabel=us=>(us/1000).toFixed(2);
const millis=ns=>String(Number((ns/1e6).toFixed(6)));
const exactInteger=text=>/^\d+$/.test(text) && Number.isSafeInteger(Number(text));
const svgNS="http://www.w3.org/2000/svg";
const node=(tag,text)=>{const element=document.createElement(tag);element.textContent=text;return element;};

function plot(chart,decision,state) {
  const width=Math.max(250,chart.clientWidth), height=Math.max(150,chart.clientHeight);
  const left=51,right=width-13,top=30,bottom=height-37;
  const {rows}=decision, pressure=state.metric==="pressure";
  const field=pressure?"peakUnits":"ageNs", unit=pressure?1e8:1e6;
  const allowance=(pressure?decision.maxDeltaUnits:decision.maxAgeNs)/unit;
  const peak=Math.max(...rows.flatMap(row=>policies.map(policy=>row.policies[policy][field]/unit)));
  const scale=Math.max(peak,(allowance<=peak*3||peak===0)?allowance:0)||1;
  const magnitude=10**Math.floor(Math.log10(scale));
  const max=([1,2,2.5,4,5,8,10].find(x=>x*magnitude>=scale)??10)*magnitude;
  const pitch=(right-left)/rows.length,x=i=>left+(i+.5)*pitch;
  const y=n=>bottom-n/max*(bottom-top);
  const compact=n=>n!==0&&(Math.abs(n)<.0001||Math.abs(n)>=1e6)?n.toExponential(1):String(Number(n.toPrecision(4)));
  const fragment=document.createDocumentFragment();
  function paint(tag,attrs,text) {
    const el=document.createElementNS(svgNS,tag);
    for(const [k,v] of Object.entries(attrs))el.setAttribute(k,String(v));
    if(text!==undefined)el.textContent=text;
    fragment.append(el);
  }
  const index=rows.findIndex(row=>row.costUs===state.costUs);
  paint("rect",{x:x(index)-pitch/2+2,y:top-4,width:pitch-4,height:bottom-top+8,fill:"#233c42"});
  for(let i=0;i<=4;i++){
    const n=max*i/4, yy=y(n);
    paint("line",{x1:left,x2:right,y1:yy,y2:yy,stroke:"#395055"});
    paint("text",{x:left-6,y:yy+3,"text-anchor":"end"},compact(n));
  }
  if(allowance<=max)paint("line",{x1:left,x2:right,y1:y(allowance),y2:y(allowance),stroke:"#b8d6c5","stroke-dasharray":"5 3","stroke-width":1.2});
  paint("text",{x:12,y:15},pressure?"Δ (mmHg)":"Age (ms)");
  paint("text",{x:right,y:15,"text-anchor":"end",fill:"#bfd1bf"},"Limit "+(pressure?formatPressure(decision.maxDeltaUnits):millis(decision.maxAgeNs))+(pressure?" mmHg":" ms"));
  rows.forEach((row,i)=>{
    paint("text",{x:x(i),y:bottom+17,"text-anchor":"middle",fill:row.costUs===state.costUs?"#fff8dc":"#b5c9ca"},costLabel(row.costUs));
    for(const policy of policies){
      const fifo=policy==="fifo", xx=x(i)+(fifo?-5:5), value=row.policies[policy][field]/unit, yy=y(value);
      const color=fifo?"#91c8eb":"#eabc83";
      paint("line",{x1:xx,x2:xx,y1:bottom,y2:yy,stroke:color,"stroke-width":3,opacity:.6});
      if(fifo)paint("circle",{cx:xx,cy:yy,r:4,fill:color});
      else paint("path",{d:`M ${xx} ${yy-5} l 5 5 -5 5 -5 -5 Z`,fill:color});
      if(row.costUs===state.costUs && policy===state.policy)paint("circle",{cx:xx,cy:yy,r:8,fill:"none",stroke:"#f4f5db"});
    }
  });
  paint("text",{x:(left+right)/2,y:height-4,"text-anchor":"middle"},"Paint cost (ms)");
  chart.setAttribute("viewBox",`0 0 ${width} ${height}`);
  chart.replaceChildren(fragment);
}

export function createPolicyWindow(host,{onOpen,onCapture,onArchive,onSave,onExport,onChange,onInspect}={}){
  const get=key=>host.querySelector("#pw-"+key);
  const state={channel:"brain",pressureLimit:"0.3",ageLimitNs:60000000,costUs:19000,policy:"latest",metric:"pressure"};
  let checked=null,decision=null,position=null,busy=false,live=false;
  function syncControls(){
    get("capture").disabled=busy||!live;
    get("archive").disabled=get("open").disabled=busy;
    get("pair").inert=busy;
    get("save").disabled=busy||!checked;
    for(const control of get("work").querySelectorAll("button,input,select")){
      if(!get("pair").contains(control))control.disabled=busy||!checked;
    }
  }
  function readBudgets(){
    get("channel").value=state.channel;
    get("pressure-limit").value=state.pressureLimit;
    get("age-limit").value=String(state.ageLimitNs);
    get("age-limit").setCustomValidity("");get("pressure-limit").setCustomValidity("");
  }
  function select(costUs,policy){
    state.costUs=costUs;state.policy=policy;
    renderWitness();onChange?.({...state});
  }
  function matrix(){
    const head=get("matrix").tHead,body=get("matrix").tBodies[0];
    const header=document.createElement("tr");
    header.append(node("th","Cost (ms)"));
    for(const row of decision.rows)header.append(node("th",costLabel(row.costUs)));
    for(const th of header.children)th.scope="col";
    head.replaceChildren(header);body.replaceChildren();
    policies.forEach((policy,p)=>{
      const row=document.createElement("tr");
      const th=node("th",labels[policy]);th.scope="row";
      th.append(node("span",decision.policies[policy].passedCount+" / "+decision.rows.length+" pass"));row.append(th);
      decision.rows.forEach(({costUs,policies:results},i)=>{
        const result=results[policy], td=document.createElement("td"), button=node("button",result.eligible?"Pass":"Fail");
        const reason=result.eligible?"Both limits":!result.agePass&&!result.pressurePass?"Both over":result.agePass?"Pressure":"Age";
        button.type="button";button.className="pw-cell";button.append(node("small",reason));
        button.dataset.pass=String(result.eligible);button.dataset.costUs=costUs;button.dataset.policy=policy;
        button.setAttribute("aria-label",labels[policy]+", "+costLabel(costUs)+" ms, "+(result.eligible?"passes both limits":reason+" exceeds limit"));
        button.title="Peak |Δ| "+formatPressure(result.peakUnits)+" mmHg · oldest "+millis(result.ageNs)+" ms";
        button.onclick=()=>select(costUs,policy);
        button.onkeydown=event=>{
          let j=i,k=p;
          switch(event.key){
            case "ArrowLeft":j=Math.max(0,i-1);break;
            case "ArrowRight":j=Math.min(decision.rows.length-1,i+1);break;
            case "ArrowUp":k=0;break;case "ArrowDown":k=1;break;
            case "Home":j=0;break;case "End":j=decision.rows.length-1;break;
            default:return;
          }
          event.preventDefault();const other=body.rows[k].cells[j+1].firstElementChild;
          other.focus();other.click();
        };
        td.append(button);row.append(td);
      });
      body.append(row);
    });
  }
  function displayDigests(row){
    const list=get("digests");list.replaceChildren();
    const data=[["Receiver clock",decision.clockSha256],["Observed input",row.policies.fifo.observedInputSha256],
      ["Retimed input",row.policies.fifo.inputSha256],...policies.map(policy=>[labels[policy]+" · "+costLabel(row.costUs)+" ms",row.policies[policy].proofSha256])];
    for(const [label,value] of data)list.append(node("dt",label),node("dd",value));
  }
  function renderWitness(){
    const point=checked.points.find(p=>p.costUs===state.costUs);
    const row=decision.rows.find(r=>r.costUs===state.costUs), value=row.policies[state.policy];
    const pressure=state.metric==="pressure", channel=state.channel==="brain"?"Cerebral bed":"Aorta";
    position={costUs:row.costUs,policy:state.policy,metric:state.metric,beat:pressure?value.peak.beat:9,
      load:pressure?value.peak.load:75,cursorNs:pressure?value.peak.startNs:value.age.cursorNs};
    const held=point.trial.at(position.cursorNs,position.beat,position.load)[state.policy];
    for(const button of get("matrix").querySelectorAll("button")){
      button.setAttribute("aria-pressed",String(+button.dataset.costUs===state.costUs&&button.dataset.policy===state.policy));
    }
    get("plot-title").textContent=pressure?"Peak pressure change":"Maximum source age";
    get("plot-note").textContent=pressure?"Retimed vs. original display while valve states agree.":"Oldest source sample held on each retimed display.";
    get("pressure").setAttribute("aria-pressed",String(pressure));get("age").setAttribute("aria-pressed",String(!pressure));
    plot(get("chart"),decision,state);
    get("witness-meta").textContent=labels[state.policy]+" · "+costLabel(row.costUs)+" ms paint";
    get("witness-pass").dataset.pass=String(value.eligible);
    get("witness-pass").textContent=value.eligible?"BOTH PASS":!value.pressurePass&&!value.agePass?"BOTH OVER":!value.pressurePass?"PRESSURE OVER":"AGE OVER";
    get("metric-label").textContent=pressure?channel+" · peak |Δ|":"Maximum source age";
    get("value").textContent=pressure?formatPressure(value.peakUnits):millis(value.ageNs);
    get("unit").textContent=pressure?"mmHg":"ms";
    get("allowance").textContent=pressure?"Allowed "+state.pressureLimit+" mmHg · 13 beats × 2 loads":"Allowed "+millis(state.ageLimitNs)+" ms · independent of beat and load";
    get("time").textContent=millis(position.cursorNs)+" ms";get("time").dataset.cursorNs=position.cursorNs;
    get("beat").textContent="Beat "+position.beat+" · "+position.load+"%";
    get("channel-label").textContent=channel+" (mmHg)";
    const body=get("frames").tBodies[0];body.replaceChildren();
    for(const [name,frame] of [["Original",held.original],["Retimed",held]]){
      const tr=document.createElement("tr"),tag=node("td","#"+frame.slot);
      tag.append(node("small",frame.sourceMs+" ms"));
      const th=node("th",name);th.scope="row";
      tr.append(th,tag,node("td",frame.open?"Open":"Closed"),node("td",formatPressure(state.channel==="brain"?frame.brainUnits:frame.aortaUnits)));
      body.append(tr);
    }
    get("line").textContent="Retimed QNX job · stdout line "+held.lineNumber;
    get("job").textContent=held.text;
    displayDigests(row);
  }
  function render(){
    if(!checked){decision=null;position=null;host.dataset.ready="false";get("work").hidden=true;syncControls();return;}
    decision=policyWindowDecision(checked,state.channel,pressureUnits(state.pressureLimit),state.ageLimitNs);
    if(!decision.rows.some(row=>row.costUs===state.costUs))state.costUs=decision.rows[Math.floor(decision.rows.length/2)].costUs;
    readBudgets();
    const misses=decision.rows.filter(row=>!row.eligible.length);
    const coverage=get("coverage");
    coverage.hidden=decision.eligible.length>0;
    coverage.textContent=misses.length
      ? "No policy passes at "+misses.map(row=>costLabel(row.costUs)+" ms").join(", ")+"."
      : "Each sampled cost has a passing policy. Covering all "+decision.rows.length+" requires switching policies.";
    get("range").textContent=costLabel(decision.rows[0].costUs)+" – "+costLabel(decision.rows.at(-1).costUs)+" ms";
    const result=decision.eligible.length===2?"both":decision.eligible[0]??"neither";
    get("verdict").textContent=labels[result]??(result==="both"?"Both policies":"Neither policy");get("verdict").dataset.result=result;
    get("work").hidden=false;matrix();renderWitness();syncControls();host.dataset.ready="true";
  }
  for(const metric of ["age","pressure"])get(metric).onclick=()=>{state.metric=metric;renderWitness();onChange?.({...state});};
  for(const view of ["valve","section","lineage"])get(view).onclick=()=>{if(position)onInspect?.({...position,view});};
  for(const key of ["pressure-limit","age-limit"])get(key).oninput=()=>get(key).setCustomValidity("");
  get("limits").onsubmit=ev=>{
    ev.preventDefault();if(!checked||busy)return;
    const pressure=get("pressure-limit"),age=get("age-limit");let units;
    try{units=pressureUnits(pressure.value);}catch(error){pressure.setCustomValidity(error.message);pressure.reportValidity();return;}
    if(!exactInteger(age.value)){age.setCustomValidity("Enter a whole number of nanoseconds within the supported range.");age.reportValidity();return;}
    state.pressureLimit=formatPressure(units);state.ageLimitNs=Number(age.value);state.channel=get("channel").value;
    render();onChange?.({...state});
  };
  get("open").onclick=()=>get("file").click();get("file").onchange=()=>{const [file]=get("file").files;get("file").value="";if(file)onOpen?.(file);};
  get("archive").onclick=()=>onArchive?.();get("capture").onclick=()=>onCapture?.();
  get("save").onclick=()=>onSave?.();get("export").onclick=()=>{if(decision)onExport?.(decision);};
  new ResizeObserver(()=>{if(decision)plot(get("chart"),decision,state);}).observe(get("chart"));
  return {
    update(next){checked=next;render();},
    restore(params){
      for(const [key,values] of [["channel",["brain","aorta"]],["policy",policies],["metric",["age","pressure"]]])if(values.includes(params.get(key)))state[key]=params.get(key);
      for(const key of ["ageLimitNs","costUs"])if(exactInteger(params.get(key)))state[key]=Number(params.get(key));
      if(params.has("pressureLimit")){try{state.pressureLimit=formatPressure(pressureUnits(params.get("pressureLimit")));}catch{}}
      if(checked)render();
    },
    link(params){for(const [key,value] of Object.entries(state))params.set(key,String(value));},
    setStatus(message,{busy:waiting=false,live:connected=false,error=false}={}){
      busy=waiting;live=connected;get("status").textContent=message;get("status").dataset.error=String(error);syncControls();
    },
    get state(){return {...state};},get decision(){return decision;},get position(){return position && {...position};}
  };
}

