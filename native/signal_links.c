/* ECG Replay Lab. Join two independent publishers on a logical 4 ms clock.
 * Generate a standalone test with node tools/check_signal_links.mjs --source.
 * The percentages below are software test inputs, not oximetry estimates.
 *
 * QNX 8     qcc -Vgcc_ntox86_64 -std=c11 -O2 links.c -o links
 * Host      cc -std=c11 -O2 links.c -o links
 * Run       ./links faults  or  ./links clean
 */
#include "sensor_core.h"
#include <inttypes.h>

enum { FRAMES = 2100, OPTICAL_EVERY = 21, QUALITY = 64 };
enum { HEAD, ARMS, LEGS, LUNGS, BAND, JOIN_COUNT };
enum { MATCH = 0, INPUT = 1, BINDING = 2, PREROLL = 4, UPSTREAM = 8 };
struct optical { int32_t seq, wrist_id, pct, valid; };
struct receipt { int32_t ms; uint8_t reject[7], links[JOIN_COUNT]; };
struct entry {
    struct bundle sensors;
    struct optical o;
    struct receipt ack;
    uint32_t sensor_id, optical_id;
    uint64_t complete;
};
static struct entry ledger[FRAMES];

/* Fixed plateaus make identical percentages from different beats possible.
 * There is no pressure-to-oxygen conversion. */
static int pattern(int seq)
{
    static const int steps[] = {98, 99, 99, 98, 97, 96, 97, 98, 98, 97};
    return steps[seq / 10];
}

static struct optical optical_sample(int i, int clean)
{
    const int n = i / OPTICAL_EVERY;
    struct optical o = {n, i / 3, pattern(n), 1};
    if (!clean && n == 80) o.wrist_id -= 70; /* Same percentage, previous beat. */
    if (!clean && n >= 90 && n < 93) o.valid = 0; /* Explicitly invalid, no hold. */
    return o;
}

/* Only a validated, previously received aortic publication is eligible.
 * The two loopbacks publish at different rates. Look up the source at the
 * publication time, not the current repaint. Never index by untrusted IDs. */
static unsigned delayed(int i, int k, const struct receipt *ack)
{
    const int ms = i * STEP;
    const int origin = (ms - ms % cadence[k] - relay_lag[k]) / STEP;
    const struct packet *p = &ledger[i].sensors.slots[k];
    const struct packet *a;
    if (ack->reject[k]) return INPUT;
    if (origin < 0) return PREROLL;
    if (ledger[origin].ack.reject[HEART]) return UPSTREAM;
    a = &ledger[origin].sensors.slots[HEART];
    return p->value == a->value && p->row == a->row && p->pid == a->pid ? MATCH : BINDING;
}

/* This checker gets no scenario selector. The optical decision is held
 * until the next optical publication, even as the wrist keeps updating. */
static void validate(int i)
{
    struct entry *e = &ledger[i];
    struct receipt *ack = &e->ack;
    const struct packet *p = e->sensors.slots;
    const struct flags f = inspect(&e->sensors, i * STEP);
    const int n = i / OPTICAL_EVERY;
    ack->ms = i * STEP;
    memcpy(ack->reject, f.mask, CHANNELS);
    ack->reject[6] = (e->o.seq != n ? SEQUENCE : 0) |
        (e->o.pct != pattern(n) ? VALUE : 0) | (e->o.valid != 1 ? QUALITY : 0);
    ack->links[HEAD] = f.mask[HEART] || f.mask[BRAIN] ? INPUT :
        p[HEART].row != p[BRAIN].row ? BINDING : MATCH;
    ack->links[ARMS] = delayed(i, WRIST, ack);
    ack->links[LEGS] = delayed(i, ANKLE, ack);
    ack->links[LUNGS] = f.mask[LEFT] || f.mask[RIGHT] ? INPUT :
        p[LEFT].sequence != p[RIGHT].sequence || p[LEFT].row != p[RIGHT].row ? BINDING : MATCH;
    if (i % OPTICAL_EVERY == 0) {
        ack->links[BAND] = ack->reject[6] ? INPUT :
            ack->links[ARMS] != MATCH ? ack->links[ARMS] == PREROLL ? PREROLL : UPSTREAM :
            e->o.wrist_id != p[WRIST].sequence ? BINDING : MATCH;
    } else ack->links[BAND] = ledger[i - 1].ack.links[BAND];
}

#ifdef __QNXNTO__
#include <signal.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static void require(int ok, const char *op)
{
    if (ok) return;
    fprintf(stderr, "Signal links failed at %s\n", op);
    _exit(2);
}

static uint64_t nanos(void)
{
    struct timespec ts;
    require(clock_gettime(CLOCK_MONOTONIC, &ts) == 0, "clock");
    return UINT64_C(1000000000) * (uint64_t)ts.tv_sec + (uint64_t)ts.tv_nsec;
}

static void publisher(pid_t monitor, int ch, int optical, int clean)
{
    struct bundle b = {0};
    struct optical o;
    struct receipt r;
    int i, coid;
    alarm(20);
    coid = ConnectAttach(ND_LOCAL_NODE, monitor, ch, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "ConnectAttach");
    for (i = 0; i < FRAMES; i += optical ? OPTICAL_EVERY : 1) {
        if (optical) {
            o = optical_sample(i, clean);
            require(MsgSend(coid, &o, sizeof o, &r, sizeof r) == 0, "optical send");
        } else {
            make_frame(&b, i, clean);
            require(MsgSend(coid, &b, sizeof b, &r, sizeof r) == 0, "bundle send");
        }
        require(r.ms == i * STEP, "reply time");
    }
    require(ConnectDetach(coid) == 0, "ConnectDetach");
    _exit(0);
}

static rcvid_t receive(int ch, pid_t sender, void *dst, size_t size)
{
    struct _msg_info inf;
    const rcvid_t id = MsgReceive(ch, dst, size, &inf);
    require(id > 0 && inf.pid == sender && inf.msglen == (ssize_t)size &&
            inf.srcmsglen == (ssize_t)size, "MsgReceive");
    return id;
}

static void run(int clean)
{
    int ch[2], k, i, status;
    pid_t sender[2];
    const pid_t self = getpid();
    uint64_t start;
    alarm(20);
    for (k = 0; k < 2; ++k) {
        ch[k] = ChannelCreate(0);
        require(ch[k] >= 0, "ChannelCreate");
        sender[k] = fork();
        require(sender[k] >= 0, "fork");
        if (!sender[k]) publisher(self, ch[k], k, clean);
    }
    start = nanos();
    for (i = 0; i < FRAMES; ++i) {
        struct entry *e = &ledger[i];
        const rcvid_t bus = receive(ch[0], sender[0], &e->sensors, sizeof e->sensors);
        rcvid_t band = 0;
        require(e->sensors.ms == i * STEP, "frame time");
        if (i % OPTICAL_EVERY == 0) band = receive(ch[1], sender[1], &e->o, sizeof e->o);
        else e->o = ledger[i - 1].o;
        e->sensor_id = (uint32_t)bus;
        e->optical_id = (uint32_t)band;
        validate(i);
        if (band) require(MsgReply(band, 0, &e->ack, sizeof e->ack) == 0, "optical reply");
        require(MsgReply(bus, 0, &e->ack, sizeof e->ack) == 0, "bundle reply");
        e->complete = nanos() - start;
    }
    for (k = 0; k < 2; ++k) {
        require(waitpid(sender[k], &status, 0) == sender[k] && WIFEXITED(status) && !WEXITSTATUS(status), "waitpid");
        require(ChannelDestroy(ch[k]) == 0, "ChannelDestroy");
    }
    alarm(0);
    printf("LINKS 1 %s %ld %ld %d %ld %d %d %d %" PRIu64 "\n",
           clean ? "clean" : "faults", (long)self, (long)sender[0], ch[0], (long)sender[1], ch[1],
           FRAMES, FRAMES / OPTICAL_EVERY, start);
}
#else
static void run(int clean)
{
    int i;
    printf("HOST 1 %s\n", clean ? "clean" : "faults");
    for (i = 0; i < FRAMES; ++i) {
        make_frame(&ledger[i].sensors, i, clean);
        ledger[i].o = optical_sample(i - i % OPTICAL_EVERY, clean);
        validate(i);
    }
}
#endif

static void dump(const struct entry *e)
{
    int k;
    printf("%d", e->ack.ms);
    for (k = 0; k < CHANNELS; ++k) {
        const struct packet *p = &e->sensors.slots[k];
        if (p->route < 0) printf(" -");
        else printf(" %d:%d:%d:%d:%" PRId64, p->route, p->pid, p->sequence, p->row, p->value);
    }
    printf(" %d:%d:%d:%d", e->o.seq, e->o.wrist_id, e->o.pct, e->o.valid);
    for (k = 0; k < 7; ++k) printf(" %u", (unsigned)e->ack.reject[k]);
    for (k = 0; k < JOIN_COUNT; ++k) printf(" %u", (unsigned)e->ack.links[k]);
    printf(" %" PRIu32 " %" PRIu32 " %" PRIu64 "\n", e->sensor_id, e->optical_id, e->complete);
}

int main(int argc, char **argv)
{
    int i;
    if (argc != 2 || (strcmp(argv[1], "clean") && strcmp(argv[1], "faults"))) return 2;
    run(!strcmp(argv[1], "clean"));
    for (i = 0; i < FRAMES; ++i) dump(&ledger[i]);
    puts("END");
    return ferror(stdout) ? 2 : 0;
}
