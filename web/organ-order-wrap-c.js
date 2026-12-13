// Freestanding example in the sense of having no project dependencies.
// Uses the hosted C11 library, also valid as C++17.
import {requireEvidence as check} from "./native-pair.js";
import {rank} from "./organ-order.js";
import {parseGuard,dumpSchema,inspectRollover,pairCheck} from "./organ-order-wrap.js";

const status=ok=>ok?"PASS":"FAIL";
const action=accept=>accept?"accept":"hold";
export function counterSummary(r){
  return `${status(r.passed)} | ${r.failed}/184320 orders failed | ${r.wrong}/1105920 screens wrong | ${r.unsafe}/65536 decisions wrong\n`;
}
export function counterPair(r,current,incoming){
  const p=pairCheck(r,current,incoming);
  return `${status(p.pass)} | ${current} -> ${incoming} | delta ${p.delta} | ${action(p.actual)} vs ${action(p.expected)}\n`;
}
export function counterCase(r,current,n){
  const c=inspectRollover(r,current,n);
  return `order ${n} | A ${c.current} -> B ${c.incoming} | ${c.order}\n`+
    c.steps.map((s,i)=>`${i+1} | slot ${s.slot} | ${s.decision?action(s.decision.actual):"wait"} | ${s.display} vs ${s.expected} | ${status(s.pass)}\n`).join("");
}

function body(input){
  if(!(input instanceof Uint8Array)){
    const {expression}=parseGuard(input);
    return `    const int delta = (uint8_t)(incoming - current);
    (void)delta;
    return ${expression};`;
  }
  // Reproduce imported observations without including anyone's source.
  check(input.length===65536&&input.every(v=>v===0||v===1),"Invalid guard bits.");
  const lines=[];
  for(let i=0;i<input.length;i+=128){
    const row=[];
    for(let j=i;j<i+128;j+=8){
      let octet=0;
      for(let k=0;k<8;k++)octet|=input[j+k]<<k;
      row.push("0x"+octet.toString(16).padStart(2,"0"));
    }
    lines.push("        "+row.join(",")+",");
  }
  return `    /* Imported decision table. No original source is included. */
    static const unsigned char decisions[8192] = {
${lines.join("\n")}
    };
    const int ix = current * 256 + incoming;
    return (decisions[ix / 8] >> (ix % 8)) & 1;`;
}

export function counterSource(study,input){
  const code=body(input);
  check(typeof study.hash==="string"&&/^[a-f0-9]{64}$/.test(study.hash)&&study.trials.length===720,
    "Expected the full QNX capture.");
  const rows=study.trials.map(({order},i)=>{
    check(rank(order)===i+1,"Unexpected order in the QNX capture.");
    return (i%8?" ":"    ")+'"'+order+'",'+(i%8===7?"\n":"");
  }).join("");
  return `/* ECG Replay Lab | 8-bit revision test | C11 and C++17
 * Synthetic IDs over 720 recorded QNX release orders. A starts visible.
 * Slot 0/1/2 = A heart/lungs/brain. Slots 3/4/5 are the same panels for B.
 * Build: cc -std=c11 -Wall -Wextra -Werror -O2 counter.c -o counter
 * Gate:  ./counter                   (0 pass, 1 difference, 2 usage or I/O)
 * Probe: ./counter --case 255 36     or ./counter --pair 0 128
 * Share: ./counter --dump trace.txt  (0 on export, even if the gate fails)
 * Contract: modulo-256 distance 1..127 advances. Hold ties, older IDs and
 * exactly 128. Re-establish the epoch separately on reset or uncertain gaps.
 * This checks a pure predicate, not a transport, timeout or medical system.
 */
#include <stdint.h>
#include <stdio.h>
#include <string.h>

/* Replace this function body with your own pure guard. Both inputs are 0..255. */
static int newer(int current, int incoming)
{
${code}
}

static const char *decision(int value) { return value ? "accept" : "hold"; }
static const char *result(int matches) { return matches ? "PASS" : "FAIL"; }
static int reference(int current, int incoming)
{
    /* Independent circular interval, excluding its endpoints. */
    if (current < 128)
        return incoming > current && incoming < current + 128;
    return incoming > current || incoming < current - 128;
}

static const char orders[720][7] = {
${rows}};
static const char letters[] =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/* Run the candidate on each completed frame. The screen oracle uses
 * logical membership only. As soon as all three B panels have arrived,
 * the correct screen is B, even if its numeric ID is now zero. */
static int replay(int current, int n, int verbose, unsigned long *wrong)
{
    const char *order = orders[n - 1];
    const int id[2] = {current, (uint8_t)(current + 1)};
    int received[2] = {0, 0};
    int step, shown = 0, bits = 0;
    if (verbose)
        printf("order %d | A %d -> B %d | %s\\n", n, current, id[1], order);
    for (step = 0; step < 6; ++step) {
        const int slot = order[step] - '0', rev = slot / 3;
        const int complete = ++received[rev] == 3;
        const int accept = complete && newer(id[shown], id[rev]);
        const int expected = received[1] == 3;
        if (accept) shown = rev;
        bits |= shown << step;
        if (expected != shown) ++*wrong;
        if (verbose)
            printf("%d | slot %d | %s | %d vs %d | %s\\n", step + 1, slot,
                   complete ? decision(accept) : "wait", id[shown], id[expected],
                   result(shown == expected));
    }
    return bits;
}

static int number(const char *s, int limit)
{
    int n = 0;
    if (!*s || (*s == '0' && s[1])) return -1;
    for (; *s; ++s) {
        if (*s < '0' || *s > '9') return -1;
        n = n * 10 + (*s - '0');
        if (n > limit) return -1;
    }
    return n;
}

/* One bit per pair (current-major, low bit first). One row per start,
 * one character per order, low bit = reply 1, set bit = B is visible. */
static int sweep(FILE *out)
{
    unsigned long wrong = 0, failed = 0, unsafe = 0;
    int a, i, bits = 0;
    if (out) fprintf(out, "${dumpSchema} ${study.hash}\\n");
    for (a = 0; a < 256; ++a) {
        for (i = 0; i < 256; ++i) {
            const int actual = !!newer(a, i);
            if (actual != reference(a, i)) ++unsafe;
            if (out) {
                bits |= actual << (i % 4);
                if (i % 4 == 3) {
                    fputc("0123456789abcdef"[bits], out);
                    bits = 0;
                }
            }
        }
    }
    if (out) fputc('\\n', out);
    for (a = 0; a < 256; ++a) {
        for (i = 1; i <= 720; ++i) {
            const unsigned long prev = wrong;
            const int mask = replay(a, i, 0, &wrong);
            if (prev != wrong) ++failed;
            if (out) fputc(letters[mask], out);
        }
        if (out) fputc('\\n', out);
    }
    if (out) return ferror(out) ? 2 : 0;
    printf("%s | %lu/184320 orders failed | %lu/1105920 screens wrong | %lu/65536 decisions wrong\\n",
           result(!failed && !unsafe), failed, wrong, unsafe);
    return (failed || unsafe) ? 1 : 0;
}

static int run(int argc, char **argv)
{
    if (argc == 1) return sweep(NULL);
    if ((argc == 2 || argc == 3) && !strcmp(argv[1], "--dump")) {
        FILE *out = argc == 2 ? stdout : fopen(argv[2], "wbx");
        int rc;
        if (!out) { fputs("Choose a new output file.\\n", stderr); return 2; }
        rc = sweep(out);
        if (out != stdout && fclose(out)) rc = 2;
        return rc;
    }
    if (argc == 4) {
        const int a = number(argv[2], 255), b = number(argv[3], 720);
        if (a >= 0 && b >= 1 && !strcmp(argv[1], "--case")) {
            unsigned long wrong = 0;
            replay(a, b, 1, &wrong);
            return wrong ? 1 : 0;
        }
        if (a >= 0 && b >= 0 && b <= 255 && !strcmp(argv[1], "--pair")) {
            const int actual = !!newer(a, b), expect = reference(a, b);
            printf("%s | %d -> %d | delta %d | %s vs %s\\n", result(actual == expect),
                   a, b, (uint8_t)(b - a), decision(actual), decision(expect));
            return actual == expect ? 0 : 1;
        }
    }
    fputs("usage: counter [--case start order | --pair current incoming | --dump [new-file]]\\n", stderr);
    return 2;
}

int main(int argc, char **argv)
{
    const int rc = run(argc, argv);
    return fflush(stdout) || ferror(stdout) ? 2 : rc;
}
`;
}
