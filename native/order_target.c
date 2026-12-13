/* Reply order experiment on QNX. Six clients request the three panels
 * in two screen revisions. Hold all six receive IDs, reply in a chosen
 * order and require an echo of each delivered record before releasing
 * the next. These are controlled orders, not a scheduler benchmark. */
#include <errno.h>
#include <inttypes.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { PANELS = 3, N = 6, ALL = 7, ORDERS = 720, QUERY = 1, ECHO = 2 };
struct sample {
    int panel, source, index, ms;
    int64_t value;
    char sha[65];
};
struct message {
    int kind, trial, slot;
    uint64_t stamp;
    struct sample echoed;
};
struct call {
    rcvid_t request, echo;
    uint64_t sent, accepted, release, returned, observed;
};
struct screen {
    int received[2], arrival, newest, batch, versioned;
};
static struct sample table[N];
static pid_t clients[N];
static int channel;

static void check(int ok, const char *what) {
    if (!ok) {
        fprintf(stderr, "order-qnx failed at %s (errno %d)\n", what, errno);
        _exit(2);
    }
}
static uint64_t now(void) {
    struct timespec t;
    check(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "clock");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}
static void limit(int flags) {
    const uint64_t ns = UINT64_C(3000000000);
    check(TimerTimeout(CLOCK_MONOTONIC, flags, NULL, &ns, NULL) >= 0, "timeout");
}
static int equal(const struct sample *a, const struct sample *b) {
    return a->panel == b->panel && a->source == b->source && a->index == b->index &&
        a->ms == b->ms && a->value == b->value && !memcmp(a->sha, b->sha, sizeof a->sha);
}
static void read_input(void) {
    int count;
    check(scanf("%2d", &count) == 1 && count == N, "row count");
    for (int i = 0; i < N; ++i) {
        struct sample *s = &table[i];
        int reset;
        check(scanf("%1d %1d %10d %64[0123456789abcdef] %3d %5d %18" SCNd64,
                    &reset, &s->panel, &s->source, s->sha, &s->index, &s->ms, &s->value) == 7 &&
            reset == (i == 0) && s->panel == i % PANELS && s->source > 0 && strlen(s->sha) == 64 &&
            s->index >= 0 && s->ms == s->index * (s->panel == 1 ? 20 : 4) && s->value > 0, "input");
        if (i >= PANELS) {
            const struct sample *old = &table[i - PANELS];
            check(!equal(s, old) && (old->value + 5000000) / 10000000 ==
                                    (s->value + 5000000) / 10000000, "same display");
        }
    }
    char extra;
    check(scanf(" %c", &extra) == EOF && !ferror(stdin), "end");
}

static void client(pid_t server, int slot) {
    alarm(30);
    const int coid = ConnectAttach(ND_LOCAL_NODE, server, channel, _NTO_SIDE_CHANNEL, 0);
    check(coid >= 0, "connect");
    for (int n = 1; n <= ORDERS; ++n) {
        struct message m = {.kind = QUERY, .trial = n, .slot = slot};
        limit(_NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY);
        m.stamp = now();
        struct sample received;
        int status = MsgSend(coid, &m, sizeof m, &received, sizeof received);
        m.stamp = now();
        check(status == 0 && equal(&received, &table[slot]), "delivered row");
        m.kind = ECHO;
        m.echoed = received;
        limit(_NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY);
        check(MsgSend(coid, &m, sizeof m, NULL, 0) == 0, "echo");
    }
    check(ConnectDetach(coid) == 0, "detach");
    _exit(0);
}

static rcvid_t receive(int type, int n, struct message *m, uint64_t *time_ns) {
    struct _msg_info info;
    limit(_NTO_TIMEOUT_RECEIVE);
    const rcvid_t id = MsgReceive(channel, m, sizeof *m, &info);
    *time_ns = now();
    check(id > 0 && info.srcmsglen == sizeof *m && m->kind == type && m->trial == n &&
          m->slot >= 0 && m->slot < N && info.pid == clients[m->slot], "sender");
    return id;
}

/* Bit p is set when panel p displays the B revision. All panels start at
 * complete frame A. Simulate the four host policies on each verified echo. */
static void apply(struct screen *s, int i, char frames[4][N + 1], int step) {
    const int rev = i / PANELS, bit = 1 << (i % PANELS);
    s->arrival = rev ? s->arrival | bit : s->arrival & ~bit;
    if (rev) s->newest |= bit;
    s->received[rev] |= bit;
    if (s->received[rev] == ALL) {
        s->batch = rev ? ALL : 0;
        if (rev) s->versioned = ALL;
    }
    frames[0][step] = (char)('0' + s->arrival);
    frames[1][step] = (char)('0' + s->newest);
    frames[2][step] = (char)('0' + s->batch);
    frames[3][step] = (char)('0' + s->versioned);
}

static void run(int n, const int order[N]) {
    struct call calls[N] = {{0}};
    struct screen state = {0};
    char frames[4][N + 1] = {{0}}, accepted[N + 1] = {0}, released[N + 1] = {0};
    for (int k = 0; k < N; ++k) {
        struct message m;
        uint64_t t;
        const rcvid_t id = receive(QUERY, n, &m, &t);
        struct call *c = &calls[m.slot];
        check(c->request == 0 && m.stamp <= t, "pending request");
        c->request = id;
        c->sent = m.stamp;
        c->accepted = t;
        accepted[k] = (char)('0' + m.slot);
    }
    for (int k = 0; k < N; ++k) {
        const int i = order[k];
        struct call *c = &calls[i];
        struct message m;
        c->release = now();
        check(MsgReply(c->request, 0, &table[i], sizeof table[i]) == 0, "release");
        c->echo = receive(ECHO, n, &m, &c->observed);
        check(m.slot == i && equal(&m.echoed, &table[i]) &&
            c->release <= m.stamp && m.stamp <= c->observed, "confirmed row");
        c->returned = m.stamp;
        released[k] = (char)('0' + m.slot);
        apply(&state, m.slot, frames, k);
    }
    /* Keep clients blocked in their echo until all six are accounted for.
     * This prevents the next trial from entering the current trial. */
    for (int i = 0; i < N; ++i) check(MsgReply(calls[i].echo, 0, NULL, 0) == 0, "ack");
    printf("O %d %s %s %s %s %s %s\n", n, accepted, released, frames[0], frames[1], frames[2], frames[3]);
    for (int k = 0; k < N; ++k) {
        int i = order[k];
        const struct call *c = &calls[i];
        printf("R %d %ld %" PRId64 " %" PRId64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
               i, (long)clients[i], (int64_t)c->request, (int64_t)c->echo, c->sent, c->accepted,
               c->release, c->returned, c->observed);
    }
}

static void permutations(int depth, int used, int *n, int order[N]) {
    if (depth == N) {
        run(++*n, order);
        return;
    }
    for (int i = 0; i < N; ++i) if (!(used & (1 << i))) {
        order[depth] = i;
        permutations(depth + 1, used | (1 << i), n, order);
    }
}

int main(void) {
    int n = 0, order[N];
    alarm(30);
    read_input();
    channel = ChannelCreate(0);
    check(channel >= 0, "channel");
    const pid_t server = getpid();
    for (int i = 0; i < N; ++i) {
        clients[i] = fork();
        if (!clients[i]) client(server, i);
        check(clients[i] > 0, "fork");
    }
    printf("ORDER1 %ld %d", (long)server, channel);
    for (int i = 0; i < N; ++i) printf(" %ld", (long)clients[i]);
    putchar('\n');
    for (int i = 0; i < N; ++i) {
        const struct sample *s = &table[i];
        printf("S %d %d %d %s %d %d %" PRId64 "\n", i, s->panel, s->source, s->sha, s->index, s->ms, s->value);
    }
    permutations(0, 0, &n, order);
    check(n == ORDERS, "permutations");
    for (int i = 0; i < N; ++i) {
        int status;
        check(waitpid(clients[i], &status, 0) == clients[i] && WIFEXITED(status) && !WEXITSTATUS(status), "client exit");
    }
    check(ChannelDestroy(channel) == 0 && fflush(stdout) == 0, "shutdown");
    return 0;
}
