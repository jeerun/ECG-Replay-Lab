// Generate one editable translation unit. Only bounded numbers, literal
// identifiers and checked permutations cross the data-to-source boundary.
import {policies,screenSchema,rank} from "./organ-order.js";
import {orderSamples} from "./organ-order-tools.js";

const adapters={
  arrival:`    r->visible.panel[s->panel] = s->revision;`,
  panel:`    if (s->revision == 'B') r->visible.panel[s->panel] = 'B';`,
  batch:`    unsigned *bits = &r->received[s->revision == 'B'];
    *bits |= 1u << s->panel;
    if (*bits == 7u)
        memset(r->visible.panel, s->revision, 3);`,
  versioned:`    unsigned *bits = &r->received[s->revision == 'B'];
    *bits |= 1u << s->panel;
    if (*bits == 7u && s->revision > r->visible.panel[0])
        memset(r->visible.panel, s->revision, 3);`
};

export function adapterBody(policy){
  if(!policies.includes(policy))throw Error("Choose a built-in starting policy.");
  return adapters[policy];
}

export function sampleLiteral(row){
  const {panel,revision,signal,time_ms,index,sourcePid,waveform,value,text,clientPid}=row;
  if(![0,1,2].includes(panel)||!["A","B"].includes(revision)||
    ![time_ms,index,sourcePid,clientPid].every(x=>Number.isInteger(x)&&x>=0&&x<=2147483647)||
    !Number.isFinite(value)||typeof signal!=="string"||!/^[a-z/]{1,32}$/.test(signal)||
    typeof waveform!=="string"||!/^[a-f0-9]{64}$/.test(waveform)||
    typeof text!=="string"||!/^\d{1,4}\.\d$/.test(text))throw Error("Invalid sample for native export.");
  return `    {${panel}, '${revision}', "${signal}", ${time_ms}, ${index}, ${sourcePid}, ${clientPid},
     "${waveform}", ${value}, "${text}"}`;
}

export function orderCTest(study,policy){
  if(!policies.includes(policy))throw Error("Choose a built-in starting policy.");
  if(!/^[a-f0-9]{64}$/.test(study.hash)||typeof study.hash!=="string"||
    study.rows.length!==6||study.trials.length!==720)throw Error("Invalid recording for native export.");
  const lines=[];
  for(let i=0;i<720;i+=8){
    const words=study.trials.slice(i,i+8).map((t,j)=>{
      if(rank(t.order)!==i+j+1)throw Error("Unexpected QNX order.");
      return '"'+t.order+'"';
    });
    lines.push("    "+words.join(", "));
  }
  return String.raw`/* ECG Replay Lab | 720 controlled QNX reply orders | synthetic samples
   cc -std=c11 renderer.c -o renderer
   c++ -std=c++17 -x c++ renderer.c -o renderer
   ./renderer --focus stale 36 35
   ./renderer --save frames.json

   Open frames.json in Reply order. No other files or runtime required.
   Exit 0 = pass, 1 = failed contract, 2 = invalid input or failed I/O.
   Edit only the adapter to feed your display code. Each trial starts at
   AAA. B is newer. Return what is visible after each callback, including
   a late one. Synchronize any queued painting before taking a snapshot. */
#ifndef _WIN32
#ifndef _POSIX_C_SOURCE
#define _POSIX_C_SOURCE 200809L
#endif
#endif
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <fcntl.h>
#ifdef _WIN32
#include <io.h>
#else
#include <unistd.h>
#endif

typedef struct {
    int panel;                /* 0 heart, 1 lungs, 2 brain */
    char revision;
    const char *signal;
    int time_ms, index, source_pid, client_pid;
    const char *waveform;
    double value;
    const char *text;
} Sample;

typedef struct { char panel[3]; } Screen;  /* three letters, no terminator */

/* Begin adapter: ${policy} */
typedef struct {
    Screen visible;
    unsigned received[2];
} Renderer;

static Renderer create_renderer(void) {
    Renderer r = {{{'A', 'A', 'A'}}, {0, 0}};
    return r;
}

static Screen deliver(Renderer *r, const Sample *s) {
${adapterBody(policy)}
    return r->visible;
}
/* End adapter */

enum { ORDERS = 720, STEPS = 6, PANELS = 3 };
enum { MIXED, BACKWARD, STALE, EARLY, RULES };
static const char *const names[] = {"mixed", "backward", "stale", "early"};
static const char *const tickets[] = {
    "heart:A", "lungs:A", "brain:A", "heart:B", "lungs:B", "brain:B"
};
static const char capture[] = "${study.hash}";
static const Sample samples[] = {
${orderSamples(study).map(sampleLiteral).join(",\n")}
};
static const char orders[ORDERS][STEPS+1] = {
${lines.join(",\n")}
};
static Screen frames[ORDERS][STEPS];

static int valid_orders(void) {
    for (int i = 0; i < ORDERS; ++i) {
        unsigned used = 0;
        int rank = 0;
        for (int j = 0; j < STEPS; ++j) {
            int k = orders[i][j] - '0';
            if (k < 0 || k >= STEPS || (used & (1u << k))) return 0;
            rank *= STEPS - j;
            for (int p = 0; p < k; ++p)
                if (!(used & (1u << p))) ++rank;
            used |= 1u << k;
        }
        if (rank != i) return 0;
    }
    return 1;
}

/* Return the first failing step per rule for one independent replay. */
static int run_trial(int i, int focus, int broken[RULES]) {
    Renderer r = create_renderer();
    unsigned arrived = 0;
    if (focus) printf("Order %d | visible revisions after each reply\n", i+1);
    for (int j = 0; j < STEPS; ++j) {
        int slot = orders[i][j] - '0';
        const Screen frame = deliver(&r, &samples[slot]);
        frames[i][j] = frame;
        arrived |= 1u << slot;
        for (int p = 0; p < PANELS; ++p) {
            char v = frame.panel[p];
            if (v != 'A' && v != 'B') {
                fprintf(stderr, "Invalid screen at order %d step %d\n", i+1, j+1);
                return 0;
            }
            if (!broken[MIXED] && v != frame.panel[0]) broken[MIXED] = j+1;
            if (!broken[BACKWARD] && j && v == 'A' && frames[i][j-1].panel[p] == 'B')
                broken[BACKWARD] = j+1;
            if (j == STEPS-1 && v != 'B') broken[STALE] = j+1;
            if (!broken[EARLY] && v == 'B' && !(arrived & (1u << (p+PANELS))))
                broken[EARLY] = j+1;
        }
        if (focus) printf("%d  %-9s  %.3s\n", j+1, tickets[slot], frame.panel);
    }
    return 1;
}

/* Create exclusively. Never truncate another run's observations. */
static FILE *open_new(const char *path) {
#ifdef _WIN32
    int fd = _open(path, _O_CREAT | _O_EXCL | _O_WRONLY | _O_BINARY, _S_IREAD | _S_IWRITE);
    if (fd < 0) return NULL;
    FILE *out = _fdopen(fd, "wb");
    if (!out) _close(fd);
#else
    int fd = open(path, O_CREAT | O_EXCL | O_WRONLY, 0600);
    if (fd < 0) return NULL;
    FILE *out = fdopen(fd, "wb");
    if (!out) close(fd);
#endif
    return out;
}

static int save_frames(const char *path) {
    FILE *out = open_new(path);
    if (!out) { perror(path); return 0; }
    fprintf(out, "{\"schema\":\"${screenSchema}\",\"capture_sha256\":\"%s\",\"trials\":[", capture);
    for (int i = 0; i < ORDERS; ++i) {
        if (i) fputc(',', out);
        fputs("{\"order\":[", out);
        for (int j = 0; j < STEPS; ++j)
            fprintf(out, "%s\"%s\"", j ? "," : "", tickets[orders[i][j]-'0']);
        fputs("],\"frames\":[", out);
        for (int j = 0; j < STEPS; ++j)
            fprintf(out, "%s\"%.3s\"", j ? "," : "", frames[i][j].panel);
        fputs("]}", out);
    }
    fputs("]}\n", out);
    int failed = ferror(out);
    if (fclose(out) || failed) {
        fprintf(stderr, "Incomplete output: %s\n", path);
        return 0;
    }
    return 1;
}

static int number(const char *s) {
    int value = 0;
    if (*s == '0') return 0;
    for (; *s; ++s) {
        if (*s < '0' || *s > '9') return 0;
        value = value*10 + (*s - '0');
        if (value > ORDERS) return 0;
    }
    return value;
}

static int usage(void) {
    fputs("Run with no arguments, --save new.json or "
          "--focus any|mixed|backward|stale|early N [M] (1 to 720)\n", stderr);
    return 2;
}

int main(int argc, char **argv) {
    int count = ORDERS, selected[2] = {0, 0}, check = -1;
    int rejected[RULES] = {0}, failures = 0;
    const char *output = NULL;
    if (argc == 3 && !strcmp(argv[1], "--save")) {
        output = argv[2];
        size_t n = strlen(output);
        if (n < 6 || strcmp(output+n-5, ".json")) return usage();
    } else if ((argc == 4 || argc == 5) && !strcmp(argv[1], "--focus")) {
        count = argc-3;
        for (int k = 0; k < RULES; ++k)
            if (!strcmp(argv[2], names[k])) check = k;
        if (check < 0 && strcmp(argv[2], "any")) return usage();
        for (int k = 0; k < count; ++k)
            if (!(selected[k] = number(argv[3+k]))) return usage();
        if (selected[0] == selected[1]) return usage();
    } else if (argc != 1) return usage();
    if (!valid_orders()) {
        fputs("Invalid order table\n", stderr);
        return 2;
    }
    for (int n = 0; n < count; ++n) {
        int focus = count != ORDERS;
        int i = focus ? selected[n]-1 : n;
        int broken[RULES] = {0}, failed = 0;
        if (!run_trial(i, focus, broken)) return 2;
        for (int k = 0; k < RULES; ++k) {
            if ((check >= 0 && check != k) || !broken[k]) continue;
            if (!rejected[k]++)
                printf("First %s failure: order %d step %d\n", names[k], i+1, broken[k]);
            failed = 1;
        }
        if (focus) printf("Order %d %s\n", i+1, failed ? "FAIL" : "PASS");
        failures += failed;
    }
    if (output && !save_frames(output)) return 2;
    printf("%d/%d pass", count-failures, count);
    for (int k = 0; k < RULES; ++k)
        if (check < 0 || check == k) printf(" | %d %s", rejected[k], names[k]);
    putchar('\n');
    return failures ? 1 : 0;
}
`;
}
