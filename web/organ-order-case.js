// A diagnostic prefix from an existing six-reply test. No sorting, skipped
// inputs or mutated QNX frames. A matching control keeps all six replies.
import {requireEvidence as check,sameKeys} from "./native-pair.js";
import {sha256} from "./organ-data.js";
import {defaultTrial,policies,rank,holdOnePaint} from "./organ-order.js";
import {adapterBody,sampleLiteral} from "./organ-order-c.js";
import {orderSamples} from "./organ-order-tools.js";

export const frameDiffFile="qnx-frame-diff.json";
const pinned="5f497cb048c406859f8a4ac03285ed5bfd72dc0174610010546eda009f437c38";
const error="Could not verify the QNX frame comparison.";
const hash=s=>typeof s==="string" && /^[0-9a-f]{64}$/.test(s);
const screens=a=>Array.isArray(a)&&a.length===6&&a.every(s=>typeof s==="string"&&/^[AB]{3}$/.test(s));

export function frameCase(study,report,reference,n){
  const {row,report:control}=reference;
  if(![0,1].includes(study.capture)||!Number.isInteger(n)||n<1||n>720||
     study.hash!==report.hash||study.hash!==control.hash||row.capture_sha256!==study.hash||
     !policies.includes(row.policy)||![...policies,"observed"].includes(report.policy)||
     ![study.hash,row.guest_elf_sha256,row.source_sha256,row.frames_sha256].every(hash))
    throw Error("Choose a verified QNX C replay from this capture.");
  const trial=study.trials[n-1],actual=report.results[n-1].frames,expected=control.results[n-1].frames;
  if(rank(trial.order)!==n||!screens(actual)||!screens(expected)||
     expected.join("")!==row.screens.slice((n-1)*18,n*18)||
     report.policy!=="observed"&&actual.join("")!==trial.screens[report.policy].join(""))
    throw Error("Invalid order or screen history.");
  const first=actual.findIndex((s,i)=>s!==expected[i])+1;
  const length=first||6, prefix=trial.order.slice(0,length);
  const sequence=actual.slice(0,length).join("");
  let shared=0,consistent=0;
  for(const [i,t] of study.trials.entries()){
    if(!t.order.startsWith(prefix))continue;
    shared++;
    if(report.results[i].frames.slice(0,length).join("")===sequence)consistent++;
  }
  return {trial,first,length,prefix,actual,expected,shared,consistent};
}

export function caseSource(study,report,reference,n,scenario=null){
  const {length,actual,expected,prefix,shared,consistent}=frameCase(study,report,reference,n);
  const hold=report.policy==="observed"&&scenario==="hold";
  if(hold&&actual.join("")!==holdOnePaint(study).results[n-1].frames.join(""))
    throw Error("Expected the one-paint delay example.");
  const fixture=report.policy==="observed"&&!hold;
  const host=hold?"versioned":report.policy;
  const row=reference.row;
  const samples=orderSamples(study);
  const screen=word=>"{{'"+[...word].join("', '")+"'}}";
  const words=a=>a.slice(0,length).map(screen).join(",\n    ");
  const delay=hold&&n===defaultTrial;
  const candidate=fixture?`    /* Imported observations are data. Replace this stub with your renderer. */
    (void)s;
    r->visible = recorded[r->step++];
    return r->visible;`:`${delay?"    Screen previous = r->visible;\n":""}${adapterBody(host)}
${delay?"    /* Deliver normally, hold only the fifth paint on this host trial. */\n    if (++r->step == 5) return previous;\n":""}    return r->visible;`;
  return String.raw`/* ECG Replay Lab | first frame difference | synthetic data
   cc -std=c11 frame-repro.c -o replay
   c++ -std=c++17 -x c++ frame-repro.c -o replay
   ./replay
   ./replay --reference
   ./replay --until 1

   Order ${n}, prefix ${prefix}, ${length} of 6 replies in original delivery order.
   Host: ${fixture?"recorded snapshots only, no imported code":hold?"versioned with one paint held on order 36":host}
   QNX C replay: ${row.policy} (recorded screens, heart / lungs / brain)
   ${consistent} of ${shared} orders with this prefix gave this host screen history.
   No live IPC or timing is simulated. The initial screen is AAA.
   Exit 0 = selected prefix matches, 1 = first difference, 2 = error.
   Hashes describe the original QNX evidence, not this extracted program.
   Capture ${study.hash}
   C file  ${row.source_sha256}
   ELF     ${row.guest_elf_sha256}
   Frames  ${row.frames_sha256} */
#include <stdio.h>
#include <string.h>

typedef struct {
    int panel;                /* 0 heart, 1 lungs, 2 brain */
    char revision;
    const char *signal;
    int time_ms, index, source_pid, client_pid;
    const char *waveform;
    double value;
    const char *text;
} Sample;
typedef struct { char panel[3]; } Screen;

enum { STEPS = ${length} };
static const Sample samples[STEPS] = {
${[...prefix].map(k=>sampleLiteral(samples[k])).join(",\n")}
};
static const Screen expected[STEPS] = {
    ${words(expected)}
};
${fixture?`static const Screen recorded[STEPS] = {
    ${words(actual)}
};
`:""}
typedef struct {
    Screen visible;
    unsigned received[2];
    int step;
} Renderer;

static Renderer create_renderer(void) {
    Renderer r = {{{'A', 'A', 'A'}}, {0, 0}, 0};
    return r;
}

/* Edit this function to test a change with the same inputs. */
static Screen deliver(Renderer *r, const Sample *s) {
${candidate}
}

static Screen control(Renderer *r, const Sample *s) {
${adapterBody(row.policy)}
    return r->visible;
}

int main(int argc, char **argv) {
    int reference = 0, limit = STEPS, limited = 0;
    for (int i = 1; i < argc; ++i) {
        if (!reference && strcmp(argv[i], "--reference") == 0) {
            reference = 1;
        } else if (!limited && strcmp(argv[i], "--until") == 0 && i + 1 < argc) {
            const char *n = argv[++i];
            if (n[0] < '1' || n[0] > '0' + STEPS || n[1]) return 2;
            limited = 1;
            limit = n[0] - '0';
        } else {
            fprintf(stderr, "Usage: replay [--reference] [--until 1..%d]\n", STEPS);
            return 2;
        }
    }
    Renderer renderer = create_renderer();
    printf("Order ${n} | %s vs recorded QNX ${row.policy} | %d %s\n",
           reference ? "control" : "${fixture?"recorded host":delay?"delayed host":host}", limit, limit == 1 ? "reply" : "replies");
    for (int i = 0; i < limit; ++i) {
        const Sample *s = &samples[i];
        Screen seen = reference ? control(&renderer, s) : deliver(&renderer, s);
        for (int k = 0; k < 3; ++k)
            if (seen.panel[k] != 'A' && seen.panel[k] != 'B') return 2;
        int different = memcmp(seen.panel, expected[i].panel, 3) != 0;
        printf("Reply %d | %s:%c | %d ms | %.3s vs %.3s | %s\n",
               i + 1, s->signal, s->revision, s->time_ms, seen.panel,
               expected[i].panel, different ? "DIFF" : "match");
        if (different) return fflush(stdout) || ferror(stdout) ? 2 : 1;
    }
    return fflush(stdout) || ferror(stdout) ? 2 : 0;
}
`;
}

// Replay all three QNX commands in the verifier, independent of the C code.
// Bind the displayed transcript to the exact source a user can download.
export function prefixTranscript(study,report,reference,renderer,limit){
  const {actual,expected,prefix}=frameCase(study,report,reference,defaultTrial);
  const control=renderer==="control";
  const lines=["Order 36 | "+renderer+" vs recorded QNX versioned | "+limit+" replies"];
  for(const [i,k] of [...prefix.slice(0,limit)].entries()){
    const {signal,shown}=study.rows[k],visible=control?expected[i]:actual[i];
    lines.push("Reply "+(i+1)+" | "+signal+":"+(k<3?"A":"B")+" | "+shown.time_ms+
      " ms | "+visible+" vs "+expected[i]+" | "+(visible===expected[i]?"match":"DIFF"));
  }
  return lines.join("\n")+"\n";
}

export async function readFrameProof(studies,references,text,digest=sha256,expected=pinned){
  const body=text.replace(/\r\n/g,"\n");
  check(body.length<=16384&&(expected===null||await digest(body)===expected),error);
  const doc=JSON.parse(body);
  check(sameKeys(doc,{schema:0,system:0,runs:0})&&doc.schema==="ecg-qnx-frame-diff/v1"&&
    doc.system==="QNX 8.0.0 x86pc"&&studies.length===2&&Array.isArray(doc.runs)&&doc.runs.length===2,error);
  for(const [i,row] of doc.runs.entries()){
    const study=studies[i],report=holdOnePaint(study),reference=references[i].versioned;
    check(study.capture===i&&sameKeys(row,{source_sha256:0,cross_built_elf_sha256:0,guest_elf_sha256:0,checks:0})&&
      row.source_sha256===await digest(caseSource(study,report,reference,defaultTrial,"hold"))&&
      hash(row.guest_elf_sha256)&&row.cross_built_elf_sha256===row.guest_elf_sha256&&
      Array.isArray(row.checks)&&row.checks.length===3,error);
    for(const [j,args] of ["--until 4","","--reference"].entries()){
      const item=row.checks[j];
      check(sameKeys(item,{args:0,exit:0,stdout:0})&&item.args===args&&item.exit===Number(j===1)&&
        item.stdout===prefixTranscript(study,report,reference,j===2?"control":"delayed host",j===0?4:5),error);
    }
  }
  return doc.runs;
}
