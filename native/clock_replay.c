/* ECG Replay Lab | two sampled clocks over one exact common period.
 * QNX 8: qcc -Vgcc_ntox86_64 -std=c11 -O2 clock_replay.c -o clocks
 * Host:  cc -std=c11 -O2 clock_replay.c -o clocks
 *
 * The QNX processes publish row indices. The viewer looks those rows up
 * in separate synthetic recordings. We do not measure a biological delay.
 * Logical time advances as fast as the producers can exchange messages.
 */
#if defined(__QNXNTO__) && !defined(_QNX_SOURCE)
#define _QNX_SOURCE 1
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { STEP = 4, LUNG_STEP = 20, BEAT = 840, BREATH = 5000, SPAN = 105000,
       N = SPAN / STEP, PULSE = 0, LUNG = 1 };
struct frame { int beat, breath; };
static struct frame frames[N];

/* Replace this pure function to grade another host mapping. Use the last
 * published respiratory row at or before this replay timestamp. */
static int select_lung(int ms)
{
    return (ms % BREATH) / LUNG_STEP;
}

/* Deliberate mistake: restart the breath after exactly six heartbeats.
 * Hold the last in-period row until this synthetic reset. */
static int locked_lung(int ms)
{
    const int i = (ms % (6 * BEAT)) / LUNG_STEP;
    return i < BREATH / LUNG_STEP ? i : BREATH / LUNG_STEP - 1;
}

#ifdef __QNXNTO__
#include <inttypes.h>
#include <signal.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

struct tick { int source, ordinal, index; };
static pid_t worker[2];
static int channel;

static void require(int ok, const char *operation)
{
    if (ok) return;
    fprintf(stderr, "clock replay failed at %s\n", operation);
    _exit(2);
}

static uint64_t now_ns(void)
{
    struct timespec t;
    require(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "clock_gettime");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static void publish(pid_t collector, int stream)
{
    const int dt = stream == PULSE ? STEP : LUNG_STEP;
    const int length = (stream == PULSE ? BEAT : BREATH) / dt;
    int ordinal, index = 0;
    int coid;
    alarm(25);
    coid = ConnectAttach(ND_LOCAL_NODE, collector, channel, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "ConnectAttach");
    for (ordinal = 0; ordinal < SPAN / dt; ++ordinal) {
        const struct tick m = {stream, ordinal, index};
        int stamp = -1;
        require(MsgSend(coid, &m, sizeof m, &stamp, sizeof stamp) == 0, "MsgSend");
        require(stamp == ordinal * dt, "acknowledged clock");
        if (++index == length) index = 0;
    }
    require(ConnectDetach(coid) == 0, "ConnectDetach");
    _exit(0);
}

static void collect(int record)
{
    const pid_t collector = getpid();
    struct tick latest[2];
    rcvid_t held[2] = {0, 0};
    int received[2] = {0, 0};
    uint64_t start, end;
    int i, k;
    alarm(25);
    channel = ChannelCreate(0);
    require(channel >= 0, "ChannelCreate");
    for (k = 0; k < 2; ++k) {
        worker[k] = fork();
        require(worker[k] >= 0, "fork");
        if (!worker[k]) publish(collector, k);
    }
    start = now_ns();
    for (i = 0; i < N; ++i) {
        const int ms = i * STEP;
        const int need = (ms % LUNG_STEP == 0) ? 2 : 1;
        /* The next respiratory request may already be waiting. Retain its
         * receive ID without publishing it early or blocking pulse progress. */
        while (!held[PULSE] || (need == 2 && !held[LUNG])) {
            struct _msg_info info;
            struct tick m;
            const rcvid_t id = MsgReceive(channel, &m, sizeof m, &info);
            require(id > 0 && info.msglen == sizeof m && info.srcmsglen == sizeof m, "MsgReceive");
            k = m.source;
            require((k == PULSE || k == LUNG) && !held[k] && worker[k] == info.pid, "producer");
            require(m.ordinal == received[k] && m.index >= 0 &&
                    m.index < (k == PULSE ? BEAT / STEP : BREATH / LUNG_STEP), "row");
            ++received[k];
            held[k] = id;
            latest[k] = m;
        }
        frames[i].beat = latest[PULSE].index;
        /* Only the acknowledged sample may be visible between ticks. */
        frames[i].breath = need == 2 ? latest[LUNG].index : frames[i - 1].breath;
        for (k = 0; k < need; ++k) {
            require(MsgReply(held[k], 0, &ms, sizeof ms) == 0, "MsgReply");
            held[k] = 0;
        }
    }
    end = now_ns();
    for (k = 0; k < 2; ++k) {
        int status;
        require(!held[k] && waitpid(worker[k], &status, 0) == worker[k] &&
                WIFEXITED(status) && !WEXITSTATUS(status), "producer exit");
    }
    require(ChannelDestroy(channel) == 0, "ChannelDestroy");
    alarm(0);
    if (record) {
        printf("CLOCK1 %ld %ld %ld %d %d %d %" PRIu64 " %" PRIu64 "\n",
               (long)collector, (long)worker[0], (long)worker[1], channel,
               received[PULSE], received[LUNG], start, end);
    }
}
#else
static void collect(int record)
{
    int i, pulse = 0, breath = 0;
    (void)record;
    for (i = 0; i < N; ++i) {
        frames[i].beat = pulse;
        frames[i].breath = breath;
        if (++pulse == BEAT / STEP) pulse = 0;
        if ((i + 1) % (LUNG_STEP / STEP) == 0 && ++breath == BREATH / LUNG_STEP) breath = 0;
    }
}
#endif

int main(int argc, char **argv)
{
    int i, errors = 0, first = -1;
    const int locked = argc == 2 && !strcmp(argv[1], "--locked");
    const int dump = argc == 2 && !strcmp(argv[1], "--dump");
#ifdef __QNXNTO__
    const int record = argc == 2 && !strcmp(argv[1], "--record");
#else
    const int record = 0;
#endif
    if (argc != 1 && !locked && !dump && !record) {
        fputs("usage: clocks [--locked | --dump]\n", stderr);
        return 2;
    }
    collect(record);
    for (i = 0; i < N; ++i) {
        const int ms = i * STEP, chosen = locked ? locked_lung(ms) : select_lung(ms);
        if (dump || record) {
            printf("%d %d %d %d %d\n", ms, frames[i].beat, frames[i].breath,
                   locked_lung(ms), select_lung(ms));
        }
        if (chosen != frames[i].breath || (ms % BEAT) / STEP != frames[i].beat) {
            if (first < 0) first = ms;
            ++errors;
        }
    }
    if (!dump && !record) {
        printf("%s | %d/%d wrong frames", locked ? "Six beats" : "Timestamps", errors, N);
        if (errors) printf(" | first at %d ms", first);
        puts("");
    }
    if (fflush(stdout) || ferror(stdout)) return 2;
    return errors && !dump && !record ? 1 : 0;
}
