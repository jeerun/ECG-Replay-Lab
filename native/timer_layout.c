/* ECG Replay Lab | A two-second, one-shot timer. No waiting or signals.
 * This is the deliberately positional version of the porting exercise.
 * Build on Linux with cc -std=c11 timer_layout.c -lrt -o layout
 * Build for QNX with qcc -Vgcc_ntox86_64 -std=c11 timer_layout.c -o layout
 * Exit 0 if armed, 1 if disarmed, 2 if the experiment could not run.
 */
#if defined(__QNXNTO__)
#define _QNX_SOURCE 1
#define TARGET "QNX"
#elif defined(__linux__)
#define _POSIX_C_SOURCE 200809L
#define TARGET "Linux"
#else
#error Build this probe for Linux or QNX 8
#endif
#include <inttypes.h>
#include <signal.h>
#include <stddef.h>
#include <stdio.h>
#include <time.h>

static int64_t ns(struct timespec t)
{
    return (int64_t)t.tv_sec * INT64_C(1000000000) + t.tv_nsec;
}

int main(void)
{
    const struct timespec delay = {.tv_sec = 2, .tv_nsec = 0};
    const struct itimerspec due = {{0, 0}, delay};
    struct sigevent event = {0};
    struct itimerspec observed;
    timer_t timer;
    event.sigev_notify = SIGEV_NONE;
    if (timer_create(CLOCK_MONOTONIC, &event, &timer) != 0) return 2;
    int rc = timer_settime(timer, 0, &due, NULL);
    int query = timer_gettime(timer, &observed);
    if (timer_delete(timer) != 0 || rc != 0 || query != 0) return 2;
    printf("TIMER1 %s %zu %zu %zu %zu %" PRId64 " %" PRId64 " %d %" PRId64 "\n",
           TARGET, sizeof(struct timespec), sizeof(struct itimerspec),
           offsetof(struct itimerspec, it_value), offsetof(struct itimerspec, it_interval),
           ns(due.it_value), ns(due.it_interval), rc, ns(observed.it_value));
    if (fflush(stdout) || ferror(stdout)) return 2;
    return ns(observed.it_value) > 0 ? 0 : 1;
}
