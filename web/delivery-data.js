// Single-stream packet metadata. A display observation never enters the guard.
import {sha256} from "./organ-data.js";

export const deliveryFile="qnx-delivery.json";
export const deliveryHash="b30b1010fc371986c7c27615fae5d796b6bba44a300696e306476f512ea9fb16";
export const wasm="AGFzbQEAAAABDAFgB39/fn9+fn4BfwMCAQAEBQFwAQEBBQMBABAGCQF/AUGAgMAACwcbAgZtZW1vcnkCAA5kZWxpdmVyeV9mbGFncwAACkwBSgEBfyAFIAR9IAZWIQcCQCAARQ0AAkAgAyABRw0AIAdBAnIPCwJAIAMgAWtBf0oNACAHQQRyDwsgB0EIciAHIAQgAlQbIQcLIAcL";

export const LATE=1,REPEAT=2,REORDERED=4,TIME_REVERSED=8;
export const maxRows=20000,maxFile=3*1024*1024,maxBudget=60000000,defaultBudget=100000;
export const csvHeader="sequence,sent_us,received_us";
export const observedHeader=csvHeader+",displayed_sequence";
export const titleFor={transport:"Packet delivery",display:"Display behavior"};
const uint32=0xffffffff,maxStamp=Number.MAX_SAFE_INTEGER;
function need(ok,message="Invalid delivery record."){if(!ok)throw Error(message);}
function integer(value,max=maxStamp,message){
  need(typeof value==="string"&&/^(?:0|[1-9][0-9]{0,15})$/.test(value)&&Number(value)<=max,message);
  return Number(value);
}
export function budgetUS(value){
  need(/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?$/.test(String(value)),"Use a limit from 0.001 to 60,000 ms.");
  const n=Math.round(Number(value)*1000);
  need(n>=1&&n<=maxBudget,"Use a limit from 0.001 to 60,000 ms.");return n;
}
export function reasons(mask){
  return [[LATE,"Late"],[REPEAT,"Duplicate"],[REORDERED,"Out of order"],[TIME_REVERSED,"Clock reversed"]]
    .filter(([bit])=>bit&mask).map(([,title])=>title);
}
const serial=x=>x??"-";
function linesOf(text){
  need(typeof text==="string"&&text.length<=maxFile,"Use a text file up to 3 MiB.");
  const plain=text.replaceAll("\r\n","\n").replace(/\n$/,"");
  need(!/[^\x20-\x7e\n]/.test(plain),"Use plain ASCII CSV or a delivery log.");
  need(plain.length&&plain.length<=maxFile,"The file is empty.");
  const lines=plain.split("\n");
  need(lines.length<=maxRows+4,"Use up to 20,000 packets.");
  return lines;
}
function readRow(parts,observed,previous,line){
  const issue="Line "+line+" needs "+(observed?"four":"three")+" unsigned integers in the documented format.";
  need(parts.length===(observed?4:3),issue);
  const seq=integer(parts[0],uint32,issue),sent=integer(parts[1],maxStamp,issue);
  const received=integer(parts[2],maxStamp,issue);
  const shown=observed?(parts[3]==="-"?null:integer(parts[3],uint32,issue)):null;
  need(received>=sent,"Line "+line+" arrives before it was sent. Use timestamps from the same clock.");
  need(!previous||received>=previous.received,"Line "+line+" is out of receive order. Sort by received_us.");
  return {seq,sent,received,shown};
}
export function parsePackets(text){
  const lines=linesOf(text);
  const observed=lines[0]===observedHeader;
  need(observed||lines[0]===csvHeader,"Use "+csvHeader+" and optionally displayed_sequence. Leave out measurements and identifiers.");
  need(lines.length>=2&&lines.length<=maxRows+1,"Use 1 to 20,000 packets.");
  const rows=[];
  for(let i=1;i<lines.length;i++)rows.push(readRow(lines[i].split(","),observed,rows[i-2],i+1));
  return {rows,observed};
}
export function packetCSV({rows,observed}){
  return (observed?observedHeader:csvHeader)+"\n"+rows.map(r=>
    [r.seq,r.sent,r.received,...(observed?[serial(r.shown)]:[])].join(",")).join("\n")+"\n";
}

// Independent check of the mask returned by the compiled C routine. Distances
// use a 32-bit wrap. A half-range jump is ambiguous and must be held.
export function referenceFlags(last,r,budget){
  let flags=r.received-r.sent>budget?LATE:0;
  if(!last)return flags;
  if(last.seq===r.seq)return flags|REPEAT;
  const d=r.seq-last.seq;
  if(d>=2147483648||(d<0&&d>=-2147483648))return flags|REORDERED;
  if(r.sent<last.sent)flags|=TIME_REVERSED;
  return flags;
}
let compiled;
export function guardEngine(){
  if(compiled!==undefined)return compiled;
  if(typeof WebAssembly==="undefined")return null;
  try{
    const module=new WebAssembly.Module(Uint8Array.from(atob(wasm),c=>c.charCodeAt(0)));
    need(!WebAssembly.Module.imports(module).length);
    compiled=new WebAssembly.Instance(module).exports.delivery_flags;
    need(typeof compiled==="function");
    return compiled;
  }catch(e){
    if(!["SecurityError","CompileError"].includes(e.name))throw e;
    return compiled=null;
  }
}

export function inspectPacket(last,r,budget,observed){
  const engine=guardEngine(),flags=referenceFlags(last,r,budget);
  if(engine){
    const c=engine(+!!last,last?.seq??0,BigInt(last?.sent??0),r.seq,BigInt(r.sent),BigInt(r.received),BigInt(budget));
    need(c===flags,"C and JavaScript decisions differ. Discard this run.");
  }
  const next=flags?last:r;
  const expected=next?.seq??null;
  return {next,row:{...r,flags,expected,age:r.received-r.sent,wrong:observed&&expected!==r.shown}};
}

// The reference counts every arrival once even when it has two reasons.
export function runDelivery(input,budget=defaultBudget,gate="transport"){
  const {rows,observed}=input;
  need(Array.isArray(rows)&&rows.length>0&&rows.length<=maxRows&&typeof observed==="boolean");
  need(Number.isSafeInteger(budget)&&budget>=1&&budget<=maxBudget,"Invalid time limit.");
  need(gate==="transport"||(gate==="display"&&observed),"Display checks need a displayed_sequence column.");
  let last=null;
  const out=[],ages=[],rejected=[],mismatches=[];
  const counts={late:0,duplicate:0,reordered:0,reversed:0};
  for(const [i,r] of rows.entries()){
    need(Number.isSafeInteger(r.seq)&&r.seq>=0&&r.seq<=uint32&&Number.isSafeInteger(r.sent)&&r.sent>=0&&
        Number.isSafeInteger(r.received)&&r.received>=r.sent&&(!i||r.received>=rows[i-1].received)&&
        (observed?r.shown===null||Number.isSafeInteger(r.shown)&&r.shown>=0&&r.shown<=uint32:r.shown===null));
    const {next,row}=inspectPacket(last,r,budget,observed);
    last=next;out.push(row);ages.push(row.age);
    if(row.flags)rejected.push(i);
    if(row.wrong)mismatches.push(i);
    if(row.flags&LATE)counts.late++;
    if(row.flags&REPEAT)counts.duplicate++;
    if(row.flags&REORDERED)counts.reordered++;
    if(row.flags&TIME_REVERSED)counts.reversed++;
  }
  ages.sort((a,b)=>a-b);
  const failures=gate==="display"?mismatches:rejected;
  const p95=ages[Math.ceil(ages.length*.95)-1],peak=ages.at(-1);
  return {rows:out,observed,budget,gate,p95,peak,counts,rejected,mismatches,failures,pass:!failures.length};
}

// The only state this guard retains is the last accepted packet. Rebuild
// that state from one earlier arrival if a rejection needs it, then prove
// the same first failure by running the smaller stream from an empty state.
export function minimizeDelivery(original){
  if(original.pass)return null;
  const {rows,observed,budget,gate}=original,i=original.failures[0],bad=rows[i];
  const indices=[i];
  if(bad.flags&&bad.expected!==null){
    let j=i-1;
    while(j>=0&&rows[j].flags)j--;
    need(j>=0&&rows[j].seq===bad.expected,"Missing the accepted packet.");
    indices.unshift(j);
  }
  const input=indices.map(index=>{
    const {seq,sent,received,shown}=rows[index];
    return {seq,sent,received,shown};
  });
  const run=runDelivery({rows:input,observed},budget,gate);
  const last=run.rows.at(-1);
  need(!run.pass&&run.failures[0]===indices.length-1&&last.seq===bad.seq&&last.age===bad.age&&
    last.flags===bad.flags&&last.expected===bad.expected&&last.wrong===bad.wrong&&last.shown===bad.shown,
    "Could not reproduce the selected failure.");
  return {run,originalCount:rows.length,lines:indices.map(k=>k+2)};
}

export function deliveryReport(run){
  const {observed,budget,gate,pass,rows,counts,p95,peak,rejected,mismatches,failures}=run;
  const i=failures[0],r=rows[i];
  return {schema:"ecg-delivery-result/v1",check:gate,budget_us:budget,pass,packets:rows.length,
    p95_us:p95,max_us:peak,rejected:rejected.length,display_mismatches:observed?mismatches.length:null,
    reasons:counts,first:r?{csv_line:i+2,sequence:r.seq,sent_us:r.sent,received_us:r.received,
      age_us:r.age,flags:r.flags,expected_sequence:r.expected,...(observed?{displayed_sequence:r.shown}:{})}:null};
}

export function deliveryJUnit(run){
  const report=deliveryReport(run),f=report.first;
  const message=f?"CSV line "+f.csv_line+", sequence "+f.sequence+", age "+f.age_us+" us. "+
    (run.gate==="transport"?reasons(f.flags).join(" and "):
      "Displayed "+serial(f.displayed_sequence)+", expected "+serial(f.expected_sequence))+".":"";
  const suite="delivery."+run.gate;
  return '<?xml version="1.0" encoding="UTF-8"?>\n<testsuite name="'+suite+'" tests="1" failures="'+
    Number(!report.pass)+'" errors="0">\n  <testcase classname="ecg.delivery" name="'+run.gate+
    '">'+(f?'<failure message="'+message+'"/>':"")+'</testcase>\n</testsuite>\n';
}

// A log carries the full input. Recompute each decision, including both sides
// of the display comparison, before accepting the counts or the exit status.
export function parseDeliveryLog(text){
  const lines=linesOf(text),n=lines.length;
  let offset=0,elf=null;
  if(lines[0]==="SYSTEM QNX 8.0.0 x86pc"){
    need(/^ELF [0-9a-f]{64}$/.test(lines[1]),"Missing executable digest.");
    elf=lines[1].slice(4);offset=2;
  }
  const h=lines[offset].split(" "),qnx=h[2]==="QNX",kind=h[10];
  need(h.length===11&&h[0]==="DELIVERY"&&h[1]==="1"&&["demo","csv3","csv4"].includes(kind),"Invalid delivery header.");
  let info=null;
  if(qnx){
    need(/^8\.[0-9]{1,3}\.[0-9]{1,3}$/.test(h[3])&&(!elf||h[3]==="8.0.0"));
    const [monitor,sender,channel,connection]=h.slice(4,8).map(s=>integer(s,0x7fffffff));
    need(monitor>0&&sender>0&&monitor!==sender&&connection>=0x40000000);
    info={os:h[3],monitor,sender,channel,connection,elf};
  }else need(!elf&&h.slice(2,8).join(" ")==="HOST - - - - -");
  const budget=integer(h[8],maxBudget),gate=h[9],observed=kind==="csv4";
  need(n>=offset+3&&n<=maxRows+offset+2,"Incomplete or oversized delivery log.");
  const rows=[],ipc=[],labels=[];
  for(let i=offset+1;i<n-1;i++){
    const parts=lines[i].split(" ");
    need(parts.length===8&&parts[0]==="E"&&(observed||parts[4]==="-"),"Invalid delivery event.");
    const r=readRow(parts.slice(1,observed?5:4),observed,rows.at(-1),i+1);
    const ns=integer(parts[7]);
    need(qnx||ns===0,"Host runs do not measure QNX IPC.");
    rows.push(r);ipc.push(ns);labels.push(parts[5]+" "+parts[6]);
  }
  const run=runDelivery({rows,observed},budget,gate);
  for(const [i,r] of run.rows.entries())
    need(labels[i]===r.flags+" "+serial(r.expected),"Recorded decision differs at packet "+(i+1)+".");
  need(lines.at(-1)===["END",rows.length,run.rejected.length,run.mismatches.length,Number(!run.pass)].join(" "),
    "Delivery summary does not match the rows.");
  if(kind==="demo")need(rows.map(r=>r.seq).join(",")==="700,702,701,703,703,704,705,706");
  return {run,ipc,info,kind,raw:lines.join("\n")+"\n"};
}

// parseDeliveryLog has already verified each C decision independently.
// Tie that result to the exact stream and settings selected by the user.
export function matchDeliveryLog(run,log){
  need(run.gate===log.run.gate&&run.budget===log.run.budget,"The native log used a different limit or check.");
  need(run.observed===log.run.observed&&run.rows.length===log.run.rows.length,"The native log used a different input.");
  for(let i=0;i<run.rows.length;i++){
    const a=run.rows[i],b=log.run.rows[i];
    need(a.seq===b.seq&&a.sent===b.sent&&a.received===b.received&&a.shown===b.shown,
      "The native log used a different input at CSV line "+(i+2)+".");
  }
  return log;
}

// Compare what two receivers displayed for the same replay. Packet identity
// includes both clock readings and arrival position, even across wrap or repeats.
export function displayInput(raw){
  const log=raw.startsWith("DELIVERY ")||raw.startsWith("SYSTEM ")?parseDeliveryLog(raw):null;
  const input=log?.run??parsePackets(raw);
  need(input.observed,"Both builds need a displayed_sequence column. Record the screen after each arrival.");
  return {input,log,raw:log?.raw??packetCSV(input)};
}

export function compareDisplays(before,after,limit){
  const budget=limit??after.log?.run.budget??before.log?.run.budget??defaultBudget;
  const baseline=runDelivery(before.input,budget,"display"),candidate=runDelivery(after.input,budget,"display");
  const length=baseline.rows.length;
  need(length===candidate.rows.length,"Different lengths. Before has "+length+" arrivals and after has "+
    candidate.rows.length+". Replay the same packets in both builds.");
  const groups={new:[],remaining:[],fixed:[],changed:[]};
  for(let i=0;i<length;i++){
    const a=baseline.rows[i],b=candidate.rows[i];
    const field=a.seq!==b.seq?"sequence":a.sent!==b.sent?"sent_us":a.received!==b.received?"received_us":"";
    need(!field,"CSV line "+(i+2)+" has a different "+field+". Replay the same arrivals. Only displayed_sequence may change.");
    if(a.wrong&&b.wrong)groups.remaining.push(i);
    else if(a.wrong)groups.fixed.push(i);
    else if(b.wrong)groups.new.push(i);
    if(a.wrong||b.wrong)groups.changed.push(i);
  }
  function detail(i){
    if(i==null)return null;
    const a=baseline.rows[i],b=candidate.rows[i];
    const status=b.wrong?(a.wrong?"remaining":"new"):a.wrong?"fixed":"correct";
    return {csv_line:i+2,sequence:a.seq,before:a.shown,after:b.shown,expected:b.expected,status};
  }
  const report={schema:"ecg-display-comparison/v1",packets:length,budget_us:budget,
    before_mismatches:baseline.mismatches.length,after_mismatches:candidate.mismatches.length,
    new_mismatches:groups.new.length,fixed:groups.fixed.length,remaining:groups.remaining.length,
    first_new:detail(groups.new[0]),first_fixed:detail(groups.fixed[0]),first_remaining:detail(groups.remaining[0])};
  const selected=groups.new[0]??groups.remaining[0]??groups.fixed[0]??0;
  return {report,groups,detail,selected,before,after,baseline,candidate,budget};
}

// An identical wrong answer is a shared failure. A difference can also be
// present when both receivers are wrong. Keep parity separate from correctness.
export function platformDifferences(pair){
  const mismatched=pair.groups.changed.filter(i=>pair.baseline.rows[i].shown!==pair.candidate.rows[i].shown);
  return {count:mismatched.length,first:mismatched[0]??null};
}

export function displayChanges(pair){
  const header=pair.layout?"csv_line,sequence,host,qnx,expected,mismatch,same_display\n":
    "csv_line,sequence,before,after,expected,status\n";
  return header+pair.groups.changed.map(i=>{
    const r=pair.detail(i);
    const status=pair.layout?[{new:"qnx_only",fixed:"host_only",remaining:"both"}[r.status],+(r.before===r.after)]:[r.status];
    return [r.csv_line,r.sequence,serial(r.before),serial(r.after),serial(r.expected),...status].join(",")+"\n";
  }).join("");
}

// Portable reports retain numeric traces only. A decimal length prefix keeps
// both native logs unambiguous without including paths or application names.
const pairHeader="DISPLAY PAIR 1\n";
export const maxEmbedded=2*maxFile+64;
export function displayPairText({before,after,budget,layout=""}){
  // The optional role labels contain no paths, source code or user-supplied text.
  need(["","platform","target","target-fixed"].includes(layout));
  return pairHeader+budget+" "+before.raw.length+(layout?" "+layout:"")+"\n"+before.raw+after.raw;
}
export function savedDisplayPair(raw){
  if(!raw.startsWith(pairHeader))return null;
  const pos=raw.indexOf("\n",pairHeader.length);
  need(pos>pairHeader.length&&pos<pairHeader.length+32);
  const fields=raw.slice(pairHeader.length,pos).split(" ");
  need(fields.length===2||fields.length===3);
  const budget=integer(fields[0],maxBudget),n=integer(fields[1],maxFile);
  const a=displayInput(raw.slice(pos+1,pos+1+n)),b=displayInput(raw.slice(pos+1+n));
  const pair=compareDisplays(a,b,budget);
  if(fields.length===3)pair.layout=fields[2];
  need(displayPairText(pair)===raw,"Invalid saved comparison.");
  return pair;
}

export async function deliveryProof(raw,digest=sha256){
  const text=raw.replaceAll("\r\n","\n");
  need(text.length<32000&&await digest(text)===deliveryHash,"Could not verify the bundled QNX run.");
  const obj=JSON.parse(text);
  need(obj.schema==="ecg-delivery/v1"&&await digest(obj.source)===obj.source_sha256);
  const records={};
  for(const name of ["demo","safe","bug","bridge","regressed"]){
    const log=parseDeliveryLog(obj[name==="bridge"?"browser":name]);
    need(log.info?.elf===obj.elf_sha256);
    records[name]=log;
  }
  const {demo,safe,bug,bridge}=records;
  need(bridge.kind==="csv3"&&bridge.run.rejected.join(",")==="19"&&bridge.run.rows[19].expected===20);
  need(await digest(packetCSV(bridge.run))===obj.browser_csv_sha256);
  need(demo.kind==="demo"&&demo.run.rejected.join(",")==="2,4,6"&&demo.run.gate==="transport");
  need(safe.run.pass&&!bug.run.pass&&safe.run.gate==="display"&&bug.run.gate==="display"&&
    packetCSV({...safe.run,observed:false})===packetCSV({...bug.run,observed:false}));
  const change=compareDisplays(displayInput(bug.raw),displayInput(records.regressed.raw));
  need(change.report.first_new?.csv_line===5&&change.report.first_fixed?.csv_line===4&&
    change.report.after_mismatches===1&&records.regressed.run.gate==="display");
  const receiver=obj.receiver;
  need(receiver.schema==="ecg-receiver/v1"&&/^[0-9a-f]{64}$/.test(receiver.elf_sha256));
  need(receiver.files["delivery.c"]===obj.source_sha256);
  for(const k of ["bug","regressed","safe"]){
    need(receiver.runs[k]==="SYSTEM QNX 8.0.0 x86pc\nELF "+receiver.elf_sha256+"\n"+packetCSV(records[k].run),
      "The receiver output differs from the QNX monitor input.");
  }
  const platform=obj.platform;
  need(platform.schema==="ecg-platform/v1"&&platform.host==="Windows x64");
  const good=await digest(packetCSV(safe.run)),stuck=await digest(packetCSV(records.regressed.run));
  const before=await digest(packetCSV(bug.run));
  for(const key of ["fault","fixed"]){
    const run=platform[key],ok=key==="fixed";
    need(run.schema==="ecg-receiver-run/v1"&&run.packets===4&&run.budget_us===defaultBudget&&
      run.input_sha256===before&&run.previous_display===true&&run.pass===ok&&run.same_display===ok&&
      run.host.csv_sha256===good&&run.host.pass&&run.host.display_mismatches===0&&
      run.qnx.csv_sha256===(ok?good:stuck)&&run.qnx.pass===ok&&run.qnx.display_mismatches===+!ok&&
      run.qnx.system==="QNX 8.0.0 x86pc"&&run.sources["delivery.c"]===obj.source_sha256&&
      run.sources["receiver.h"]===(ok?receiver.files["receiver.h"]:await digest(platform.header))&&
      [run.host,run.qnx].every(x=>/^[0-9a-f]{64}$/.test(x.program_sha256)),
      "The platform results do not match the recorded outputs.");
    const row=run.first_difference;
    need(ok?row===null:row.csv_line===5&&row.sequence===73&&row.host==="73"&&row.qnx==="72");
  }
  return {records,source:obj.source,sourceHash:obj.source_sha256,receiver,platform};
}

// Only metadata or a parsed text log is embedded. Uploaded content never
// becomes executable code, a URL parameter or an analytics event.
const dataTag='<script id="delivery-import" type="application/octet-stream" data-digest=""></script>';
export function deliveryParams(run,index=run.failures[0]??0){
  need(Number.isInteger(index)&&index>=0&&index<run.rows.length);
  return new URLSearchParams({view:"simulation",panel:"delivery",packet:String(index+1),
    limit:String(run.budget),gate:run.gate});
}
export async function embedDelivery(page,raw,digest=sha256){
  need(page.split(dataTag).length===2&&
    page.includes('<meta name="delivery-record" content="'+deliveryHash+'">'),"Build a new portable viewer.");
  need(typeof raw==="string"&&raw.length<=(raw.startsWith(pairHeader)?maxEmbedded:maxFile)&&/^[\x20-\x7e\n]+$/.test(raw));
  const signature=await digest(raw);
  need(/^[a-f0-9]{64}$/.test(signature));
  return page.replace(dataTag,'<script id="delivery-import" type="application/octet-stream" data-digest="'+
    signature+'">'+btoa(raw)+'</script>');
}
export async function pinDelivery(page,run,raw,digest=sha256,index){
  const slot='data-offline-start=""';
  need(page.split(slot).length===2,"Use the original portable viewer.");
  const s=encodeURIComponent(deliveryParams(run,index).toString());
  return embedDelivery(page.replace(slot,'data-offline-start="'+s+'"'),raw,digest);
}
