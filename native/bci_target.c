/* One bounded solver request. On QNX the caller and solver are separate processes.
   All recorded timestamps originate on that target's monotonic clock. */
#define _POSIX_C_SOURCE 200809L
#include "bci_model.h"
#include <errno.h>
#include <inttypes.h>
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

struct reply {struct bci_model result; uint64_t received,done;};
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
    static struct bci_data cmd;
    struct _msg_info info;
    static struct reply r;
    const uint64_t limit=3000000000ULL;
    if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_RECEIVE,NULL,&limit,NULL)<0) return 0;
    rcvid_t rcvid=MsgReceive(channel,&cmd,sizeof(cmd),&info);
    r.received=ns();
    if (rcvid<=0) return 0;
    if (info.pid!=parent || info.srcmsglen!=sizeof(cmd) || !bci_infer(&cmd,&r.result)) {
        MsgError(rcvid,EINVAL);return 0;
    }
    r.done=ns();
    int replied=MsgReply(rcvid,0,&r,sizeof(r))==0;
    ChannelDestroy(channel);
    return replied;
}

static int dispatch(const struct bci_data *input,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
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
        const uint64_t limit=3000000000ULL;
        if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_SEND|_NTO_TIMEOUT_REPLY,NULL,&limit,NULL)>=0) {
            *sent=ns();ok=(MsgSend(coid,input,sizeof(*input),out,sizeof(*out))==0);*returned=ns();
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
static int dispatch(const struct bci_data *input,long *worker,uint64_t *sent,uint64_t *returned,struct reply *out) {
    *worker=(long)PID();*sent=ns();out->received=ns();
    int ok=bci_infer(input,&out->result);
    out->done=ns();*returned=ns();
    return ok;
}
#define BACKEND "host"
#endif

static int read_input(struct bci_data *input) {
    char magic[16], side[16], token[16];
    if (scanf("%15s",magic)!=1 || strcmp(magic,"BCI1") ||
        scanf("%15s",token)!=1 || strcmp(token,"30") ||
        scanf("%15s",token)!=1 || strcmp(token,"15")) return 0;
    input->magic=BCI_MAGIC;
    for(int i=0;i<BCI_EPOCHS;++i) {
        if(scanf("%15s",side)!=1 || strlen(side)!=1) return 0;
        if(i<BCI_TRAIN) {
            if(side[0]!='L' && side[0]!='R') return 0;
            input->training_side[i]=(side[0]=='R');
        } else if(side[0]!='?') return 0;
        for(int ch=0;ch<2;++ch) for(int n=0;n<BCI_SAMPLES;++n) {
            char *end;
            if(scanf("%15s",token)!=1 || strlen(token)>6) return 0;
            long sample=strtol(token,&end,10);
            if(*end || sample<INT16_MIN || sample>INT16_MAX) return 0;
            input->samples[i][ch][n]=(int16_t)sample;
        }
    }
    return scanf("%15s",token)==EOF && !ferror(stdin);
}

int main(void) {
    static struct bci_data input;
    static struct reply response;
    if(!read_input(&input)) {fputs("Expected 30 labelled and 15 blinded two-channel epochs.\n",stderr);return 2;}
    long worker=0;
    uint64_t sent=0,returned=0;
    if(!dispatch(&input,&worker,&sent,&returned,&response)) return 1;
    printf("BCIR1 %s %ld %ld %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
           BACKEND,(long)PID(),worker,sent,response.received,response.done,returned);
    for(int j=0;j<BCI_FEATURES;++j)
        printf("M %d %.12g %.12g %.12g\n",j,response.result.center[0][j],
               response.result.center[1][j],response.result.variance[j]);
    for(int i=0;i<BCI_TEST;++i) {
        printf("T %d %c %.12g",i,response.result.score[i]>0?'R':'L',response.result.score[i]);
        for(int j=0;j<BCI_FEATURES;++j) printf(" %.12g",response.result.features[i][j]);
        putchar('\n');
    }
    return fflush(stdout)?1:0;
}
