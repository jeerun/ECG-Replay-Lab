/* Replay an ordered receiver capture in a separate QNX process, one synchronous
 * message per paint cost. The four IPC clocks are measured; job times are virtual. */
#include <errno.h>
#include <inttypes.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { N = 64, TAG = 30 };
#define MAX_TIME (UINT64_C(9007199254740991) - N * UINT64_C(40000000))
struct frame { int slot; uint64_t arrival; };
struct request { int latest, cost; struct frame frame[N]; };
struct job { int64_t start, finish, loss; int by; };
struct state { int active, waiting[N], count; };
struct snapshot { int slot; struct state before, after; };
struct reply {
    struct job jobs[N];
    struct snapshot snap[2];
    int count;
    uint64_t received, replying;
};

static uint64_t now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) == -1) abort();
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static void start(struct reply *out, int slot, int64_t at, int64_t cost) {
    out->jobs[slot].start = at;
    out->jobs[slot].finish = at + cost;
}

static void replay(const struct request *req, struct reply *out) {
    struct state state = {.active = -1};
    const int64_t cost = (int64_t)req->cost * 1000;
    for (int i = 0; i < N; ++i) out->jobs[i] = (struct job){-1,-1,-1,-1};
    for (int i = 0; i < N; ++i) {
        const int slot = req->frame[i].slot;
        const int64_t at = (int64_t)req->frame[i].arrival;
        while (state.active >= 0 && out->jobs[state.active].finish <= at) {
            const int64_t available = out->jobs[state.active].finish;
            state.active = -1;
            if (state.count) {
                state.active = state.waiting[0];
                --state.count;
                memmove(state.waiting, state.waiting+1, (size_t)state.count * sizeof(int));
                start(out, state.active, available, cost);
            }
        }
        struct snapshot *s = NULL;
        if (slot == TAG || (i > 0 && req->frame[i-1].slot == TAG)) {
            s = &out->snap[out->count++];
            s->slot = slot;
            s->before = state;
        }
        if (state.active < 0) {
            state.active = slot;
            start(out, slot, at, cost);
        } else if (req->latest && state.count) {
            struct job *old = &out->jobs[state.waiting[0]];
            old->loss = at;
            old->by = slot;
            state.waiting[0] = slot;
        } else {
            state.waiting[state.count++] = slot;
        }
        if (s) s->after = state;
    }
    int64_t end = out->jobs[state.active].finish;
    for (int i = 0; i < state.count; ++i) {
        start(out, state.waiting[i], end, cost);
        end += cost;
    }
}

static int worker(int ready, pid_t parent, int calls) {
    int channel = ChannelCreate(0);
    if (channel < 0 || write(ready, &channel, sizeof(channel)) != (ssize_t)sizeof(channel)) return 0;
    close(ready);
    for (int k = 0; k < calls; ++k) {
        struct request req;
        struct reply out = {0};
        struct _msg_info info;
        const uint64_t limit = UINT64_C(3000000000);
        if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &limit, NULL) < 0) return 0;
        rcvid_t id = MsgReceive(channel, &req, sizeof(req), &info);
        out.received = now();
        if (id <= 0) return 0;
        if (info.pid != parent || info.srcmsglen != sizeof(req)) { MsgError(id, EINVAL); return 0; }
        replay(&req, &out);
        out.replying = now();
        if (MsgReply(id, 0, &out, sizeof(out)) < 0) return 0;
    }
    return ChannelDestroy(channel) == 0;
}

static void print_state(const struct state *s) {
    printf(" %d ", s->active);
    if (!s->count) putchar('-');
    for (int i = 0; i < s->count; ++i) printf("%s%d", i ? "," : "", s->waiting[i]);
}

static int transact(int link, struct request *req) {
    struct reply out;
    const uint64_t timeout = UINT64_C(3000000000);
    if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND|_NTO_TIMEOUT_REPLY, NULL, &timeout, NULL) < 0) return 0;
    const uint64_t sent = now();
    if (MsgSend(link, req, sizeof(*req), &out, sizeof(out)) != 0) return 0;
    const uint64_t returned = now();
    printf("CALL %d %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
           req->cost, sent, out.received, out.replying, returned);
    for (int i = 0; i < out.count; ++i) {
        printf("S %d", out.snap[i].slot);
        print_state(&out.snap[i].before); print_state(&out.snap[i].after); putchar('\n');
    }
    for (int i = 0; i < N; ++i) {
        const int slot = req->frame[i].slot;
        const struct job *j = &out.jobs[slot];
        printf("J %d %" PRId64 " %" PRId64 " %" PRId64 " %d\n", slot,j->start,j->finish,j->loss,j->by);
    }
    return puts("ENDCALL") >= 0;
}

static int parse_cost(const char *s) {
    char *end;
    const long value = strtol(s, &end, 10);
    return *s && !*end && value >= 250 && value <= 40000 && value % 250 == 0 ? (int)value : 0;
}

int main(int argc, char **argv) {
    if (argc != 4 || (strcmp(argv[1], "fifo") && strcmp(argv[1], "latest"))) return 2;
    const int lower = parse_cost(argv[2]), upper = parse_cost(argv[3]);
    if (!lower || !upper || (lower != upper && lower + 250 != upper)) return 2;
    const int calls = lower == upper ? 1 : 2;
    struct request req = {.latest = !strcmp(argv[1], "latest"), .cost = lower};
    uint64_t origin, previous = 0;
    int seen[N] = {0};
    if (scanf("%" SCNu64, &origin) != 1) return 2;
    for (int i = 0; i < N; ++i) {
        struct frame *f = &req.frame[i];
        uint64_t absolute;
        if (scanf("%d %" SCNu64, &f->slot, &absolute) != 2 || f->slot < 0 || f->slot >= N || seen[f->slot]++ ||
            absolute < origin || absolute-origin > MAX_TIME || absolute < previous) return 2;
        f->arrival = absolute-origin; previous = absolute;
    }
    char trailing;
    if (scanf(" %c", &trailing) != EOF) return 2;
    int ready[2], channel, status;
    if (pipe(ready) < 0) return 1;
    const pid_t parent = getpid(), child = fork();
    if (child == 0) { close(ready[0]); _exit(worker(ready[1],parent,calls) ? 0 : 1); }
    close(ready[1]);
    if (child < 0) { close(ready[0]); return 1; }
    ssize_t n;
    do { n = read(ready[0], &channel, sizeof(channel)); } while (n < 0 && errno == EINTR);
    close(ready[0]);
    int link = n == (ssize_t)sizeof(channel) ? ConnectAttach(ND_LOCAL_NODE, child, channel, _NTO_SIDE_CHANNEL, 0) : -1;
    printf("IPC %ld %ld\n", (long)parent, (long)child);
    int ok = link >= 0 && transact(link, &req);
    req.cost = upper;
    if (ok && calls == 2) ok = transact(link, &req);
    if (link >= 0) ConnectDetach(link);
    if (!ok) kill(child, SIGTERM);
    pid_t joined;
    do { joined = waitpid(child, &status, 0); } while (joined < 0 && errno == EINTR);
    if (!ok || joined != child || !WIFEXITED(status) || WEXITSTATUS(status) != 0) return 1;
    return puts("END") < 0 || ferror(stdout);
}
