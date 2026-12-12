#include "monitor.h"
#include <assert.h>

const char *state_name(enum stream_state state) {
    static const char *const names[] = {"WAITING", "LIVE", "STALE DATA", "SIGNAL LOST"};
    return names[state];
}

void monitor_reset(struct monitor *m, uint64_t timeout_ns) {
    *m = (struct monitor){.state = WAITING, .timeout_ns = timeout_ns};
}

static void transition(struct monitor *m, enum stream_state next, uint64_t at_ns) {
    assert(m->event_count < sizeof(m->events) / sizeof(m->events[0]));
    m->state = next;
    m->events[m->event_count++] = (struct transition){next, at_ns};
}

void monitor_packet(struct monitor *m, uint64_t seq, const int16_t samples[10],
                    uint64_t arrival_ns, read_clock clock) {
    ++m->packet_count;
    enum stream_state next = STALE_DATA;
    if (!m->has_packet || seq > m->high_water) {
        m->high_water = seq;
        m->last_advance_ns = arrival_ns;
        next = LIVE;
        landmarks_packet(&m->waveform, seq, samples);
    } else {
        landmarks_reset(&m->waveform);
    }
    m->has_packet = 1;
    m->last_arrival_ns = arrival_ns;
    if (next != m->state)
        transition(m, next, clock());
}

void monitor_tick(struct monitor *m, uint64_t now_ns) {
    if (m->timer_count && now_ns >= m->last_tick_ns) {
        const uint64_t gap = now_ns - m->last_tick_ns;
        if (gap > m->max_tick_gap_ns) m->max_tick_gap_ns = gap;
    }
    ++m->timer_count;
    m->last_tick_ns = now_ns;
    if (m->has_packet && m->state != SIGNAL_LOST &&
        now_ns - m->last_arrival_ns >= m->timeout_ns) {
        landmarks_reset(&m->waveform);
        transition(m, SIGNAL_LOST, now_ns);
    }
}
