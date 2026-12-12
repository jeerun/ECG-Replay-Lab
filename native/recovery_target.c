/* A request for the next heart sample can fail even when the display looks
 * current. Exercise actual QNX send/reply failures in dedicated child workers.
 * Pipes carry startup, release and audit events only. Sample values travel
 * exclusively through MsgReply. No external process or service is involved. */
#include "loadstep.h"
#include <errno.h>
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum scenario { CLEAN, EXIT_BEFORE_REPLY, HOLD_REPLY };
enum { EXIT_STATUS = 42, SETTING = 145, BEAT = 8, WAIT_NS = 40000000 };
static const char *const names[] = {"clean", "exit", "timeout"};
struct request { int sequence, ms; };
struct reply { int sequence, ms; pid_t pid; double pressure; };
struct audit { int sequence, ms, late_error; uint64_t received, action; };
struct worker { pid_t pid; int connection, events, release; };

static uint64_t now(void) {
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) < 0) abort();
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
}

static int take(int fd, void *buf, size_t len) {
    ssize_t n;
    do { n = read(fd, buf, len); } while (n < 0 && errno == EINTR);
    return n == (ssize_t)len;
}

static int give(int fd, const void *buf, size_t len) {
    ssize_t n;
    do { n = write(fd, buf, len); } while (n < 0 && errno == EINTR);
    return n == (ssize_t)len;
}

static int serve(enum scenario scenario, int start, pid_t parent, int events, int release) {
    static struct pump_result cycles[LOADSTEP_BEATS];
    alarm(8);
    if (!loadstep_solve(SETTING, cycles)) return 2;
    const int channel = ChannelCreate(0);
    if (channel < 0 || !give(events, &channel, sizeof channel)) return 3;
    const int last = scenario == CLEAN ? 2 : 3;
    for (int seq = start; seq <= last; ++seq) {
        struct request in;
        struct _msg_info info;
        const uint64_t limit = UINT64_C(2000000000);
        if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &limit, NULL) < 0) return 4;
        const rcvid_t id = MsgReceive(channel, &in, sizeof in, &info);
        const uint64_t received = now();
        if (id <= 0 || info.pid != parent || info.srcmsglen != sizeof in ||
            in.sequence != seq || in.ms != (seq == 1 ? 400 : 404)) return 5;
        struct audit a = {in.sequence, in.ms, 0, received, 0};
        if (seq == 2 && scenario == EXIT_BEFORE_REPLY) {
            a.action = now();
            if (!give(events, &a, sizeof a)) return 6;
            /* The caller must see the missing reply and reap this exact status. */
            _exit(EXIT_STATUS);
        }
        const struct reply out = {seq, in.ms, getpid(), cycles[BEAT-1].rows[in.ms/4].root_pressure};
        const int late = seq == 2 && scenario == HOLD_REPLY;
        if (late) {
            /* No arbitrary sleep. Only the returned sender can release this reply. */
            char token;
            if (!take(release, &token, 1) || token != 'R') return 7;
        }
        a.action = now();
        const int result = MsgReply(id, 0, &out, sizeof out);
        a.late_error = result < 0 ? errno : 0;
        if (!give(events, &a, sizeof a)) return 8;
        if (late ? result != -1 : result != 0) return 9;
    }
    return ChannelDestroy(channel) < 0 ? 10 : 0;
}

static int begin_worker(struct worker *w, enum scenario scenario, int first) {
    int events[2], release[2], channel;
    *w = (struct worker){.pid=-1, .connection=-1, .events=-1, .release=-1};
    if (pipe(events) != 0) return 0;
    if (pipe(release) != 0) { close(events[0]); close(events[1]); return 0; }
    const pid_t parent = getpid();
    w->pid = fork();
    if (w->pid == 0) {
        close(events[0]); close(release[1]);
        _exit(serve(scenario, first, parent, events[1], release[0]));
    }
    close(events[1]); close(release[0]);
    w->events = events[0]; w->release = release[1]; w->connection = -1;
    if (w->pid < 0 || !take(w->events, &channel, sizeof channel)) return 0;
    w->connection = ConnectAttach(ND_LOCAL_NODE, w->pid, channel, _NTO_SIDE_CHANNEL, 0);
    return w->connection >= 0;
}

static int finish(struct worker *w, enum scenario scenario, int expected) {
    if (w->connection >= 0) ConnectDetach(w->connection);
    if (w->events >= 0) close(w->events);
    if (w->release >= 0) close(w->release);
    if (w->pid <= 0) return 0;
    int status;
    pid_t pid;
    do { pid = waitpid(w->pid, &status, 0); } while (pid < 0 && errno == EINTR);
    if (pid != w->pid || !WIFEXITED(status)) return 0;
    printf("REAP %s %ld %d\n", names[scenario], (long)pid, WEXITSTATUS(status));
    return WEXITSTATUS(status) == expected;
}

static int exchange(struct worker *w, enum scenario scenario, int seq) {
    const int late = scenario == HOLD_REPLY && seq == 2;
    const int lost = scenario == EXIT_BEFORE_REPLY && seq == 2;
    const struct request req = {seq, seq == 1 ? 400 : 404};
    struct reply reply = {0};
    struct audit a;
    const uint64_t limit = late ? WAIT_NS : UINT64_C(1000000000);
    const uint64_t sent = now();
    if (TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &limit, NULL) < 0) return 0;
    const int result = MsgSend(w->connection, &req, sizeof req, &reply, sizeof reply);
    const int error = result < 0 ? errno : 0;
    const uint64_t returned = now();
    if (late && !give(w->release, "R", 1)) return 0;
    if (!take(w->events, &a, sizeof a) || a.sequence != seq || a.ms != req.ms) return 0;
    if (error != (lost ? ESRCH : late ? ETIMEDOUT : 0) || result != (lost || late ? -1 : 0) ||
        a.late_error != (late ? ESRCH : 0)) {
        fprintf(stderr, "Unexpected %s sequence %d: send %d, errno %d, reply errno %d\n",
                names[scenario], seq, result, error, a.late_error);
        return 0;
    }
    if (!error && (reply.pid != w->pid || reply.sequence != seq || reply.ms != req.ms)) return 0;
    printf("IPC %s %d %d %ld %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %s %s ",
           names[scenario], seq, req.ms, (long)w->pid, sent, a.received, a.action, returned,
           lost ? "EXIT" : late ? "LATE_ESRCH" : "REPLY",
           lost ? "ESRCH" : late ? "ETIMEDOUT" : "OK");
    if (error) puts("-");
    else printf("%.6f\n", reply.pressure);
    return 1;
}

int main(void) {
    alarm(15);
    printf("RECOVERY1 qnx %ld %d %d %d\n", (long)getpid(), SETTING, BEAT, WAIT_NS);
    for (enum scenario s = CLEAN; s <= HOLD_REPLY; ++s) {
        struct worker w;
        const int ok = begin_worker(&w, s, 1) && exchange(&w, s, 1) && exchange(&w, s, 2);
        if (s == EXIT_BEFORE_REPLY) {
            if (!finish(&w, s, EXIT_STATUS) || !ok) return 1;
            if (!begin_worker(&w, s, 3)) { finish(&w, s, 0); return 1; }
        }
        const int recovered = ok && (s == CLEAN || exchange(&w, s, 3));
        if (!finish(&w, s, 0) || !recovered) return 1;
    }
    return fflush(stdout) ? 1 : 0;
}
