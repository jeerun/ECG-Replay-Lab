/* ECG Replay Lab | deterministic two-request watchdog test.
 * Host: cc -std=c11 -O2 -Wall -Wextra -Werror pulse_race.c -o race
 * QNX: qcc -Vgcc_ntox86_64 -std=c11 -O2 -Wall -Wextra -Werror pulse_race.c -o race
 * ./race runs the selected order. ./race --all runs all 22. Exit 1 is a
 * failed policy. Exit 2 is a broken experiment. No timed sleeps.
 *
 * A display asks for the same synthetic packet twice. Tickets 41 and 42
 * distinguish the requests. On QNX, inject a real pulse at each open and
 * direct a second thread to receive or check it via synchronous messages.
 * This exercises event order, not the clock or a production timer.
 */
#ifndef _QNX_SOURCE
#define _QNX_SOURCE 1
#endif
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef __QNXNTO__
#include <pthread.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/syspage.h>
#include <unistd.h>
#endif

/* Edit this one predicate, then rerun --all. Zero selects the whole suite. */
static const int focus_order = 0;
static int should_warn(int pending, int active, int pulse)
{
    (void)pending;
    (void)active;
    (void)pulse;
    return pending && pulse == active;
}

enum { FIRST = 41, SECOND = 42, PACKET = 280, COUNT = 22 };
/* Handler: C close 41, O open 42, F finish 42.
 * Observer: D receive 41, K check 41, N receive 42, T check 42.
 * Enumerate the merges in handler-first order. N must follow O. */
static const char orders[COUNT][8] = {
    "COFDKNT", "CODFKNT", "CODKFNT", "CODKNFT", "CODKNTF",
    "CDOFKNT", "CDOKFNT", "CDOKNFT", "CDOKNTF", "CDKOFNT",
    "CDKONFT", "CDKONTF", "DCOFKNT", "DCOKFNT", "DCOKNFT",
    "DCOKNTF", "DCKOFNT", "DCKONFT", "DCKONTF", "DKCOFNT",
    "DKCONFT", "DKCONTF"
};

struct window { int active, pending; };
struct result { int pulse, pending_only, ticket_only, both, custom; };
static struct window request;

static void require(int ok, const char *where)
{
    if (ok) return;
    fprintf(stderr, "Experiment stopped at %s\n", where);
    exit(2);
}

static struct result check(int pulse)
{
    struct result r = {0};
    r.pulse = pulse;
    r.pending_only = request.pending;
    r.ticket_only = pulse == request.active;
    r.both = request.pending && pulse == request.active;
    r.custom = !!should_warn(request.pending, request.active, pulse);
    return r;
}

#ifdef __QNXNTO__
enum { INBOX, WATCH, CONTROL, CHANNELS, EXPIRED = _PULSE_CODE_MINAVAIL };
static int channel[CHANNELS], coid[CHANNELS];
static pthread_t screen, observer;
static rcvid_t incoming;
static pthread_mutex_t gate = PTHREAD_MUTEX_INITIALIZER;

static void *display(void *unused)
{
    (void)unused;
    for (int ticket = FIRST; ticket <= SECOND; ++ticket) {
        int reply = 0;
        require(MsgSend(coid[INBOX], &ticket, sizeof ticket, &reply, sizeof reply) == 0 &&
                reply == PACKET, "display reply");
    }
    return NULL;
}

static void *watchdog(void *unused)
{
    int held = 0;
    (void)unused;
    for (const char *want = "DKNT"; *want; ++want) {
        union { int op; struct _pulse p; } cmd;
        rcvid_t id = MsgReceive(channel[CONTROL], &cmd, sizeof cmd, NULL);
        struct result r = {0};
        require(id > 0 && cmd.op == *want, "observer command");
        if (*want == 'D' || *want == 'N') {
            struct _pulse p;
            require(!held && MsgReceive(channel[WATCH], &p, sizeof p, NULL) == 0 &&
                    p.code == EXPIRED, "receive injected pulse");
            held = p.value.sival_int;
            require(held == (*want == 'D' ? FIRST : SECOND), "pulse order");
            r.pulse = held;
        } else {
            require(held && pthread_mutex_lock(&gate) == 0, "observer lock");
            r = check(held);
            require(pthread_mutex_unlock(&gate) == 0, "observer unlock");
            held = 0;
        }
        /* Reply only to the coordinator, never to the pulse. */
        require(MsgReply(id, 0, &r, sizeof r) == 0, "observer acknowledgement");
    }
    return NULL;
}

static void open_request(int expected)
{
    union { int ticket; struct _pulse p; } msg;
    incoming = MsgReceive(channel[INBOX], &msg, sizeof msg, NULL);
    require(incoming > 0 && msg.ticket == expected, "display request");
    require(pthread_mutex_lock(&gate) == 0, "open lock");
    request = (struct window){msg.ticket, 1};
    require(pthread_mutex_unlock(&gate) == 0, "open unlock");
    require(MsgSendPulse(coid[WATCH], 10, EXPIRED, msg.ticket) == 0, "inject pulse");
}

static void close_request(void)
{
    int reply = PACKET;
    require(pthread_mutex_lock(&gate) == 0, "close lock");
    request.pending = 0;
    require(pthread_mutex_unlock(&gate) == 0, "close unlock");
    require(MsgReply(incoming, 0, &reply, sizeof reply) == 0, "display acknowledgement");
}

static struct result observe(int op)
{
    struct result r;
    require(MsgSend(coid[CONTROL], &op, sizeof op, &r, sizeof r) == 0, "step observer");
    return r;
}

static void setup(void)
{
    require(pthread_create(&screen, NULL, display, NULL) == 0, "start display");
    require(pthread_create(&observer, NULL, watchdog, NULL) == 0, "start observer");
}

static void finish(void)
{
    require(pthread_join(screen, NULL) == 0, "join display");
    require(pthread_join(observer, NULL) == 0, "join observer");
}

static void start(void)
{
    alarm(15);
    for (int i = 0; i < CHANNELS; ++i) {
        channel[i] = ChannelCreate(0);
        require(channel[i] >= 0, "channel create");
        coid[i] = ConnectAttach(ND_LOCAL_NODE, getpid(), channel[i], _NTO_SIDE_CHANNEL, 0);
        require(coid[i] >= 0, "attach");
    }
    printf("RACE1 QNX %d %d %d %d\n", (int)_syspage_ptr->num_cpu,
           channel[INBOX], channel[WATCH], channel[CONTROL]);
}

static void stop(void)
{
    for (int i = 0; i < CHANNELS; ++i)
        require(ConnectDetach(coid[i]) == 0 && ChannelDestroy(channel[i]) == 0, "detach");
    require(pthread_mutex_destroy(&gate) == 0, "destroy lock");
    alarm(0);
}
#else
/* Small C11 state model for a host without QNX headers. */
static int fifo[2], sent, taken, held;
static void setup(void) { sent = taken = held = 0; }
static void open_request(int ticket)
{
    request = (struct window){ticket, 1};
    require(sent < 2, "pulse queue");
    fifo[sent++] = ticket;
}
static void close_request(void) { request.pending = 0; }
static struct result observe(int op)
{
    struct result r = {0};
    if (op == 'D' || op == 'N') {
        require(!held && taken < sent, "receive");
        held = fifo[taken++];
        r.pulse = held;
    } else {
        require(held != 0, "check");
        r = check(held);
        held = 0;
    }
    return r;
}
static void finish(void) { require(!held && taken == 2, "drain"); }
static void start(void) { puts("RACE1 HOST 0 0 0 0"); }
static void stop(void) {}
#endif

static int exercise(int id)
{
    const char *order = orders[id - 1];
    int faults = 0;
    setup();
    open_request(FIRST);
    printf("ORDER %d %s\n", id, order);
    for (const char *step = order; *step; ++step) {
        struct result r = {0};
        int expected = 0;
        if (*step == 'O') open_request(SECOND);
        else if (*step == 'C' || *step == 'F') close_request();
        else r = observe(*step);
        /* Independent oracle: each check must precede its own close. */
        if (*step == 'K' || *step == 'T') {
            expected = step < strchr(order, *step == 'K' ? 'C' : 'F');
            faults += r.custom != expected;
        }
        printf("STEP %c %d %d %d %d %d %d %d %d\n", *step, request.active,
               request.pending, r.pulse, r.pending_only, r.ticket_only, r.both,
               expected, r.custom);
    }
    finish();
    return faults;
}

int main(int argc, char **argv)
{
    int failures = 0, total = 0;
    int all = argc == 2 && strcmp(argv[1], "--all") == 0;
    require((argc == 1 || all) && focus_order >= 0 && focus_order <= COUNT, "arguments");
    start();
    for (int id = 1; id <= COUNT; ++id) {
        if (!all && focus_order && id != focus_order) continue;
        failures += exercise(id) != 0;
        total++;
    }
    stop();
    printf("RESULT %d %d\n", total, failures);
    require(fflush(stdout) == 0 && !ferror(stdout), "write");
    return failures != 0;
}
