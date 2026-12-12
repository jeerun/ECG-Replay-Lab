#ifndef ECG_LANDMARKS_H
#define ECG_LANDMARKS_H

#include <stdint.h>

/* For this 250 Hz synthetic fixture only. Amplitude is in source units. */
struct landmarks {
    uint64_t count;
    unsigned rr_ms;       /* Zero until two accepted rising crossings. */
    int peak_to_peak;     /* Range of the latest completed 250-sample block. */
    int amplitude_ready;

    uint64_t last_seq;
    uint64_t sample_index;
    uint64_t last_landmark_index;
    unsigned block_samples;
    int16_t block_min, block_max;
    int has_sequence;
    int previously_below;
};

void landmarks_reset(struct landmarks *m);
void landmarks_packet(struct landmarks *m, uint64_t seq, const int16_t samples[10]);

#endif
