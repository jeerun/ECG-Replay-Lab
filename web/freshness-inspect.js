// Pressure samples are signed integers in tenths of a mmHg on the test wire.
const pressure = value => (value / 10).toFixed(1);
const number = value => Number(value).toFixed(3);

export function firstDeliveries(rows) {
  const first = new Map();
  for (const row of rows) {
    if (row.received_seq != null && !first.has(row.received_seq)) first.set(row.received_seq, row);
  }
  return first;
}

export function inspectPacket(row, first) {
  const origin = first.get(row.received_seq);
  const historical = Boolean(origin && origin.slot < row.slot);
  const received = row.received;
  const equals = (a, b) => Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((v, i) => v === b[i]);
  const sameBytes = historical && equals(origin.received, received);
  const difference = received ? Math.max(...row.source.map((v, i) => Math.abs(v - received[i]))) / 10 : null;
  const elapsed = historical ? row.t_ms - origin.t_ms : null;
  return {origin, historical, sameBytes, difference, elapsed};
}

// Find the within-phase control series from actual observations and their native verdicts.
export function matchedControls(rows, selected) {
  if (!selected.received || !["baseline","replay"].includes(selected.stage)) return [];
  const matches = rows.filter(r => r.source_phase_ms === selected.source_phase_ms &&
    r.received?.length === selected.received.length && r.received.every((v,i)=>v===selected.received[i]));
  const fresh = matches.filter(r=>r.stage==="baseline" && r.state==="LIVE" && r.received_seq===r.accepted_seq);
  const replay = matches.find(r=>r.stage==="replay" && r.state==="STALE DATA");
  if (fresh.length!==2 || !replay || fresh[0].received_seq>=fresh[1].received_seq ||
      replay.received_seq!==fresh[1].received_seq) return [];
  return [...fresh,replay];
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function matrix(row, match, sampleMs) {
  const table = element("table", undefined, "packet-matrix");
  const head = table.createTHead().insertRow();
  function heading(tr, name, scope) {
    const th = element("th", name); th.scope = scope; tr.append(th);
  }
  heading(head, "Sample offset", "col");
  row.source.forEach((_, i) => heading(head, i * sampleMs + " ms", "col"));
  const body = table.createTBody();
  function series(label, values, compareWith) {
    const tr = body.insertRow();
    heading(tr, label, "row");
    row.source.forEach((_, i) => {
      const cell = tr.insertCell();
      cell.textContent = values ? pressure(values[i]) : "—";
      if (values && compareWith && values[i] !== compareWith[i]) cell.className = "different";
    });
  }
  series("Bench source", row.source);
  series("Received", row.received, row.source);
  if (match.historical) series("First delivery", match.origin.received);
  return table;
}

function headline(row, m) {
  if (row.received_seq == null) return "No packet delivered";
  if (!m.historical) return "First delivery of sequence " + row.received_seq;
  return m.sameBytes ? "Repeated sequence · identical payload" : "Repeated sequence · changed payload";
}

function plot(c, row, match) {
  const width = 1040, height = 258, left = 53, right = width - 27, top = 32, bottom = height-38;
  const cv = element("canvas"); cv.width=width*2; cv.height=height*2;
  const g = cv.getContext("2d"); g.scale(2,2); g.fillStyle="#f6f9f6";g.fillRect(0,0,width,height);
  const extent = c.rows.at(-1).source_ms + c.slot_ms;
  const x = ms => left + (right-left) * ms / extent;
  const max = Math.ceil(Math.max(...c.rows.map(r => Math.max(...r.source,...(r.received || []))))/250)*25;
  const y = v => bottom - (bottom-top)*(v/10)/max;
  g.font="14px Arial";g.textAlign="right";g.fillStyle="#466265";g.fillText("mmHg", left-5,17);
  for(let val=0; val<=max; val+=25){
    g.strokeStyle="#d4ded8";g.beginPath();g.moveTo(left,y(val*10));g.lineTo(right,y(val*10));g.stroke();
    g.fillText(val,left-7,y(val*10)+4);
  }
  const ticks=Math.floor(extent/1000);
  g.textAlign="center";
  for(let t=0;t<=ticks;t++)g.fillText(t+" s",x(t*1000),bottom+20);
  function line(field,stroke,dash){
    g.strokeStyle=stroke;g.lineWidth=2;g.setLineDash(dash);g.beginPath();let open=false;
    for(const r of c.rows){
      if(!r[field]){open=false;continue;}
      r[field].forEach((v,i)=>{const px=x(r.source_ms+i*c.sample_ms),py=y(v);if(open)g.lineTo(px,py);else g.moveTo(px,py);open=true;});
    }
    g.stroke();g.setLineDash([]);
  }
  line("source","#69777b",[6,4]);line("received","#087974",[]);
  function marker(r,label,color,align){
    const px=x(r.source_ms);g.fillStyle=color;g.strokeStyle=color;g.lineWidth=1.25;
    g.beginPath();g.moveTo(px,top);g.lineTo(px,bottom);g.stroke();
    g.textAlign=align;g.fillText(label,Math.min(right-4,Math.max(left+4,px)),top-9);
  }
  if(match.historical)marker(match.origin,"First #"+match.origin.received_seq,"#52656c","right");
  marker(row,"Selected #"+row.source_seq,"#9c4b2f",row.source_ms>extent*.8?"right":"left");
  return cv.toDataURL("image/png");
}

function saveSheet(c, row, m, origin) {
  const doc=document.implementation.createHTMLDocument("Pressure replay · case sheet");
  doc.documentElement.lang="en";
  const meta=element("meta");meta.setAttribute("charset","utf-8");doc.head.prepend(meta);
  doc.head.append(element("style",`*{box-sizing:border-box}body{font:15px/1.45 system-ui,sans-serif;color:#193637;max-width:960px;margin:25px auto;padding:0 20px}h1{font:36px Georgia,serif;margin:6px 0}h2{font-size:16px;margin:16px 0 4px}p{margin:4px 0}header{border-bottom:3px solid #16736c;padding-bottom:8px}small,figcaption{color:#4a6164}figure{margin:10px 0}img{width:100%;height:auto}figcaption{font-size:12px}table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}th,td{padding:3px 5px;text-align:right;border-bottom:1px solid #cad6d2}th:first-child{text-align:left}.different{color:#933d24}.scroll{overflow:auto}.digest{font:11px/1.4 monospace;overflow-wrap:anywhere}footer{margin-top:15px;border-top:1px solid #b7cac2;padding-top:6px;font-size:12px}a{color:#07685f}@media print{@page{size:A4;margin:13mm}body{padding:0;margin:0;font-size:10pt;max-width:none}h1{font-size:24pt}h2{font-size:12pt}th,td{padding:2px 3px}a[download]{display:none}figure,table{break-inside:avoid}}`));
  const header=element("header");header.append(element("small","ECG REPLAY LAB  /  PRESSURE TELEMETRY"),element("h1","Pressure replay case sheet"),
    element("p",(origin==="rounds"?"Verified Bench rounds capture":origin==="file"?"Verified saved QNX capture":c.mode==="live"?"Live QNX capture":"Recorded QNX capture")+" · monitor PID "+c.receipt.monitor_pid+" · "+row.state));
  doc.body.append(header,element("h2",headline(row,m)));
  const status="Bench sequence "+row.source_seq+" · received "+(row.received_seq??"none")+" · receiver high-water "+row.accepted_seq;
  doc.body.append(element("p",status),element("p","Bench time "+row.source_ms+" ms · QNX observation "+number(row.t_ms)+" ms after reset."));
  if(m.historical)doc.body.append(element("p","First received at QNX +"+number(m.origin.t_ms)+" ms. The two observations are "+number(m.elapsed)+" ms apart."));
  const figure=element("figure");const img=element("img");img.alt="LV pressure by scheduled source time; incoming trace has a gap during silence.";img.src=plot(c,row,m);
  figure.append(img,element("figcaption","LV pressure by bench time. Green shows received pressure. Dashed gray shows the generated source, including intervals hidden from the monitor."));doc.body.append(figure);
  const wrap=element("div",undefined,"scroll");wrap.append(matrix(row,m,c.sample_ms));doc.body.append(element("h2","Packet samples (mmHg)"),wrap);
  if(m.difference!=null)doc.body.append(element("p","Largest difference from the current bench source in this packet: "+m.difference.toFixed(1)+" mmHg."));
  const controls=matchedControls(c.rows,row);
  if(controls.length)doc.body.append(element("h2","Identical-payload control"),element("p",
    "All "+row.received.length+" received values match at this phase. "+controls.map(r=>
      "#"+r.received_seq+" at "+number(r.t_ms)+" ms ("+r.state+")").join(" → ")+". Times are receiver observations."));
  const timeline=element("table");const titles=timeline.createTHead().insertRow();
  for(const s of ["Receiver decision","QNX time (ms after reset)","Trigger sequence"]){const th=element("th",s);th.scope="col";titles.append(th);}
  const tbody=timeline.createTBody();
  for(const event of c.events){const r=tbody.insertRow();for(const v of [event.state,number(event.t_ms),event.trigger_seq??"Timer pulse"])r.insertCell().textContent=v;}
  doc.body.append(element("h2","QNX decisions"),timeline,element("h2","Acquisition record"),
    element("p",c.receipt.packet_count+" native packet deliveries · "+c.receipt.timer_count+" timer pulses · "+c.timeout_ms+" ms silence threshold."),
    element("p","Monitor SHA-256 "+c.receipt.monitor_sha256,"digest"),element("p","Transcript SHA-256 "+c.receipt.transcript_sha256,"digest"));
  const link=element("a","Download the underlying QNX capture (JSON)");
  link.download="pressure-replay-"+c.receipt.monitor_pid+".json";link.href="data:application/json;charset=utf-8,"+encodeURIComponent(JSON.stringify(c));doc.body.append(link);
  doc.body.append(element("footer","Software test bench using two recorded QNX left-heart model outputs. Sequence order is preserved across delivery. Bench time follows the fixture schedule. Receiver decisions and observation times use the guest monotonic clock."));
  const blob=new Blob(["<!doctype html>\n"+doc.documentElement.outerHTML],{type:"text/html;charset=utf-8"});
  const url=URL.createObjectURL(blob);const a=element("a");a.download="pressure-replay-slot-"+row.slot+".html";a.href=url;a.click();
  setTimeout(()=>URL.revokeObjectURL(url),30000);
}

export function createPacketInspector(host) {
  host.classList.add("packet-inspector");
  host.innerHTML='<header><div><h2>Packet lineage</h2><p class="packet-result"></p></div><button type="button" class="packet-export" disabled>Export case sheet</button></header><div class="packet-details"><div class="packet-origin"></div><div class="packet-table-wrap"></div><div class="packet-controls" hidden></div><div class="packet-foot"></div></div>';
  const find=sel=>host.querySelector(sel);
  const title=find(".packet-result"),origin=find(".packet-origin"),wrap=find(".packet-table-wrap"),foot=find(".packet-foot"),save=find(".packet-export");
  const controls=find(".packet-controls");
  let capture=null,displayOrigin=null,first=new Map(),current=null,returnSlot=null;
  const jump=slot=>host.dispatchEvent(new CustomEvent("freshness:seek",{bubbles:true,detail:{slot}}));
  save.addEventListener("click",()=>{if(current)saveSheet(capture,current,inspectPacket(current,first),displayOrigin);});
  function seek(index) {
    const row=capture?.rows[index];if(!row || row===current)return;
    current=row;save.disabled=false;const m=inspectPacket(row,first);
    if(returnSlot!=null && index!==first.get(capture.rows[returnSlot].received_seq)?.slot)returnSlot=null;
    title.textContent=headline(row,m);
    const facts=[
      ["Bench sequence","#"+row.source_seq],["Received",row.received_seq==null?"No delivery":"#"+row.received_seq],
      ["QNX high-water","#"+row.accepted_seq],["Max source difference",m.difference==null?"—":m.difference.toFixed(1)+" mmHg"]
    ];
    origin.replaceChildren(...facts.map(([k,v])=>{const n=element("div");n.append(element("span",k),element("b",v));return n;}));
    wrap.replaceChildren(matrix(row,m,capture.sample_ms));
    const matched=matchedControls(capture.rows,row);
    controls.hidden=!matched.length;
    controls.replaceChildren();
    if(matched.length){
      const caption=element("strong","Same 10 values across three deliveries");
      const list=element("div",undefined,"lineage-stops");
      matched.forEach((r,i)=>{
        const btn=element("button");btn.type="button";btn.dataset.lineageSlot=r.slot;
        btn.setAttribute("aria-pressed",String(r.slot===index));
        btn.append(element("small",["First beat","Next beat","Replay"][i]),element("b","#"+r.received_seq+" · "+r.state));
        btn.addEventListener("click",()=>{jump(r.slot);host.querySelector('[data-lineage-slot="'+r.slot+'"]')?.focus({preventScroll:true});});
        list.append(btn);
      });
      controls.append(caption,list);
    }
    foot.replaceChildren(element("span","LV pressure · mmHg · "+capture.sample_ms+" ms between samples"));
    if(m.historical || returnSlot!=null){
      const button=element("button",m.historical?"Go to first delivery":"Back to repeated delivery");button.type="button";
      button.addEventListener("click",()=>{if(m.historical){returnSlot=index;jump(m.origin.slot);}else{const slot=returnSlot;returnSlot=null;jump(slot);}});
      foot.append(button);
    }
  }
  return {setCase(c,sourceOrigin=c?.mode){capture=c;displayOrigin=sourceOrigin;first=firstDeliveries(c?.rows??[]);current=null;returnSlot=null;save.disabled=true;
    title.textContent="";origin.replaceChildren();wrap.replaceChildren();controls.hidden=true;controls.replaceChildren();foot.replaceChildren();},seek};
}
