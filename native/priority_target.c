/* Hold the heart sample constant. Change only channel priority inheritance
 * and whether a bounded, medium-priority thread is runnable. Each channel is
 * private. All three SCHED_FIFO threads run on CPU 0 in this process only. */
#include "loadstep.h"
#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <sched.h>
#include <semaphore.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <time.h>
#include <unistd.h>

enum { SETUP = 7, SERVER = 12, BACKGROUND = 16, DISPLAY = 20 };
enum { WORK_NS = 8000000, SETTING = 145, BEAT = 8, SAMPLE_MS = 404 };
struct request { int setting, beat, ms; };
struct response { int ms, tid; double pressure; };
struct trial {
    int channel, server, background, caller, before, sender, effective, cpu;
    uint64_t waiting, received, replying, start, finish, cost;
    sem_t ready, release;
};
static struct pump_result cycles[LOADSTEP_BEATS];

static void check(int ok, const char *where) {
    if (!ok) {
        fprintf(stderr, "priority-qnx failed at %s (errno %d)\n", where, errno);
        _Exit(2);
    }
}

static uint64_t ns(clockid_t id) {
    struct timespec t;
    check(clock_gettime(id, &t) == 0, "clock_gettime");
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static int current(void) {
    struct sched_param p;
    check(SchedGet(0, 0, &p) == SCHED_FIFO, "SchedGet policy");
    return p.sched_curpriority;
}

static void enter(int priority) {
    const struct sched_param p = {.sched_priority = priority};
    check(ThreadCtl(_NTO_TCTL_RUNMASK, (void *)(uintptr_t)1) == 0, "CPU 0 affinity");
    check(SchedSet(0, 0, SCHED_FIFO, &p) == 0, "SchedSet");
    check(SchedGetCpuNum() == 0 && current() == priority, "thread configuration");
}

static void *heart(void *arg) {
    struct trial *t = arg;
    struct _msg_info info;
    struct request in;
    enter(SERVER);
    t->server = (int)pthread_self();
    t->before = current();
    t->waiting = ns(CLOCK_MONOTONIC);
    check(sem_post(&t->ready) == 0, "server ready");
    const rcvid_t id = MsgReceive(t->channel, &in, sizeof in, &info);
    t->received = ns(CLOCK_MONOTONIC);
    t->effective = current();
    t->cpu = (int)SchedGetCpuNum();
    check(id > 0 && info.pid == getpid() && info.tid == t->caller &&
          info.srcmsglen == sizeof in && in.setting == SETTING &&
          in.beat == BEAT && in.ms == SAMPLE_MS, "MsgReceive");
    t->sender = info.priority;
    const struct response out = {in.ms, t->server, cycles[in.beat-1].rows[in.ms/4].root_pressure};
    t->replying = ns(CLOCK_MONOTONIC);
    check(MsgReply(id, 0, &out, sizeof out) == 0, "MsgReply");
    return NULL;
}

static void *background(void *arg) {
    struct trial *t = arg;
    enter(BACKGROUND);
    t->background = (int)pthread_self();
    check(sem_post(&t->ready) == 0, "background ready");
    check(sem_wait(&t->release) == 0, "background release");
    t->start = ns(CLOCK_MONOTONIC);
    const uint64_t start = ns(CLOCK_THREAD_CPUTIME_ID);
    /* Bound CPU time rather than loop count so the two trials offer the
     * same interference budget even if the guest is briefly descheduled. */
    volatile uint32_t mix = 1;
    do {
        for (unsigned i = 0; i < 1024; ++i) mix = mix * 1664525u + 1013904223u;
        check(ns(CLOCK_MONOTONIC) - t->start < UINT64_C(250000000), "work limit");
        t->cost = ns(CLOCK_THREAD_CPUTIME_ID) - start;
    } while (t->cost < WORK_NS);
    t->finish = ns(CLOCK_MONOTONIC);
    check(current() == BACKGROUND && SchedGetCpuNum() == 0, "background configuration");
    return NULL;
}

static void run(int index) {
    const int fixed = !(index & 1), busy = index >= 2;
    const unsigned flags = _NTO_CHF_PRIVATE | (fixed ? _NTO_CHF_FIXED_PRIORITY : 0);
    struct trial t = {0};
    pthread_t server, other;
    enter(SETUP);
    t.caller = (int)pthread_self();
    t.channel = ChannelCreate(flags);
    check(t.channel >= 0, "ChannelCreate");
    const int coid = ConnectAttach(ND_LOCAL_NODE, 0, t.channel, _NTO_SIDE_CHANNEL, 0);
    check(coid >= 0 && sem_init(&t.ready, 0, 0) == 0 && sem_init(&t.release, 0, 0) == 0, "setup");
    /* The caller starts below both children. They can block on the private
     * channel and release semaphore before the caller raises its priority. */
    check(pthread_create(&server, NULL, heart, &t) == 0 && sem_wait(&t.ready) == 0, "heart start");
    if (busy) check(pthread_create(&other, NULL, background, &t) == 0 &&
                    sem_wait(&t.ready) == 0, "background start");
    enter(DISPLAY);
    const struct request req = {SETTING, BEAT, SAMPLE_MS};
    struct response reply = {0};
    const uint64_t release = ns(CLOCK_MONOTONIC);
    if (busy) check(sem_post(&t.release) == 0, "release");
    const uint64_t sent = ns(CLOCK_MONOTONIC);
    const int result = MsgSend(coid, &req, sizeof req, &reply, sizeof reply);
    const uint64_t returned = ns(CLOCK_MONOTONIC);
    check(result == 0 && reply.ms == SAMPLE_MS && current() == DISPLAY &&
          SchedGetCpuNum() == 0, "MsgSend");
    check(pthread_join(server, NULL) == 0, "heart join");
    if (busy) check(pthread_join(other, NULL) == 0, "background join");
    check(reply.tid == t.server && reply.pressure == cycles[BEAT-1].rows[SAMPLE_MS/4].root_pressure,
          "sample identity");
    check(ConnectDetach(coid) == 0 && ChannelDestroy(t.channel) == 0 &&
          sem_destroy(&t.ready) == 0 && sem_destroy(&t.release) == 0, "cleanup");
    enter(SETUP);
    printf("CALL %d %u %d %d %d %d %d %d %d %" PRIu64 " %" PRIu64 " %" PRIu64
           " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %d %.6f\n",
           index, flags, t.cpu, t.caller, t.server, t.background, t.before, t.sender, t.effective,
           t.waiting, release, sent, t.received, t.replying, returned,
           t.start, t.finish, t.cost, reply.ms, reply.pressure);
}

int main(int argc, char **argv) {
    /* Rotate the four cells across positions and balance predecessor order. */
    static const int order[4][4] = {{0,1,3,2}, {1,2,0,3}, {2,3,1,0}, {3,0,2,1}};
    if (argc != 2 || argv[1][0] < '0' || argv[1][0] > '3' || argv[1][1]) return 1;
    const int row = argv[1][0] - '0';
    alarm(6);
    check(loadstep_solve(SETTING, cycles), "heart model");
    printf("PRIORITY1 %d %d FIFO %d %d %d %d %d %d\n", getpid(), row, SERVER,
           BACKGROUND, DISPLAY, WORK_NS, SETTING, BEAT);
    for (int i = 0; i < 4; ++i) run(order[row][i]);
    return 0;
}
