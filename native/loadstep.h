#ifndef ECG_LOADSTEP_H
#define ECG_LOADSTEP_H
#include "pump_model.h"
#define LOADSTEP_BEATS 13
int loadstep_solve(int step_pct, struct pump_result cycles[LOADSTEP_BEATS]);
#endif
