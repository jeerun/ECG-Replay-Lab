import {joins,allowed,blocked,PREROLL,step,opticalStep,sourceMs,opticalAt,linkParams,linkHash} from "./signal-link-data.js";
import {copyLags} from "./signal-link-pairs.js";
import {full} from "./organ-sensor-data.js";

export function linkReport(run,policy="linked"){
  const counts=joins.map(j=>({id:j.id,name:j.name,preroll:0,rejected:0,leaks:0,first:null}));
  let leaks=0,rejected=0,preroll=0;
  for(const row of run.rows)row.results.forEach((v,k)=>{
    const c=counts[k];
    if(v===PREROLL){c.preroll++;preroll++;}
    if(blocked(v)){
      c.rejected++;rejected++;
      if(allowed(row,k,policy)){
        c.leaks++;leaks++;
        c.first??={ms:row.ms,line:row.line,code:v};
      }
    }
  });
  return {schema:"ecg-signal-report/v1",profile:run.mode,policy,stdout_sha256:run.sha256,
    monitor_pid:Number(run.server),sensor_pid:Number(run.bus),optical_pid:Number(run.band),
    delay_matches:[4,5].map(k=>copyLags(run.rows,k)),
    frames:run.rows.length,optical:run.rows.length*step/opticalStep,joins:counts,preroll,rejected,leaks,pass:leaks===0};
}

export function linkCSV(run,policy="linked"){
  const fields=["replay_ms","stdout_line","after_reply_ns","brain_mmhg","aorta_mmhg","left_ml","right_ml",
    "wrist_loop_mmhg","ankle_loop_mmhg","wrist_seq","wrist_origin_ms","ankle_origin_ms",
    "bundle_send_line","bundle_receive_line","bundle_reply_line","bundle_ipc_ns",
    "optical_send_line","optical_receive_line","optical_reply_line","optical_ipc_ns",
    "optical_seq","optical_ms","sim_spo2_raw_pct","quality_ok","wrist_id_seen","wrist_id_expected",
    ...["brain","aorta","left","right","wrist","ankle","optical"].map(s=>s+"_mask"),
    ...joins.map(j=>j.id+"_status"),...joins.map(j=>j.id+"_"+policy+"_released")];
  return fields.join(",")+"\n"+run.rows.map(r=>[r.ms,r.line,r.ns,...r.seen.map(p=>p?full(p.q):""),
    r.seen[4]?.seq??"",sourceMs(r.ms,4),sourceMs(r.ms,5),...[r.busIPC,r.bandIPC].flatMap(t=>[t.send.line,t.receive.line,t.reply.line,t.span]),
    r.o.seq,opticalAt(r.ms),r.o.pct,r.o.valid,
    r.o.wristId,r.ref.wristId,...r.masks,...r.results,...joins.map((_,i)=>Number(allowed(r,i,policy)))].join(",")).join("\n")+"\n";
}

export function linkJUnit(r){
  const id="signal-links."+r.profile+"."+r.policy;
  const tests=r.joins.map(j=>{
    const msg=j.first?`<failure message="${j.leaks} invalid joins released">First replay time ${j.first.ms} ms, QNX stdout line ${j.first.line}, code ${j.first.code}</failure>`:"";
    return `  <testcase classname="${id}" name="${j.id}">${msg}</testcase>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="${id}" tests="${tests.length}" failures="${r.joins.filter(j=>j.leaks).length}" errors="0">\n${tests.join("\n")}\n</testsuite>\n`;
}

export function pinLinks(page,proof,state){
  const start='data-offline-start=""';
  const slot='<script id="links-import" type="application/octet-stream" data-digest="">';
  if(page.split(start).length!==2||page.split(slot+"</script>").length!==2||
    !page.includes('<meta name="signal-links-record" content="'+linkHash+'">'))throw Error("Build a fresh ECG-Organ-Replay.html.");
  const params=linkParams(state);
  const pinned=page.replace(start,'data-offline-start="'+encodeURIComponent(params.toString())+'"');
  if(proof.hash===linkHash)return pinned;
  return pinned.replace(slot,slot.slice(0,-2)+proof.hash+'">'+btoa(proof.text));
}
