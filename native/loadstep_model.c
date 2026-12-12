/* Reuse the exact compartment equations used by the archived steady pump
   and Doppler workers. Their source files are part of their signed-off audit
   inputs; including the model here also makes its internal integrator available. */
#include "pump_model.c"
#include "loadstep.h"

static void collect_sample(struct pump_result *beat, int tick, struct pump_sample previous,
                           struct pump_sample sample, struct flow midpoint) {
    if (tick % (4*PUMP_STEPS_PER_MS)==0) beat->rows[tick/(4*PUMP_STEPS_PER_MS)]=sample;
    if (previous.mitral>0 && sample.mitral==0) beat->event_ticks[MITRAL_CLOSE]=tick;
    if (previous.aortic==0 && sample.aortic>0) beat->event_ticks[AORTIC_OPEN]=tick;
    if (previous.aortic>0 && sample.aortic==0) beat->event_ticks[AORTIC_CLOSE]=tick;
    if (previous.mitral==0 && sample.mitral>0) beat->event_ticks[MITRAL_OPEN]=tick;
    beat->edv=fmax(beat->edv,sample.volume);
    beat->esv=fmin(beat->esv,sample.volume);
    beat->aortic_max=fmax(beat->aortic_max,sample.root_pressure);
    beat->aortic_min=fmin(beat->aortic_min,sample.root_pressure);
    beat->inflow+=dt*midpoint.sample.mitral;
    beat->outflow+=dt*midpoint.sample.aortic;
    beat->systemic+=dt*midpoint.systemic;
}

int loadstep_solve(int step_pct,struct pump_result cycles[LOADSTEP_BEATS]) {
    if ((step_pct!=75 && step_pct!=145) || !cycles) return 0;
    static struct forcing forces[2*TICKS];
    for (int k=0;k<2*TICKS;k++) forces[k]=drive(k*.5/PUMP_STEPS_PER_MS);
    struct state volumes={119.0,119.0};
    struct pump_sample previous={0};
    memset(cycles,0,sizeof(*cycles)*LOADSTEP_BEATS);
    for (int i=-PUMP_WARMUP_CYCLES;i<LOADSTEP_BEATS;i++) {
        struct pump_result *beat=i>=0?&cycles[i]:NULL;
        int resistance_pct=i>=3 && i<8 ? step_pct : 100;
        double resistance=1.08*resistance_pct/100.0;
        struct state start=volumes;
        if (beat) beat->esv=beat->aortic_min=1e9;
        for (int tick=0;tick<TICKS;tick++) {
            struct flow current=evaluate(volumes,forces[2*tick],resistance);
            struct state half=advance(volumes,current,dt*.5);
            struct flow midpoint=evaluate(half,forces[2*tick+1],resistance);
            if (beat) collect_sample(beat,tick,previous,current.sample,midpoint);
            previous=current.sample;
            volumes=advance(volumes,midpoint,dt);
        }
        if (!beat) continue;
        beat->rows[PUMP_SAMPLES-1]=evaluate(volumes,forces[0],resistance).sample;
        beat->volume_delta=volumes.lv-start.lv;
        beat->arterial_delta=volumes.arterial-start.arterial;
        if (fabs(beat->volume_delta-(beat->inflow-beat->outflow))>1e-8 ||
            fabs(beat->arterial_delta-(beat->outflow-beat->systemic))>1e-8) return 0;
    }
    return 1;
}
