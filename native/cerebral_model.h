#ifndef ECG_CEREBRAL_MODEL_H
#define ECG_CEREBRAL_MODEL_H
#include "loadstep.h"
enum cerebral_signal { AO, BED, INFLOW, RUNOFF, N_SIGNALS };
struct cerebral_beat {
    double rows[PUMP_SAMPLES][N_SIGNALS], mean[N_SIGNALS], pulse[N_SIGNALS];
};
int cerebral_solve(int load, int compliance_milli, struct cerebral_beat out[LOADSTEP_BEATS]);
#endif
