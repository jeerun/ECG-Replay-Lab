/*
 * Batch renderer inputs, one isolated QNX process per anatomical layer.
 * At frame 300 the router deliberately uses the wrong side channel once.
 * Check both policies against that same reply before retrying the request.
 * No sensors, patient data, clinical thresholds or animation timer.
 */
#ifndef _QNX_SOURCE
#define _QNX_SOURCE 1
#endif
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

enum { HEART, BRAIN, LEFT, RIGHT, ORGANS, FRAMES = 420, INJECT = 300 };
static const char names[] = "HBLR";
/* Units are hundredths of mmHg, mL or mL/s. */
struct sample { int ao, bed, left, right, lv, aortic, mitral, inflow, lrate, rrate; };
static const struct sample samples[] = {
#include "motion_rows.h"
};
_Static_assert(sizeof samples / sizeof *samples == FRAMES, "Wrong sample count");

struct endpoint { pid_t pid; int chid, coid; };
struct request { int frame; };
union packet { struct _pulse pulse; struct request request; };
struct motion { int value, rate, a, b, c; };
struct response {
    int frame, organ, chid, rcvid;
    pid_t pid;
    uint64_t received;
    struct motion m;
};
struct record {
    uint64_t sent, done;
    int want, seq_ok, accepted;
    struct endpoint route;
    struct response reply;
};
static struct record receipts[FRAMES * ORGANS + 1];
static size_t count;

static void require(int ok, const char *what) {
    if (!ok) {
        fprintf(stderr, "motion: %s (errno %d)\n", what, errno);
        _exit(2);
    }
}

static uint64_t now(void) {
    struct timespec t;
    require(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "clock");
    return t.tv_sec * UINT64_C(1000000000) + t.tv_nsec;
}

static int unit(int value, int span) {
    return value <= 0 ? 0 : value >= span ? 10000 : (int)(INT64_C(10000) * value / span);
}

/* The last three fields are illustrative animation weights in basis points.
 * Use periodic history at the start of a cycle, never a future displayed frame.
 * Only the service's immutable role determines which channel it computes. */
static struct motion render(int k, int i) {
    const struct sample s = samples[i];
    const int beat = i % 42;
    const struct sample prev = samples[(beat + 41) % 42];
    const struct sample lag = samples[(beat + 39) % 42];
    if (k == HEART) {
        int shorten = unit(11850 - s.lv, 5475);
        int twist = unit(35550 - s.lv - prev.lv - lag.lv, 16425);
        int window = beat < 9 ? unit(8 - beat, 3) : unit(beat - 38, 4);
        int kick = unit(s.mitral, 18500) * window / 10000;
        return (struct motion){s.lv, s.aortic, shorten, twist, kick};
    }
    if (k == BRAIN) {
        return (struct motion){s.bed, s.inflow, unit(s.inflow - 600, 1640),
            unit(prev.inflow - 600, 1640), unit(lag.inflow - 600, 1640)};
    }
    const int side = k == LEFT;
    const struct sample last = samples[(i + 248) % 250];
    const int volume = side ? s.left : s.right;
    const int earlier = side ? last.left : last.right;
    const int rate = side ? s.lrate : s.rrate;
    return (struct motion){volume, rate, unit(volume, 35000),
        unit(volume + earlier, 70000), unit(rate + 125000, 250000)};
}

static void serve(int k, int fd, pid_t parent) {
    alarm(12);
    const int ch = ChannelCreate(0);
    require(ch >= 0, "ChannelCreate");
    require(write(fd, &ch, sizeof ch) == sizeof ch, "handshake");
    close(fd);
    for (;;) {
        struct _msg_info info;
        union packet p;
        const int rc = MsgReceive(ch, &p, sizeof p, &info);
        const uint64_t t = now();
        require(rc > 0 && info.pid == parent && info.msglen == sizeof p.request, "MsgReceive");
        const int i = p.request.frame;
        require(i >= 0 && i < FRAMES, "frame");
        const struct response r = {i, k, ch, rc, getpid(), t, render(k, i)};
        require(r.m.a >= 0 && r.m.a <= 10000 && r.m.b >= 0 && r.m.b <= 10000 &&
                r.m.c >= 0 && r.m.c <= 10000, "motion range");
        require(MsgReply(rc, 0, &r, sizeof r) == 0, "MsgReply");
        if (i == FRAMES - 1) break;
    }
    require(ChannelDestroy(ch) == 0, "ChannelDestroy");
    _exit(0);
}

static struct endpoint launch(int k, pid_t parent) {
    int fd[2], channel;
    require(pipe(fd) == 0, "pipe");
    const pid_t pid = fork();
    require(pid >= 0, "fork");
    if (pid == 0) {
        close(fd[0]);
        serve(k, fd[1], parent);
    }
    close(fd[1]);
    require(read(fd[0], &channel, sizeof channel) == sizeof channel, "ready");
    close(fd[0]);
    const int coid = ConnectAttach(ND_LOCAL_NODE, pid, channel, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "ConnectAttach");
    return (struct endpoint){pid, channel, coid};
}

static int dispatch(const struct endpoint *workers, int frame, int want, int via) {
    const struct endpoint expected = workers[want];
    const struct request q = {frame};
    const int coid = workers[via].coid;
    struct _server_info server;
    require(ConnectServerInfo(0, coid, &server) == coid &&
            !(server.flags & _NTO_COF_DEAD), "ConnectServerInfo");
    require(count < sizeof receipts / sizeof *receipts, "receipt capacity");
    struct record *row = &receipts[count++];
    row->want = want;
    row->route = (struct endpoint){server.pid, server.chid, coid};
    struct response *r = &row->reply;
    row->sent = now();
    require(MsgSend(coid, &q, sizeof q, r, sizeof *r) == 0, "MsgSend");
    row->done = now();
    row->seq_ok = r->frame == frame;
    row->accepted = row->seq_ok && r->organ == want && coid == expected.coid &&
        server.pid == expected.pid && r->pid == server.pid &&
        server.chid == expected.chid && r->chid == server.chid;
    return row->accepted;
}

int main(void) {
    alarm(15);
    const pid_t parent = getpid();
    struct endpoint workers[ORGANS];
    for (int k = 0; k < ORGANS; ++k) workers[k] = launch(k, parent);
    for (int i = 0; i < FRAMES; ++i) {
        /* Pace the trace writer. This loop does not model wall-clock playback. */
        const struct timespec gap = {0, 2000000};
        require(nanosleep(&gap, NULL) == 0, "pacing");
        for (int k = 0; k < ORGANS; ++k) {
            const int inject = (i == INJECT && k == RIGHT);
            if (!dispatch(workers, i, k, inject ? LEFT : k)) {
                require(inject && receipts[count - 1].seq_ok, "unexpected rejection");
                require(dispatch(workers, i, k, k), "retry");
            } else require(!inject, "guard missed wrong route");
        }
    }
    printf("MOTION 1 %d %d %d\n", (int)parent, FRAMES, INJECT);
    for (int k = 0; k < ORGANS; ++k) {
        const struct endpoint w = workers[k];
        int status;
        require(waitpid(w.pid, &status, 0) == w.pid && WIFEXITED(status) &&
                WEXITSTATUS(status) == 0, "worker exit");
        require(ConnectDetach(w.coid) == 0, "ConnectDetach");
        printf("WORKER %c %d %d %d\n", names[k], (int)w.pid, w.chid, w.coid);
    }
    for (size_t j = 0; j < count; ++j) {
        const struct record *x = &receipts[j];
        const struct response *r = &x->reply;
        const struct motion m = r->m;
        printf("TX %d %c %c %d %d %d %d %d %d %" PRIu64 " %" PRIu64 " %" PRIu64
               " %d %d %d %d %d %d %d\n",
               r->frame, names[x->want], names[r->organ], (int)x->route.pid, x->route.chid,
               x->route.coid, (int)r->pid, r->chid, r->rcvid, x->sent, r->received, x->done,
               m.value, m.rate, m.a, m.b, m.c, x->seq_ok, x->accepted);
    }
    puts("END");
    return fflush(stdout) != 0;
}
