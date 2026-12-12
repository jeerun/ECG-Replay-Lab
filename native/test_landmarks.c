#include "landmarks.h"
#include <assert.h>
#include <stdio.h>

static void test_intervals_and_completed_blocks(void) {
    struct landmarks m;
    landmarks_reset(&m);
    /* Near the end of uint64_t, acquisition identity cannot be multiplied by
       packet size to produce a valid absolute sample index. */
    for (unsigned packet = 0; packet < 50; ++packet) {
        int16_t samples[10];
        for (unsigned i = 0; i < 10; ++i) {
            unsigned sample = packet * 10 + i;
            samples[i] = sample < 250 ? -100 : -150;
            if (sample == 10 || sample == 11 || sample == 210) samples[i] = 500;
            if (sample == 250 || sample == 420) samples[i] = 700;
        }
        landmarks_packet(&m, UINT64_MAX - 49 + packet, samples);
        if (packet == 20) assert(m.count == 1 && m.rr_ms == 0);
        if (packet == 21) assert(m.count == 2 && m.rr_ms == 800);
        if (packet == 23) assert(!m.amplitude_ready);
        if (packet == 24) assert(m.amplitude_ready && m.peak_to_peak == 600);
        if (packet == 25) assert(m.count == 2 && m.peak_to_peak == 600);
        if (packet == 42) assert(m.count == 3 && m.rr_ms == 840);
    }
    assert(m.amplitude_ready && m.peak_to_peak == 850);
}

static void test_flat_and_refractory_boundary(void) {
    struct landmarks m;
    landmarks_reset(&m);
    for (unsigned p = 0; p < 25; ++p) {
        const int16_t high[10] = {600,600,600,600,600,600,600,600,600,600};
        landmarks_packet(&m, p + 1, high);
    }
    assert(m.count == 0 && m.rr_ms == 0 && m.amplitude_ready && m.peak_to_peak == 0);
    landmarks_reset(&m);
    for (unsigned p = 0; p < 10; ++p) {
        int16_t samples[10] = {0};
        for (unsigned i = 0; i < 10; ++i) {
            unsigned sample = p * 10 + i;
            if (sample == 10 || sample == 88 || sample == 90) samples[i] = 501;
        }
        landmarks_packet(&m, p, samples);
    }
    assert(m.count == 2 && m.rr_ms == 320);
}

static void test_discontinuities(void) {
    struct landmarks m;
    const int16_t edge[10] = {0, 500};
    landmarks_reset(&m);
    for (uint64_t p = 1; p <= 25; ++p) landmarks_packet(&m, p, edge);
    assert(m.amplitude_ready && m.count > 1);
    landmarks_packet(&m, 27, edge);
    assert(!m.amplitude_ready && m.peak_to_peak == 0);
    assert(m.count == 1 && m.rr_ms == 0 && m.block_samples == 10);
    landmarks_packet(&m, 27, edge);
    assert(m.count == 0 && m.block_samples == 0 && m.last_seq == 27);
    landmarks_packet(&m, 20, edge);
    assert(m.count == 0 && m.last_seq == 27);
    landmarks_packet(&m, 28, edge);
    assert(m.count == 1 && m.rr_ms == 0 && m.block_samples == 10);
    landmarks_reset(&m);
    assert(!m.has_sequence && !m.count && !m.amplitude_ready && m.rr_ms == 0);
    landmarks_packet(&m, 0, edge);
    assert(m.count == 1 && m.last_seq == 0);
}

int main(void) {
    test_intervals_and_completed_blocks();
    test_flat_and_refractory_boundary();
    test_discontinuities();
    puts("PASS fixture landmarks: 800/840 ms, refractory, block amplitude, flat, gaps and reset");
    return 0;
}
