import {linkFile,linkOf,joins,channels,blocked,leakList,linkLabels,step,opticalAt} from "./signal-link-data.js";
import {linkReport,linkCSV,linkJUnit} from "./signal-link-report.js";
import {full,reasonLabels} from "./organ-sensor-data.js";
import {copyLags} from "./signal-link-pairs.js";
import {names,order} from "./signal-link-plot.js";

const $=id=>document.getElementById("sl-"+id);
const text=(k,v)=>{$(k).textContent=v;};
const seconds=t=>(t/1000).toFixed(3)+" s";
const us=ns=>(ns/1000).toFixed(3)+" µs";
const policies=[
  ["numbers","Numbers only","Compare rounded values and presence."],
  ["fields","Individual packets","Check all fields except the cross-source ID."],
  ["linked","Linked checks","Require a valid source and the right publication."]
];
export const evidenceDialog=`<dialog id="sl-dialog" aria-labelledby="sl-proof-title">
  <div class="sl-dhead">
    <div><h2 id="sl-proof-title">QNX evidence</h2><p id="sl-receipt"></p></div>
    <button id="sl-close" aria-label="Close evidence" autofocus>Close <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#close"/></svg></button>
  </div>
  <div class="sl-nav" role="group" aria-label="QNX evidence panels">
    <button data-proof="trace">Kernel trace</button><button data-proof="inputs">7 inputs</button>
    <button data-proof="delays">Delay test</button><button data-proof="checks">Compare checks</button><button data-proof="files">Export</button>
  </div>
  <div class="sl-scroll">
    <section id="sl-trace">
      <h3 id="sl-monitor"></h3><p id="sl-decision"></p>
      <div id="sl-ipc"></div>
      <p id="sl-clock-note"></p>
      <details id="sl-transcript"><summary>Show original traceprinter lines</summary><pre id="sl-raw"></pre></details>
    </section>
    <section id="sl-inputs" hidden>
      <h3>What reached the monitor</h3>
      <p>Each packet is checked first. A valid packet can still point to the wrong source.</p>
      <div class="sl-table"><table><thead><tr>
        <th>Input</th><th>Received</th><th>Expected</th><th>Packet</th><th>Link</th>
      </tr></thead><tbody id="sl-values"></tbody></table></div>
      <p id="sl-optical"></p>
      <details><summary>Raw application receipt</summary><pre id="sl-console"></pre></details>
    </section>
    <section id="sl-delays" hidden>
      <h3>Can a waveform identify the right beat?</h3>
      <p>The host tests every 4 ms offset from 0 to 1,676 ms against the aortic history. It uses the exact signal values alone. A perfect match can still come from the previous beat.</p>
      <div id="sl-fits"></div>
      <p>The first two beats supply history. Each comparison uses the same set of available publications. The frozen aortic update breaks the tie in the fault run. A wrist sequence check still catches a repeated beat.</p>
      <button id="sl-cycle" class="primary">Inspect the repeated beat →</button>
    </section>
    <section id="sl-checks" hidden>
      <h3>Which bad pairs get through?</h3>
      <p id="sl-totals"></p>
      <div class="sl-policies">${policies.map(([id,name,msg])=>`<button data-policy="${id}">
        <span><strong>${name}</strong><small>${msg}</small></span><i><b></b></i><b id="sl-count-${id}"></b>
      </button>`).join("")}</div>
      <p>Each count is one failed link on one 4 ms display tick. A single bad packet can affect multiple ticks. The host compares all three checks against the recorded C guard.</p>
      <div id="sl-leaks"></div>
      <pre id="sl-cli"></pre>
      <div class="sl-inline"><button id="sl-xml">JUnit</button><button id="sl-json">JSON summary</button><button id="sl-csv">All ticks · CSV</button></div>
    </section>
    <section id="sl-files" hidden>
      <h3>Reproduce this run</h3>
      <p>QNX 8.0 x86-64 · Two publishers, two channels and one C monitor. The host rebuilt the synthetic packets and checked each decision against its own replay.</p>
      <div class="sl-inline"><button id="sl-c">Standalone C</button><button id="sl-data">QNX recording</button><button id="sl-sample">This sample · JSON</button></div>
      <pre id="sl-commands"></pre>
      <p>Build the C source on a host for a logic check, or run the QNX binary in an isolated guest. The host build has no kernel events. The capture includes the synthetic test inputs and filtered kernel rows.</p>
      <pre id="sl-digests"></pre>
    </section>
  </div>
</dialog>`;

function lane(title,tx,pid,ch,ms){
  const kind=tx.wait.name==="THSEND"?"Send blocked":"Reply blocked";
  const steps=[[tx.send,"Send"],[tx.wait,kind],[tx.receive,"Receive"],[tx.reply,"Reply"]];
  return `<article class="sl-lane">
    <div><strong>${title} · ${seconds(ms)}</strong><span>Send to reply <b>${us(tx.span)}</b></span></div>
    <p>PID ${pid} → channel ${ch} · ${tx.send.tag}</p>
    <ol>${steps.map(([e,label])=>`<li><span>${label}</span><small>L${e.line}</small></li>`).join("")}</ol>
  </article>`;
}

function messages(tx){
  return [tx.send,tx.wait,tx.receive,tx.reply].map(e=>"L"+e.line+" "+e.raw).join("\n");
}
function inputValues(r){
  return order.map(k=>{
    const sample=k===6?r.o:r.seen[k],ref=k===6?r.ref:r.expected[k];
    const packet=sign=>!sign?"Missing":k===6?sign.pct+"% · tag #"+sign.wristId:
      full(sign.q)+" "+channels[k].units+"<small>ID "+sign.seq+" · row "+sign.row+" · PID "+sign.pid+"</small>";
    const reasons=k===6&&!r.o.valid?"Quality":reasonLabels(r.masks[k]).join(", ");
    const v=r.results[linkOf[k]];
    return `<tr><th>${names[k]}</th><td>${packet(sample)}</td><td>${packet(ref)}</td>
      <td data-bad="${+Boolean(r.masks[k])}">${reasons||"Pass"}</td><td data-bad="${+blocked(v)}">${linkLabels[v]}</td></tr>`;
  }).join("");
}

export function setupProof({proof,state,move,stamp,download}){
  const dialog=$("dialog");
  const tabs=[...dialog.querySelectorAll("[data-proof]")];
  const group=[...dialog.querySelectorAll("[data-policy]")];
  const run=()=>proof.runs[state.mode],row=()=>run().rows[state.ms/step];
  const fits=[4,5].map(k=>{
    const results=["clean","faults"].map(mode=>{
      const fit=copyLags(proof.runs[mode].rows,k);
      return `<div><span>${mode==="clean"?"Clean run":"With faults"}</span>
        <b>${fit.delays_ms.map(x=>x+" ms").join(" or ")}</b><span>${fit.exact} / ${fit.count} match</span></div>`;
    });
    return `<article><strong>Aorta to ${names[k].toLowerCase()}</strong>${results.join("")}</article>`;
  });
  $("fits").innerHTML=fits.join("");
  $("cycle").onclick=()=>{dialog.close();move(3360,4,"faults");};
  const tab=name=>{
    for(const b of tabs){
      const id=b.dataset.proof,selected=name===id;
      b.setAttribute("aria-pressed",String(selected));$(id).hidden=!selected;
    }
    dialog.querySelector(".sl-scroll").scrollTop=0;
  };
  const checks=policy=>{
    const current=run();state.policy=policy;
    for(const b of group){
      const id=b.dataset.policy,r=linkReport(current,id);
      b.setAttribute("aria-pressed",String(policy===id));
      text("count-"+id,String(r.leaks));
      b.querySelector("i b").style.width=(r.leaks/Math.max(1,r.rejected)*100)+"%";
      if(id===policy){
        text("totals",r.rejected+" invalid pairs out of "+r.frames*5+" checks across the run. "+r.preroll+" pairs wait for history.");
        text("cli","node tools/check_signal_links.mjs --mode "+state.mode+" --policy "+policy+"\n"+(r.pass?"PASS · exit 0":"FAIL · exit 1")+" · "+r.leaks+" invalid pairs released");
      }
    }
    const list=leakList(current,policy);
    const block=$("leaks");
    block.replaceChildren();
    if(!list.length)text("leaks","No invalid pair reaches the display under this check.");
    for(const l of list){
      const b=document.createElement("button");
      b.textContent=joins[l.index].name+" · "+seconds(l.start)+" →";
      b.onclick=()=>{dialog.close();move(l.start,l.slot);};
      block.append(b);
    }
    stamp();
  };
  for(const b of group)b.onclick=()=>checks(b.dataset.policy);
  for(const b of tabs)b.onclick=()=>tab(b.dataset.proof);
  $("close").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{dialog.querySelectorAll("details").forEach(el=>{el.open=false;});});
  $("c").onclick=()=>download(proof.code,"links.c","text/plain");
  $("data").onclick=()=>download(proof.text,linkFile,"application/json");
  $("sample").onclick=()=>{
    const r=row();
    const data={schema:"ecg-signal-sample/v1",synthetic:true,capture_sha256:proof.hash,
      mode:state.mode,ms:r.ms,selected:channels[state.slot].id,stdout_line:r.line,stdout:run().lines[r.line-1],
      received:r.seen,expected:r.expected,optical:r.o,expected_optical:r.ref,packet_masks:r.masks,
      joins:Object.fromEntries(joins.map((j,i)=>[j.id,linkLabels[r.results[i]]])),
      bus:r.busIPC,optical_ms:opticalAt(r.ms),band:r.bandIPC};
    download(JSON.stringify(data,null,2)+"\n","Signal-"+r.ms+"ms.json","application/json");
  };
  $("json").onclick=()=>download(JSON.stringify(linkReport(run(),state.policy),null,2)+"\n","Signal-"+state.policy+".json","application/json");
  $("xml").onclick=()=>download(linkJUnit(linkReport(run(),state.policy)),"Signal-"+state.policy+".junit.xml","application/xml");
  $("csv").onclick=()=>download(linkCSV(run(),state.policy),"Signal-"+state.policy+".csv","text/csv");
  return name=>{
    const rec=run(),r=row(),v=r.results[linkOf[state.slot]],pair=joins[linkOf[state.slot]];
    text("receipt",seconds(r.ms)+" · "+(state.mode==="clean"?"Clean run":"With faults")+" · QNX stdout L"+r.line);
    text("monitor","QNX monitor · PID "+rec.server);
    text("decision","QNX delivered both streams. The C monitor "+(blocked(v)?"withheld":v?"is waiting for":"accepted")+
      " the "+pair.name+" pair. "+(v?linkLabels[v]+".":""));
    $("ipc").innerHTML=lane("Sensor bundle",r.busIPC,rec.bus,rec.ch,r.ms)+
      lane("Optical #"+r.o.seq,r.bandIPC,rec.band,rec.och,opticalAt(r.ms));
    text("clock-note","The optical packet updates every 84 ms. Times in seconds follow the replay. IPC intervals use the recorded kernel clock at "+rec.kernel.hz.toLocaleString("en-US")+" Hz.");
    text("raw",messages(r.busIPC)+"\n\n"+messages(r.bandIPC));
    $("values").innerHTML=inputValues(r);
    text("optical","The SpO₂ percentage is an independent test value. The wrist tag joins it to one publication. Wrist and ankle pressure values are delayed aortic copies.");
    text("console","L"+r.line+" "+rec.lines[r.line-1]+"\n\nReplay ms · six packets (channel:PID:ID:row:value) · optical (ID:wrist ID:%:quality)\nSeven masks · five link results · two receive IDs · elapsed ns after the reply");
    text("commands","qcc -Vgcc_ntox86_64 -std=c11 -O2 links.c -o links\n./links "+rec.mode+"\n\n# From the repository\nnode tools/check_signal_links.mjs --mode "+rec.mode+" --input "+linkFile);
    text("digests","Capture SHA-256\n"+proof.hash+"\n\nQNX ELF SHA-256\n"+proof.elf+"\n\nApplication stdout SHA-256\n"+rec.sha256);
    checks(state.policy);tab(name);
    dialog.showModal();
  };
}
