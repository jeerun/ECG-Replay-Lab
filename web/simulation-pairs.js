// Compare display rules against both verified QNX monitor logs. Keep one
// decision per publication. Five 4 ms display ticks share each 20 ms pair.
import {channels,linkOf,MATCH,step,endMs,events} from "./signal-link-data.js";
import {inspectPacket,toDigit} from "./organ-sensor-data.js";
import {matchesValue} from "./native-pair.js";
import {sha256} from "./organ-data.js";

export const pairReceipt="qnx-lung-pairs.json";
const receiptHash="2b379368c3b77b31557a45d47bc92478547ebd16248e252c33fbd574ed6a13ff";

export const pairPeriod=channels[2].step;
export const pairRules=[
  {id:"total",label:"Total only",text:"Compare rounded totals with the reference. Swapping the inputs leaves the sum unchanged."},
  {id:"channels",label:"Channel IDs",text:"Check that each input came from its own side. A correct ID can still carry an old sample."},
  {id:"rows",label:"IDs + rows",text:"Also check the source row. A single changed bit can still hide behind a rounded value."},
  {id:"exact",label:"All fields",text:"Match channel, source PID, sequence, source row and full payload against the replay fixture."}
];
const modes=["clean","faults"];
const link=linkOf[2];
const faults=events.filter(e=>e.slot===2||e.slot===3);

function accept(rule,[l,r],[a,b]){
  if(!a||!b)return false;
  switch(rule){
    case "total":return toDigit(l.q+r.q)===toDigit(a.q+b.q);
    case "channels":return l.slot===a.slot&&r.slot===b.slot;
    case "rows":return l.slot===a.slot&&r.slot===b.slot&&l.row===a.row&&r.row===b.row;
    case "exact":return !inspectPacket(l,a)&&!inspectPacket(r,b);
    default:throw Error("Unknown pair rule.");
  }
}

const sides=p=>[p[2],p[3]];
export function pairStudy(proof){
  const samples=[];
  for(let ms=0;ms<=endMs;ms+=pairPeriod){
    const index=ms/step;
    const expected=sides(proof.runs.clean.rows[index].expected);
    const runs=modes.map(mode=>{
      const rows=proof.runs[mode].rows,row=rows[index],seen=sides(row.seen);
      const good=row.results[link]===MATCH;
      for(let i=index;i<index+pairPeriod/step;i++){
        const tick=rows[i];
        if(tick.ms!==i*step||tick.results[link]!==row.results[link]||
          [2,3].some(k=>inspectPacket(expected[k-2],tick.expected[k])||
            !seen[k-2]||inspectPacket(seen[k-2],tick.seen[k])))
          throw Error("Lung publication changed between ticks.");
      }
      return {good,seen,mode};
    });
    samples.push({ms,expected,runs});
  }
  const scores=pairRules.map(rule=>{
    let errors=0,missed=0,hidden=0;
    const cases=faults.map(({id,start,end,title})=>({id,start,end,title,total:0,missed:0,first:null,marks:[]}));
    for(const sample of samples)for(const run of sample.runs){
      const pass=accept(rule.id,sample.expected,run.seen);
      if(run.good){
        if(!pass)hidden++;
        continue;
      }
      errors++;
      const e=cases.find(e=>sample.ms>=e.start&&sample.ms<e.end);
      if(!e||run.mode!=="faults")throw Error("Unrecognized lung failure in capture.");
      e.total++;e.marks.push(pass);
      if(pass){e.missed++;missed++;e.first??=sample.ms;}
    }
    const first=cases.find(e=>e.first!==null)?.first??null;
    return {...rule,cases,errors,missed,hidden,first,count:samples.length*modes.length};
  });
  return {hash:proof.hash,samples,scores};
}

export function pairLine(score){
  const {id,count,errors,missed,hidden,first}=score;
  return `${id} pairs=${count} bad=${errors} missed=${missed} hidden=${hidden} first_ms=${first??-1}`;
}

// Reconstruct every native line and exit status before presenting a match.
// Imported captures use their own fixture and never inherit this receipt.
export async function verifyPairLog(text,study,{digest=sha256,bundled=true}={}){
  const invalid=()=>{throw Error("Pair test receipt did not match the replay.");};
  if(typeof text!=="string"||text.length>5000)invalid();
  const normalized=text.replaceAll("\r\n","\n");
  if(bundled&&await digest(normalized)!==receiptHash)invalid();
  const data=JSON.parse(normalized);
  const elf=data?.qnx?.[1];
  if(typeof elf!=="string"||!/^ELF [a-f0-9]{64}$/.test(elf))invalid();
  const lines=study.scores.map(pairLine);
  const exit=s=>s.missed||s.hidden?"EXIT 1":"EXIT 0";
  const host=[...study.scores.flatMap((s,i)=>[lines[i],exit(s)]),...lines,exit(study.scores.at(-1))];
  if(!matchesValue(data,{schema:"ecg-lung-pairs/v1",capture_sha256:study.hash,
    source_sha256:await digest(pairCode(study)),host,qnx:["SYSTEM QNX 8.0.0 x86pc",elf,...host]}))invalid();
  return data;
}

// Emit a closed C fixture. All modes use the same source file so the hash
// checked against a native run also identifies the download for every rule.
export function pairCode(study){
  if(!/^[0-9a-f]{64}$/.test(study.hash))throw Error("Invalid capture digest.");
  const value=x=>{
    if(!Number.isSafeInteger(x)||x<0)throw Error("Unexpected packet field.");
    return x;
  };
  const packet=p=>"{" + [p.slot,p.pid,p.seq,p.row].map(value).join(",")+","+value(p.q)+"LL}";
  const pair=packets=>"{"+packets.map(packet).join(",")+"}";
  const rows=study.samples.map(({ms,expected,runs:[clean,fault]})=>{
    if(!clean.good||!accept("exact",expected,clean.seen))throw Error("Bad control publication.");
    return `    {${value(ms)},${pair(expected)},${pair(fault.seen)},${Number(fault.good)}}`;
  });
  return `/* ECG Replay Lab | two-channel receiver regression | synthetic input only
 * QNX monitor capture SHA-256: ${study.hash}
 * Host: cc -std=c11 -O2 lung-pairs.c -o lung-pairs
 * QNX:  qcc -Vgcc_ntox86_64 -std=c11 -O2 lung-pairs.c -o lung-pairs
 * Run:  ./lung-pairs [total|channels|rows|exact|all]
 * A single rule returns 1 on any disagreement with the QNX monitor, 0
 * on agreement. The default is exact. "all" reports every rule and uses
 * the exact rule for the exit status. Use 2 for command line errors.
 * Input unit: 10^-8 mL. Each record supplies one clean pair (also the
 * known reference), one pair from the injected run and its monitor bit.
 * To test another receiver, replace accept_pair or add a rule below.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

struct packet { int channel, pid, sequence, row; int64_t q; };
struct publication {
    int ms;
    struct packet expected[2], observed[2];
    int release;
};
enum rule { TOTAL, CHANNELS, ROWS, EXACT, COUNT };
static const char *const names[] = { "total", "channels", "rows", "exact" };
enum { PUBLICATIONS = ${rows.length} };
static const struct publication data[PUBLICATIONS];

static int64_t rounded(const struct packet p[2]) {
    return (p[0].q + p[1].q + 5000000LL) / 10000000LL;
}

static int accept_pair(enum rule rule, const struct packet ref[2], const struct packet in[2]) {
    int i;
    if (rule == TOTAL) return rounded(ref) == rounded(in);
    for (i = 0; i < 2; ++i) {
        if (in[i].channel != ref[i].channel) return 0;
        if (rule >= ROWS && in[i].row != ref[i].row) return 0;
        if (rule == EXACT && (in[i].pid != ref[i].pid ||
            in[i].sequence != ref[i].sequence || in[i].q != ref[i].q)) return 0;
    }
    return 1;
}

static int test(enum rule rule) {
    int i, k, missed = 0, hidden = 0, bad = 0, first = -1;
    const int count = PUBLICATIONS;
    for (i = 0; i < count; ++i) {
        const struct publication *p = &data[i];
        for (k = 0; k < 2; ++k) {
            const int good = k ? p->release : 1;
            const int pass = accept_pair(rule, p->expected, k ? p->observed : p->expected);
            if (!good) {
                ++bad;
                if (pass) {
                    ++missed;
                    if (first < 0) first = p->ms;
                }
            } else if (!pass) ++hidden;
        }
    }
    printf("%s pairs=%d bad=%d missed=%d hidden=%d first_ms=%d\\n",
           names[rule], 2 * count, bad, missed, hidden, first);
    return missed || hidden;
}

int main(int argc, char **argv) {
    int i;
    if (argc == 1) return test(EXACT);
    if (argc == 2 && strcmp(argv[1], "all") == 0) {
        for (i = 0; i < EXACT; ++i) (void)test((enum rule)i);
        return test(EXACT);
    }
    if (argc == 2)
        for (i = 0; i < COUNT; ++i)
            if (strcmp(argv[1], names[i]) == 0) return test((enum rule)i);
    fputs("Use total, channels, rows, exact or all.\\n", stderr);
    return 2;
}

static const struct publication data[PUBLICATIONS] = {
${rows.join(",\n")}
};
`;
}
