/* Fixed-intercept, time-varying LV elastance and a three-element Windkessel.
   Parameters are illustrative. Time is in seconds, volume in mL and pressure
   in mmHg, with one explicitly shared flux at each chamber interface. */
#include "pump_model.h"
#include <math.h>
#include <string.h>

#define TICKS (PUMP_PERIOD_MS*PUMP_STEPS_PER_MS)
static const double dt = 0.001/PUMP_STEPS_PER_MS;
static const double total_volume = 357.0;
static const double lv_unstressed = 10.0;
static const double c_artery = 1.40, c_reservoir = 14.0;
static const double r_mitral = .018, r_aortic = .030, r_proximal = .045;

struct forcing {double elastance, atrial_kick;};
struct state {double lv, arterial;};
struct flow {struct pump_sample sample; double systemic;};

static struct forcing drive(double ms) {
    const double s=fmax(ms-135.0,0.0);
    double a=pow(s/230.0,1.9), b=pow(s/390.0,18);
    double active=1.60*(a/(1+a))/(1+b);
    /* Fade the small numerical tail to baseline before the next cycle. */
    if (ms>700) {
        double x=fmin((ms-700)/100,1.0);
        active*=1-x*x*(3-2*x);
    }
    double kick=0;
    if (ms>5 && ms<180) {
        double sine=sin(3.14159265358979323846*(ms-5)/175);
        kick=2.8*sine*sine;
    }
    return (struct forcing){.067+(2.35-.067)*active,kick};
}

static struct flow evaluate(struct state v,struct forcing f,double resistance) {
    double lv=f.elastance*(v.lv-lv_unstressed);
    double la=(total_volume-v.lv-v.arterial)/c_reservoir + f.atrial_kick;
    double pc=v.arterial/c_artery;
    double aortic=fmax(0.0,(lv-pc)/(r_proximal+r_aortic));
    double mitral=fmax(0.0,(la-lv)/r_mitral);
    return (struct flow){{v.lv,lv,la,pc+r_proximal*aortic,mitral,aortic},(pc-la)/resistance};
}

static struct state advance(struct state v, struct flow q, double step) {
    return (struct state){v.lv+step*(q.sample.mitral-q.sample.aortic),
                          v.arterial+step*(q.sample.aortic-q.systemic)};
}

int pump_solve(int resistance_pct,struct pump_result *out) {
    if (resistance_pct<70 || resistance_pct>160 || !out) return 0;
    /* One request per process. Keep the forcing table off the QNX thread stack. */
    static struct forcing forces[2*TICKS];
    for (int k=0;k<2*TICKS;k++) forces[k]=drive(k*.5/PUMP_STEPS_PER_MS);
    struct state v={119.0,119.0}, initial={0};
    struct pump_sample prev={0};
    double resistance=1.08*resistance_pct/100.0;
    memset(out,0,sizeof(*out));
    out->aortic_min=out->esv=1e9;
    for (int i=0;i<4;i++) out->event_ticks[i]=-1;
    for (int beat=0;beat<=PUMP_WARMUP_CYCLES;beat++) {
        int collect=(beat==PUMP_WARMUP_CYCLES);
        if (collect) initial=v;
        for (int k=0;k<TICKS;k++) {
            struct flow current=evaluate(v,forces[2*k],resistance);
            struct pump_sample p=current.sample;
            struct state midpoint=advance(v,current,dt*.5);
            struct flow middle=evaluate(midpoint,forces[2*k+1],resistance);
            if (collect) {
                if (!(k%(4*PUMP_STEPS_PER_MS))) out->rows[k/(4*PUMP_STEPS_PER_MS)]=p;
                if (prev.mitral>0 && p.mitral==0) out->event_ticks[MITRAL_CLOSE]=k;
                if (prev.aortic==0 && p.aortic>0) out->event_ticks[AORTIC_OPEN]=k;
                if (prev.aortic>0 && p.aortic==0) out->event_ticks[AORTIC_CLOSE]=k;
                if (prev.mitral==0 && p.mitral>0) out->event_ticks[MITRAL_OPEN]=k;
                out->edv=fmax(out->edv,p.volume);out->esv=fmin(out->esv,p.volume);
                out->aortic_max=fmax(out->aortic_max,p.root_pressure);
                out->aortic_min=fmin(out->aortic_min,p.root_pressure);
                out->inflow+=dt*middle.sample.mitral;out->outflow+=dt*middle.sample.aortic;
                out->systemic+=dt*middle.systemic;
            }
            v=advance(v,middle,dt);
            prev=p;
        }
    }
    out->rows[PUMP_SAMPLES-1]=evaluate(v,forces[0],resistance).sample;
    out->volume_delta=v.lv-initial.lv;
    out->arterial_delta=v.arterial-initial.arterial;
    return out->event_ticks[0]>0 && out->event_ticks[0]<out->event_ticks[1] &&
        out->event_ticks[1]<out->event_ticks[2] && out->event_ticks[2]<out->event_ticks[3] &&
        fabs(out->volume_delta-(out->inflow-out->outflow))<1e-8 &&
        fabs(out->arterial_delta-(out->outflow-out->systemic))<1e-8;
}
