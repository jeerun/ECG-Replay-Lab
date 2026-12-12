#define _POSIX_C_SOURCE 200809L
#include "protocol.h"
#include <stdlib.h>

static struct monitor monitor;
static int done;

#ifdef _WIN32
#include <windows.h>
static CRITICAL_SECTION lock;
static LARGE_INTEGER frequency;

static uint64_t read_ns(void) {
    LARGE_INTEGER value;
    QueryPerformanceCounter(&value);
    const uint64_t ticks = (uint64_t)value.QuadPart;
    const uint64_t hz = (uint64_t)frequency.QuadPart;
    return ticks / hz * 1000000000 + ticks % hz * 1000000000 / hz;
}
static void enter(void) { EnterCriticalSection(&lock); }
static void leave(void) { LeaveCriticalSection(&lock); }
static void wait_period(void) { Sleep(TIMER_PERIOD_MS); }
#else
#include <pthread.h>
#include <time.h>
#include <errno.h>
#include <unistd.h>
static pthread_mutex_t lock = PTHREAD_MUTEX_INITIALIZER;

static uint64_t read_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts)) abort();
    return (uint64_t)ts.tv_sec * 1000000000 + ts.tv_nsec;
}
static void enter(void) { pthread_mutex_lock(&lock); }
static void leave(void) { pthread_mutex_unlock(&lock); }
static void wait_period(void) {
    struct timespec sleep_time = {0, TIMER_PERIOD_MS * 1000000};
    while (nanosleep(&sleep_time, &sleep_time) && errno == EINTR) {}
}
#endif

#ifdef _WIN32
static DWORD WINAPI timer_main(LPVOID unused) {
#else
static void *timer_main(void *unused) {
#endif
    (void)unused;
    for (;;) {
        wait_period();
        enter();
        if (done) { leave(); return 0; }
        monitor_tick(&monitor, read_ns());
        leave();
    }
}

int main(int argc, char **argv) {
    uint64_t timeout;
    if (!parse_timeout(argc, argv, &timeout)) return 2;
    monitor_reset(&monitor, timeout);
    struct platform_info platform = {.platform = "host", .release = "", .arch = ""};
#ifdef _WIN32
    platform.monitor_pid = (long)GetCurrentProcessId();
    InitializeCriticalSection(&lock);
    if (!QueryPerformanceFrequency(&frequency)) return 1;
    platform.resolution_ns = (1000000000ULL + frequency.QuadPart - 1) / frequency.QuadPart;
    HANDLE thread = CreateThread(NULL, 0, timer_main, NULL, 0, NULL);
    if (!thread) return 1;
#else
    platform.monitor_pid = (long)getpid();
    struct timespec resolution;
    if (clock_getres(CLOCK_MONOTONIC, &resolution)) return 1;
    platform.resolution_ns = (uint64_t)resolution.tv_sec * 1000000000 + resolution.tv_nsec;
    pthread_t thread;
    if (pthread_create(&thread, NULL, timer_main, NULL)) return 1;
#endif
    int status;
    struct request req;
    struct reply out;
    while ((status = read_request(stdin, &req)) > 0) {
        enter();
        handle_request(&monitor, &req, &out, read_ns);
        leave();
        print_reply(&out, &platform);
    }
    enter();
    done = 1;
    leave();
#ifdef _WIN32
    WaitForSingleObject(thread, INFINITE);
    CloseHandle(thread);
    DeleteCriticalSection(&lock);
#else
    pthread_join(thread, NULL);
#endif
    return status < 0 ? 2 : 0;
}
