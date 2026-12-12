/* Re-solve both native cerebral beds and scan their published pressure samples. */
#define _POSIX_C_SOURCE 200809L
#include "cerebral_model.h"
#include <errno.h>
#include <inttypes.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <process.h>
#include <windows.h>
#define PID _getpid
#else
#include <time.h>
#include <unistd.h>
#define PID getpid
#endif
#ifdef __QNX__
#include <signal.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/wait.h>
#endif

enum direction { BP_ABSOLUTE, BP_ABOVE, BP_BELOW };
static const char *const names[] = {"absolute","above","below"};
enum { SAMPLE_MS = PUMP_PERIOD_MS / (PUMP_SAMPLES - 1),
       MAX_WINDOWS = LOADSTEP_BEATS * ((PUMP_SAMPLES + 1) / 2) };
#define PRESSURE_SCALE 100000000LL
#define MAGIC 0x42504b31u

struct command {
    uint32_t magic;
    int32_t load, direction, hold_ms;
    double threshold;
};
struct hit {
    int beat, start, trigger, end, peak;
    int64_t trigger_delta, peak_delta;
};
struct reply {
    uint64_t received, done, fingerprint;
    int count;
    struct hit hits[MAX_WINDOWS];
};

static uint64_t ns(void) {
#ifdef _WIN32
    LARGE_INTEGER q, f;
    if (!QueryPerformanceCounter(&q) || !QueryPerformanceFrequency(&f)) abort();
    return (uint64_t)(q.QuadPart / f.QuadPart) * 1000000000ULL +
           (uint64_t)(q.QuadPart % f.QuadPart) * 1000000000ULL / (uint64_t)f.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) abort();
    return (uint64_t)t.tv_sec * 1000000000ULL + (uint64_t)t.tv_nsec;
#endif
}

static int valid(const struct command *c) {
    return c->magic == MAGIC && (c->load == 75 || c->load == 145) &&
        c->direction >= BP_ABSOLUTE && c->direction <= BP_BELOW && c->hold_ms >= 0 &&
        c->hold_ms <= PUMP_PERIOD_MS && isfinite(c->threshold) &&
        c->threshold > 0 && c->threshold <= 300;
}

/* Use the very same printf conversion as cerebral_target.c to preserve the
   public eight decimal places, including rounding ties. Only BED pressures
   in the two bounded native models are passed here. */
static int pressure_units(double value, int64_t *out) {
    char buf[32];
    if (!isfinite(value) || fabs(value) > 1000000.0) return 0;
    int len = snprintf(buf,sizeof(buf),"%.8f",value);
    if (len <= 0 || (size_t)len >= sizeof(buf)) return 0;
    int64_t scaled = 0;
    for (const char *p = buf + (buf[0] == '-'); *p; ++p) {
        if (*p == '.') continue;
        if (*p < '0' || *p > '9') return 0;
        scaled = scaled * 10 + (*p - '0');
    }
    *out = buf[0] == '-' ? -scaled : scaled;
    return 1;
}

static uint64_t pair_hash(uint64_t hash, int64_t units) {
    uint64_t v = (uint64_t)units;
    for (int byte = 0; byte < 8; ++byte, v >>= 8)
        hash = (hash ^ (v & 255u)) * UINT64_C(1099511628211);
    return hash;
}

static int qualifies(int64_t delta, const struct command *c) {
    double d = (double)delta / PRESSURE_SCALE;
    if (c->direction == BP_ABOVE) return d >= c->threshold;
    if (c->direction == BP_BELOW) return -d >= c->threshold;
    return fabs(d) >= c->threshold;
}

static int solve(const struct command *c, struct reply *out) {
    static struct cerebral_beat low[LOADSTEP_BEATS], high[LOADSTEP_BEATS];
    if (!valid(c) || !cerebral_solve(c->load,80,low) || !cerebral_solve(c->load,320,high)) return 0;
    const int hold = (c->hold_ms + SAMPLE_MS - 1) / SAMPLE_MS;
    out->count = 0;
    out->fingerprint = UINT64_C(14695981039346656037);
    for (int beat = 0; beat < LOADSTEP_BEATS; ++beat) {
        int64_t delta[PUMP_SAMPLES];
        for (int i = 0; i < PUMP_SAMPLES; ++i) {
            int64_t a, b;
            if (low[beat].rows[i][AO] != high[beat].rows[i][AO] ||
                !pressure_units(low[beat].rows[i][BED],&a) ||
                !pressure_units(high[beat].rows[i][BED],&b)) return 0;
            out->fingerprint = pair_hash(pair_hash(out->fingerprint,a),b);
            delta[i] = b - a;
        }
        int i = 0;
        while (i < PUMP_SAMPLES) {
            if (!qualifies(delta[i],c)) {++i;continue;}
            int start = i, peak = i;
            do {
                if (llabs(delta[i]) > llabs(delta[peak])) peak = i;
                ++i;
            } while (i < PUMP_SAMPLES && qualifies(delta[i],c));
            int trigger = start + hold;
            if (trigger < i) {
                if (out->count >= MAX_WINDOWS) return 0;
                out->hits[out->count++] = (struct hit){
                    beat + 1, start*SAMPLE_MS, trigger*SAMPLE_MS, (i-1)*SAMPLE_MS,
                    peak*SAMPLE_MS, delta[trigger], delta[peak]};
            }
        }
    }
    return 1;
}

#ifdef __QNX__
static int receive_one(int ready, pid_t parent) {
    int channel = ChannelCreate(0);
    if (channel < 0 || write(ready,&channel,sizeof(channel)) != (ssize_t)sizeof(channel)) return 0;
    close(ready);
    struct command cmd;
    struct _msg_info info;
    static struct reply r;
    const uint64_t limit = 3000000000ULL;
    if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_RECEIVE,NULL,&limit,NULL) < 0) return 0;
    rcvid_t id = MsgReceive(channel,&cmd,sizeof(cmd),&info);
    r.received = ns();
    if (id <= 0) return 0;
    if (info.pid != parent || info.srcmsglen != sizeof(cmd) || !solve(&cmd,&r)) {
        MsgError(id,EINVAL);return 0;
    }
    r.done = ns();
    int replied = MsgReply(id,0,&r,sizeof(r)) == 0;
    ChannelDestroy(channel);
    return replied;
}

static int dispatch(const struct command *c,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
    int ready[2];
    if (pipe(ready) < 0) return 0;
    pid_t parent = getpid(), child = fork();
    if (child == 0) {close(ready[0]);_exit(receive_one(ready[1],parent) ? 0 : 1);}
    close(ready[1]);
    if (child < 0) {close(ready[0]);return 0;}
    *worker = (long)child;
    int channel, coid = -1;
    ssize_t n;
    do {n=read(ready[0],&channel,sizeof(channel));} while (n<0 && errno==EINTR);
    close(ready[0]);
    if (n == (ssize_t)sizeof(channel)) coid=ConnectAttach(ND_LOCAL_NODE,child,channel,_NTO_SIDE_CHANNEL,0);
    int ok = 0;
    if (coid >= 0) {
        const uint64_t limit = 3000000000ULL;
        if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_SEND|_NTO_TIMEOUT_REPLY,NULL,&limit,NULL) >= 0) {
            *sent=ns();ok=MsgSend(coid,c,sizeof(*c),out,sizeof(*out))==0;*returned=ns();
        }
        ConnectDetach(coid);
    }
    if (!ok) kill(child,SIGTERM);
    int status;
    pid_t joined;
    do {joined=waitpid(child,&status,0);} while (joined<0 && errno==EINTR);
    return ok && joined == child && WIFEXITED(status) && WEXITSTATUS(status) == 0;
}
#define BACKEND "qnx"
#else
static int dispatch(const struct command *c,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
    *worker=(long)PID();*sent=ns();out->received=ns();
    int ok=solve(c,out);
    out->done=ns();*returned=ns();
    return ok;
}
#define BACKEND "host"
#endif

static int command(const char *arg, struct command *c) {
    char *end;
    long load = strtol(arg,&end,10);
    if (arg == end || *end != ':' || (load != 75 && load != 145)) return 0;
    const char *direction = end + 1;
    const char *separator = strchr(direction,':');
    if (!separator) return 0;
    int d;
    for (d=BP_ABSOLUTE; d<=BP_BELOW; ++d)
        if ((size_t)(separator-direction)==strlen(names[d]) && !strncmp(direction,names[d],strlen(names[d]))) break;
    if (d>BP_BELOW) return 0;
    const char *number = separator + 1;
    double threshold = strtod(number,&end);
    if (end == number || *end != ':') return 0;
    const char *hold = end + 1;
    long ms = strtol(hold,&end,10);
    if (end == hold || *end || ms<0 || ms>PUMP_PERIOD_MS) return 0;
    *c=(struct command){MAGIC,(int)load,d,(int)ms,threshold};
    return valid(c);
}

int main(int argc, char **argv) {
    struct command c;
    if (argc!=2 || !command(argv[1],&c)) return 2;
    static struct reply r;
    uint64_t sent=0,returned=0;
    long worker=0;
    if (!dispatch(&c,&worker,&sent,&returned,&r)) return 1;
    printf("BREAKPOINT1 %s %ld %ld %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64
           " %d %s %.17g %d %d %016" PRIx64 " %d\n",
           BACKEND,(long)PID(),worker,sent,r.received,r.done,returned,c.load,names[c.direction],
           c.threshold,c.hold_ms,LOADSTEP_BEATS*PUMP_SAMPLES,r.fingerprint,r.count);
    for (int i=0; i<r.count; ++i) {
        const struct hit *h=&r.hits[i];
        printf("H %d %d %d %d %d %" PRId64 " %" PRId64 "\n",h->beat,h->start,h->trigger,
               h->end,h->peak,h->trigger_delta,h->peak_delta);
    }
    return fflush(stdout) ? 1 : 0;
}
