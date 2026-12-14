/*
 * QNX continuity experiment. One publisher exits on purpose. A kernel
 * disconnect notification and a 1 Hz timer independently start two hot
 * standbys from the same monotonic epoch. No signals to external processes.
 * Run with no arguments for an early exit, or "late" for a shorter gap.
 */
#ifndef _QNX_SOURCE
#define _QNX_SOURCE 1
#endif
#include <errno.h>
#include <inttypes.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { PRIMARY, EVENT, POLL, WORKERS, SLOTS = 420, STOP = 42 };
enum { TICK = _PULSE_CODE_MINAVAIL };
#define PERIOD UINT64_C(20000000)
#define SECOND UINT64_C(1000000000)
static const char role[] = "MEP";
struct values { int ao, bed, left, right; }; /* hundredths, mmHg and mL */
static const struct values rows[] = {
#include "continuity_rows.h"
};
_Static_assert(sizeof rows / sizeof *rows == SLOTS, "Wrong input length");

struct service { pid_t pid; int chid, coid, audit; };
struct start { uint64_t epoch; int after; };
struct armed { uint64_t received; int first; };
struct frame { uint64_t sent; int worker, seq; struct values v; };
union record { struct _pulse pulse; struct frame data; struct start start; };

static void need(int ok, const char *where) {
    if (!ok) {
        fprintf(stderr, "continuity: %s (errno %d)\n", where, errno);
        _exit(2);
    }
}

static uint64_t now(void) {
    struct timespec ts;
    need(clock_gettime(CLOCK_MONOTONIC, &ts) == 0, "clock");
    return ts.tv_sec * SECOND + ts.tv_nsec;
}

static struct timespec stamp(uint64_t t) {
    return (struct timespec){(time_t)(t / SECOND), (long)(t % SECOND)};
}

/* Keep stdout off the measured path. */
static char logbuf[160000];
static size_t used;
static void logrow(const char *fmt, ...) {
    va_list ap;
    va_start(ap, fmt);
    const int n = vsnprintf(logbuf + used, sizeof logbuf - used, fmt, ap);
    va_end(ap);
    need(n > 0 && (size_t)n < sizeof logbuf - used, "log capacity");
    used += (size_t)n;
}

static int connect_to(pid_t pid, int chid) {
    int id = ConnectAttach(ND_LOCAL_NODE, pid, chid, _NTO_SIDE_CHANNEL, 0);
    need(id >= 0, "ConnectAttach");
    return id;
}

static void publish(int k, int fd, pid_t host, int inbox, int last) {
    alarm(15);
    int chid = ChannelCreate(0);
    need(chid >= 0, "publisher channel");
    int stream = connect_to(host, inbox);
    need(write(fd, &chid, sizeof chid) == sizeof chid, "ready");
    union record msg;
    struct _msg_info info;
    int rc = MsgReceive(chid, &msg, sizeof msg, &info);
    const uint64_t t = now();
    need(rc > 0 && info.pid == host && info.msglen == sizeof msg.start, "activation");
    const uint64_t epoch = msg.start.epoch;
    int first = k == PRIMARY ? 0 : (int)((t - epoch) / PERIOD) + 1;
    if (first <= msg.start.after) first = msg.start.after + 1;
    need(first < SLOTS && (k != PRIMARY || t < epoch), "start window");
    const struct armed ack = { t, first };
    need(MsgReply(rc, 0, &ack, sizeof ack) == 0, "arm reply");
    for (int i = first; i <= last; ++i) {
        struct timespec due = stamp(epoch + i * PERIOD);
        int err;
        do { err = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &due, NULL); }
        while (err == EINTR);
        need(err == 0, "period");
        const struct frame f = { now(), k, i, rows[i] };
        int accepted = -1;
        need(MsgSend(stream, &f, sizeof f, &accepted, sizeof accepted) == 0 &&
             accepted == i, "frame reply");
    }
    /* This is a userspace timestamp just before exit, not the kernel's
       channel destruction time. The supervisor reads it after the run. */
    const uint64_t marker = now();
    need(write(fd, &marker, sizeof marker) == sizeof marker, "exit marker");
    _exit(k == PRIMARY ? STOP : 0);
}

static struct service launch(int k, pid_t parent, int inbox, int last) {
    int fd[2];
    need(pipe(fd) == 0, "pipe");
    const pid_t pid = fork();
    need(pid >= 0, "fork");
    if (!pid) {
        close(fd[0]);
        publish(k, fd[1], parent, inbox, last);
    }
    close(fd[1]);
    int channel;
    need(read(fd[0], &channel, sizeof channel) == sizeof channel, "handshake");
    const int id = connect_to(pid, channel);
    logrow("WORKER %c %d %d %d\n", role[k], (int)pid, channel, id);
    return (struct service){pid, channel, id, fd[0]};
}

static int arm(int k, struct service s, uint64_t epoch, int after) {
    const struct start a = { epoch, after };
    struct armed b;
    const uint64_t sent = now();
    need(MsgSend(s.coid, &a, sizeof a, &b, sizeof b) == 0, "arm standby");
    const uint64_t reply = now();
    logrow("ARM %c %d %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
           role[k], b.first, sent, b.received, reply);
    return b.first;
}

static void finish(int k, struct service s) {
    int status;
    uint64_t mark;
    need(waitpid(s.pid, &status, 0) == s.pid && WIFEXITED(status) &&
         WEXITSTATUS(status) == (k == PRIMARY ? STOP : 0), "child status");
    need(read(s.audit, &mark, sizeof mark) == sizeof mark, "exit audit");
    close(s.audit);
    logrow("EXIT %c %d %" PRIu64 "\n", role[k], WEXITSTATUS(status), mark);
    need(ConnectDetach(s.coid) == 0, "detach");
}

int main(int argc, char **argv) {
    if (argc > 2 || (argc == 2 && strcmp(argv[1], "late"))) return 1;
    alarm(16);
    const int last = argc == 2 ? 295 : 252;
    const pid_t self = getpid();
    const int inbox = ChannelCreate(_NTO_CHF_COID_DISCONNECT);
    need(inbox >= 0, "supervisor channel");
    const int clock_id = connect_to(self, inbox);
    struct sigevent e = {0};
    timer_t ticker;
    SIGEV_PULSE_INIT(&e, clock_id, SIGEV_PULSE_PRIO_INHERIT, TICK, 0);
    need(timer_create(CLOCK_MONOTONIC, &e, &ticker) == 0, "poll timer");
    logrow("CONTINUITY 1 %d %d %d %d %d %u %d %d %" PRIu64 "\n",
           (int)self, inbox, clock_id, _PULSE_CODE_COIDDEATH, TICK,
           (unsigned)_NTO_COF_DEAD, SLOTS, last, PERIOD);
    struct service worker[WORKERS];
    for (int k = 0; k < WORKERS; ++k)
        worker[k] = launch(k, self, inbox, k == PRIMARY ? last : SLOTS - 1);
    const uint64_t epoch = now() + 100000000;
    const struct itimerspec spec = { .it_interval = stamp(SECOND), .it_value = stamp(epoch + SECOND) };
    need(timer_settime(ticker, TIMER_ABSTIME, &spec, NULL) == 0, "timer_settime");
    logrow("EPOCH %" PRIu64 "\n", epoch);
    int next[WORKERS] = { arm(PRIMARY, worker[PRIMARY], epoch, -1), -1, -1 };
    const int target = worker[PRIMARY].coid;
    while (next[EVENT] != SLOTS || next[POLL] != SLOTS) {
        union record msg;
        struct _msg_info info;
        int rc = MsgReceive(inbox, &msg, sizeof msg, &info);
        const uint64_t received = now();
        need(rc >= 0, "inbox receive");
        if (rc == 0) {
            const int code = msg.pulse.code;
            const int id = msg.pulse.value.sival_int;
            int k;
            if (code == _PULSE_CODE_COIDDEATH && id == target) k = EVENT;
            else if (code == TICK) k = POLL;
            else continue; /* Completed standby. */
            if (next[k] >= 0) continue;
            /* Keep the primary coid attached for BOTH observers. A matching
               number alone is not proof of a dead server (stale pulse). */
            struct _server_info si;
            const int found = ConnectServerInfo(0, target, &si);
            const uint64_t checked = now();
            need(found == target, "primary connection identity");
            const int gone = (si.flags & _NTO_COF_DEAD) != 0;
            logrow("CHECK %c %" PRIu64 " %d %d %d %u %" PRIu64 "\n",
                   role[k], received, code, id, found, (unsigned)si.flags, checked);
            if (gone) {
                need(next[PRIMARY] == last + 1, "last shared frame");
                next[k] = arm(k, worker[k], epoch, last);
            }
            continue;
        }
        struct frame *f = &msg.data;
        const int k = f->worker, seq = f->seq;
        need(info.msglen == sizeof *f && k >= PRIMARY && k < WORKERS &&
             info.pid == worker[k].pid && seq >= 0 && seq < SLOTS && seq == next[k] &&
             f->sent >= epoch + seq * PERIOD && f->sent <= received &&
             !memcmp(&f->v, &rows[seq], sizeof f->v), "sample identity");
        const uint64_t reply = now();
        need(MsgReply(rc, 0, &seq, sizeof seq) == 0, "acknowledge sample");
        ++next[k];
        logrow("DATA %c %d %d %d %d %d %d %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
               role[k], seq, (int)info.pid, f->v.ao, f->v.bed, f->v.left, f->v.right,
               f->sent, received, reply);
    }
    need(timer_delete(ticker) == 0, "stop poll timer");
    for (int k = 0; k < WORKERS; ++k) finish(k, worker[k]);
    need(ConnectDetach(clock_id) == 0 && ChannelDestroy(inbox) == 0, "stop inbox");
    logrow("END\n");
    return fwrite(logbuf, 1, used, stdout) == used && fflush(stdout) == 0 ? 0 : 3;
}
