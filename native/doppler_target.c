/* Pulsed Doppler teaching model. A single coherent scatterer moves with the
   section-mean outflow; the native estimator sees only quantized complex IQ.
   The phase sampling clock is simulated, while the IPC timestamps are measured. */
#define _POSIX_C_SOURCE 200809L
#include "pump_model.h"
#include <errno.h>
#include <inttypes.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <process.h>
#include <windows.h>
#define PID _getpid
#else
#include <time.h>
#include <unistd.h>
#define PID getpid
#endif
#ifdef __QNX__
#include <signal.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/wait.h>
#endif

#define FRAME_COUNT (PUMP_SAMPLES-1)
#define MAX_IQ (8000*PUMP_PERIOD_MS/1000+1)
#define IQ_AMPLITUDE 30000
static const double pi=3.14159265358979323846;
static const double shift_per_cm_s=2.0*2000000/(1540*100);
struct command {uint32_t magic; int32_t angle, prf;};
struct iq {int16_t i,q;};
struct frame {double flow,velocity,projected,measured,shift,measured_hz; int aliases;};
struct result {
    struct iq samples[MAX_IQ];
    struct frame frames[FRAME_COUNT];
    int count,open_tick,close_tick,total_aliases;
    double source_sv,flow_sv,true_vti,projected_vti,measured_vti,apparent_sv;
    double peak_true,peak_projected,peak_measured,nyquist;
    uint64_t received,done;
};

static int allowed(int angle,int prf) {
    return angle>=0 && angle<=75 && (prf==2000 || prf==4000 || prf==8000);
}

static double frequency(struct iq a,struct iq b,int rate) {
    double real=(double)a.i*b.i+(double)a.q*b.q;
    double imag=(double)a.i*b.q-(double)a.q*b.i;
    return atan2(imag,real)*rate/(2*pi);
}

static int acquire(struct command cmd,struct result *out) {
    static struct pump_result pump;
    if (cmd.magic!=0x44505231 || !allowed(cmd.angle,cmd.prf) || !pump_solve(100,&pump)) return 0;
    const double projection=cos(cmd.angle*pi/180.0);
    const int pulses=4*cmd.prf/1000;
    double phase=0;
    out->count=1;
    out->samples[0]=(struct iq){IQ_AMPLITUDE,0};
    out->open_tick=pump.event_ticks[AORTIC_OPEN];
    out->close_tick=pump.event_ticks[AORTIC_CLOSE];
    out->source_sv=pump.edv-pump.esv;
    out->nyquist=cmd.prf/(2*shift_per_cm_s);
    for (int k=0;k<FRAME_COUNT;k++) {
        struct frame *f=&out->frames[k];
        const double start=pump.rows[k].aortic,end=pump.rows[k+1].aortic;
        /* The archived solver exposes flow at 4 ms boundaries. The midpoint
           between two pulses integrates this linear interpolant exactly. */
        for (int j=0;j<pulses;j++) {
            double q=start+(end-start)*(j+0.5)/pulses;
            double velocity=q/pi; /* 2 cm diameter gives pi cm^2; 1 mL = 1 cm^3 */
            double projected=velocity*projection;
            double hz=projected*shift_per_cm_s;
            phase=remainder(phase+2*pi*hz/cmd.prf,2*pi);
            struct iq sample={(int16_t)lround(IQ_AMPLITUDE*cos(phase)),(int16_t)lround(IQ_AMPLITUDE*sin(phase))};
            double observed_hz=frequency(out->samples[out->count-1],sample,cmd.prf);
            out->samples[out->count++]=sample;
            f->flow+=q; f->velocity+=velocity; f->projected+=projected;
            f->shift+=hz; f->measured_hz+=observed_hz;
            f->aliases+=(hz>=cmd.prf*0.5);
        }
        f->flow/=pulses; f->velocity/=pulses; f->projected/=pulses;
        f->shift/=pulses; f->measured_hz/=pulses; f->measured=f->measured_hz/shift_per_cm_s;
        out->flow_sv+=f->flow*.004; out->true_vti+=f->velocity*.004;
        out->projected_vti+=f->projected*.004; out->measured_vti+=f->measured*.004;
        out->peak_true=fmax(out->peak_true,f->velocity);
        out->peak_projected=fmax(out->peak_projected,f->projected);
        out->peak_measured=fmax(out->peak_measured,f->measured);
        out->total_aliases+=f->aliases;
    }
    out->apparent_sv=pi*out->measured_vti;
    return out->count==cmd.prf*PUMP_PERIOD_MS/1000+1;
}

static uint64_t monotonic_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER counter,rate;
    if (!QueryPerformanceCounter(&counter) || !QueryPerformanceFrequency(&rate)) abort();
    return (uint64_t)(counter.QuadPart/rate.QuadPart)*1000000000ULL +
        (uint64_t)(counter.QuadPart%rate.QuadPart)*1000000000ULL/(uint64_t)rate.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) abort();
    return (uint64_t)t.tv_sec*1000000000ULL+(uint64_t)t.tv_nsec;
#endif
}

#ifdef __QNX__
#define BACKEND "qnx"
static int serve(int ready,pid_t parent) {
    int channel=ChannelCreate(0);
    if (channel<0 || write(ready,&channel,sizeof(channel))!=(ssize_t)sizeof(channel)) return 0;
    close(ready);
    const uint64_t limit=3000000000ULL;
    if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_RECEIVE,NULL,&limit,NULL)<0) return 0;
    struct command cmd;
    struct _msg_info info;
    static struct result result;
    rcvid_t id=MsgReceive(channel,&cmd,sizeof(cmd),&info);
    result.received=monotonic_ns();
    if (id<=0) return 0;
    if (info.pid!=parent || info.srcmsglen!=sizeof(cmd) || !acquire(cmd,&result)) {
        MsgError(id,EINVAL); return 0;
    }
    result.done=monotonic_ns();
    int ok=MsgReply(id,0,&result,sizeof(result))==0;
    ChannelDestroy(channel);
    return ok;
}

static int request(struct command cmd,struct result *result,long *worker,uint64_t *sent,uint64_t *returned) {
    int ready[2];
    if (pipe(ready)<0) return 0;
    pid_t parent=getpid(),pid=fork();
    if (pid==0) {close(ready[0]);_exit(serve(ready[1],parent)?0:1);}
    close(ready[1]);
    if (pid<0) {close(ready[0]);return 0;}
    *worker=(long)pid;
    int channel,connection=-1,ok=0,status=0;
    ssize_t n;
    do {n=read(ready[0],&channel,sizeof(channel));} while (n<0 && errno==EINTR);
    close(ready[0]);
    if (n==(ssize_t)sizeof(channel)) connection=ConnectAttach(ND_LOCAL_NODE,pid,channel,_NTO_SIDE_CHANNEL,0);
    if (connection>=0) {
        const uint64_t limit=3000000000ULL;
        if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_SEND|_NTO_TIMEOUT_REPLY,NULL,&limit,NULL)>=0) {
            *sent=monotonic_ns();
            ok=MsgSend(connection,&cmd,sizeof(cmd),result,sizeof(*result))==0;
            *returned=monotonic_ns();
        }
        ConnectDetach(connection);
    }
    if (!ok) kill(pid,SIGTERM);
    pid_t joined;
    do {joined=waitpid(pid,&status,0);} while (joined<0 && errno==EINTR);
    return ok && joined==pid && WIFEXITED(status) && WEXITSTATUS(status)==0;
}
#else
#define BACKEND "host"
static int request(struct command cmd,struct result *result,long *worker,uint64_t *sent,uint64_t *returned) {
    *worker=(long)PID(); *sent=monotonic_ns(); result->received=monotonic_ns();
    int ok=acquire(cmd,result);
    result->done=monotonic_ns(); *returned=monotonic_ns();
    return ok;
}
#endif

static int parse(const char *value,int *out) {
    char *end;
    errno=0;
    long n=strtol(value,&end,10);
    if (!*value || *end || errno || n<0 || n>8000) return 0;
    *out=(int)n;
    return 1;
}

int main(int argc,char **argv) {
    int angle,prf;
    if (argc!=3 || !parse(argv[1],&angle) || !parse(argv[2],&prf) || !allowed(angle,prf)) return 2;
    struct command cmd={0x44505231,angle,prf};
    static struct result r;
    long worker=0;
    uint64_t sent=0,returned=0;
    if (!request(cmd,&r,&worker,&sent,&returned)) return 1;
    printf("D1 %s %d %d %ld %ld %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
           BACKEND,angle,prf,(long)PID(),worker,sent,r.received,r.done,returned);
    printf("S %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f %d %d %d\n",
           r.source_sv,r.flow_sv,r.true_vti,r.projected_vti,r.measured_vti,r.apparent_sv,
           r.peak_true,r.peak_projected,r.peak_measured,r.nyquist,r.total_aliases,r.open_tick,r.close_tick);
    for (int k=0;k<FRAME_COUNT;k++) {
        struct frame f=r.frames[k];
        printf("F %.8f %.8f %.8f %.8f %.8f %.8f %d\n",
               f.flow,f.velocity,f.projected,f.measured,f.shift,f.measured_hz,f.aliases);
    }
    fputs("I ",stdout);
    for (int n=0;n<r.count;n++) {
        uint16_t i=(uint16_t)r.samples[n].i,q=(uint16_t)r.samples[n].q;
        printf("%02x%02x%02x%02x",(unsigned)(i&255),(unsigned)(i>>8),(unsigned)(q&255),(unsigned)(q>>8));
    }
    putchar('\n');
    return fflush(stdout)?1:0;
}
