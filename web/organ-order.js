// Each order is one six-reply trial. Retain the full 64-bit QNX clocks and
// receive IDs, including when two clients have the same displayed value.
import {requireEvidence as check,sameKeys,matchesValue} from "./native-pair.js";
import {clockOK,pidOK} from "./organ-guest.js";
import {sha256} from "./organ-data.js";
import {resolveSequence,sequenceSchema} from "./organ-trace.js";
import {cacheRow} from "./organ-cache-guest.js";

export const orderFiles=[
  ["qnx-order.json","cb84b2a5b8ab3e1387cae775c44331ed114ef45388e0794b320a318a55a78b8b"],
  ["qnx-order-repeat.json","fe8effb7562a6dce6e4f7854bcc893abffee055f65db486711bd18682d2b5e04"]
];
export const orderSchema="ecg-qnx-reply-order/v1",screenSchema="ecg-order-frames/v1";
export const panelNames=["heart","lungs","brain"];
export const policyNames={arrival:"Each reply",panel:"Newest per panel",batch:"Whole frame",versioned:"Frame + revision"};
export const policies=Object.keys(policyNames);
export const rules={mixed:"Mixed at any step",backward:"Went backwards",stale:"Old at end",early:"Before delivery"};
export const defaultTrial=36;
const source={"order_target.c":"74eda80c8e24427eed01c35ed56bc216f0f08109f9ec32de4b6823063b2e7bdb"};
const inputs=[["heart",400],["lungs/symmetric",540],["brain/high",344],
  ["heart",404],["lungs/obstructed",540],["brain/low",344]];
const ABC=Array.from({length:8},(_,bits)=>[1,2,4].map(bit=>bits&bit?"B":"A").join(""));
const permutation=s=>typeof s==="string" && s.length===6 && [...s].sort().join("")==="012345";
export const ticket=slot=>panelNames[slot%3]+":"+(slot<3?"A":"B");

// Compute an order's one-based lexicographic rank so an adjacent swap can
// jump straight to the corresponding measured trial without a second table.
export function rank(order){
  check(permutation(order),"Expected one of the 720 orders.");
  const left=[..."012345"];
  let n=0;
  for(const k of order){
    const i=left.indexOf(k);
    n=n*left.length+i;
    left.splice(i,1);
  }
  return n+1;
}
export function swap(order,at){
  check(permutation(order) && Number.isInteger(at) && at>=0 && at<5,"Choose neighboring replies.");
  return rank(order.slice(0,at)+order[at+1]+order[at]+order.slice(at+2));
}

function simulate(order){
  const done=[new Set(),new Set()];
  const live=[0,0,0],newest=[0,0,0],whole=[0,0,0],versioned=[0,0,0];
  const words=["","","",""];
  for(const k of order){
    const revision=k>=3?1:0,panel=k%3;
    live[panel]=revision;
    newest[panel]=Math.max(newest[panel],revision);
    done[revision].add(panel);
    if(done[revision].size===3){
      whole.fill(revision);
      versioned.fill(Math.max(revision,versioned[0]));
    }
    [live,newest,whole,versioned].forEach((state,i)=>words[i]+=state[0]+2*state[1]+4*state[2]);
  }
  return words;
}

export function orderRows(data){
  const rows=resolveSequence(data,{schema:sequenceSchema,requests:inputs.map(([signal,requested_ms])=>({signal,requested_ms}))});
  check(rows.map(r=>r.text).join(" ")==="130.5 299.1 84.4 130.5 299.1 84.4","The source readings changed.");
  return rows;
}

function parseTrial(lines,n,clients,last){
  const pos=10+7*(n-1);
  const [kind,index,accepted,order,...words]=lines[pos].split(" ");
  check(kind==="O" && index===String(n) && permutation(accepted) && rank(order)===n,"Unexpected reply order at trial "+n+".");
  check(matchesValue(words,simulate(order)),"QNX screen history differs at order "+n+".");
  const pending=new Set(),calls=[],accept=[];
  for(const [j,id] of [...order].entries()){
    const raw=lines[pos+j+1],parts=raw.split(" ");
    const [tag,who,pid,rcvid,echo,...times]=parts;
    const slot=Number(id);
    check(tag==="R" && who===id && pid===String(clients[slot]) && parts.length===10 &&
      parts.slice(3).every(clockOK) && !pending.has(rcvid),"Invalid client or receive ID at order "+n+".");
    const [sent,received,release,returned,observed]=times.map(BigInt);
    check(last<=sent && sent<=received && received<=release && release<=returned && returned<=observed &&
      sent<returned,"Invalid client clock at order "+n+".");
    pending.add(rcvid);accept[slot]=received;
    calls.push({slot,client:clients[slot],rcvid,echo,sent,received,release,returned,observed,raw});
  }
  for(const id of accepted){
    check(last<=accept[id],"Receive order disagrees with the QNX clocks.");
    last=accept[id];
  }
  const start=calls.reduce((t,c)=>c.sent<t?c.sent:t,calls[0].sent);
  for(const c of calls){
    pending.delete(c.rcvid);
    check(last<=c.release && !pending.has(c.echo),"A reply preceded the barrier or reused an active receive ID.");
    pending.add(c.echo);last=c.observed;
  }
  check(last-start<2n**53n,"Unexpected trial duration.");
  const screens=Object.fromEntries(policies.map((p,i)=>[p,[...words[i]].map(mask=>ABC[mask])]));
  return {n,order,accepted,calls,screens,start,end:last};
}

export async function readOrder(data,raw,pinned=null,digest=sha256){
  const error="Could not verify the QNX reply orders.";
  check(typeof raw==="string" && raw.length<=1048576,error);
  const text=raw.replace(/\r\n/g,"\n"),fingerprint=await digest(text);
  if(pinned!==null)check(fingerprint===pinned,"The bundled order capture changed.");
  const capture=orderFiles.findIndex(([,f])=>f===fingerprint);
  const doc=JSON.parse(text);
  check(sameKeys(doc,{schema:0,source_sha256:0,cross_built_elf_sha256:0,guest_elf_sha256:0,stdout:0,stdout_sha256:0}) &&
    doc.schema===orderSchema && matchesValue(doc.source_sha256,source),error);
  const {guest_elf_sha256:elf,stdout,stdout_sha256:hash}=doc;
  check(typeof elf==="string" && /^[0-9a-f]{64}$/.test(elf) && doc.cross_built_elf_sha256===elf &&
    typeof stdout==="string" && stdout.endsWith("\n") && await digest(stdout)===hash,error);
  const lines=stdout.slice(0,-1).split("\n"),rows=orderRows(data);
  const inputs=rows.map((r,i)=>cacheRow(r,i===0));
  check(lines.length===5050 && lines[0]==="SYSTEM QNX 8.0.0 x86pc" && lines[1]==="ELF "+elf &&
    lines[2]==="ROWS "+await digest(["6",...inputs,""].join("\n")) &&
    inputs.every((s,i)=>lines[i+4]==="S "+i+" "+s.slice(2)),error);
  const [tag,server,channel,...pids]=lines[3].split(" ");
  check(tag==="ORDER1" && pids.length===6 && (channel==="0"||pidOK(channel)) &&
    [server,...pids].every(pidOK) && new Set([server,...pids]).size===7,error);
  const clients=pids.map(Number),trials=[];
  for(let n=1;n<=720;n++)trials.push(parseTrial(lines,n,clients,trials.at(-1)?.end??0n));
  check(trials.at(-1).end-trials[0].start<2n**53n,"Unexpected capture duration.");
  return {text,elf,hash,capture,server:Number(server),channel:Number(channel),clients,rows,trials};
}

export function confirmOrders(a,b){
  check(a.hash!==b.hash && a.elf===b.elf &&
    new Set([a.server,b.server,...a.clients,...b.clients]).size===14 &&
    a.trials.every((t,i)=>t.order===b.trials[i].order&&matchesValue(t.screens,b.trials[i].screens)),
    "Expected two distinct QNX executions of the same experiment.");
  return [a,b];
}

// A/B are complete display revisions, not clinical times. The three
// characters always refer to heart, lungs and brain in that order.
export function diagnose(order,frames){
  check(permutation(order) && Array.isArray(frames) && frames.length===6 &&
    frames.every(s=>typeof s==="string" && /^[AB]{3}$/.test(s)),"Expected six three-panel snapshots.");
  const flags={mixed:0,backward:0,stale:0,early:0};
  let previous="AAA";
  const steps=frames.map((word,i)=>{
    const delivered=order.slice(0,i+1);
    const mixed=word!=="AAA" && word!=="BBB";
    const backward=[...word].some((c,k)=>c==="A" && previous[k]==="B");
    const early=[...word].some((c,k)=>c==="B" && !delivered.includes(String(k+3)));
    const stale=i===5 && word!=="BBB";
    const conditions={mixed,backward,stale,early};
    const issues=Object.keys(conditions).filter(k=>conditions[k]);
    for(const rule of issues)flags[rule] ||= i+1;
    previous=word;
    return issues;
  });
  const first=steps.findIndex(items=>items.length)+1;
  return {frames,flags,steps,first,pass:first===0};
}

export function reportFor(study,policy,observed=null){
  const local=policy==="observed";
  check(local?Array.isArray(observed)&&observed.length===720:policies.includes(policy),"Unknown display policy.");
  const counts={mixed:0,backward:0,stale:0,early:0};
  let passed=0;
  const results=study.trials.map((trial,i)=>{
    const item=diagnose(trial.order,local?observed[i]:trial.screens[policy]);
    for(const k of Object.keys(counts))if(item.flags[k])counts[k]++;
    if(item.pass)passed++;
    return item;
  });
  return {policy,hash:study.hash,results,passed,counts};
}

// Fewest adjacent swaps to flip a check. Inversion distance counts pairs
// whose relative order changed. Ties use the first measured order.
export function closestChange(study,report,n,filter){
  check(Number.isInteger(n)&&n>=1&&n<=720&&(filter==="any"||Object.hasOwn(rules,filter)),
    "Choose a recorded order and a check.");
  const fails=i=>filter==="any"?!report.results[i].pass:!!report.results[i].flags[filter];
  const here=study.trials[n-1].order,sign=fails(n-1);
  let best=null;
  for(const [i,t] of study.trials.entries()){
    if(fails(i)===sign)continue;
    const ranks=[...t.order].map(slot=>here.indexOf(slot));
    let swaps=0;
    for(let a=0;a<6;a++)for(let b=a+1;b<6;b++)if(ranks[a]>ranks[b])swaps++;
    if(!best || swaps<best.swaps)best={n:i+1,swaps};
    if(swaps===1)break;
  }
  return best;
}

export function observations(study,report){
  return JSON.stringify({schema:screenSchema,capture_sha256:study.hash,trials:study.trials.map((t,i)=>({
    order:[...t.order].map(ticket),frames:report.results[i].frames
  }))})+"\n";
}

// A deterministic host-side injection. Keep the last screen for one more
// callback just as B becomes complete, then catch up at the sixth reply.
export function holdOnePaint(study){
  const frames=study.trials.map(t=>t.screens.versioned.slice());
  const row=frames[defaultTrial-1];
  check(row[3]==="AAA"&&row[4]==="BBB"&&row[5]==="BBB","Unexpected paint sequence.");
  row[4]=row[3];
  return reportFor(study,"observed",frames);
}

export function readObservations(study,doc){
  check(sameKeys(doc,{schema:0,capture_sha256:0,trials:0}) && doc.schema===screenSchema &&
    doc.capture_sha256===study.hash && Array.isArray(doc.trials) && doc.trials.length===720,
    "Choose a complete host recording for this capture.");
  return reportFor(study,"observed",doc.trials.map((row,i)=>{
    const order=study.trials[i].order;
    check(sameKeys(row,{order:0,frames:0}) && matchesValue(row.order,[...order].map(ticket)),
      "Unexpected host order at trial "+(i+1)+".");
    return row.frames;
  }));
}
