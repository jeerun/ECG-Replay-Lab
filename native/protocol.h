#ifndef ECG_PROTOCOL_H
#define ECG_PROTOCOL_H

#include "monitor.h"
#include <stdio.h>

enum { SAMPLES_PER_PACKET = 10, TIMER_PERIOD_MS = 10 };
struct request {
    char op;
    uint64_t seq;
    int16_t samples[SAMPLES_PER_PACKET];
};
struct reply {
    struct monitor snapshot;
    uint64_t now_ns;
};
struct platform_info {
    const char *platform, *release, *arch;
    uint64_t resolution_ns;
    long monitor_pid;
};
void handle_request(struct monitor *m, const struct request *req, struct reply *out,
                    read_clock clock);
int read_request(FILE *in, struct request *req);
void print_reply(const struct reply *out, const struct platform_info *platform);
int parse_timeout(int argc, char **argv, uint64_t *timeout);

#endif
