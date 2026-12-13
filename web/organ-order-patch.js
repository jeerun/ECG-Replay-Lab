// Compare both builds at every callback against the same recorded QNX C
// renderer. A fixed screen and a new error must never cancel one another.
import {requireEvidence as check,sameKeys,matchesValue} from "./native-pair.js";
import {rank,swap,ticket,observations,reportFor,defaultTrial,holdOnePaint} from "./organ-order.js";
import {caseSource,frameCase,prefixTranscript} from "./organ-order-case.js";
import {adapterBody,orderCTest,sampleLiteral} from "./organ-order-c.js";
import {orderSamples} from "./organ-order-tools.js";
import {sha256} from "./organ-data.js";

const indices=Array.from({length:6},(_,i)=>i);
const same=()=>({matches:0,fixed:0,regressed:0,unresolved:0,changedWrong:0});
const bad=(v,side)=>v.unresolved+(side==="before"?v.fixed:v.regressed);
const counts=()=>({orders:0,screens:0,byReply:indices.map(()=>0)});

// Look for a single reply position and revision that predicts *every*
// mismatching order, including the absence of failures on its complement.
// This is a statement about the finite experiment, not a scheduling claim.
function pattern(rows,side){
  const failing=rows.filter(r=>bad(r,side)>0);
  if(!failing.length||failing.length===rows.length)return null;
  for(const at of indices){
    const rev=failing[0].order[at]<3?"A":"B";
    if(rows.every(r=>(bad(r,side)>0)===((r.order[at]<3?"A":"B")===rev)))
      return {reply:at+1,revision:rev,orders:failing.length};
  }
  return null;
}

// A one-swap witness is stronger than an aggregate count. Both callbacks
// have the same completed input set, the same previous screens, the same
// expected screen and the same wrong one. The two builds trade places.
function adjacentPair(rows,before,after,control){
  for(let j=1;j<6;j++){
    for(let i=j-1;i>=0;i--){
      for(const a of rows){
        if(a.steps[j]!=="fixed"||a.steps.slice(0,j).some(k=>k!=="matches"))continue;
        const b=rows[swap(a.order,i)-1];
        if(b.steps[j]!=="regressed"||b.steps.slice(0,j).some(k=>k!=="matches"))continue;
        const history=n=>control.results[n-1].frames.slice(0,j+1).join("");
        const wrong=before.results[a.n-1].frames[j];
        if(history(a.n)!==history(b.n)||wrong!==after.results[b.n-1].frames[j])continue;
        return {fixed:a.n,regressed:b.n,step:j+1,left:i+1,right:i+2,
          wrong,expected:control.results[a.n-1].frames[j]};
      }
    }
  }
  return null;
}

// A second deterministic host fault for the demo. Moving the delay to an
// adjacent measured order changes no QNX input or reference observation.
export const shiftedTrial=34;
export function shiftedPaint(study,side="after"){
  const original=study.trials[defaultTrial-1];
  check(["before","after"].includes(side)&&swap(original.order,3)===shiftedTrial,
    "Expected the neighboring orders 34 and 36.");
  const frames=study.trials.map(t=>t.screens.versioned.slice());
  const row=frames[shiftedTrial-1];
  check(row[3]==="AAA"&&row[4]==="BBB"&&row[5]==="BBB","Unexpected second paint sequence.");
  row[4]=row[3];
  return {before:holdOnePaint(study),after:reportFor(study,"observed",frames),side};
}

export function compareBuilds(study,before,after,reference){
  const {row,report}=reference;
  check(study.capture>=0 && row.policy==="versioned" && row.capture_sha256===study.hash &&
    [before,after,report].every(r=>r.hash===study.hash&&r.results.length===720),
    "Use two builds and the QNX reference from one recorded run.");
  const total=same(),first={},summary={before:counts(),after:counts()};
  const groups=indices.map(slot=>({last:ticket(slot),trials:[],before:0,after:0}));
  const rows=study.trials.map(({n,order},i)=>{
    const item={n,order,...same(),steps:[]};
    const group=groups[order[5]];
    group.trials.push(n);
    for(const j of indices){
      const a=before.results[i].frames[j],b=after.results[i].frames[j],expected=report.results[i].frames[j];
      const kind=a===expected?b===expected?"matches":"regressed":b===expected?"fixed":"unresolved";
      item.steps.push(kind);
      item[kind]++;total[kind]++;
      if(kind!=="matches"){
        const delta={trial:n,step:j+1,order,input:ticket(order[j]),before:a,after:b,expected};
        first[kind]??=delta;
        if(kind==="unresolved"&&a!==b){
          item.changedWrong++;total.changedWrong++;
          first.changedWrong??=delta;
        }
      }
      if(a!==expected)summary.before.byReply[j]++;
      if(b!==expected)summary.after.byReply[j]++;
    }
    for(const side of ["before","after"]){
      const errors=bad(item,side);
      if(errors){summary[side].screens+=errors;summary[side].orders++;group[side]++;}
    }
    return item;
  });
  for(const side of ["before","after"])summary[side].pattern=pattern(rows,side);
  const example=first.regressed??first.changedWrong??first.unresolved??first.fixed??null;
  const adjacent=total.regressed&&total.fixed?adjacentPair(rows,before,after,report):null;
  return {total,first,summary,groups,rows,example,adjacent};
}

export const differentAt=(row,side,j)=>row.steps[j]==="unresolved"||
  row.steps[j]===(side==="before"?"fixed":"regressed");

// Prefer transposing the nearest pair that flips the result while leaving
// the longest possible leading sequence untouched. Some files have no such
// witness. Never substitute an unmeasured order.
export function swapWitness(rows,n,side){
  const here=rows[n-1],failed=bad(here,side)>0;
  for(let i=4;i>=0;i--){
    for(let j=i+1;j<6;j++){
      const order=[...here.order];
      [order[i],order[j]]=[order[j],order[i]];
      const other=rows[rank(order.join(""))-1];
      if((bad(other,side)>0)!==failed)return {trial:other.n,left:i+1,right:j+1};
    }
  }
  return null;
}

// One executable edit. The generated adapter name also changes so applying
// the patch reproduces the *exact bytes* of the C source used on QNX.
export function revisionPatch(study){
  const before=orderCTest(study,"batch").split("\n"),after=orderCTest(study,"versioned").split("\n");
  const edits=before.flatMap((s,i)=>s===after[i]?[]:[i]);
  check(before.length===after.length && edits.length===2 &&
    before[edits[0]]==="/* Begin adapter: batch */" && before[edits[1]].trim()==="if (*bits == 7u)",
    "The renderer changed. Check the patch context.");
  const lines=["--- a/renderer.c","+++ b/renderer.c"];
  for(const i of edits){
    lines.push("@@ -"+(i-2)+",7 +"+(i-2)+",7 @@",
      ...before.slice(i-3,i).map(s=>" "+s),"-"+before[i],"+"+after[i],...before.slice(i+1,i+4).map(s=>" "+s));
  }
  return lines.join("\n")+"\n";
}

export async function buildDelta(study,before,after,reference,digest=sha256){
  const {total,first,summary,groups,rows,adjacent}=compareBuilds(study,before,after,reference);
  const hashes=await Promise.all([before,after].map(r=>digest(observations(study,r))));
  return JSON.stringify({schema:"ecg-frame-changes/v1",capture_sha256:study.hash,
    reference_frames_sha256:reference.row.frames_sha256,
    before_frames_sha256:hashes[0],after_frames_sha256:hashes[1],screens:4320,
    total,first,summary,adjacent,byFinalReply:groups.map(({last,before,after,trials})=>({last,before,after,orders:trials.length})),
    differences:rows.flatMap(({n,steps,order})=>steps.flatMap((kind,j)=>kind==="matches"?[]:[
      {trial:n,step:j+1,order,input:ticket(order[j]),kind,before:before.results[n-1].frames[j],
       after:after.results[n-1].frames[j],expected:reference.report.results[n-1].frames[j]}
    ]))})+"\n";
}

export const patchFile="qnx-patch.json";
const pinned="9dad076013d5135a0aabf9c9ab8683df4ea26fb02947d6e272f8c7a10db100cc";

// This is a separate execution of the exported kit, including git apply.
// Check the executable identities against the earlier QNX C references.
export async function readPatchProof(studies,references,text,digest=sha256,expected=pinned){
  const error="Could not verify the QNX patch replay.";
  const body=text.replace(/\r\n/g,"\n");
  check(body.length<=16384&&(expected===null||await digest(body)===expected),error);
  const doc=JSON.parse(body);
  check(sameKeys(doc,{schema:0,system:0,runs:0})&&doc.schema==="ecg-patch-verify/v1"&&
    doc.system==="QNX 8.0.0 x86pc"&&studies.length===2&&Array.isArray(doc.runs)&&doc.runs.length===2,error);
  for(const [i,run] of doc.runs.entries()){
    const study=studies[i],ref=references[i],before=reportFor(study,"batch");
    check(study.capture===i&&sameKeys(run,{run:0,capture_sha256:0,patch_sha256:0,prefix:0,before:0,after:0,swap:0})&&
      run.run===i+1&&run.capture_sha256===study.hash&&run.patch_sha256===await digest(revisionPatch(study)),error);
    for(const [side,key] of [["before","batch"],["after","versioned"]]){
      const {policy,source_sha256,frames_sha256,exit,stdout,guest_elf_sha256}=ref[key].row;
      check(matchesValue(run[side],{policy,source_sha256,frames_sha256,exit,stdout,executable_sha256:guest_elf_sha256}),error);
    }
    const prefix=run.prefix;
    check(sameKeys(prefix,{source_sha256:0,executable_sha256:0,checks:0})&&
      typeof prefix.executable_sha256==="string"&&/^[0-9a-f]{64}$/.test(prefix.executable_sha256)&&
      prefix.source_sha256===await digest(caseSource(study,before,ref.versioned,defaultTrial))&&
      Array.isArray(prefix.checks)&&prefix.checks.length===3,error);
    for(const [index,renderer] of ["batch","batch","control"].entries()){
      const limit=index?6:5;
      check(matchesValue(prefix.checks[index],{limit,renderer,exit:Number(index===1),
        stdout:prefixTranscript(study,before,ref.versioned,renderer,limit)}),error);
    }
    const witness=run.swap,pair=shiftedPaint(study);
    check(sameKeys(witness,{source_sha256:0,executable_sha256:0,checks:0})&&
      typeof witness.executable_sha256==="string"&&/^[0-9a-f]{64}$/.test(witness.executable_sha256)&&
      witness.source_sha256===await digest(swapSource(study,pair,ref.versioned))&&
      Array.isArray(witness.checks)&&witness.checks.length===4,error);
    for(const [j,args] of ["--until 4","--before","--after","--reference"].entries()){
      const limit=j===0?4:5,key=j===0?"after":args.slice(2);
      const lines=[key+" | replies 1.."+limit],renderer=j===3?ref.versioned.report:pair[key];
      let code=0;
      for(const n of [defaultTrial,shiftedTrial]){
        for(let k=0;k<limit;k++){
          const actual=renderer.results[n-1].frames[k],target=ref.versioned.report.results[n-1].frames[k];
          const slot=study.trials[n-1].order[k],name=study.rows[slot].signal+":"+(slot<3?"A":"B");
          if(actual!==target)code=1;
          lines.push("Order "+n+" | reply "+(k+1)+" | "+name+" | "+actual+" vs "+target+
            (actual===target?" | match":" | DIFF"));
        }
      }
      check(matchesValue(witness.checks[j],{args,exit:code,stdout:lines.join("\n")+"\n"}),error);
    }
  }
  return doc.runs;
}

// Export just the two prefixes needed to show a reversal. Only validated
// screen letters and bounded sample literals cross into the source file.
export function swapSource(study,pair,reference){
  const {before,after}=pair;
  const {adjacent}=compareBuilds(study,before,after,reference);
  if(!adjacent)return null;
  const {fixed,regressed,step,left,right}=adjacent;
  const trials=[fixed,regressed],samples=orderSamples(study);
  const cases=[before,after].map(report=>trials.map(n=>frameCase(study,report,reference,n)));
  const inputs=trials.map(n=>[...study.trials[n-1].order.slice(0,step)]
    .map(k=>sampleLiteral(samples[k])).join(",\n"));
  const words=a=>'"'+a.slice(0,step).join("")+'"';
  const expected=words(cases[0][0].expected);
  const fixture=cases.map(rows=>"    {"+rows.map(r=>words(r.actual)).join(", ")+"}");
  return String.raw`/* ECG Replay Lab | one adjacent swap | synthetic display regression
   cc -std=c11 swap-repro.c -o swap
   c++ -std=c++17 -x c++ swap-repro.c -o swap
   ./swap --until ${step-1}
   ./swap --before
   ./swap --after
   ./swap --reference

   Orders ${fixed} and ${regressed} exchange replies ${left} and ${right}.
   Both prefixes deliver the same set of samples. Through reply ${step-1}
   every screen agrees. At reply ${step} the two builds trade places.
   Before and after use snapshots only. Reference runs the C adapter.
   Exit 0 = both match, 1 = screen difference, 2 = input or output error.
   QNX capture ${study.hash}
   QNX reference frames ${reference.row.frames_sha256} */
#include <stdio.h>
#include <string.h>

typedef struct {
    int panel;
    char revision;
    const char *signal;
    int time_ms, index, source_pid, client_pid;
    const char *waveform;
    double value;
    const char *text;
} Sample;
typedef struct { char panel[3]; } Screen;
typedef struct { Screen visible; unsigned received[2]; } Renderer;

enum { STEPS = ${step} };
enum { BEFORE, AFTER, REFERENCE };
static const int orders[] = {${fixed}, ${regressed}};
static const Sample samples[2][STEPS] = {
  {
${inputs[0]}
  }, {
${inputs[1]}
  }
};
static const char *const seen[2][2] = {
${fixture.join(",\n")}
};
static const char expected[] = ${expected};

static Screen reference(Renderer *r, const Sample *s) {
${adapterBody("versioned")}
    return r->visible;
}

/* Replace the fixture lookup with your renderer. Report all three visible
   revisions after each reply in heart, lungs, brain order. */
static Screen deliver(Renderer *r, const Sample *s, int build, int trial, int step) {
    (void)s;
    memcpy(r->visible.panel, seen[build][trial] + 3 * step, 3);
    return r->visible;
}

int main(int argc, char **argv) {
    int build = AFTER, limit = STEPS, failures = 0;
    if (argc == 2 && !strcmp(argv[1], "--reference")) build = REFERENCE;
    else if (argc == 2 && !strcmp(argv[1], "--before")) build = BEFORE;
    else if (argc == 2 && !strcmp(argv[1], "--after")) build = AFTER;
    else if (argc == 3 && !strcmp(argv[1], "--until") &&
             argv[2][0] >= '1' && argv[2][0] <= '0' + STEPS && !argv[2][1])
        limit = argv[2][0] - '0';
    else if (argc != 1) return 2;
    printf("%s | replies 1..%d\n", build == REFERENCE ? "reference" :
           build == BEFORE ? "before" : "after", limit);
    for (int t = 0; t < 2; ++t) {
        Renderer r = {{{'A', 'A', 'A'}}, {0, 0}};
        for (int i = 0; i < limit; ++i) {
            const Sample *s = &samples[t][i];
            Screen frame = build == REFERENCE ? reference(&r, s) : deliver(&r, s, build, t, i);
            const char *wanted = expected + 3 * i;
            int diff = memcmp(frame.panel, wanted, 3) != 0;
            for (int k = 0; k < 3; ++k)
                if (frame.panel[k] != 'A' && frame.panel[k] != 'B') return 2;
            printf("Order %d | reply %d | %s:%c | %.3s vs %.3s | %s\n",
                   orders[t], i + 1, s->signal, s->revision, frame.panel, wanted, diff ? "DIFF" : "match");
            failures += diff;
        }
    }
    if (fflush(stdout) || ferror(stdout)) return 2;
    return failures ? 1 : 0;
}
`;
}
