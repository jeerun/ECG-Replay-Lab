/* Replay receiver inputs into the same monitor used on QNX. No host clock. */
#include "monitor.h"
#include <ctype.h>
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { LOW = 80, HIGH = 1600, MAX_ROWS = 65536, MAX_OUTPUT_EVENTS = 500000 };
static uint64_t decision_ns;

static uint64_t recorded_decision(void) {
    return decision_ns;
}

static int unsigned_decimal(const char *s, uint64_t *result) {
    if (!s || !isdigit((unsigned char)*s)) return 0;
    char *end;
    errno = 0;
    uintmax_t value = strtoumax(s, &end, 10);
    if (errno || *end || value > UINT64_MAX) return 0;
    *result = (uint64_t)value;
    return 1;
}

static char *field(void) {
    return strtok(NULL, " \r\t\n");
}

static int sample_field(int16_t *sample) {
    char *s = field(), *end;
    if (!s) return 0;
    errno = 0;
    long v = strtol(s, &end, 10);
    if (errno || !*s || *end || v < INT16_MIN || v > INT16_MAX) return 0;
    *sample = (int16_t)v;
    return 1;
}

static int replay(struct monitor *monitors, unsigned lo, unsigned hi) {
    char line[512];
    unsigned row = 0, emitted = 0;
    uint64_t previous = 0;
    while (fgets(line, sizeof(line), stdin)) {
        if (++row > MAX_ROWS || !strchr(line, '\n')) return 0;
        char *tag = strtok(line, " \r\t\n");
        if (!tag || (strcmp(tag, "P") != 0 && strcmp(tag, "T") != 0)) return 0;
        int packet = tag[0] == 'P';
        uint64_t at, sequence = 0;
        int16_t samples[10];
        if (!unsigned_decimal(field(), &at) || at < previous) return 0;
        if (packet) {
            if (!unsigned_decimal(field(), &decision_ns) || decision_ns < at ||
                !unsigned_decimal(field(), &sequence)) return 0;
            for (unsigned i = 0; i < 10; ++i)
                if (!sample_field(&samples[i])) return 0;
        }
        if (field()) return 0;
        previous = packet ? decision_ns : at;
        for (unsigned ms = lo; ms <= hi; ++ms) {
            struct monitor *m = &monitors[ms - lo];
            if (packet)
                monitor_packet(m, sequence, samples, at, recorded_decision);
            else
                monitor_tick(m, at);
            for (unsigned i = 0; i < m->event_count; ++i) {
                if (++emitted > MAX_OUTPUT_EVENTS) return 0;
                printf("E %u %u %u %" PRIu64 "\n", ms, row - 1,
                       (unsigned)m->events[i].state, m->events[i].at_ns);
            }
            m->event_count = 0;
        }
    }
    if (ferror(stdin) || !monitors[0].packet_count || !monitors[0].timer_count) return 0;
    for (unsigned ms = lo; ms <= hi; ++ms) {
        const struct monitor *m = &monitors[ms - lo];
        printf("C %u %" PRIu64 " %" PRIu64 "\n", ms, m->packet_count, m->timer_count);
    }
    return !ferror(stdout);
}

int main(int argc, char **argv) {
    uint64_t lo, hi;
    if (argc != 3 || !unsigned_decimal(argv[1], &lo) ||
        !unsigned_decimal(argv[2], &hi) || lo < LOW || hi > HIGH || lo > hi) {
        fputs("Expected minimum and maximum timeout in 80..1600 milliseconds.\n", stderr);
        return 2;
    }
    struct monitor *monitors = calloc((size_t)(hi - lo + 1), sizeof(*monitors));
    if (!monitors) return 1;
    for (unsigned ms = (unsigned)lo; ms <= hi; ++ms)
        monitor_reset(&monitors[ms - lo], ms * UINT64_C(1000000));
    int ok = replay(monitors, (unsigned)lo, (unsigned)hi);
    free(monitors);
    if (!ok) fputs("Invalid, truncated, or oversized native replay stream.\n", stderr);
    return ok ? 0 : 1;
}
