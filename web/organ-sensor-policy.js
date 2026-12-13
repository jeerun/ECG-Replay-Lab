// Project the captured monitor masks onto candidate field checks. This is
// a host-side policy experiment, not a new QNX run for each UI change.
import {requireEvidence as check} from "./native-pair.js";
import {observe,reference,inspectPacket,hiddenMismatch,probes,mutatePacket,sweeps,human} from "./organ-sensor-data.js";

export const strict=62;
export const fieldNames=["Channel","Source PID","Sequence","Row","Payload"];

function popcount(bits){
  let n=0;
  while(bits){bits&=bits-1;n++;}
  return n;
}
export function policyScore(report,bits){
  check(Number.isInteger(bits)&&bits>=0&&bits<=strict&&bits%2===0,"Invalid field mask.");
  let missed=0;
  for(let i=1;i<64;i++)if(!(i&bits))missed+=report.histogram[i];
  return {bits,missed,caught:report.wrong-missed,mutationsMissed:(5-popcount(bits))*157500};
}

export function leastChecks(report){
  let best=strict;
  for(let bits=0;bits<=strict;bits+=2){
    if(popcount(bits)<popcount(best)&&!policyScore(report,bits).missed)best=bits;
  }
  return best;
}

export function witness(tables,state,report,bits){
  if(!policyScore(report,bits).missed)return null;
  for(let idx=0;idx<report.mask.length;idx++){
    const m=report.mask[idx];
    if(m===0||m&bits)continue;
    const slot=idx%6,ms=4*Math.floor(idx/6);
    const ref=reference(tables,ms,slot),seen=observe(tables,ms,state.mode,slot,ref);
    if(hiddenMismatch(ref,seen))return {ms,slot};
  }
  throw Error("No matching counterexample.");
}

export function policyCases(tables,state,bits){
  check(Number.isInteger(bits)&&bits>=0&&bits<=strict&&bits%2===0,"Invalid field mask.");
  const {ms,slot,mode}=state;
  const ref=reference(tables,ms,slot),seen=observe(tables,ms,mode,slot,ref);
  return [ref,seen,...sweeps.map((_,i)=>mutatePacket(ref,i))].map((actual,i)=>{
    const mask=inspectPacket(ref,actual);
    const valid=mask===0,accepted=Boolean(hiddenMismatch(ref,actual)&&!(mask&bits));
    return {name:["control","selected",...sweeps][i],ref,actual,mask,accepted,valid,pass:accepted===valid};
  });
}

export function unitJUnit(cases){
  const failures=cases.filter(c=>!c.pass).length;
  return `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="Packet guard" tests="8" failures="${failures}" errors="0">
${cases.map(c=>'  <testcase classname="guard" name="'+c.name+'">'+(c.pass?'':'<failure message="Accepted an incorrect packet"/>')+'</testcase>').join("\n")}
</testsuite>
`;
}

function literal(p){
  if(p===null)return "{-1, 0, 0, 0, 0LL}";
  const values=[p.slot,p.pid,p.seq,p.row,p.q];
  const limits=[6,2147483648,26250,250,100000000000];
  check(values.every((v,k)=>Number.isSafeInteger(v)&&v>=0&&v<limits[k]),"Packet is outside the supported test range.");
  return "{"+values.join(", ")+"LL}";
}
const flags=["CHANNEL","PID","SEQUENCE","ROW","PAYLOAD"];
export function unitSource(tables,state,bits){
  const {ms,slot}=state;
  check(Number.isInteger(ms)&&ms>=0&&ms<105000&&ms%4===0&&Number.isInteger(slot)&&slot>=0&&slot<6,
    "Invalid packet location.");
  const tests=policyCases(tables,state,bits);
  const label=probes[slot].id;
  return `/* ECG Replay Lab | ${label} at ${ms} ms | synthetic software test.
 * Host   cc -std=c11 -O2 packet.c -o packet
 * QNX    qcc -Vgcc_ntox86_64 -std=c11 -O2 packet.c -o packet
 * The two commands build for different targets. Run on the matching OS.
 * ./packet --case   tests only the observed packet
 * ./packet          adds one valid control and six isolated mutations
 * ./packet --strict runs all eight checks with all fields enabled
 * Exit 0 matches the reference, 1 disagrees, 2 indicates misuse.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* Change a 0 to 1, then rebuild or open the file in Test a guard. */
${flags.map((key,i)=>"#define CHECK_"+key+" "+Number(Boolean(bits&(2<<i)))).join("\n")}

enum { CHANNEL = 2, PID = 4, SEQ = 8, ROW = 16, PAYLOAD = 32 };
struct packet { int channel, pid, seq, row; int64_t q; };
struct test { const char *name; struct packet in; int valid; };
static const struct packet ref = ${literal(tests[0].ref)};
static const struct test cases[] = {
${tests.map(c=>'    {"'+c.name+'", '+literal(c.actual)+', '+Number(c.valid)+'},').join("\n")}
};

static int64_t tenths(int64_t q)
{
    return (q + 5000000) / 10000000;
}

/* Replace this predicate with your host or target guard. */
static int accept_packet(const struct packet *p, unsigned checks)
{
    if (p->channel < 0 || tenths(p->q) != tenths(ref.q)) return 0;
    if ((checks & CHANNEL) && p->channel != ref.channel) return 0;
    if ((checks & PID) && p->pid != ref.pid) return 0;
    if ((checks & SEQ) && p->seq != ref.seq) return 0;
    if ((checks & ROW) && p->row != ref.row) return 0;
    if ((checks & PAYLOAD) && p->q != ref.q) return 0;
    return 1;
}

int main(int argc, char **argv)
{
    const int one = argc == 2 && !strcmp(argv[1], "--case");
    const int strict = argc == 2 && !strcmp(argv[1], "--strict");
    const unsigned checks = strict ? 62u :
        (CHECK_CHANNEL * CHANNEL | CHECK_PID * PID | CHECK_SEQUENCE * SEQ |
         CHECK_ROW * ROW | CHECK_PAYLOAD * PAYLOAD);
    int i, failures = 0;
    if (argc != 1 && !one && !strict) return 2;
    for (i = 0; i < 8; ++i) {
        int ok;
        if (one && i != 1) continue;
        ok = accept_packet(&cases[i].in, checks) == cases[i].valid;
        if (!ok) ++failures;
        printf("%s %s\\n", ok ? "PASS" : "FAIL", cases[i].name);
    }
    if (fflush(stdout) || ferror(stdout)) return 2;
    return failures ? 1 : 0;
}
`;
}
export function testSummary(cases){
  return cases.map(c=>(c.pass?"PASS ":"FAIL ")+c.name+"\n").join("");
}

export function policyFor(value,report){
  if(value==="display")return 0;
  if(value==="replay")return leastChecks(report);
  if(value==="strict")return strict;
  const fields=value.split(",");
  check(fields.length===new Set(fields).size&&fields.every(s=>sweeps.indexOf(s)>0),
    "Choose display, replay, strict or a list of channel,pid,sequence,row,payload.");
  return fields.reduce((mask,key)=>mask|(1<<sweeps.indexOf(key)),0);
}

export function currentDifference(tables,state,bits){
  const {ref,actual,pass,valid}=policyCases(tables,state,bits)[1];
  if(valid)return "Valid packet accepted.";
  if(!pass)return "Both labels read "+human(ref.q)+". The guard accepts the wrong packet.";
  if(!actual)return "Packet missing. The guard rejects it.";
  return "Mismatch caught. The guard rejects the wrong packet.";
}

// Treat C as data. Accept only the generated source for this stream with
// five binary options changed. Reconstruct and check every other character.
export const maxUnitBytes=8192;
export function readUnit(tables,mode,text){
  const bad="Use a generated C test for this stream. Only the five CHECK_ switches may change.";
  check(typeof text==="string"&&text.length<=maxUnitBytes,bad);
  const code=text.replaceAll("\r\n","\n");
  const header=code.match(/^\/\* ECG Replay Lab \| (\w+) at (\d+) ms \|/);
  check(!!header,bad);
  const slot=probes.findIndex(p=>p.id===header[1]),ms=Number(header[2]);
  check(slot>=0&&Number.isInteger(ms)&&ms<105000&&ms%4===0,bad);
  const lines=code.split("\n");
  let bits=0;
  const settings=flags.map((name,i)=>{
    const prefix="#define CHECK_"+name+" ";
    const index=lines.findIndex(s=>s.startsWith(prefix));
    check(index>=0,bad);
    const enabled=lines[index]===prefix+"1";
    if(enabled)bits|=2<<i;
    return {name,enabled,line:index+1,column:prefix.length+1};
  });
  const state={mode,ms,slot};
  check(code===unitSource(tables,state,bits),bad);
  return {state,bits,settings};
}

export function unitFixture(tables,state,bits){
  const cases=policyCases(tables,state,bits);
  return {ms:state.ms,slot:state.slot,bits,source:unitSource(tables,state,bits),one:testSummary([cases[1]]),
    normal:testSummary(cases),strict:testSummary(policyCases(tables,state,strict))};
}

export function unitFixtures(tables,report){
  const min=leastChecks(report);
  return report.events.flatMap(({start:ms,slot})=>[0,min,strict].map(bits=>
    unitFixture(tables,{mode:"faults",ms,slot},bits)));
}

export const unitFile="qnx-sensor-tests.json";
const testsHash="10e0c38fc034053e42e89fb000d4d3fa5c981181930e8227faa92827a22f1bb8";
export async function verifyUnits(tables,report,raw,digest){
  const bad="QNX packet-test records disagree with the generated programs.";
  check(typeof raw==="string"&&raw.length<=18000,bad);
  const text=raw.replaceAll("\r\n","\n");
  check(await digest(text)===testsHash,bad);
  const doc=JSON.parse(text),fixtures=unitFixtures(tables,report);
  check(doc.schema==="ecg-packet-tests/v1"&&doc.system==="QNX 8.0.0 x86pc"&&
    doc.runs.length===21&&fixtures.length===21,bad);
  await Promise.all(fixtures.map(async (item,i)=>{
    const r=doc.runs[i];
    check(r.ms===item.ms&&r.slot===item.slot&&r.bits===item.bits&&/^[0-9a-f]{64}$/.test(r.executable_sha256)&&
      await digest(item.source)===r.source_sha256&&Array.isArray(r.exit)&&r.exit.length===3,bad);
    let output="SYSTEM "+doc.system+"\nELF "+r.executable_sha256+"\n";
    for(const [j,s] of [item.one,item.normal,item.strict].entries()){
      const code=Number(s.includes("FAIL"));
      check(r.exit[j]===code,bad);
      output+=s+"EXIT "+code+"\n";
    }
    check(await digest(output)===r.stdout_sha256,bad);
  }));
  return {text,runs:doc.runs};
}
