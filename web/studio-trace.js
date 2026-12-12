import {studioSourceName} from "./studio-data.js";
import {deriveTiming} from "./qnx-timing-data.js";

// Each width is proportional to a guest clock interval within this single IPC call.
export function createReceiptInspector(root,openWorkbench){
  const dialog=document.createElement("dialog");dialog.className="studio-trace";dialog.setAttribute("aria-labelledby","trace-heading");
  dialog.innerHTML='<header><div><p>QNX execution</p><h2 id="trace-heading"></h2></div><button class="trace-close" type="button" autofocus>Close</button></header><p class="trace-identity"></p><div class="trace-bar" aria-hidden="true"></div><table><caption>Guest monotonic clock</caption><thead><tr><th>Boundary</th><th>Timestamp (ns)</th><th>Interval (µs)</th></tr></thead><tbody></tbody></table><footer><a href="/circulation#qnx-timeline">Open IPC waterfall ↗</a></footer>';
  root.append(dialog);
  const find=s=>dialog.querySelector(s),rows=find("tbody");
  find(".trace-close").onclick=()=>dialog.close();
  dialog.addEventListener("click",event=>{if(event.target===dialog)dialog.close();});
  let arm;
  find("a").onclick=()=>openWorkbench(arm);
  return function inspect(view,key){
    arm=key;
    const call=deriveTiming(view.study).rows.find(track=>track.key===key);
    find("h2").textContent={heart:"Cardiac solver",low:"Cerebral · 0.08 mL/mmHg",high:"Cerebral · 0.32 mL/mmHg"}[key];
    find(".trace-identity").textContent=studioSourceName(view.run)+
      " · PID "+call.callerPid+" → "+call.workerPid+" · "+(call.totalNs/1e6).toFixed(6)+" ms round trip";
    const stages=[["Send",call.sendNs,0],["Receive",call.receiveNs,call.dispatchNs],["Compute done",call.doneNs,call.computeNs],["Reply",call.replyNs,call.returnNs]];
    rows.replaceChildren();const bar=find(".trace-bar");bar.replaceChildren();
    stages.forEach(([name,stamp,duration],index)=>{
      const row=rows.insertRow();
      for(const value of [name,stamp,index?(duration/1000).toFixed(3):"—"]){row.insertCell().textContent=value;}
      if(index){row.dataset.stage=index;const seg=document.createElement("i");seg.dataset.stage=index;seg.style.width=(100*duration/Math.max(1,call.totalNs))+"%";bar.append(seg);}
    });
    dialog.showModal();
  };
}
