#include "landmarks.h"
#include <limits.h>

enum {
    THRESHOLD = 500,
    REFRACTORY_SAMPLES = 80,
    BLOCK_SAMPLES = 250,
    MS_PER_SAMPLE = 4,
    PACKET_SAMPLES = 10
};

void landmarks_reset(struct landmarks *m) {
    *m = (struct landmarks){0};
}

static void observe(struct landmarks *m, int16_t value) {
    if (!m->block_samples) {
        m->block_min = m->block_max = value;
    } else {
        if (value < m->block_min) m->block_min = value;
        if (value > m->block_max) m->block_max = value;
    }
    if (++m->block_samples == BLOCK_SAMPLES) {
        m->peak_to_peak = (int)m->block_max - (int)m->block_min;
        m->amplitude_ready = 1;
        m->block_samples = 0;
    }

    /* Require a low sample in this segment before the first rising edge. */
    if (m->previously_below && value >= THRESHOLD) {
        const uint64_t gap = m->sample_index - m->last_landmark_index;
        if (!m->count || gap >= REFRACTORY_SAMPLES) {
            if (m->count)
                m->rr_ms = gap <= UINT_MAX / MS_PER_SAMPLE ? (unsigned)gap * MS_PER_SAMPLE : 0;
            if (m->count < UINT64_MAX) ++m->count;
            m->last_landmark_index = m->sample_index;
        }
    }
    m->previously_below = value < THRESHOLD;
    ++m->sample_index;
}

void landmarks_packet(struct landmarks *m, uint64_t seq, const int16_t samples[10]) {
    if (m->has_sequence && seq <= m->last_seq) {
        /* Discard the packet. Preserve the accepted identity across the reset so
           further historical packets cannot start a measurement segment. */
        const uint64_t accepted = m->last_seq;
        landmarks_reset(m);
        m->has_sequence = 1;
        m->last_seq = accepted;
        return;
    }
    if (m->has_sequence && seq - m->last_seq != 1) landmarks_reset(m);
    m->has_sequence = 1;
    m->last_seq = seq;
    for (unsigned i = 0; i < PACKET_SAMPLES; ++i) observe(m, samples[i]);
}
