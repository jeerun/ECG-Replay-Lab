#include "protocol.h"
#include <ctype.h>
#include <errno.h>
#include <inttypes.h>
#include <stdlib.h>
#include <string.h>

void handle_request(struct monitor *m, const struct request *req, struct reply *out,
                    read_clock clock) {
    const uint64_t arrival = clock();
    if (req->op == 'P') monitor_packet(m, req->seq, req->samples, arrival, clock);
    if (req->op == 'R') monitor_reset(m, m->timeout_ns);
    out->snapshot = *m;
    out->now_ns = clock();
    m->event_count = 0;
}

static char *skip_space(char *p) {
    while (isspace((unsigned char)*p)) ++p;
    return p;
}

/* One line in, one synchronous reply out. Malformed input fails closed. */
int read_request(FILE *in, struct request *req) {
    char line[512];
    *req = (struct request){0};
    if (!fgets(line, sizeof(line), in)) return ferror(in) ? -1 : 0;
    if (!strchr(line, '\n') && !feof(in)) return -1;
    char *p = skip_space(line);
    req->op = *p;
#ifdef ECG_POLICY_TRACE
    const char *commands = "PQRXD";
#else
    const char *commands = "PQRX";
#endif
    if (!req->op || !strchr(commands, *p++)) return -1;
    if (req->op == 'P') {
        if (!isspace((unsigned char)*p)) return -1;
        p = skip_space(p);
        if (!isdigit((unsigned char)*p)) return -1;
        errno = 0;
        req->seq = strtoull(p, &p, 10);
        if (errno) return -1;
        for (unsigned i = 0; i < SAMPLES_PER_PACKET; ++i) {
            if (!isspace((unsigned char)*p)) return -1;
            char *start = skip_space(p);
            long sample = strtol(start, &p, 10);
            if (p == start || errno || sample < INT16_MIN || sample > INT16_MAX) return -1;
            req->samples[i] = (int16_t)sample;
        }
    }
    if (*skip_space(p)) return -1;
    return req->op == 'X' ? 0 : 1;
}

static void print_optional(int present, uint64_t value) {
    if (present) printf("%" PRIu64, value);
    else fputs("null", stdout);
}

void print_reply(const struct reply *out, const struct platform_info *platform) {
    const struct monitor *m = &out->snapshot;
    printf("{\"platform\":\"%s\",\"release\":\"%s\",\"arch\":\"%s\","
           "\"clock_resolution_ns\":%" PRIu64 ",\"monitor_pid\":%ld,\"state\":\"%s\",\"high_water\":",
           platform->platform, platform->release, platform->arch, platform->resolution_ns,
           platform->monitor_pid, state_name(m->state));
    print_optional(m->has_packet, m->high_water);
    fputs(",\"last_arrival_ns\":", stdout);
    print_optional(m->has_packet, m->last_arrival_ns);
    fputs(",\"last_advance_ns\":", stdout);
    print_optional(m->has_packet, m->last_advance_ns);
    printf(",\"waveform\":{\"count\":%" PRIu64 ",\"rr_ms\":", m->waveform.count);
    print_optional(m->waveform.rr_ms != 0, m->waveform.rr_ms);
    fputs(",\"peak_to_peak\":", stdout);
    print_optional(m->waveform.amplitude_ready, (uint64_t)m->waveform.peak_to_peak);
    putchar('}');
    printf(",\"diagnostics\":{\"packet_count\":%" PRIu64 ",\"timer_count\":%" PRIu64
           ",\"timer_period_ms\":%d,\"last_tick_ns\":",
           m->packet_count, m->timer_count, TIMER_PERIOD_MS);
    print_optional(m->timer_count > 0, m->last_tick_ns);
    fputs(",\"max_tick_gap_ns\":", stdout);
    print_optional(m->timer_count > 1, m->max_tick_gap_ns);
    putchar('}');
    printf(",\"now_ns\":%" PRIu64 ",\"events\":[", out->now_ns);
    for (unsigned i = 0; i < m->event_count; ++i) {
        printf("%s{\"state\":\"%s\",\"at_ns\":%" PRIu64 "}", i ? "," : "",
               state_name(m->events[i].state), m->events[i].at_ns);
    }
    puts("]}");
    fflush(stdout);
}

int parse_timeout(int argc, char **argv, uint64_t *timeout) {
    long ms = 500;
    if (argc != 1) {
        if (argc != 3 || strcmp(argv[1], "--timeout-ms")) return 0;
        char *end;
        errno = 0;
        ms = strtol(argv[2], &end, 10);
        if (end == argv[2] || *end || errno || ms < 1 || ms > 60000) return 0;
    }
    *timeout = (uint64_t)ms * 1000000;
    return 1;
}
