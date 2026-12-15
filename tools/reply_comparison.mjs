import {createHash} from "node:crypto";
import {verifiedReplies,checkReplies,replyPoint} from "../web/reply-limit.js";

// An arrival is late in a capture if at least one of its two replies is late.
// Match by arrival, since sequence IDs can repeat or wrap.
export function compareCaptures(validation,before,after,limit){
  const a=verifiedReplies(validation,before),b=verifiedReplies(validation,after);
  const traces=[...before,...after],records=traces.map(t=>t.record);
  if(a.ipc.program_sha256!==b.ipc.program_sha256)throw Error("Compare captures of the same QNX executable.");
  if(new Set(records.map(r=>r.log_sha256)).size!==4)throw Error("Supply four distinct QNX recordings. A log was reused.");
  const first=checkReplies(a,limit).summary,second=checkReplies(b,limit).summary;
  const arrivals={before_only:0,both:0,after_only:0,neither:0,wrong:0};
  const rows=[];
  let firstIssue=null;
  for(let i=0;i<first.packets_per_run;i++){
    const points=traces.map(t=>replyPoint(t,i,limit));
    const [p,q,r,s]=points;
    const bucket=lateGroup(p.over_ns>0||q.over_ns>0,r.over_ns>0||s.over_ns>0);
    arrivals[bucket]++;
    if(!p.display_pass)arrivals.wrong++;
    if(!firstIssue&&(!p.display_pass||bucket!=="neither"))
      firstIssue={arrival:p.arrival,csv_line:p.csv_line,sequence:p.sequence,display_pass:p.display_pass,late_group:bucket};
    // Only packet identity, display and three relative intervals per reply
    // are needed for the portable view. Keep absolute timestamps on the host.
    rows.push([p.sequence,p.expected,p.displayed,...points.map(t=>[t.to_receive_ns,t.in_receiver_ns,t.to_return_ns])]);
  }
  const summary={
    schema:"ecg-qnx-reply-comparison/v1",pass:validation.pass&&first.pass&&second.pass,
    display_pass:validation.pass,limit_ns:limit,age_limit_us:validation.budget,packets_per_run:first.packets_per_run,
    program_sha256:a.ipc.program_sha256,input_sha256:commonIdentity(records,"input_sha256"),
    display_sha256:a.ipc.display_sha256,arrivals,first_issue:firstIssue,before:first,after:second
  };
  return {summary,rows};
}

function commonIdentity(records,key){
  const value=records[0][key];
  if(!records.every(record=>record[key]===value))throw Error("Recordings do not match.");
  return value;
}

function lateGroup(before,after){
  if(before)return after?"both":"before_only";
  return after?"after_only":"neither";
}
function total(parts){return parts[0]+parts[1]+parts[2];}

export function comparisonCSV({summary,rows}){
  const out=["arrival,csv_line,sequence,expected,displayed,display_pass,before_1_ns,before_2_ns,after_1_ns,after_2_ns,limit_ns,late_group"];
  const limit=summary.limit_ns;
  for(const [i,[seq,expected,shown,...times]] of rows.entries()){
    const ns=times.map(total);
    const group=lateGroup(Math.max(ns[0],ns[1])>limit,Math.max(ns[2],ns[3])>limit);
    out.push([i+1,i+2,seq,expected,shown,expected===shown,...ns,limit,group].join(","));
  }
  return out.join("\n")+"\n";
}

const style=`
:root{color-scheme:dark;--bg:#08151c;--panel:#0e222c;--sub:#a9c4cf;--edge:#2c4753;--ink:#eef7fa;--teal:#78e2c9;--blue:#81c8f4;--orange:#ffbd8e;--dim:#102a35}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.45 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{max-width:1420px;margin:auto;padding:0 32px 30px}
header,.row,.toolbar,.scrub,.nav,.legend{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px}
header{height:64px;border-bottom:1px solid var(--edge);font-size:14px;color:var(--sub)}
header strong{font-size:18px;color:var(--ink);letter-spacing:-.5px}
header b,.pass{color:var(--teal)}
header span span{margin-left:14px;border-left:1px solid var(--edge);padding-left:17px}
h1,h2,p{margin:0}h1{font-size:clamp(26px,3vw,36px);letter-spacing:-1px;font-weight:650;line-height:1.17}
h2{font-size:18px;font-weight:600}p,small,footer,.legend,.muted{color:var(--sub)}small,.legend,footer{font-size:13px}
.heading{margin:25px 0 22px}.heading p{margin-top:8px}
.bad,.late{color:var(--orange)}.pill{padding:7px 12px;border:1px solid var(--edge);border-radius:8px;font-size:14px}
button,input,select{font:inherit;color:var(--ink);background:var(--dim);border:1px solid #3c5b69;border-radius:7px;padding:8px 12px;min-height:40px;max-width:100%}
button,select,summary{cursor:pointer}button:disabled{cursor:default;opacity:.46}button:enabled:hover,select:hover{border-color:var(--teal)}
button[aria-pressed=true],button.main{background:#16453f;border-color:var(--teal);color:var(--teal)}
:focus-visible{outline:3px solid #ffe094;outline-offset:3px}
.toolbar{justify-content:flex-start;gap:8px;margin-bottom:16px}
#reset{margin-left:auto}
.selection{color:var(--ink);margin-top:14px}
.grid{display:grid;grid-template-columns:minmax(0,1.22fr) minmax(440px,1fr);gap:18px}
section,details{background:var(--panel);border:1px solid var(--edge);border-radius:15px;min-width:0}
section{padding:20px}.legend{margin-top:6px;justify-content:flex-start}
.plot{margin-top:16px}canvas{width:100%;height:300px;display:block;cursor:crosshair}
.scrub{padding:9px 0 16px;gap:7px;border-bottom:1px solid var(--edge)}
input[type=range]{margin:0;accent-color:var(--teal);background:transparent;cursor:pointer;min-height:28px;border:0;flex:1;min-width:84px;padding:0}
.scrub input[type=number]{width:96px;padding:6px}.nav{margin-top:16px;gap:8px}.nav select{min-width:140px;flex:1}
table{border-collapse:collapse;width:100%;margin-top:15px}th,td{text-align:right;white-space:nowrap;border-bottom:1px solid var(--edge);padding:11px 5px}
th{font-size:13px;font-weight:500;color:var(--sub)}
th:first-child,td:first-child{text-align:left;padding-left:0}td:last-child{padding-right:0}
td button{background:none;padding:3px 7px;min-height:30px;font-size:14px}
#info{margin-top:7px;font-size:14px}.scroll{overflow-x:auto}
.reading{background:#132f39;margin-top:18px;padding:13px 15px;border-radius:10px;font-size:14px}
.reading h2{font-size:16px;margin-bottom:5px}
#intervals td{font-size:14px;padding:7px 0}#intervals{margin:9px 0 14px}
details{margin-top:18px;padding:13px 20px}summary{font-weight:550}details p{margin:12px 0}code{font:13px ui-monospace,Consolas,monospace;overflow-wrap:anywhere}
footer{padding:19px 0;max-width:1020px}
@media(max-width:1000px){main{padding:0 16px 20px}.grid{grid-template-columns:1fr}#reset{margin-left:0}header{height:auto;min-height:58px;padding:12px 0}}
@media(max-width:600px){main{padding:0 12px 16px}header span span{display:none}.heading{margin:18px 0}.heading p{font-size:14px}
section{padding:13px}button,input,select{padding:7px 9px;font-size:14px}.toolbar strong{margin-right:auto}
.scrub{font-size:14px}td,th{font-size:12px;padding:9px 3px}td button{font-size:12px;padding:4px}#intervals td{font-size:13px}.nav select{width:100%;flex-basis:100%}.nav button{flex:1}
canvas{height:278px}.toolbar{gap:6px}.legend{gap:7px}.row{gap:6px}header strong{font-size:16px}header{font-size:12px}}
@media print{*{print-color-adjust:exact}body{background:white}main{background:var(--bg);padding:20px}.nav,.toolbar{display:none}section{break-inside:avoid}}
`;

// The saved view has no file picker or network dependencies. All text in the
// interactive portion goes through textContent, including the source hashes.
function showComparison({summary,rows}){
  const element=id=>document.getElementById(id);
  const names=["Before 1","Before 2","After 1","After 2"];
  const fmt=value=>value.toLocaleString("en-US");
  const time=ns=>(ns/1000).toLocaleString("en-US",{minimumFractionDigits:3,maximumFractionDigits:3});
  const id=n=>n===null?"Blank":"#"+n;
  const count=rows.length,base=summary.limit_ns;
  const elapsed=names.map((_,i)=>rows.map(row=>total(row[3+i])));
  const peaks=elapsed.map(lane=>lane.reduce((best,ns,i)=>lane[best]<ns?i:best,0));
  const maxLane=names.reduce((best,_,i)=>elapsed[i][peaks[i]]>elapsed[best][peaks[best]]?i:best,0);
  let focus=summary.first_issue?summary.first_issue.arrival-1:peaks[maxLane];
  let limit=base,run=0,groups={},hits=[];
  const body=element("runs"),plot=element("plot"),filter=element("filter"),plotted=[];
  const pick=element("pick"),range=element("range");
  const tr=names.map((name,i)=>{
    const row=body.insertRow();
    const button=document.createElement("button");
    button.type="button";
    button.textContent=name;
    button.onclick=()=>{run=i;inspect();};
    row.insertCell().append(button);
    const cells=Array.from({length:3},()=>row.insertCell());
    const max=document.createElement("button"),peak=peaks[i];
    max.textContent=fmt(peak+1);
    max.title="Open the slowest arrival in "+name;
    max.setAttribute("aria-label",max.title+" at arrival "+(peak+1));
    max.onclick=()=>{filter.value="all";hits=groups.all;select(peak,i);};
    cells[2].append(max);
    return {button,cells};
  });
  pick.max=range.max=count;
  element("size").textContent="of "+fmt(count);
  element("identity").textContent=summary.program_sha256;
  element("input").textContent=summary.input_sha256;
  element("age").textContent=fmt(summary.age_limit_us)+" µs";
  const proofs=[...summary.before.runs,...summary.after.runs];
  for(const [i,item]of proofs.entries()){
    const p=document.createElement("p"),hash=document.createElement("code");
    hash.textContent=item.log_sha256;
    p.append(names[i]+"  ",hash);
    element("logs").append(p);
  }

  function score(){
    groups={any:[],before_only:[],both:[],after_only:[],wrong:[],all:[]};
    const counts=[0,0,0,0];
    for(let i=0;i<count;i++){
      const late=elapsed.map((times,j)=>{
        const past=times[i]>limit;
        if(past)counts[j]++;
        return past;
      });
      const bucket=lateGroup(late[0]||late[1],late[2]||late[3]);
      const wrong=rows[i][1]!==rows[i][2];
      if(wrong)groups.wrong.push(i);
      if(bucket!=="neither")groups[bucket].push(i);
      if(bucket!=="neither"||wrong)groups.any.push(i);
      groups.all.push(i);
    }
    const a=counts[0]+counts[1],b=counts[2]+counts[3];
    const verdict=summary.display_pass&&!(a+b);
    element("headline").textContent=fmt(a)+" late before, "+fmt(b)+" late after";
    element("subtitle").textContent=fmt(count*2)+" replies per capture  ·  "+fmt(count)+" arrivals per run  ·  Display checks "+(summary.display_pass?"passed":"failed");
    element("status").textContent=(base===limit?"Recorded check":"Preview")+" · "+(verdict?"PASS":"FAIL");
    element("status").className="pill "+(verdict?"pass":"bad");
    element("current").textContent="Limit "+(limit/1000)+" µs";
    element("reset").disabled=base===limit;
    element("reset").textContent="Reset to "+base/1000+" µs";
    for(const button of document.querySelectorAll("[data-ns]"))
      button.setAttribute("aria-pressed",String(+button.dataset.ns===limit));
    for(const opt of filter.options){
      const n=groups[opt.value].length;
      opt.textContent=opt.dataset.label+" · "+fmt(n);
      opt.disabled=!n;
    }
    filter.value=groups.any.length?"any":"all";
    hits=groups[filter.value];
    select(groups.any[0]??peaks[maxLane]);
  }

  function draw(){
    const rect=plot.getBoundingClientRect(),w=rect.width,h=rect.height;
    if(!w||!h)return;
    const dpr=Math.min(3,devicePixelRatio||1);
    plot.width=Math.round(w*dpr);plot.height=Math.round(h*dpr);
    const c=plot.getContext("2d");
    c.scale(dpr,dpr);
    const band=h/4;
    const z=Math.log1p(Math.max(elapsed[maxLane][peaks[maxLane]],limit)/1000);
    const y=(time,off)=>off+band-8-(band-36)*Math.log1p(time/1000)/z;
    const x=i=>count>1?2+(w-4)*i/(count-1):w/2;
    for(let k=0;k<4;k++){
      const off=band*k,ns=elapsed[k],col=k<2?"#80caf5":"#74dbc2";
      const peak=peaks[k];
      c.fillStyle="#aec8d2";c.font="12px system-ui";c.textAlign="left";
      c.fillText(names[k],0,off+13);c.textAlign="right";
      c.fillText("Max "+time(ns[peak])+" µs",w,off+13);
      c.fillStyle="#0a1a23";c.fillRect(0,off+20,w,band-23);
      c.strokeStyle="#c99672";c.setLineDash([4,4]);
      c.beginPath();c.moveTo(0,y(limit,off));c.lineTo(w,y(limit,off));c.stroke();c.setLineDash([]);
      // Retain the maximum in each screen column, including isolated spikes.
      const bins=new Map();
      for(let i=0;i<count;i++){
        const slot=Math.round(x(i)),old=bins.get(slot);
        if(old===undefined||ns[i]>ns[old])bins.set(slot,i);
      }
      plotted[k]=[];
      for(const [u,i] of bins){
        const v=y(ns[i],off),late=ns[i]>limit;
        plotted[k].push({x:u,y:v,i});
        c.fillStyle=late?"#ffad70":col;
        c.fillRect(u-(late?1:.5),v-(late?2:1),late?3:1.5,late?4:2);
      }
      c.fillStyle="#d2edf491";c.fillRect(x(focus)-.5,off+20,1,band-24);
      c.fillStyle=ns[focus]>limit?"#ffbd8e":col;
      c.beginPath();c.arc(x(focus),y(ns[focus],off),4,0,Math.PI*2);c.fill();
      c.strokeStyle="#051015";c.stroke();
    }
  }
  function inspect(){
    const [seq,expected,displayed]=rows[focus];
    pick.value=range.value=String(focus+1);
    element("instant").textContent=names[run]+" · "+id(seq)+" · "+time(elapsed[run][focus])+" µs";
    element("title").textContent="Packet "+id(seq);
    element("line").textContent="CSV line "+fmt(focus+2);
    element("info").textContent="Expected "+id(expected)+"  ·  Displayed "+id(displayed);
    element("info").className=expected===displayed?"pass":"bad";
    for(const [k,{cells,button}]of tr.entries()){
      const ns=elapsed[k][focus];
      button.setAttribute("aria-pressed",String(k===run));
      cells[0].textContent=time(ns);
      cells[1].textContent=ns>limit?"+"+time(ns-limit):"Within";
      cells[1].className=ns>limit?"bad":"pass";
    }
    const [a,b,c]=rows[focus][3+run];
    element("selected").textContent=names[run]+" · "+time(a+b+c)+" µs";
    for(const [field,t]of [["receive",a],["work",b],["return",c]])element(field).textContent=fmt(t)+" ns";
    const cause=a>limit?"before the receiver timestamp":a+b>limit?"between receiver timestamps":a+b+c>limit?"after the reply timestamp":null;
    element("note").textContent=cause?"The elapsed time crossed the limit "+cause+".":"This reply met the selected time limit.";
    element("previous").disabled=hits[0]>=focus;
    element("next").disabled=hits.at(-1)<=focus;
    draw();
  }
  function select(i,lane){
    focus=Math.min(count-1,Math.max(0,i));
    run=lane??elapsed.reduce((best,values,j)=>values[focus]>elapsed[best][focus]?j:best,0);
    inspect();
  }
  function jump(i){
    filter.value="all";hits=groups.all;select(i);
  }
  filter.onchange=()=>{hits=groups[filter.value];select(hits[0]);};
  element("previous").onclick=()=>select(hits.findLast(i=>i<focus)??focus);
  element("next").onclick=()=>select(hits.find(i=>i>focus)??focus);
  range.oninput=()=>jump(Number(range.value)-1);
  pick.onchange=()=>{if(pick.checkValidity()&&pick.value)jump(Number(pick.value)-1);else pick.value=String(focus+1);};
  pick.onkeydown=e=>{if(e.key==="Enter"){e.preventDefault();pick.onchange();}};
  plot.onclick=e=>{
    const rect=plot.getBoundingClientRect();
    const x=e.clientX-rect.left,y=e.clientY-rect.top;
    const k=Math.min(3,Math.max(0,Math.floor(4*y/rect.height)));
    // Hit-test the visible peaks, not an interpolated row hidden under one.
    let nearest=Infinity,at=focus;
    for(const p of plotted[k]){
      const distance=(p.x-x)**2+(p.y-y)**2;
      if(distance<nearest){nearest=distance;at=p.i;}
    }
    filter.value="all";hits=groups.all;
    select(at,k);
  };
  for(const b of document.querySelectorAll("[data-ns]"))b.onclick=()=>{limit=+b.dataset.ns;score();};
  element("reset").onclick=()=>{limit=base;score();};
  new ResizeObserver(draw).observe(plot);
  score();
}

const cspHash=data=>"'sha256-"+createHash("sha256").update(data).digest("base64")+"'";

export function comparisonHTML(comparison){
  // Serialize only verifier-owned numbers, booleans, fixed labels and hashes.
  const payload=JSON.stringify(comparison).replaceAll("<","\\u003c");
  // HTML parsers normalize CRLF, even if Node preserves it in function source.
  const script=`"use strict";\n${lateGroup}\n${total}\n(${showComparison})(${payload});`.replace(/\r\n?/g,"\n");
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; base-uri 'none'; form-action 'none'; script-src ${cspHash(script)}; style-src ${cspHash(style)}">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>QNX reply comparison · ECG Replay Lab</title>
<style>${style}</style></head><body>
<main>
<header><span><strong>ECG Replay <b>Lab</b></strong><span>Receiver comparison</span></span>QNX 8.0 · Offline report</header>
<noscript>Enable JavaScript to inspect the four captures in this file.</noscript>
<div class="row heading">
<div role="status"><h1 id="headline">Comparing recorded replies</h1><p id="subtitle"></p></div>
<strong id="status" class="pill"></strong>
</div>
<div class="toolbar" role="group" aria-label="Preview a reply limit">
<strong id="current"></strong>
<button data-ns="100000">100 µs</button><button data-ns="1000000">1 ms</button><button data-ns="2000000">2 ms</button>
<button id="reset">Reset</button>
</div>
<div class="grid">
<section aria-labelledby="plot-title">
<h2 id="plot-title">Round trip by arrival</h2>
<div class="legend">Log scale · Dashed limit · Select a peak to inspect its slowest reply</div>
<div class="plot"><canvas id="plot" role="img" aria-label="Four reply timelines. Use the arrival field and run table to inspect the recorded times."></canvas></div>
<div class="scrub">
<label for="pick">Arrival</label><input id="pick" type="number" min="1" step="1" required>
<small id="size"></small><input type="range" min="1" id="range" aria-label="Select arrival">
</div>
<div class="nav">
<select id="filter" aria-label="Find matching arrivals">
<option value="any" data-label="Any issue">Any issue</option>
<option value="before_only" data-label="Late before only">Late before only</option>
<option value="both" data-label="Late in both captures">Late in both captures</option>
<option value="after_only" data-label="Late after only">Late after only</option>
<option value="wrong" data-label="Wrong display">Wrong display</option>
<option value="all" data-label="All arrivals">All arrivals</option>
</select>
<button id="previous">Previous</button><button id="next">Next</button>
</div>
<p class="selection" id="instant"></p>
</section>
<section aria-labelledby="title">
<div class="row"><h2 id="title"></h2><small id="line"></small></div>
<div id="info"></div>
<div class="scroll"><table id="results" aria-label="Values at this arrival and links to each run's slowest arrival">
<thead><tr><th>Run</th><th>Time (µs)</th><th>Over (µs)</th><th>Max at</th></tr></thead>
<tbody id="runs"></tbody></table></div>
<div class="reading">
<h2 id="selected" aria-live="polite"></h2>
<table id="intervals" aria-label="Elapsed time by interval"><tbody>
<tr><td>To receive</td><td id="receive"></td></tr>
<tr><td>In receiver</td><td id="work"></td></tr>
<tr><td>To return</td><td id="return"></td></tr>
</tbody></table>
<p id="note"></p>
</div>
</section>
</div>
<details><summary>How the four logs match</summary>
<p>The two pairs match the input, receiver, reported QNX executable and display sequence. Each log has a different digest. Hash checks cannot establish who produced a recording.</p>
<p>QNX executable SHA-256<br><code id="identity"></code></p>
<p>Input SHA-256<br><code id="input"></code></p>
<p>Sample age limit <strong id="age"></strong></p>
<div id="logs"></div></details>
<footer>Each capture contains two runs. An arrival counts once per capture if either reply exceeds the selected limit. The headline counts individual late replies. Equality passes. Changing the preview leaves the saved verdict unchanged. User-space intervals around MsgSend include scheduling and cannot establish a worst-case bound or the cause of a delay.</footer>
</main><script>${script}</script></body></html>\n`;
}
