/* ECG Replay Lab | six-channel replay integrity monitor.
 * Generate the lookup table from the pinned waveforms with
 *     node tools/sensor_fixtures.mjs --header > native/sensor_rows.h
 * or use the single-file C export from Sensor lab.
 * QNX 8   qcc -Vgcc_ntox86_64 -std=c11 -O2 sensor_guard.c -o guard
 * Host    cc -std=c11 -O2 sensor_guard.c -o guard
 *
 * The wrist and ankle are delayed software loopbacks of aortic pressure.
 * A stored source PID identifies a recording. It is distinct from the
 * real channel sender PID checked by the QNX receiver on every request.
 */
#if defined(__QNXNTO__) && !defined(_QNX_SOURCE)
#define _QNX_SOURCE 1
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "sensor_rows.h"

enum { N = 26250, CHANNELS = 6, STEP = 4 };
enum { BRAIN, HEART, LEFT, RIGHT, WRIST, ANKLE };
enum { MISSING = 1, ROUTE = 2, SOURCE = 4, SEQUENCE = 8, ROW = 16, VALUE = 32 };
struct packet { int32_t route, pid, sequence, row; int64_t value; };
struct bundle { int32_t ms; struct packet slots[CHANNELS]; };
struct flags { uint8_t mask[CHANNELS]; };
static struct flags logbook[N];
static const char *const profiles[] = {"faults", "clean", "loss", "channel", "pid", "sequence", "row", "payload"};
static int profile;

/* Change one field of every otherwise clean packet. Never pass the
 * selected mutation or source row index into the monitor as an oracle. */
static void mutate(struct packet *p)
{
    switch (profile) {
    case 2: p->route = -1; break;
    case 3: p->route = (p->route + 1) % CHANNELS; break;
    case 4: ++p->pid; break;
    case 5: p->sequence = (p->sequence + 1) % N; break;
    case 6: p->row = (p->row + 1) % 250; break;
    case 7: p->value ^= INT64_C(1); break;
    default: break;
    }
}
static const int cadence[] = {4, 4, 20, 20, 12, 28};
static const int relay_lag[] = {0, 0, 0, 0, 48, 112};
static const int workers[] = {PID_HIGH, PID_HEART, PID_LEFT, PID_RIGHT, PID_HEART, PID_HEART};
static const int64_t *const signals[] = {high_rows, heart_rows, left_rows, right_rows, heart_rows, heart_rows};

/* Test driver. A sequence number belongs to a publication, not a repaint. */
static struct packet publish(int slot, int ms)
{
    const int seq = ms / cadence[slot];
    const int tick = seq * cadence[slot];
    const int breath = slot == LEFT || slot == RIGHT;
    const int row = breath ? tick / 20 % 250 : ((tick + 840 - relay_lag[slot]) / 4) % 210;
    const struct packet p = {slot, workers[slot], seq, row, signals[slot][row]};
    return p;
}

static void make_frame(struct bundle *b, int i, int clean)
{
    const int ms = STEP * i;
    struct packet *p = b->slots;
    int k;
    b->ms = ms;
    for (k = 0; k < CHANNELS; ++k) p[k] = publish(k, ms);
    if (clean) {
        if (profile > 1) {
            for (k = 0; k < CHANNELS; ++k) mutate(&p[k]);
        }
        return;
    }
    if (ms >= 344 && ms < 424) {
        p[BRAIN].pid = PID_LOW;
        p[BRAIN].value = low_rows[p[BRAIN].row];
    } else if (ms >= 1244 && ms < 1324) {
        p[HEART] = publish(HEART, 1240);
    } else if (ms >= 2380 && ms < 2580) {
        p[LEFT] = publish(RIGHT, ms);
        p[RIGHT] = publish(LEFT, ms);
    } else if (ms >= 3360 && ms < 4200) {
        p[WRIST] = publish(WRIST, ms - 840);
    } else if (ms >= 4200 && ms < 4340) {
        p[ANKLE].route = -1;
    } else if (ms >= 5000 && ms < 5260) {
        const int row = (ms % 5040) / 20;
        for (k = LEFT; k <= RIGHT; ++k) {
            p[k].row = row >= 250 ? 249 : row;
            p[k].value = signals[k][p[k].row];
        }
    } else if (ms >= 6080 && ms < 6160) {
        p[RIGHT].value ^= INT64_C(1);
    }
}

/* Monitor. Never index the reference with a packet-supplied field.
 * This function has no knowledge of injected faults or their times. */
static struct flags inspect(const struct bundle *b, int ms)
{
    struct flags f;
    int k;
    for (k = 0; k < CHANNELS; ++k) {
        const struct packet *p = &b->slots[k];
        const int stamp = ms - ms % cadence[k];
        const int respiratory = k == LEFT || k == RIGHT;
        const int row = respiratory ? (stamp % 5000) / 20 : ((stamp - relay_lag[k] + 840) % 840) / 4;
        unsigned mask = 0;
        if (p->route < 0) mask = MISSING;
        else {
            if (p->route != k) mask |= ROUTE;
            if (p->pid != workers[k]) mask |= SOURCE;
            if (p->sequence != stamp / cadence[k]) mask |= SEQUENCE;
            if (p->row != row) mask |= ROW;
            if (p->value != signals[k][row]) mask |= VALUE;
        }
        f.mask[k] = (uint8_t)mask;
    }
    return f;
}

#ifdef __QNXNTO__
#include <inttypes.h>
#include <signal.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static void require(int ok, const char *op)
{
    if (ok) return;
    fprintf(stderr, "sensor guard failed at %s\n", op);
    _exit(2);
}

static uint64_t timestamp(void)
{
    struct timespec t;
    require(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "clock_gettime");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static void producer(int clean, pid_t monitor, int channel)
{
    int i, coid;
    struct bundle msg;
    struct flags ack;
    memset(&msg, 0, sizeof msg);
    alarm(20);
    coid = ConnectAttach(ND_LOCAL_NODE, monitor, channel, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "ConnectAttach");
    for (i = 0; i < N; ++i) {
        make_frame(&msg, i, clean);
        require(MsgSend(coid, &msg, sizeof msg, &ack, sizeof ack) == 0, "MsgSend");
    }
    require(ConnectDetach(coid) == 0, "ConnectDetach");
    _exit(0);
}

static void monitor(int clean, int record)
{
    const pid_t self = getpid();
    int i, channel, status;
    pid_t sender;
    uint64_t start, end;
    alarm(20);
    channel = ChannelCreate(0);
    require(channel >= 0, "ChannelCreate");
    sender = fork();
    require(sender >= 0, "fork");
    if (!sender) producer(clean, self, channel);
    start = timestamp();
    for (i = 0; i < N; ++i) {
        struct _msg_info info;
        struct bundle msg;
        const rcvid_t id = MsgReceive(channel, &msg, sizeof msg, &info);
        require(id > 0 && info.msglen == sizeof msg && info.srcmsglen == sizeof msg, "MsgReceive");
        require(info.pid == sender && msg.ms == i * STEP, "sender and frame");
        logbook[i] = inspect(&msg, i * STEP);
        require(MsgReply(id, 0, &logbook[i], sizeof logbook[i]) == 0, "MsgReply");
    }
    end = timestamp();
    require(waitpid(sender, &status, 0) == sender && WIFEXITED(status) && !WEXITSTATUS(status), "waitpid");
    require(ChannelDestroy(channel) == 0, "ChannelDestroy");
    alarm(0);
    if (record) {
        printf("GUARD1 %s %ld %ld %d %d %" PRIu64 " %" PRIu64 "\n",
               profiles[profile], (long)self, (long)sender, channel, N, start, end);
    }
}
#else
static void monitor(int clean, int record)
{
    int i;
    struct bundle msg;
    (void)record;
    for (i = 0; i < N; ++i) {
        make_frame(&msg, i, clean);
        logbook[i] = inspect(&msg, i * STEP);
    }
}
#endif

static void print_packets(int clean)
{
    int i, k;
    struct bundle msg;
    for (i = 0; i < N; ++i) {
        make_frame(&msg, i, clean);
        printf("%d", msg.ms);
        for (k = 0; k < CHANNELS; ++k) {
            const struct packet *p = &msg.slots[k];
            if (p->route < 0) printf(" -");
            else {
                /* The wire value is nonnegative. Older Windows CRTs do not
                 * agree on the length specifier for a 64-bit integer. */
                const unsigned hi = (unsigned)(p->value / 100000000);
                const unsigned lo = (unsigned)(p->value % 100000000);
                printf(" %d:%d:%d:%d:", (int)p->route, (int)p->pid, (int)p->sequence, (int)p->row);
                if (hi) printf("%u%08u", hi, lo);
                else printf("%u", lo);
            }
        }
        puts("");
    }
}

int main(int argc, char **argv)
{
    int i, k, wrong = 0, first = -1, clean = 0, dump = 0, packets = 0, record = 0;
    for (i = 1; i < argc; ++i) {
        if (!strcmp(argv[i], "--clean") && !clean) {
            clean = 1;
            profile = 1;
        }
        else if (!strcmp(argv[i], "--mutate") && !clean && i + 1 < argc) {
            ++i;
            for (profile = 2; profile < 8; ++profile)
                if (!strcmp(argv[i], profiles[profile])) break;
            if (profile == 8) {
                fputs("choose loss, channel, pid, sequence, row or payload\n", stderr);
                return 2;
            }
            clean = 1;
        }
        else if (!strcmp(argv[i], "--dump") && !dump && !packets && !record) dump = 1;
        else if (!strcmp(argv[i], "--packets") && !dump && !packets && !record) packets = 1;
#ifdef __QNXNTO__
        else if (!strcmp(argv[i], "--record") && !dump && !packets && !record) record = 1;
#endif
        else {
            fputs("usage: guard [--clean | --mutate FIELD] [--dump | --packets]\n", stderr);
            return 2;
        }
    }
    if (packets) {
        print_packets(clean);
        return fflush(stdout) || ferror(stdout) ? 2 : 0;
    }
    monitor(clean, record);
    for (i = 0; i < N; ++i) {
        if (dump || record) printf("%d", i * STEP);
        for (k = 0; k < CHANNELS; ++k) {
            unsigned m = logbook[i].mask[k];
            if (dump || record) printf(" %u", m);
            if (m) {
                if (first < 0) first = i * STEP;
                ++wrong;
            }
        }
        if (dump || record) puts("");
    }
    if (!dump && !record) {
        printf("%d/%d channel checks failed", wrong, N * CHANNELS);
        if (first >= 0) printf(" | first at %d ms", first);
        puts("");
    }
    if (fflush(stdout) || ferror(stdout)) return 2;
    return wrong && !dump && !record ? 1 : 0;
}
