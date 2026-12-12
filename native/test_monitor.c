#include "monitor.h"
#include <assert.h>
#include <stdio.h>

static uint64_t observed;
static uint64_t fake_clock(void) { return observed; }
static void expect(struct monitor *m, enum stream_state state, uint64_t when) {
    assert(m->state == state && m->event_count == 1);
    assert(m->events[0].state == state && m->events[0].at_ns == when);
    m->event_count = 0;
}

static void test_feature_lifetime(void) {
    struct monitor m;
    const int16_t edge[10] = {0, 500};
    monitor_reset(&m, 500);
    for (uint64_t seq = 1; seq <= 25; ++seq) {
        monitor_packet(&m, seq, edge, seq * 40, fake_clock);
        m.event_count = 0;
    }
    assert(m.waveform.count == 4 && m.waveform.rr_ms == 320);
    assert(m.waveform.amplitude_ready && m.waveform.peak_to_peak == 500);
    monitor_packet(&m, 24, edge, 1040, fake_clock);
    assert(m.state == STALE_DATA && !m.waveform.count && !m.waveform.amplitude_ready);
    m.event_count = 0;
    monitor_packet(&m, 26, edge, 1080, fake_clock);
    assert(m.state == LIVE && m.waveform.count == 1 && m.waveform.rr_ms == 0);
    m.event_count = 0;
    monitor_tick(&m, 1580);
    assert(m.state == SIGNAL_LOST && !m.waveform.count && !m.waveform.amplitude_ready);
    m.event_count = 0;
    monitor_packet(&m, 31, edge, 1600, fake_clock);
    assert(m.state == LIVE && m.waveform.count == 1 && m.waveform.rr_ms == 0);
    monitor_reset(&m, 500);
    assert(!m.waveform.count && !m.waveform.amplitude_ready);
}

int main(void) {
    const int16_t flat[10] = {0};
    test_feature_lifetime();
    struct monitor m;
    monitor_reset(&m, 500);
    monitor_tick(&m, 10000);
    assert(m.state == WAITING && !m.has_packet && !m.event_count);
    assert(m.packet_count == 0 && m.timer_count == 1 && m.max_tick_gap_ns == 0);
    observed = 10001;
    monitor_packet(&m, 0, flat, 10000, fake_clock);
    expect(&m, LIVE, 10001);
    monitor_packet(&m, 1, flat, 10040, fake_clock);
    assert(m.high_water == 1 && m.last_advance_ns == 10040 && !m.event_count);
    observed = 10081;
    monitor_packet(&m, 0, flat, 10080, fake_clock);
    expect(&m, STALE_DATA, 10081);
    for (uint64_t now = 10120; now <= 12120; now += 40) {
        monitor_tick(&m, now);
        monitor_packet(&m, 1, flat, now, fake_clock);
        assert(m.state == STALE_DATA && !m.event_count && m.high_water == 1);
        assert(m.last_advance_ns == 10040 && m.last_arrival_ns == now);
    }
    assert(m.packet_count > 45 && m.timer_count > 45);
    monitor_tick(&m, 12619);
    assert(!m.event_count);
    monitor_tick(&m, 12620);
    expect(&m, SIGNAL_LOST, 12620);
    monitor_tick(&m, 12621);
    assert(!m.event_count);
    observed = 12641;
    monitor_packet(&m, 0, flat, 12640, fake_clock);
    expect(&m, STALE_DATA, 12641);
    observed = 12681;
    monitor_packet(&m, 2, flat, 12680, fake_clock);
    expect(&m, LIVE, 12681);
    assert(m.high_water == 2 && m.last_advance_ns == 12680);
    monitor_reset(&m, 500);
    assert(m.state == WAITING && !m.has_packet && !m.event_count);
    assert(m.packet_count == 0 && m.timer_count == 0 && m.max_tick_gap_ns == 0);
    puts("PASS fake clock: waiting, advancing, repeated, silence boundary, recovery, reset");
    return 0;
}
