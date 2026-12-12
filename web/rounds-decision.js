import {deriveDecisionTrace} from "./freshness-clock.js";

const byId = key => document.getElementById("rounds-decision-"+key);
const ms = value => value.toFixed(3)+" ms";
const acquisition = value => value == null ? "—" : "#"+value;

function addCell(row, tag, text, scope) {
  const cell = document.createElement(tag);
  cell.textContent=text;
  if(scope)cell.scope=scope;
  row.append(cell);
}

function drawSamples(row, original, sampleMs, compact) {
  const table=document.createElement("table");
  table.createCaption().textContent="Pressure samples (mmHg)";
  const labels=["Wire · #"+row.received_seq,"Source · #"+row.source_seq];
  const samples=[row.received,row.source];
  if(original){labels.unshift("First · #"+original.received_seq);samples.unshift(original.received);}
  const offsets=row.received.map((_,i)=>i*sampleMs+" ms");
  const headings=table.createTHead().insertRow();
  const body=table.createTBody();
  addCell(headings,"th","Offset","col");
  const columns=compact ? labels : offsets;
  const series=compact ? offsets : labels;
  for(const label of columns)addCell(headings,"th",label,"col");
  series.forEach((label,i)=>{
    const cells=body.insertRow();
    addCell(cells,"th",label,"row");
    columns.forEach((_,j)=>{
      const value=compact ? samples[j][i] : samples[i][j];
      addCell(cells,"td",(value/10).toFixed(1));
    });
  });
  byId("samples").replaceChildren(table);
}

function drawCounts(trace) {
  const {before,after}=trace;
  byId("before").textContent=trace.previousSlot===null ? "At reset" : "Slot "+trace.previousSlot;
  byId("after").textContent="Slot "+trace.slot;
  const rows=[
    ["Packets",before.packets,after.packets],
    ["Timer pulses",before.pulses,after.pulses],
    ["Last accepted",acquisition(before.highWater),acquisition(after.highWater)],
    ["State",before.state,after.state]
  ];
  const body=byId("counters");
  body.replaceChildren();
  for(const [label,previous,current] of rows){
    const row=body.insertRow();
    addCell(row,"th",label,"row");
    addCell(row,"td",previous);
    addCell(row,"td",current);
    if(previous!==current)row.lastElementChild.className="decision-changed";
  }
}

function drawDeadline(trace) {
  const elapsed=trace.arrivalAgeMs, threshold=trace.deadlineMs;
  const loss=trace.event?.state==="SIGNAL LOST" ? trace.event.sinceArrivalMs : null;
  const max=Math.ceil(Math.max(threshold*1.2,elapsed,loss??0)/100)*100;
  const ruler=byId("silence");
  const percent=value=>(value/max*100)+"%";
  ruler.style.setProperty("--age",percent(elapsed));
  ruler.style.setProperty("--deadline",percent(threshold));
  ruler.style.setProperty("--transition",percent(loss??0));
  ruler.querySelector(".decision-transition").hidden=loss===null;
  byId("scale").textContent=max+" ms";
  const legend=byId("clocks");
  legend.replaceChildren();
  const values=[["deadline","Loss deadline",threshold+" ms"],["observed","Guest query",ms(elapsed)]];
  if(loss!==null)values.push(["transition","Loss decision",ms(loss)]);
  for(const [kind,label,val] of values){
    const pair=document.createElement("div");
    const name=document.createElement("dt"),value=document.createElement("dd");
    name.className="decision-key-"+kind;
    name.textContent=label;
    value.textContent=val;
    pair.append(name,value);legend.append(pair);
  }
}

export function createDecisionView(onSeek) {
  let jumpSlot, packet, compact;
  const samplesPanel=byId("samples");
  new ResizeObserver(()=>{
    const narrow=samplesPanel.clientWidth<500;
    if(!packet || samplesPanel.clientWidth===0 || narrow===compact)return;
    compact=narrow;
    drawSamples(packet.row,packet.first,packet.sampleMs,compact);
  }).observe(samplesPanel);
  byId("origin").addEventListener("click",()=>{if(Number.isInteger(jumpSlot))onSeek(jumpSlot);});
  function render(capture,slot) {
    const trace=deriveDecisionTrace(capture,slot),row=capture.rows[slot];
    const isPacket=trace.kind==="packet";
    byId("observation").textContent="Source slot "+slot+" · monitor PID "+capture.receipt.monitor_pid;
    byId("request").textContent=trace.request;
    byId("reply").textContent=trace.reply;
    byId("packet").hidden=!isPacket;
    byId("silence").hidden=isPacket;
    drawCounts(trace);

    let title,reason;
    if(isPacket){
      const first=trace.original && trace.original.slot<slot ? capture.rows[trace.original.slot] : null;
      compact=samplesPanel.clientWidth<500;
      packet={row,first,sampleMs:capture.sample_ms};
      drawSamples(row,first,capture.sample_ms,compact);
      if(first){
        title="Acquisition #"+row.received_seq+" delivered again";
        reason=trace.original.matchingSamples+" of "+trace.original.sampleCount+" samples match its first delivery in slot "+first.slot+
          ". The receiver held its last accepted ID at "+acquisition(trace.after.highWater)+".";
        jumpSlot=first.slot;
        byId("origin").textContent="Go to first delivery · slot "+jumpSlot;
      }else{
        const repeat=capture.rows.find(r=>r.slot>slot && r.received_seq===row.received_seq);
        jumpSlot=repeat?.slot;
        byId("origin").textContent="Go to replay · slot "+jumpSlot;
        title=trace.event?.state==="LIVE" && trace.before.state==="SIGNAL LOST" ? "Fresh acquisition restored LIVE" :
          "Acquisition #"+row.received_seq+" accepted";
        reason="The native receiver advanced its accepted ID to "+acquisition(trace.after.highWater)+
          " on this delivery. The packet contains "+row.received.length+" pressure samples.";
      }
      byId("origin").hidden=jumpSlot==null;
    }else{
      packet=null;
      const loss=trace.event?.state==="SIGNAL LOST";
      title=loss ? "Timer pulse declared signal loss" : trace.after.state==="SIGNAL LOST" ? "Receiver remains in signal loss" : "Waiting for the silence deadline";
      reason=loss ? "The monitor changed state "+ms(trace.event.marginMs)+" after its "+trace.deadlineMs+" ms deadline. The query retrieved the decision." :
        "The query saw the last delivery "+ms(trace.arrivalAgeMs)+" earlier. The last accepted ID advanced "+ms(trace.advanceAgeMs)+" earlier.";
      drawDeadline(trace);
    }
    byId("title").textContent=title;
    byId("reason").textContent=reason;
  }
  return {render};
}
