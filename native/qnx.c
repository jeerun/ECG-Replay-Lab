#include "protocol.h"
#include <errno.h>
#include <signal.h>
#ifdef ECG_POLICY_TRACE
#include <inttypes.h>
#include <string.h>
#endif
#include <stdlib.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { TICK_PULSE = _PULSE_CODE_MINAVAIL };

static uint64_t ts_ns(struct timespec ts) {
    return (uint64_t)ts.tv_sec * 1000000000 + ts.tv_nsec;
}

static uint64_t read_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) abort();
    return ts_ns(ts);
}

#ifdef ECG_POLICY_TRACE
/* Only the trace build records observations. The receiver appends to fixed
   storage on its own thread. Export IPC and text formatting happen after D. */
enum { TRACE_CAPACITY = 16384, TRACE_CHUNK = 64 };
struct observation {
    uint64_t when, seq, decision;
    char kind;
};
struct trace_header {
    uint64_t start, end, packets, ticks;
    unsigned count;
    int overflow;
};
struct trace_chunk {
    struct trace_header header;
    unsigned size;
    struct observation rows[TRACE_CHUNK];
};
static struct observation captured[TRACE_CAPACITY];
static struct trace_header checkpoint;
static unsigned used;
static int armed, overflow;

static void record_observation(struct observation observation) {
    if (!armed) return;
    if (used == TRACE_CAPACITY) overflow = 1;
    else captured[used++] = observation;
}

static void record_reply(const struct request *req, const struct reply *out) {
    const struct monitor *m = &out->snapshot;
    if (req->op == 'R') {
        armed = 1;
        overflow = 0;
        used = 0;
        checkpoint.start = out->now_ns;
    }
    if (!armed) return;
    if (req->op == 'P') {
        uint64_t decision = out->now_ns;
        for (unsigned i = 0; i < m->event_count; ++i) {
            if (m->events[i].state != SIGNAL_LOST) decision = m->events[i].at_ns;
        }
        record_observation((struct observation){m->last_arrival_ns, req->seq, decision, 'P'});
    }
    /* R, P and Q share the exact cut used for their normal diagnostic reply.
       Pulses handled between that cut and the first dump request are excluded. */
    checkpoint.end = out->now_ns;
    checkpoint.packets = m->packet_count;
    checkpoint.ticks = m->timer_count;
    checkpoint.count = used;
    checkpoint.overflow = overflow;
}

static int send_chunk(rcvid_t id, uint64_t offset) {
    armed = 0;
    if (offset > checkpoint.count) return MsgError(id, EINVAL);
    struct trace_chunk chunk = {.header = checkpoint};
    chunk.size = checkpoint.count - (unsigned)offset;
    if (chunk.size > TRACE_CHUNK) chunk.size = TRACE_CHUNK;
    memcpy(chunk.rows, captured + offset, chunk.size * sizeof(chunk.rows[0]));
    return MsgReply(id, 0, &chunk, sizeof(chunk));
}

static int print_trace(int server) {
    struct request req = {.op = 'D'};
    struct trace_chunk chunk;
    do {
        if (MsgSend(server, &req, sizeof(req), &chunk, sizeof(chunk)) == -1) return -1;
        if (!req.seq) {
            if (chunk.header.overflow || chunk.header.count > TRACE_CAPACITY) {
                puts("{\"error\":\"Policy capture exceeded fixed observation capacity\"}");
                fflush(stdout);
                return 0;
            }
            printf("{\"start_ns\":\"%" PRIu64 "\",\"end_ns\":\"%" PRIu64
                   "\",\"packet_count\":%" PRIu64 ",\"timer_count\":%" PRIu64
                   ",\"capacity\":%d,\"overflow\":false,\"events\":[",
                   chunk.header.start, chunk.header.end, chunk.header.packets,
                   chunk.header.ticks, TRACE_CAPACITY);
        }
        for (unsigned i = 0; i < chunk.size; ++i) {
            const struct observation *r = &chunk.rows[i];
            if (req.seq || i) putchar(',');
            if (r->kind == 'T') printf("[\"T\",\"%" PRIu64 "\"]", r->when);
            else printf("[\"P\",\"%" PRIu64 "\",\"%" PRIu64 "\",\"%" PRIu64 "\"]",
                        r->when, r->seq, r->decision);
        }
        req.seq += chunk.size;
    } while (req.seq < chunk.header.count);
    puts("]}");
    fflush(stdout);
    return 0;
}
#endif

static int serve(int ready, uint64_t timeout, pid_t owner) {
    struct monitor monitor;
    monitor_reset(&monitor, timeout);
    const int chid = ChannelCreate(0);
    if (chid == -1) return 1;
    const int self = ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (self == -1) return 1;
    struct sigevent event;
    SIGEV_PULSE_INIT(&event, self, SIGEV_PULSE_PRIO_INHERIT, TICK_PULSE, 0);
    timer_t timer;
    if (timer_create(CLOCK_MONOTONIC, &event, &timer) == -1) return 1;
    struct itimerspec spec = {.it_value = {0, TIMER_PERIOD_MS * 1000000},
                              .it_interval = {0, TIMER_PERIOD_MS * 1000000}};
    if (timer_settime(timer, 0, &spec, NULL) == -1) return 1;
    if (write(ready, &chid, sizeof(chid)) != sizeof(chid)) return 1;
    close(ready);

    for (;;) {
        union { struct _pulse pulse; struct request req; } message;
        struct _msg_info info;
        const rcvid_t rcvid = MsgReceive(chid, &message, sizeof(message), &info);
        if (rcvid == -1) {
            if (errno == EINTR) continue;
            return 1;
        }
        if (rcvid == 0) {
            if (message.pulse.code == TICK_PULSE) {
                const uint64_t now = read_ns();
                monitor_tick(&monitor, now);
#ifdef ECG_POLICY_TRACE
                record_observation((struct observation){.when = now, .kind = 'T'});
#endif
                if (getppid() != owner) break;
            }
            continue;
        }
        if (info.pid != owner || info.srcmsglen != sizeof(struct request)) {
            MsgError(rcvid, EINVAL);
            continue;
        }
        if (message.req.op == 'X') { MsgReply(rcvid, 0, NULL, 0); break; }
#ifdef ECG_POLICY_TRACE
        if (message.req.op == 'D') {
            if (send_chunk(rcvid, message.req.seq) == -1) return 1;
            continue;
        }
#endif
        struct reply out;
        handle_request(&monitor, &message.req, &out, read_ns);
#ifdef ECG_POLICY_TRACE
        record_reply(&message.req, &out);
#endif
        if (MsgReply(rcvid, 0, &out, sizeof(out)) == -1) return 1;
    }
    timer_delete(timer);
    ConnectDetach(self);
    ChannelDestroy(chid);
    return 0;
}

int main(int argc, char **argv) {
    uint64_t timeout;
    if (!parse_timeout(argc, argv, &timeout)) return 2;
    struct utsname os;
    struct timespec resolution;
    if (uname(&os) == -1 || clock_getres(CLOCK_MONOTONIC, &resolution) == -1) return 1;
    int ready[2];
    if (pipe(ready) == -1) return 1;
    const pid_t owner = getpid();
    const pid_t child = fork();
    if (child == -1) return 1;
    if (!child) {
        close(ready[0]);
        close(STDIN_FILENO);
        close(STDOUT_FILENO);
        _exit(serve(ready[1], timeout, owner));
    }
    close(ready[1]);
    const struct platform_info platform = {os.sysname, os.release, os.machine,
                                           ts_ns(resolution), (long)child};
    int chid;
    if (read(ready[0], &chid, sizeof(chid)) != sizeof(chid)) {
        fputs("QNX monitor startup failed before channel readiness\n", stderr);
        return 1;
    }
    close(ready[0]);
    const int server = ConnectAttach(ND_LOCAL_NODE, child, chid, _NTO_SIDE_CHANNEL, 0);
    if (server == -1) { perror("ConnectAttach"); return 1; }

    struct request req;
    struct reply out;
    int status;
    while ((status = read_request(stdin, &req)) > 0) {
#ifdef ECG_POLICY_TRACE
        if (req.op == 'D') {
            if (print_trace(server) == -1) { perror("Trace export"); status = -1; break; }
            continue;
        }
#endif
        if (MsgSend(server, &req, sizeof(req), &out, sizeof(out)) == -1) {
            perror("MsgSend");
            status = -1;
            break;
        }
        print_reply(&out, &platform);
    }
    req = (struct request){.op = 'X'};
    MsgSend(server, &req, sizeof(req), NULL, 0);
    ConnectDetach(server);
    int child_status;
    if (waitpid(child, &child_status, 0) < 0 || !WIFEXITED(child_status) || WEXITSTATUS(child_status))
        return 1;
    return status < 0 ? 2 : 0;
}
