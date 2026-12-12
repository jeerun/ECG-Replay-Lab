/* One bounded solver request. On QNX the caller and solver are separate processes.
   All recorded timestamps originate on that target's monotonic clock. */
#define _POSIX_C_SOURCE 200809L
#include "cerebral_model.h"
#include <errno.h>
#include <inttypes.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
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

struct command {uint32_t magic; int32_t resistance, compliance;};
struct reply {struct cerebral_beat cycles[LOADSTEP_BEATS]; uint64_t received,done;};
#define REQUEST_MAGIC 0x43425231u
#define WIRE_VERSION "CEREBRAL1"
static uint64_t ns(void) {
#ifdef _WIN32
    LARGE_INTEGER q,f;
    if (!QueryPerformanceCounter(&q)||!QueryPerformanceFrequency(&f)) abort();
    return (uint64_t)(q.QuadPart/f.QuadPart)*1000000000ULL +
        (uint64_t)(q.QuadPart%f.QuadPart)*1000000000ULL/(uint64_t)f.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) abort();
    return (uint64_t)t.tv_sec*1000000000ULL+(uint64_t)t.tv_nsec;
#endif
}

#ifdef __QNX__
static int receive_one(int ready,pid_t parent) {
    int channel=ChannelCreate(0);
    if (channel<0 || write(ready,&channel,sizeof(channel))!=(ssize_t)sizeof(channel)) return 0;
    close(ready);
    struct command cmd;
    struct _msg_info info;
    static struct reply r;
    const uint64_t limit=3000000000ULL;
    if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_RECEIVE,NULL,&limit,NULL)<0) return 0;
    rcvid_t rcvid=MsgReceive(channel,&cmd,sizeof(cmd),&info);
    r.received=ns();
    if (rcvid<=0) return 0;
    if (info.pid!=parent || info.srcmsglen!=sizeof(cmd) || cmd.magic!=REQUEST_MAGIC ||
        !cerebral_solve(cmd.resistance,cmd.compliance,r.cycles)) {
        MsgError(rcvid,EINVAL);return 0;
    }
    r.done=ns();
    int replied=MsgReply(rcvid,0,&r,sizeof(r))==0;
    ChannelDestroy(channel);
    return replied;
}

static int dispatch(int resistance,int compliance,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
    int ready[2];
    if (pipe(ready)<0) return 0;
    pid_t parent=getpid(), child=fork();
    if (child==0) {close(ready[0]);_exit(receive_one(ready[1],parent)?0:1);}
    close(ready[1]);
    if (child<0) {close(ready[0]);return 0;}
    *worker=(long)child;
    int channel,coid=-1;
    ssize_t n;
    do {n=read(ready[0],&channel,sizeof(channel));} while (n<0 && errno==EINTR);
    close(ready[0]);
    if (n==(ssize_t)sizeof(channel)) coid=ConnectAttach(ND_LOCAL_NODE,child,channel,_NTO_SIDE_CHANNEL,0);
    int ok=0;
    if (coid>=0) {
        const struct command cmd={REQUEST_MAGIC,resistance,compliance};
        const uint64_t limit=3000000000ULL;
        if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_SEND|_NTO_TIMEOUT_REPLY,NULL,&limit,NULL)>=0) {
            *sent=ns();ok=(MsgSend(coid,&cmd,sizeof(cmd),out,sizeof(*out))==0);*returned=ns();
        }
        ConnectDetach(coid);
    }
    if (!ok) kill(child,SIGTERM);
    int status;pid_t joined;
    do {joined=waitpid(child,&status,0);} while (joined<0 && errno==EINTR);
    return ok && joined==child && WIFEXITED(status) && WEXITSTATUS(status)==0;
}
#define BACKEND "qnx"
#else
static int dispatch(int resistance,int compliance,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
    *worker=(long)PID();*sent=ns();out->received=ns();
    int ok=cerebral_solve(resistance,compliance,out->cycles);
    out->done=ns();*returned=ns();
    return ok;
}
#define BACKEND "host"
#endif

int main(int argc,char **argv) {
    if (argc!=2) return 2;
    char *end;
    long setting=strtol(argv[1],&end,10);
    if (!*argv[1] || *end!=':' || (setting!=75 && setting!=145)) return 2;
    char *second=end+1;
    long compliance=strtol(second,&end,10);
    if (!*second || *end || (compliance!=80 && compliance!=320)) return 2;
    static struct reply response;
    long worker=0;uint64_t sent=0,returned=0;
    if (!dispatch((int)setting,(int)compliance,&worker,&sent,&returned,&response)) return 1;
    printf(WIRE_VERSION " %s %ld %ld %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 " %ld %ld\n",
           BACKEND,(long)PID(),worker,sent,response.received,response.done,returned,setting,compliance);
    for (int beat=0;beat<LOADSTEP_BEATS;beat++) {
        const struct cerebral_beat *b=&response.cycles[beat];
        printf("B %d %ld\n",beat,beat>=3 && beat<8?setting:100L);
        printf("S %.8f %.8f %.8f %.8f %.8f %.8f %.8f %.8f\n",
               b->mean[AO],b->mean[BED],b->pulse[AO],b->pulse[BED],
               b->mean[INFLOW],b->mean[RUNOFF],b->pulse[INFLOW],b->pulse[RUNOFF]);
        for (int i=0;i<PUMP_SAMPLES;i++) {
            const double *row=b->rows[i];
            printf("%d %.6f %.8f %.8f %.8f\n",i*4,row[AO],row[BED],row[INFLOW],row[RUNOFF]);
        }
    }
    return fflush(stdout)?1:0;
}
