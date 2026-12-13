import {channels,readFrame,sources,valveInterval} from "./organ-data.js";
import {element,button,pressed} from "./organ-panel.js";

const byId=id=>document.getElementById(id);
const nativeFile={heart:"loadstep_target.c",brain:"cerebral_target.c",lungs:"ventilation.awk"};
function facts(rows){
  const list=document.createElement("dl");
  for(const [name,value] of rows)list.append(element("dt",name),element("dd",value));
  return list;
}
export function evidencePanel(save,curves=false){
  const dialog=byId("proof"),tabs=dialog.querySelector(".proof-tabs");
  let channel="heart",data,position;
  const buttons={};
  for(const [key,info] of Object.entries(channels)){
    const el=button(info.name,()=>{channel=key;render();});
    buttons[key]=el;tabs.append(el);
  }
  if(curves){
    buttons.lungs.hidden=true;
    dialog.querySelector(".proof-body > details").hidden=true;
    byId("download-test").textContent="Export curves";
  }
  byId("download-test").onclick=save;
  byId("dismiss").onclick=()=>dialog.close();
  dialog.addEventListener("click",e=>{
    if(e.target!==dialog)return;
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left || e.clientX>r.right || e.clientY<r.top || e.clientY>r.bottom)dialog.close();
  });
  function render(){
    const key=channel,lung=key==="lungs";
    for(const [k,b] of Object.entries(buttons))pressed(b,k===key);
    const {run,index,sourceIndex,expected,shown}=readFrame(data,position)[key];
    const r=run.receipt,spec=channels[key],detail=byId("detail");
    const filename=sources[lung?"breath":"pulse"].file;
    byId("raw").href="/"+filename;byId("raw").download=filename;
    byId("solver").href="https://github.com/jeerun/ECG-Replay-Lab/blob/main/native/"+nativeFile[key];
    const view=row=>row.time_ms+" ms  ·  "+row[spec.field]+" "+spec.units;
    byId("proof-intro").textContent=curves
      ?"Both cerebral models use the same recorded aortic waveform. Switch between the input and selected response to inspect their QNX receipts." : position.fault
      ?"The host holds one earlier "+channels[position.fault].name.toLowerCase()+" sample. The recorded QNX rows are unchanged."
      :"The host compares each displayed sample with the requested row in its recorded QNX waveform.";
    detail.replaceChildren(element("h3",spec.metric+" · "+(index===sourceIndex?"Match":"Stale frame")),
      facts([["Requested",view(expected)],["Displayed",view(shown)],["Source index",sourceIndex+" of "+(run.samples?250:210)+" · zero based"],
        ["Recorded file",filename]]));
    if(lung){
      detail.append(element("h3","QNX 8.0.0 · AWK worker "+r.worker_pid),
        element("p","A pressure step drives two compartments. Each volume is relative to its equilibrium. The left side uses "+(run.preset==="symmetric"?"the same resistance as":"four times the resistance of")+" the right side."),
        facts([["Left / right volume",shown.left_ml+" / "+shown.right_ml+" mL"],
          ["Absolute gap",Math.abs(shown.left_ml-shown.right_ml).toFixed(6)+" mL"],
          ["Elapsed on host",(r.host_elapsed_ns/1e6).toFixed(3)+" ms including SSH and startup"],
          ["Guest stdout","Line "+(5+sourceIndex)+" · time, pressure, volumes, flows"]]),
        element("pre",run.stdout.split("\n")[sourceIndex+4]));
    }else{
      const m=data.marks[position.arm];
      const path=(key==="heart"?"heart":position.arm)+".beats[7].samples["+sourceIndex+"]";
      if(curves && key==="heart"){
        const beat=run.beats[7];
        const model=element("a","See the event check in loadstep_model.c ↗");
        model.href="https://github.com/jeerun/ECG-Replay-Lab/blob/main/native/loadstep_model.c";
        model.target="_blank";model.rel="noopener noreferrer";
        detail.append(element("h3","Aortic valve · "+(shown.aortic_open?"Open":"Closed")+" at "+shown.time_ms+" ms"),
          element("p","The QNX solver checks for changes every 0.25 ms of model time and publishes one row every 4 ms. The offset measures the wait for that row in model time, independently of IPC timing."),
          facts([["Flow",shown.aortic_ml_s+" mL/s · row "+sourceIndex],
            ...["open","close"].map(edge=>{
              const e=valveInterval(beat,edge);
              return [edge==="open"?"Opening":"Closing",e.at+" ms → row "+e.index+" at "+e.after.time_ms+" ms · "+e.offset+" ms later"];
            })]),model);
      }
      detail.append(element("h3","QNX 8.0.0 · Native message passing"),
        element("p","The host compares the cardiac waveform fingerprint and every aortic pressure sample across both cerebral runs. The two settings share one input and a 4 ms output grid."),
        facts([["Selected row",path],
          ["Pressure peaks","Aorta "+m.aoPeakMs+" ms · Brain "+m.bedPeakMs+" ms · "+m.peakLagMs+" ms apart"],
          ["Caller → worker",r.caller_pid+" → "+r.worker_pid],
          ["IPC round trip",(r.roundtrip_ns/1e6).toFixed(6)+" ms"],
          ["Worker compute",(r.compute_ns/1e6).toFixed(6)+" ms"],
          ["Guest clock · ns","Send "+r.send_ns+"\nReceive "+r.receive_ns+"\nDone "+r.done_ns+"\nReply "+r.reply_ns]]),
        element("p","Pressure peaks use the simulated beat clock. IPC intervals use the guest monotonic clock."),
        element("pre",JSON.stringify(shown,null,2)));
    }
    const fingerprints=element("details","");
    fingerprints.append(element("summary","SHA-256 fingerprints"),
      facts([["Waveform",r.waveform_sha256],
        ...(lung?[["AWK source",r.source_sha256],["AWK interpreter",r.interpreter_sha256],["Standard output",r.stdout_sha256]]:[["Guest binary",r.guest_elf_sha256],["Aortic input",data.pulse.heart.receipt.waveform_sha256]]),
        ["Recording",sources[lung?"breath":"pulse"].sha256]]));
    detail.append(fingerprints);
    dialog.scrollTop=0;
  }
  return (study,state,focus)=>{
    data=study;position=state;channel=focus;render();
    dialog.showModal();
  };
}
