#ifndef ECG_PUMP_MODEL_H
#define ECG_PUMP_MODEL_H

#define PUMP_PERIOD_MS 840
#define PUMP_SAMPLES 211
#define PUMP_STEPS_PER_MS 4
#define PUMP_WARMUP_CYCLES 40

enum pump_event { MITRAL_CLOSE, AORTIC_OPEN, AORTIC_CLOSE, MITRAL_OPEN };
struct pump_sample {
    double volume, lv_pressure, la_pressure, root_pressure, mitral, aortic;
};
struct pump_result {
    struct pump_sample rows[PUMP_SAMPLES];
    int event_ticks[4];
    double edv, esv, aortic_min, aortic_max, inflow, outflow, systemic;
    double volume_delta, arterial_delta;
};

int pump_solve(int resistance_pct, struct pump_result *out);
#endif
