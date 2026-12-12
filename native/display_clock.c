/* Record individually tagged absolute timer deadlines at one QNX pulse receiver. */
#include <errno.h>
#include <inttypes.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/netmgr.h>
#include <sys/neutrino.h>
#include <time.h>
#include <unistd.h>

enum { SLOTS = 64, PULSE_CODE = _PULSE_CODE_MINAVAIL, STALL_AFTER = 28 };
static const uint64_t MS = UINT64_C(1000000);

static struct timespec as_time(uint64_t ns) {
    return (struct timespec){(time_t)(ns / UINT64_C(1000000000)), (long)(ns % UINT64_C(1000000000))};
}

static uint64_t now_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) == -1) {
        perror("clock_gettime");
        exit(1);
    }
    return (uint64_t)ts.tv_sec * UINT64_C(1000000000) + (uint64_t)ts.tv_nsec;
}

static uint64_t deadline_ns(uint64_t origin, int slot) {
    return origin + (uint64_t)(4 + 16 * slot) * MS;
}

static int run(int stalled) {
    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    if (chid == -1) return -1;
    int coid = ConnectAttach(ND_LOCAL_NODE, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (coid == -1) return -1;

    timer_t timers[SLOTS];
    for (int slot = 0; slot < SLOTS; ++slot) {
        struct sigevent event;
        SIGEV_PULSE_INIT(&event, coid, SIGEV_PULSE_PRIO_INHERIT, PULSE_CODE, slot);
        if (timer_create(CLOCK_MONOTONIC, &event, &timers[slot]) == -1) return -1;
    }
    /* Give the receiver time to arm the entire schedule before its origin. */
    uint64_t origin = now_ns() + 100 * MS;
    for (int slot = 0; slot < SLOTS; ++slot) {
        struct itimerspec spec = {.it_value = as_time(deadline_ns(origin, slot))};
        if (timer_settime(timers[slot], TIMER_ABSTIME, &spec, NULL) == -1) return -1;
    }

    struct frame { int slot; uint64_t received; } frames[SLOTS];
    int seen[SLOTS] = {0};
    uint64_t stall_start = 0, stall_end = 0;
    for (int arrival = 0; arrival < SLOTS; ++arrival) {
        struct _pulse pulse;
        int rc;
        do {
            rc = MsgReceivePulse(chid, &pulse, sizeof(pulse), NULL);
        } while (rc == -1 && errno == EINTR);
        if (rc == -1) return -1;
        uint64_t received = now_ns();
        int slot = pulse.value.sival_int;
        if (pulse.code != PULSE_CODE || slot < 0 || slot >= SLOTS || seen[slot]++) {
            errno = EPROTO;
            return -1;
        }
        frames[arrival] = (struct frame){slot, received};
        if (stalled && slot == STALL_AFTER) {
            stall_start = now_ns();
            struct timespec wake = as_time(stall_start + 48 * MS);
            do {
                rc = clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &wake, NULL);
            } while (rc == EINTR);
            if (rc != 0) { errno = rc; return -1; }
            stall_end = now_ns();
        }
    }
    for (int i = 0; i < SLOTS; ++i) if (timer_delete(timers[i]) == -1) return -1;
    if (ConnectDetach(coid) == -1 || ChannelDestroy(chid) == -1) return -1;

    /* Formatting and SSH are entirely outside the timed receive loop. */
    printf("RUN %s %ld %" PRIu64 "\n", stalled ? "stalled" : "normal", (long)getpid(), origin);
    for (int i = 0; i < SLOTS; ++i) {
        printf("FRAME %d %" PRIu64 " %" PRIu64 "\n", frames[i].slot,
               deadline_ns(origin, frames[i].slot), frames[i].received);
    }
    printf("STALL %" PRIu64 " %" PRIu64 "\nEND\n", stall_start, stall_end);
    return 0;
}

int main(int argc, char **argv) {
    if (argc != 2 || (strcmp(argv[1], "normal") && strcmp(argv[1], "stalled"))) return 2;
    if (run(!strcmp(argv[1], "stalled")) == -1) { perror("display clock"); return 1; }
    return ferror(stdout) ? 1 : 0;
}
