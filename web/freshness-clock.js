import {firstDeliveries} from "./freshness-inspect.js";

function requireValue(condition,message){
  if(!condition)throw new Error(message);
}

function nanoseconds(value){
  if(typeof value==="string" && /^\d+$/.test(value))return BigInt(value);
  requireValue(Number.isSafeInteger(value) && value>=0,"Invalid guest timestamp.");
  return BigInt(value);
}

function nativeReply(raw){
  requireValue(typeof raw==="string","Missing native reply.");
  // Preserve long bare integer tokens before JSON.parse can round the guest clock.
  // Quoted JSON strings (including escaped quotes) pass through unchanged.
  const tokens=/"(?:\\.|[^"\\])*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
  return JSON.parse(raw.replace(tokens,token=>/^\d{16,}$/.test(token)?'"'+token+'"':token));
}

function counts(reply){
  const packets=reply.diagnostics?.packet_count,pulses=reply.diagnostics?.timer_count;
  requireValue(Number.isSafeInteger(packets)&&Number.isSafeInteger(pulses)&&packets>=0&&pulses>=0,
    "Invalid native counters.");
  return {packets,pulses};
}

// The caller supplies an already verified capture. Subtract guest timestamps as
// integers before converting a short interval to milliseconds for display.
export function deriveDecisionTrace(capture, slot) {
  const rows = capture?.rows;
  const transcript = capture?.transcript;
  requireValue(Array.isArray(rows) && transcript?.exchanges?.length === rows.length &&
    Number.isInteger(slot) && slot >= 0 && slot < rows.length, "Choose a captured receiver slot.");
  const row = rows[slot];
  const exchange = transcript.exchanges[slot];
  const previous = nativeReply(slot ? transcript.exchanges[slot - 1].reply : transcript.reset_reply);
  const current = nativeReply(exchange.reply);
  const previousTime = nanoseconds(previous.now_ns);
  const observed = nanoseconds(current.now_ns);
  const arrival = nanoseconds(current.last_arrival_ns);
  const advance = nanoseconds(current.last_advance_ns);
  const snapshot = reply => ({
    ...counts(reply), highWater:reply.high_water, state:reply.state,
    atNs:nanoseconds(reply.now_ns).toString()
  });
  const before = snapshot(previous);
  const after = snapshot(current);
  const packet = row.received_seq !== null;
  const expectedRequest = packet ? ["P", row.received_seq, ...row.received].join(" ") : "Q";
  requireValue(exchange.request === expectedRequest && row.slot === slot &&
    row.state === after.state && row.accepted_seq === after.highWater, "Slot disagrees with the native exchange.");
  requireValue(observed > previousTime && advance <= arrival && arrival <= observed &&
    after.packets === before.packets + Number(packet) && after.pulses >= before.pulses,
    "Invalid guest counters or observation clocks.");
  const deadlineMs = capture.timeout_ms;
  requireValue(Number.isSafeInteger(deadlineMs) && deadlineMs > 0, "Invalid silence deadline.");
  let event = null;
  const changed = before.state !== after.state;
  requireValue(Array.isArray(current.events) && current.events.length === Number(changed),
    "Native event does not agree with the transition.");
  if (changed) {
    const native = current.events[0];
    const at = nanoseconds(native.at_ns);
    const age = at - arrival;
    requireValue(native.state === after.state && previousTime < at && at <= observed && age >= 0n,
      "Decision lies outside the selected exchange.");
    const loss = native.state === "SIGNAL LOST";
    const deadline = BigInt(deadlineMs) * 1000000n;
    if (loss) {
      requireValue(!packet && age >= deadline && at <= nanoseconds(current.diagnostics.last_tick_ns),
        "Loss decision is unsupported by the deadline or timer.");
    }
    event = {state:native.state, atNs:at.toString(), sinceArrivalMs:Number(age) / 1e6,
      marginMs:loss ? Number(age - deadline) / 1e6 : null};
  }
  let original = null;
  if (packet && before.highWater !== null && row.received_seq <= before.highWater) {
    const first = firstDeliveries(rows).get(row.received_seq);
    requireValue(first && first.slot < slot, "Missing original acquisition.");
    const sampleCount = row.received.length;
    const matchingSamples = row.received.filter((sample, i) => sample === first.received[i]).length;
    original = {slot:first.slot, seq:first.received_seq, sampleCount, matchingSamples,
      sameSamples:first.received.length === sampleCount && matchingSamples === sampleCount};
  }
  return {slot, kind:packet ? "packet" : "query", previousSlot:slot ? slot - 1 : null,
    before, after, arrivalAgeMs:Number(observed - arrival) / 1e6, advanceAgeMs:Number(observed - advance) / 1e6,
    deadlineMs, event, original, request:exchange.request, reply:exchange.reply};
}

export function deriveClockEvidence(capture){
  const rows=capture?.rows,exchanges=capture?.transcript?.exchanges;
  requireValue(Array.isArray(rows)&&Array.isArray(exchanges)&&rows.length===exchanges.length,"Incomplete receiver transcript.");
  const first=rows.findIndex(row=>row.stage==="silence");
  requireValue(first>0 && rows[first-1].received_seq!=null,"Missing last delivery before silence.");
  const baseSlot=first-1;
  let lastSlot=first;
  while(lastSlot+1<rows.length && rows[lastSlot+1].stage==="silence")lastSlot++;
  const deadlineMs=capture.timeout_ms;
  requireValue(Number.isSafeInteger(deadlineMs)&&deadlineMs>0,"Invalid silence deadline.");
  const points=[];
  let arrival,base,previousTime,lossAt=null,lossSlot=null;
  for(let i=baseSlot;i<=lastSlot;i++){
    const exchange=exchanges[i], row=rows[i], reply=nativeReply(exchange.reply);
    const {packets,pulses}=counts(reply);
    const observed=nanoseconds(reply.now_ns),lastArrival=nanoseconds(reply.last_arrival_ns);
    requireValue(row.slot===i && reply.state===row.state && Array.isArray(reply.events),
      "Native observations disagree with the reviewed slots.");
    if(i===baseSlot){
      requireValue(exchange.request.startsWith("P "+row.received_seq+" ") && observed>=lastArrival,
        "Last arrival does not match the delivery cut.");
      arrival=lastArrival;base={packets,pulses};
    }else{
      requireValue(exchange.request==="Q" && row.received_seq===null && lastArrival===arrival,
        "An arrival changed during the silent interval.");
      requireValue(observed>previousTime && pulses>=points.at(-1).pulses && packets===base.packets,
        "Native counters changed inconsistently during silence.");
      for(const event of reply.events){
        if(event.state!=="SIGNAL LOST")continue;
        const at=nanoseconds(event.at_ns);
        requireValue(lossAt===null && at<=observed && at>=previousTime && at-arrival>=BigInt(deadlineMs)*1000000n,
          "Loss timestamp falls outside its observed interval or before the deadline.");
        lossAt=at;lossSlot=i;
      }
    }
    points.push({slot:i,elapsedMs:Number(observed-arrival)/1e6,packets,pulses,state:reply.state});
    previousTime=observed;
  }
  requireValue(lossAt!==null && points.at(-1).state==="SIGNAL LOST","No native loss decision during silence.");
  const final=points.at(-1),lossNs=lossAt-arrival;
  return {baseSlot,lossSlot,lastSlot,deadlineMs,lossMs:Number(lossNs)/1e6,
    marginMs:Number(lossNs-BigInt(deadlineMs)*1000000n)/1e6,
    packetStart:base.packets,packetEnd:final.packets,pulseStart:base.pulses,pulseEnd:final.pulses,points};
}

const byId=id=>document.getElementById(id);
const displayMs=ms=>ms.toFixed(3)+" ms";
const colors={ink:"#223c40",axis:"#aec1bc",grid:"#d2ddda",pulse:"#196860",packet:"#8d5a22",loss:"#924936"};

export function createClockDetail(details,jump){
  const chart=byId("fr-clock-chart"),summary=byId("fr-clock-summary"),pick=byId("fr-clock-picked"),body=byId("fr-clock-body");
  const jumps=[...details.querySelectorAll("[data-clock-jump]")];
  let model=null,slot=null,point=null,coords=null;
  function draw(){
    if(!details.open||!model||!chart.clientWidth)return;
    const w=chart.clientWidth,h=chart.clientHeight,dpr=Math.min(2,devicePixelRatio||1);
    chart.width=Math.round(w*dpr);chart.height=Math.round(h*dpr);
    const ctx=chart.getContext("2d");ctx.scale(chart.width/w,chart.height/h);
    const left=37,right=w-16,top=16,bottom=h-29,end=model.points.at(-1).elapsedMs;
    const highest=Math.max(1,model.pulseEnd-model.pulseStart),tick=Math.max(1,Math.ceil(highest/4/5)*5);
    const ceiling=Math.ceil(highest/tick)*tick;
    const x=t=>left+t/end*(right-left),y=count=>bottom-count/ceiling*(bottom-top);
    coords={left,right,end};
    ctx.font="10px Consolas,monospace";ctx.textBaseline="middle";ctx.textAlign="right";ctx.lineWidth=.8;
    for(let v=0;v<=ceiling;v+=tick){
      ctx.strokeStyle=colors.grid;ctx.beginPath();ctx.moveTo(left,y(v));ctx.lineTo(right,y(v));ctx.stroke();
      ctx.fillStyle=colors.ink;ctx.fillText(v,left-7,y(v));
    }
    ctx.textAlign="center";ctx.textBaseline="top";
    const spacing=w<450?200:100;
    for(let t=0;t<end;t+=spacing){
      ctx.fillStyle=colors.ink;ctx.fillText(String(t),x(t),bottom+8);
    }
    ctx.setLineDash([4,3]);ctx.strokeStyle="#627b78";ctx.beginPath();ctx.moveTo(x(model.deadlineMs),top);ctx.lineTo(x(model.deadlineMs),bottom+3);ctx.stroke();ctx.setLineDash([]);
    const lossX=x(model.lossMs);
    ctx.fillStyle=colors.loss;ctx.beginPath();ctx.moveTo(lossX,top+6);ctx.lineTo(lossX-4,top-1);ctx.lineTo(lossX+4,top-1);ctx.fill();
    if(point){
      ctx.strokeStyle="#7e9e99";ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(x(point.elapsedMs),top+8);ctx.lineTo(x(point.elapsedMs),bottom);ctx.stroke();
    }
    model.points.forEach(pt=>{
      const xx=x(pt.elapsedMs),yp=y(pt.pulses-model.pulseStart),yd=y(pt.packets-model.packetStart);
      ctx.fillStyle=colors.pulse;ctx.beginPath();ctx.arc(xx,yp,2.5,0,2*Math.PI);ctx.fill();
      ctx.fillStyle=colors.packet;ctx.fillRect(xx-2.4,yd-2.4,4.8,4.8);
      if(pt===point){
        ctx.lineWidth=1.4;ctx.strokeStyle=colors.pulse;ctx.beginPath();ctx.arc(xx,yp,5,0,2*Math.PI);ctx.stroke();
        ctx.strokeStyle=colors.packet;ctx.strokeRect(xx-4.5,yd-4.5,9,9);
      }
    });
  }
  function seek(next){
    slot=next;if(!model)return;
    point=model.points.find(pt=>pt.slot===slot)??null;
    const nearest=Math.max(model.baseSlot,Math.min(model.lastSlot,slot??model.baseSlot));
    chart.setAttribute("aria-valuenow",String(nearest));
    const where={delivery:model.baseSlot,loss:model.lossSlot,last:model.lastSlot};
    jumps.forEach(b=>b.setAttribute("aria-pressed",String(where[b.dataset.clockJump]===slot)));
    if(point){
      const type=slot===model.baseSlot?"Last delivery":"Diagnostic poll";
      pick.textContent=type+" · "+displayMs(point.elapsedMs)+" since arrival · "+point.pulses+" pulses · "+point.packets+" packets · "+point.state;
    }else{
      pick.textContent="The review cursor is outside the silent interval. Select an observation to inspect its counters.";
    }
    chart.setAttribute("aria-valuetext",pick.textContent);
    draw();
  }
  const onClick=event=>{
    if(!model||!coords)return;
    const proportion=(event.clientX-chart.getBoundingClientRect().left-coords.left)/(coords.right-coords.left);
    const elapsed=Math.max(0,Math.min(1,proportion))*coords.end;
    jump(model.points.reduce((best,pt)=>Math.abs(pt.elapsedMs-elapsed)<Math.abs(best.elapsedMs-elapsed)?pt:best).slot);
  };
  chart.addEventListener("click",onClick);
  chart.addEventListener("keydown",e=>{
    if(!model)return;
    const nearest=Number.isInteger(slot)?Math.min(model.lastSlot,Math.max(model.baseSlot,slot)):model.baseSlot;
    const next={Home:model.baseSlot,End:model.lastSlot,ArrowLeft:nearest-1,ArrowRight:nearest+1}[e.key];
    if(next!==undefined){e.preventDefault();jump(Math.max(model.baseSlot,Math.min(model.lastSlot,next)));}
  });
  jumps.forEach(b=>b.addEventListener("click",()=>{if(model)jump({delivery:model.baseSlot,loss:model.lossSlot,last:model.lastSlot}[b.dataset.clockJump]);}));
  details.addEventListener("toggle",draw);new ResizeObserver(draw).observe(chart);
  return {setCase(c){
    model=null;point=null;coords=null;
    try{model=deriveClockEvidence(c);}catch{
      summary.textContent="Detailed timing unavailable for this capture.";body.hidden=true;return;
    }
    body.hidden=false;
    chart.setAttribute("aria-valuemin",String(model.baseSlot));chart.setAttribute("aria-valuemax",String(model.lastSlot));
    const {packetStart,packetEnd,pulseStart,pulseEnd}=model;
    summary.textContent=(packetEnd-packetStart)+" new data packets · +"+(pulseEnd-pulseStart)+" native timer pulses";
    byId("fr-clock-packets").textContent=packetStart+" → "+packetEnd;
    byId("fr-clock-pulses").textContent=pulseStart+" → "+pulseEnd;
    byId("fr-clock-deadline").textContent=model.deadlineMs+" ms";
    byId("fr-clock-loss").textContent=displayMs(model.lossMs);
    byId("fr-clock-margin").textContent="+"+displayMs(model.marginMs);
    seek(slot);
  },seek};
}
