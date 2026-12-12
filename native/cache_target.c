/* Replay host read requests on a private QNX channel. The input describes
 * recorded rows, never a verdict, a displayed sample or a cache hit. */
#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <time.h>
#include <unistd.h>

enum { TEXT, TIME, IDENTITY, KEYS, WIDGETS = 3, MAX_ROWS = 10000 };
struct sample {
    int position, pid, row, ms;
    int64_t value; /* exact 10^-8 units from the recorded row */
    char sha[65];
};
struct request {
    int reset, widget, key;
    struct sample row;
};
struct reply {
    struct sample bound;
    int server;
    uint64_t received, replying;
};
static struct request inputs[MAX_ROWS];
static int channel, caller, count;

static void check(int ok, const char *at) {
    if (!ok) {
        fprintf(stderr, "cache-qnx failed at %s (errno %d)\n", at, errno);
        _Exit(2);
    }
}

static uint64_t now(void) {
    struct timespec t;
    check(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "counter");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static int hit(int key, const struct sample *prior, const struct sample *next) {
    if (!prior->pid) return 0;
    if (key == IDENTITY) {
        return prior->pid == next->pid && prior->row == next->row &&
               strcmp(prior->sha, next->sha) == 0;
    }
    if (key == TIME && prior->ms != next->ms) return 0;
    /* All five recordings are nonnegative with no halfway ties. */
    return (prior->value + 5000000) / 10000000 == (next->value + 5000000) / 10000000;
}

static void *serve(void *unused) {
    (void)unused;
    struct sample slots[WIDGETS] = {0};
    for (int n = 0; n < count * KEYS; ++n) {
        struct _msg_info info;
        struct request req;
        struct reply out;
        const rcvid_t id = MsgReceive(channel, &req, sizeof req, &info);
        out.received = now();
        check(id > 0 && info.pid == getpid() && info.tid == caller &&
              info.srcmsglen == sizeof req && info.msglen == sizeof req &&
              req.widget >= 0 && req.widget < WIDGETS && req.key == n / count, "request");
        if (req.reset) memset(slots, 0, sizeof slots);
        struct sample *slot = &slots[req.widget];
        if (!hit(req.key, slot, &req.row)) *slot = req.row;
        out.bound = *slot;
        out.server = (int)pthread_self();
        out.replying = now();
        check(MsgReply(id, 0, &out, sizeof out) == 0, "reply");
    }
    return NULL;
}

static void load(void) {
    check(scanf("%5d", &count) == 1 && count > 0 && count <= MAX_ROWS, "count");
    for (int i = 0; i < count; ++i) {
        struct request *req = &inputs[i];
        struct sample *s = &req->row;
        s->position = i;
        check(scanf("%1d %1d %9d %64[0123456789abcdef] %3d %4d %12" SCNd64,
              &req->reset, &req->widget, &s->pid, s->sha, &s->row, &s->ms, &s->value) == 7 &&
              (req->reset == 1 || (i && req->reset == 0)) &&
              req->widget >= 0 && req->widget < WIDGETS && s->pid > 0 &&
              strlen(s->sha) == 64 && s->row >= 0 && s->row <= (req->widget == 1 ? 250 : 210) &&
              s->ms == s->row * (req->widget == 1 ? 20 : 4) &&
              s->value >= 0 && s->value % 10000000 != 5000000, "recorded row");
    }
    char extra;
    check(scanf(" %c", &extra) == EOF && feof(stdin), "end of input");
}

int main(void) {
    load();
    channel = ChannelCreate(_NTO_CHF_PRIVATE);
    check(channel >= 0, "channel");
    const int coid = ConnectAttach(ND_LOCAL_NODE, 0, channel, _NTO_SIDE_CHANNEL, 0);
    check(coid >= 0, "connect");
    caller = (int)pthread_self();
    pthread_t server;
    check(pthread_create(&server, NULL, serve, NULL) == 0, "server");
    printf("CACHE1 %d %d %d %d %d\n", getpid(), caller, (int)server, channel, count);
    for (int key = 0; key < KEYS; ++key) {
        for (int i = 0; i < count; ++i) {
            struct request in = inputs[i];
            struct reply out;
            in.key = key;
            const uint64_t sent = now();
            const int result = MsgSend(coid, &in, sizeof in, &out, sizeof out);
            const uint64_t returned = now();
            const struct sample *got = &out.bound;
            check(result == 0 && out.server == (int)server &&
                  got->position >= 0 && got->position <= i, "MsgSend");
            const struct sample *r = &inputs[got->position].row;
            check(got->pid == r->pid && got->row == r->row && got->ms == r->ms &&
                  got->value == r->value && strcmp(got->sha, r->sha) == 0, "binding");
            printf("%d %d %d %d %d %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
                   key, i, got->position, got->pid, got->row, sent, out.received, out.replying, returned);
        }
    }
    check(pthread_join(server, NULL) == 0, "join");
    check(ConnectDetach(coid) == 0 && ChannelDestroy(channel) == 0, "close");
    return fflush(stdout) == 0 ? 0 : 2;
}
