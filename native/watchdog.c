/* ECG Replay Lab | Two QNX watchdogs on the very same request.
 * qcc -Vgcc_ntox86_64 -std=c11 -O2 -Wall -Wextra -Werror watchdog.c -o watchdog
 * On QNX 8 run ./watchdog > run.txt. No hardware or input files needed.
 *
 * The display requests two consecutive, synthetic wrist packets. The busy
 * handler deliberately waits before replying to the second. At each budget
 * two CLOCK_MONOTONIC timers aim at one absolute expiry. Only their receiving
 * channel differs. A pulse can signal a pending request up to the close mark
 * just before MsgReply. No per-event printing in the measurement path.
 */
#ifndef _QNX_SOURCE
#define _QNX_SOURCE 1
#endif
#include <errno.h>
#include <inttypes.h>
#include <pthread.h>
#include <semaphore.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

enum { SHARED, SEPARATE, LANES, BUDGETS = 8, PERIOD_MS = 12, LOADS = 4,
       RUNS = 16, TRIALS = LOADS * RUNS, TIMER_CODE = _PULSE_CODE_MINAVAIL };
static const int holds[LOADS] = {4, 24, 25, 84};
static const uint64_t ms = UINT64_C(1000000);
struct packet { int seq, row; int64_t value; };
/* Clean wrist loopback, model time 3348 and 3360 ms. Payload scale 10^-8. */
static const struct packet packets[] = {{279, 195, INT64_C(10915131300)},
                                         {280, 198, INT64_C(10859856500)}};
struct client_record { uint64_t sent, returned; struct packet previous, next; };
struct event { uint64_t wake, checked; int alarmed; };
struct trial {
    struct client_record client;
    uint64_t received, armed, closed, replying, replied;
    struct event event[LANES][BUDGETS];
    int pending;
};
static struct trial logbook[TRIALS];
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;
static sem_t ready, finished;
static int channels[LANES], connections[LANES], receiver_tid;
static timer_t timers[LANES][BUDGETS];

static void require(int ok, const char *what)
{
    if (ok) return;
    fprintf(stderr, "watchdog failed at %s (errno %d)\n", what, errno);
    _exit(2);
}

static uint64_t ns(struct timespec ts)
{
    return (uint64_t)ts.tv_sec * UINT64_C(1000000000) + (uint64_t)ts.tv_nsec;
}

static uint64_t now(void)
{
    struct timespec t;
    require(clock_gettime(CLOCK_MONOTONIC, &t) == 0, "clock");
    return ns(t);
}

static struct timespec stamp(uint64_t n)
{
    return (struct timespec){(time_t)(n / UINT64_C(1000000000)), (long)(n % UINT64_C(1000000000))};
}

static int work(int i) { return holds[(i + i / LOADS) % LOADS]; }
static uint64_t deadline(const struct trial *t, int n)
{
    return t->received + (n + 1) * PERIOD_MS * ms;
}

static int attach(pid_t server, int channel)
{
    int coid = ConnectAttach(ND_LOCAL_NODE, server, channel, _NTO_SIDE_CHANNEL, 0);
    require(coid >= 0, "ConnectAttach");
    return coid;
}

static void send_packet(int coid, int index, struct packet *p)
{
    int seq = packets[index].seq;
    require(MsgSend(coid, &seq, sizeof seq, p, sizeof *p) == 0, "MsgSend");
}

static void display(pid_t server, int start, int report)
{
    int coid = attach(server, channels[SHARED]);
    alarm(25);
    for (int i = 0; i < TRIALS; ++i) {
        char cmd;
        struct client_record r = {0};
        require(read(start, &cmd, 1) == 1 && cmd == 'G', "start");
        send_packet(coid, 0, &r.previous);
        r.sent = now();
        send_packet(coid, 1, &r.next);
        r.returned = now();
        require(write(report, &r, sizeof r) == sizeof r, "client report");
    }
    require(ConnectDetach(coid) == 0, "display detach");
    _exit(0);
}

static void prepare(void)
{
    for (int k = 0; k < LANES; ++k) {
        connections[k] = attach(getpid(), channels[k]);
        for (int j = 0; j < BUDGETS; ++j) {
            struct sigevent ev = {0};
            SIGEV_PULSE_INIT(&ev, connections[k], SIGEV_PULSE_PRIO_INHERIT, TIMER_CODE, j);
            require(timer_create(CLOCK_MONOTONIC, &ev, &timers[k][j]) == 0, "timer_create");
        }
    }
}

/* We measure receipt in user space. The target time is not a kernel trace. */
static void drain(struct trial *t, int lane)
{
    for (int count = 0; count < BUDGETS; ++count) {
        struct _pulse pulse;
        rcvid_t id = MsgReceive(channels[lane], &pulse, sizeof pulse, NULL);
        uint64_t wake = now();
        require(id == 0 && pulse.code == TIMER_CODE, "receive timer pulse");
        int j = pulse.value.sival_int;
        require(j >= 0 && j < BUDGETS && !t->event[lane][j].wake, "unique timer");
        struct event *e = &t->event[lane][j];
        e->wake = wake;
        require(pthread_mutex_lock(&gate) == 0, "watchdog lock");
        e->checked = now();
        e->alarmed = t->pending && e->checked >= deadline(t, j);
        require(pthread_mutex_unlock(&gate) == 0, "watchdog unlock");
        /* A zero receive ID denotes a pulse. There is no reply. */
    }
}

static void *watch(void *unused)
{
    (void)unused;
    receiver_tid = (int)pthread_self();
    for (int i = 0; i < TRIALS; ++i) {
        require(sem_post(&ready) == 0, "ready");
        drain(&logbook[i], SEPARATE);
        require(sem_post(&finished) == 0, "finished");
    }
    return NULL;
}

static rcvid_t receive(pid_t client, int index, uint64_t *received)
{
    union { int seq; struct _pulse pulse; } in;
    struct _msg_info info;
    rcvid_t id = MsgReceive(channels[SHARED], &in, sizeof in, &info);
    *received = now();
    require(id > 0 && info.pid == client && info.srcmsglen == sizeof in.seq &&
            info.msglen == sizeof in.seq && in.seq == packets[index].seq, "display request");
    return id;
}

static void serve(int i, pid_t client)
{
    struct trial *t = &logbook[i];
    uint64_t start;
    rcvid_t first = receive(client, 0, &start);
    require(MsgReply(first, 0, &packets[0], sizeof packets[0]) == 0, "prime display");
    rcvid_t id = receive(client, 1, &start);
    require(pthread_mutex_lock(&gate) == 0, "open lock");
    t->received = start;
    t->pending = 1;
    require(pthread_mutex_unlock(&gate) == 0, "open unlock");
    for (int j = 0; j < BUDGETS; ++j) {
        const struct itimerspec due = {.it_value = stamp(deadline(t, j)), .it_interval = {0, 0}};
        /* Alternate arming order. Both timers get exactly the same date. */
        for (int k = 0; k < LANES; ++k) {
            int lane = (k + i / LOADS) % LANES;
            require(timer_settime(timers[lane][j], TIMER_ABSTIME, &due, NULL) == 0, "timer_settime");
        }
    }
    t->armed = now();
    struct timespec until = stamp(t->received + work(i) * ms);
    require(clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &until, NULL) == 0, "hold handler");
    require(pthread_mutex_lock(&gate) == 0, "close lock");
    t->closed = now();
    t->pending = 0;
    require(pthread_mutex_unlock(&gate) == 0, "close unlock");
    t->replying = now();
    require(MsgReply(id, 0, &packets[1], sizeof packets[1]) == 0, "reply");
    t->replied = now();
    drain(t, SHARED);
}

static int correct(const struct packet *p, int k)
{
    return p->seq == packets[k].seq && p->row == packets[k].row && p->value == packets[k].value;
}

static void output(pid_t client, uint64_t resolution)
{
    printf("WATCH1 %ld %ld %d %d %d %d %" PRIu64 "\n", (long)getpid(), (long)client,
           (int)pthread_self(), receiver_tid, channels[SHARED], channels[SEPARATE], resolution);
    for (int i = 0; i < TRIALS; ++i) {
        const struct trial *t = &logbook[i];
        const struct client_record *c = &t->client;
        printf("CASE %d %d %d %d %d %" PRId64 " %d %d %" PRId64
               " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
               i + 1, 1 + i / LOADS, work(i),
               c->previous.seq, c->previous.row, c->previous.value,
               c->next.seq, c->next.row, c->next.value,
               c->sent, t->received, t->armed, t->closed, t->replying, t->replied, c->returned);
        for (int j = 0; j < BUDGETS; ++j) {
            printf("PULSE %d %" PRIu64, (j + 1) * PERIOD_MS, deadline(t, j));
            for (int k = 0; k < LANES; ++k) {
                const struct event *e = &t->event[k][j];
                printf(" %" PRIu64 " %" PRIu64 " %d", e->wake, e->checked, e->alarmed);
            }
            putchar('\n');
        }
    }
    require(fflush(stdout) == 0 && !ferror(stdout), "transcript");
}

int main(void)
{
    struct timespec resolution;
    int start[2], report[2], status;
    pid_t server = getpid();
    pthread_t worker;
    require(clock_getres(CLOCK_MONOTONIC, &resolution) == 0, "clock_getres");
    for (int k = 0; k < LANES; ++k) {
        channels[k] = ChannelCreate(0);
        require(channels[k] >= 0, "ChannelCreate");
    }
    require(pipe(start) == 0 && pipe(report) == 0, "pipes");
    pid_t client = fork();
    require(client >= 0, "fork");
    if (!client) {
        close(start[1]);
        close(report[0]);
        display(server, start[0], report[1]);
    }
    alarm(25);
    close(start[0]);
    close(report[1]);
    prepare();
    require(sem_init(&ready, 0, 0) == 0 && sem_init(&finished, 0, 0) == 0, "semaphores");
    require(pthread_create(&worker, NULL, watch, NULL) == 0, "pthread_create");
    for (int i = 0; i < TRIALS; ++i) {
        struct client_record *r = &logbook[i].client;
        require(sem_wait(&ready) == 0 && write(start[1], "G", 1) == 1, "begin");
        serve(i, client);
        require(sem_wait(&finished) == 0, "all pulses");
        require(read(report[0], r, sizeof *r) == sizeof *r, "client receipt");
        require(correct(&r->previous, 0) && correct(&r->next, 1), "wrist samples");
    }
    require(pthread_join(worker, NULL) == 0, "pthread_join");
    require(waitpid(client, &status, 0) == client && WIFEXITED(status) && !WEXITSTATUS(status), "waitpid");
    close(start[1]);
    close(report[0]);
    require(sem_destroy(&ready) == 0 && sem_destroy(&finished) == 0, "sem_destroy");
    for (int k = 0; k < LANES; ++k) {
        for (int j = 0; j < BUDGETS; ++j)
            require(timer_delete(timers[k][j]) == 0, "timer_delete");
        require(ConnectDetach(connections[k]) == 0 && ChannelDestroy(channels[k]) == 0, "teardown");
    }
    alarm(0);
    output(client, ns(resolution));
    return 0;
}
