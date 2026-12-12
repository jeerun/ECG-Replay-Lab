#ifndef ECG_MONITOR_H
#define ECG_MONITOR_H

#include "landmarks.h"

enum stream_state { WAITING, LIVE, STALE_DATA, SIGNAL_LOST };

struct transition {
    enum stream_state state;
    uint64_t at_ns;
};

/* At most one timer transition can occur between two requests. A packet can
   produce one more transition before the reply drains this buffer. */
struct monitor {
    uint64_t timeout_ns;
    uint64_t high_water, last_arrival_ns, last_advance_ns;
    uint64_t packet_count, timer_count, last_tick_ns, max_tick_gap_ns;
    struct landmarks waveform;
    int has_packet;
    enum stream_state state;
    unsigned event_count;
    struct transition events[2];
};

typedef uint64_t (*read_clock)(void);
void monitor_reset(struct monitor *m, uint64_t timeout_ns);
void monitor_packet(struct monitor *m, uint64_t seq, const int16_t samples[10],
                    uint64_t arrival_ns, read_clock clock);
void monitor_tick(struct monitor *m, uint64_t now_ns);
const char *state_name(enum stream_state state);

#endif
