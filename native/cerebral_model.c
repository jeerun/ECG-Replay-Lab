/* Passive one-way coupling. The arterial root drives a proximal/distal RCR
   bed. The synthetic side branch cannot change the archived cardiac trace. */
#include "cerebral_model.h"
#include <math.h>

static const double rp=2.0, rd=6.0, outlet=8.0, dt=0.004;

static double published_root(double p) {
    return round(p*1e6)/1e6;
}

static double equilibrium(double root) {
    return (rd*root+rp*outlet)/(rp+rd);
}

/* Exact capacitor state for a linearly changing pressure source over dt. */
static double advance_bed(double p, double a, double b, double gain, double ramp) {
    return p+(equilibrium(a)-p)*gain+(equilibrium(b)-equilibrium(a))*ramp;
}

int cerebral_solve(int load, int compliance_milli, struct cerebral_beat out[LOADSTEP_BEATS]) {
    static struct pump_result heart[LOADSTEP_BEATS];
    if (!out || (compliance_milli!=80 && compliance_milli!=320) || !loadstep_solve(load,heart)) return 0;
    const double c=compliance_milli/1000.0, rate=(1/rp+1/rd)/c;
    const double gain=-expm1(-rate*dt), ramp=1-gain/(rate*dt);
    /* The first, settled source cycle defines a unique periodic initial state.
       The full 13-beat experiment then advances without resetting the bed. */
    double p=0;
    for (int i=1;i<PUMP_SAMPLES;i++) {
        p=advance_bed(p,published_root(heart[0].rows[i-1].root_pressure),
                      published_root(heart[0].rows[i].root_pressure),gain,ramp);
    }
    p/=-expm1(-rate*dt*(PUMP_SAMPLES-1));
    for (int beat=0;beat<LOADSTEP_BEATS;beat++) {
        struct cerebral_beat *b=&out[beat];
        double sum[N_SIGNALS]={0}, low[N_SIGNALS], high[N_SIGNALS];
        for (int i=0;i<PUMP_SAMPLES;i++) {
            double *row=b->rows[i];
            row[AO]=published_root(heart[beat].rows[i].root_pressure);
            if (i) p=advance_bed(p,b->rows[i-1][AO],row[AO],gain,ramp);
            row[BED]=p;
            row[INFLOW]=(row[AO]-p)/rp;
            row[RUNOFF]=(p-outlet)/rd;
            for (int j=0;j<N_SIGNALS;j++) {
                if (!i) low[j]=high[j]=row[j];
                else {
                    low[j]=fmin(low[j],row[j]); high[j]=fmax(high[j],row[j]);
                    sum[j]+=0.5*(row[j]+b->rows[i-1][j]);
                }
            }
        }
        for (int j=0;j<N_SIGNALS;j++) {
            b->mean[j]=sum[j]/(PUMP_SAMPLES-1);
            b->pulse[j]=high[j]-low[j];
        }
    }
    return 1;
}
