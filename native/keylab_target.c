/* Replay the five recorded signals through two QNX processes. Each producer
 * has the same immutable sample table. All IPC is completed before the
 * controller compares ordered pairs in memory for every field combination. */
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

enum { ROWS = 1135, WORKERS = 2, WIDGETS = 3, FIELDS = 5, KEYS = 1 << FIELDS };
enum { LABEL = 1, TIME_MS = 2, PRODUCER = 4, WAVEFORM = 8, ROW = 16 };

struct sample {
    int widget, pid, row, ms;
    int64_t value; /* recorded value in 10^-8 units */
    char sha[65];
};
struct reply {
    struct sample sample;
    int position;
    uint64_t received, replying;
};
struct worker { pid_t pid; int channel, connection; };
static struct sample original[ROWS], replay[WORKERS * ROWS];

static void require(int ok, const char *message) {
    if (!ok) {
        fprintf(stderr, "keylab-qnx failed at %s (errno %d)\n", message, errno);
        _exit(2);
    }
}

static uint64_t now(void) {
    struct timespec t;
    require(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "counter");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static void load(void) {
    int count;
    require(scanf("%5d", &count) == 1 && count == ROWS, "row count");
    for (int i = 0; i < count; ++i) {
        struct sample *s = &original[i];
        int reset;
        const int widget = i < 211 ? 0 : i < 713 ? 1 : 2;
        const int index = widget == 0 ? i : widget == 1 ? (i - 211) % 251 : (i - 713) % 211;
        require(scanf("%1d %1d %10d %64[0123456789abcdef] %3d %5d %18" SCNd64,
                      &reset, &s->widget, &s->pid, s->sha, &s->row, &s->ms, &s->value) == 7 &&
                reset == (i == 0) && s->widget == widget && s->pid > 0 && strlen(s->sha) == 64 &&
                s->row == index && s->ms == index * (widget == 1 ? 20 : 4) &&
                s->value >= 0 && s->value % 10000000 != 5000000, "row");
    }
    char extra;
    require(scanf(" %c", &extra) == EOF && !ferror(stdin), "end of rows");
}

static void serve(pid_t controller, int events) {
    alarm(20);
    const int channel = ChannelCreate(0);
    require(channel >= 0 && write(events, &channel, sizeof channel) == sizeof channel, "channel");
    close(events);
    for (int i = 0; i < ROWS; ++i) {
        int index;
        struct _msg_info info;
        const uint64_t limit = UINT64_C(3000000000);
        require(TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &limit, NULL) >= 0, "worker timeout");
        const rcvid_t id = MsgReceive(channel, &index, sizeof index, &info);
        const uint64_t received = now();
        require(id > 0 && info.pid == controller && info.srcmsglen == sizeof index && index == i, "request");
        struct reply out = {original[index], index, received, 0};
        out.sample.pid = getpid();
        out.replying = now();
        require(MsgReply(id, 0, &out, sizeof out) == 0, "reply");
    }
    require(ChannelDestroy(channel) == 0, "destroy");
    _exit(0);
}

static void start(struct worker *w) {
    int events[2];
    const pid_t controller = getpid();
    require(pipe(events) == 0, "pipe");
    w->pid = fork();
    if (w->pid == 0) {
        close(events[0]);
        serve(controller, events[1]);
    }
    close(events[1]);
    require(w->pid > 0 && read(events[0], &w->channel, sizeof w->channel) == sizeof w->channel, "worker");
    close(events[0]);
}

static void sample(struct worker *w, int lane, int index) {
    struct reply r;
    const uint64_t limit = UINT64_C(3000000000);
    require(TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &limit, NULL) >= 0,
            "controller timeout");
    const uint64_t sent = now();
    const int result = MsgSend(w->connection, &index, sizeof index, &r, sizeof r);
    const uint64_t returned = now();
    require(result == 0 && r.position == index && r.sample.pid == w->pid, "producer");
    const struct sample *a = &original[index], *b = &r.sample;
    require(a->widget == b->widget && a->row == b->row && a->ms == b->ms &&
            a->value == b->value && strcmp(a->sha, b->sha) == 0, "sample");
    replay[lane * ROWS + index] = *b;
    printf("R %d %d %d %s %d %d %" PRId64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
           lane, index, b->pid, b->sha, b->row, b->ms, b->value, sent, r.received, r.replying, returned);
}

static void finish(struct worker *w) {
    int status;
    require(ConnectDetach(w->connection) == 0, "detach");
    require(waitpid(w->pid, &status, 0) == w->pid && WIFEXITED(status) && WEXITSTATUS(status) == 0, "worker exit");
}

/* A hit for a candidate key is valid only if the producer, waveform and
 * source row all match. The underlying display uses one decimal place. */
static void compare(const struct sample *table, int count, int pass) {
    int wrong[WIDGETS][KEYS] = {{0}}, pairs[WIDGETS] = {0}, repeat[WIDGETS] = {0};
    for (int i = 0; i < count; ++i) {
        const struct sample *a = &table[i];
        for (int j = 0; j < count; ++j) {
            const struct sample *b = &table[j];
            if (a->widget != b->widget) continue;
            const int w = a->widget;
            ++pairs[w];
            const int same = a->pid == b->pid && a->row == b->row && strcmp(a->sha, b->sha) == 0;
            if (same) ++repeat[w];
            const int text = (a->value + 5000000) / 10000000 == (b->value + 5000000) / 10000000;
            const int hash = strcmp(a->sha, b->sha) == 0;
            for (int key = 0; key < KEYS; ++key) {
                const int hit = (!(key & LABEL) || text) &&
                    (!(key & TIME_MS) || a->ms == b->ms) &&
                    (!(key & PRODUCER) || a->pid == b->pid) &&
                    (!(key & WAVEFORM) || hash) &&
                    (!(key & ROW) || a->row == b->row);
                if (hit && !same) ++wrong[w][key];
                require(!same || hit, "exact repeat");
            }
        }
    }
    for (int w = 0; w < WIDGETS; ++w) {
        printf("K %d %d %d %d", pass, w, pairs[w], repeat[w]);
        for (int k = 0; k < KEYS; ++k) printf(" %d", wrong[w][k]);
        putchar('\n');
    }
}

int main(void) {
    struct worker workers[WORKERS];
    alarm(25);
    load();
    for (int i = 0; i < WORKERS; ++i) start(&workers[i]);
    for (int i = 0; i < WORKERS; ++i) {
        struct worker *w = &workers[i];
        w->connection = ConnectAttach(ND_LOCAL_NODE, w->pid, w->channel, _NTO_SIDE_CHANNEL, 0);
        require(w->connection >= 0, "connect");
    }
    printf("KEYLAB1 %ld %ld %d %ld %d %d\n", (long)getpid(), (long)workers[0].pid, workers[0].channel,
           (long)workers[1].pid, workers[1].channel, ROWS);
    for (int i = 0; i < ROWS; ++i)
        for (int lane = 0; lane < WORKERS; ++lane) sample(&workers[lane], lane, i);
    for (int i = 0; i < WORKERS; ++i) finish(&workers[i]);
    compare(original, ROWS, 0);
    compare(replay, ROWS * WORKERS, 1);
    require(fflush(stdout) == 0, "output");
    return 0;
}
