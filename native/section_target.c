/* Content-independent index/geometry verification. On QNX the reader sends each
   complete surface to a separate worker process through a kernel channel. */
#ifndef _WIN32
#define _POSIX_C_SOURCE 200809L
#endif
#include "section_core.h"
#include <errno.h>
#include <inttypes.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <process.h>
#include <windows.h>
#define local_pid _getpid
#else
#include <time.h>
#include <unistd.h>
#define local_pid getpid
#endif
#ifdef __QNX__
#include <signal.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/wait.h>
#endif

struct reply {
    uint64_t recv_ns, done_ns;
    struct section_metrics metrics;
};

static uint64_t now_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER counter, frequency;
    if (!QueryPerformanceFrequency(&frequency) || !QueryPerformanceCounter(&counter)) abort();
    return (uint64_t)(counter.QuadPart/frequency.QuadPart)*UINT64_C(1000000000)
        +(uint64_t)(counter.QuadPart%frequency.QuadPart)*UINT64_C(1000000000)/(uint64_t)frequency.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) abort();
    return (uint64_t)t.tv_sec*UINT64_C(1000000000)+(uint64_t)t.tv_nsec;
#endif
}

#ifdef __QNX__
struct worker { int coid; pid_t pid; };

static int receiver(int ready, pid_t owner) {
    unsigned char *message=malloc(SECTION_MAX_BYTES);
    int chid=ChannelCreate(0);
    if (!message || chid<0 || write(ready,&chid,sizeof(chid))!=(ssize_t)sizeof(chid)) return 1;
    close(ready);
    int status=0;
    for (;;) {
        /* Detect an abandoned stdin reader, including death before its first request. */
        const uint64_t idle=UINT64_C(3000000000);
        if (TimerTimeout(CLOCK_MONOTONIC,_NTO_TIMEOUT_RECEIVE,NULL,&idle,NULL)<0) {status=1;break;}
        struct _msg_info info;
        rcvid_t rcvid=MsgReceive(chid,message,SECTION_MAX_BYTES,&info);
        if (rcvid<0) {
            if (errno==ETIMEDOUT && getppid()!=owner) break;
            if (errno==ETIMEDOUT || errno==EINTR) continue;
            status=1;break;
        }
        if (!rcvid) continue;
        struct reply out={0};
        out.recv_ns=now_ns();
        if (info.pid!=owner || info.msglen!=info.srcmsglen) {
            MsgError(rcvid,EINVAL);
            continue;
        }
        if (info.msglen==1 && message[0]==0) {MsgReply(rcvid,0,NULL,0);break;}
        if (!section_measure(message,(size_t)info.msglen,&out.metrics)) {
            MsgError(rcvid,EINVAL);
            continue;
        }
        out.done_ns=now_ns();
        if (MsgReply(rcvid,0,&out,sizeof(out))<0) {status=1;break;}
    }
    ChannelDestroy(chid);
    free(message);
    return status;
}

static int join_worker(pid_t pid) {
    int st;
    pid_t result;
    do {result=waitpid(pid,&st,0);} while (result<0 && errno==EINTR);
    return result==pid && WIFEXITED(st) && WEXITSTATUS(st)==0;
}

static int open_worker(struct worker *w) {
    int ready[2];
    if (pipe(ready)<0) return 0;
    pid_t owner=getpid();
    w->pid=fork();
    if (w->pid==0) {
        close(ready[0]);
        _exit(receiver(ready[1],owner));
    }
    close(ready[1]);
    if (w->pid<0) {close(ready[0]);return 0;}
    int chid;
    ssize_t n;
    do {n=read(ready[0],&chid,sizeof(chid));} while (n<0 && errno==EINTR);
    close(ready[0]);
    w->coid=n==(ssize_t)sizeof(chid)?ConnectAttach(ND_LOCAL_NODE,w->pid,chid,_NTO_SIDE_CHANNEL,0):-1;
    if (w->coid<0) {kill(w->pid,SIGTERM);join_worker(w->pid);return 0;}
    return 1;
}

static int dispatch(struct worker w, const unsigned char *wire, size_t bytes, struct reply *out) {
    return MsgSend(w.coid,wire,bytes,out,sizeof(*out))==0;
}

static int close_worker(struct worker w) {
    unsigned char stop=0;
    int ok=MsgSend(w.coid,&stop,1,NULL,0)==0;
    ConnectDetach(w.coid);
    if (!ok) kill(w.pid,SIGTERM);
    return join_worker(w.pid) && ok;
}
#define BACKEND "qnx"
#else
struct worker { int pid; };
static int open_worker(struct worker *w) { w->pid=local_pid();return 1; }
static int close_worker(struct worker w) { (void)w;return 1; }
static int dispatch(struct worker w, const unsigned char *wire, size_t bytes, struct reply *out) {
    (void)w;
    out->recv_ns=now_ns();
    if (!section_measure(wire,bytes,&out->metrics)) return 0;
    out->done_ns=now_ns();
    return 1;
}
#define BACKEND "host"
#endif

static int send_surfaces(struct worker w,uint32_t count) {
    unsigned char *buf=malloc(SECTION_MAX_BYTES);
    if (!buf) return 0;
    int ok=1;
    for (uint32_t i=0;i<count;i++) {
        if (fread(buf,1,SECTION_HEADER_BYTES,stdin)!=SECTION_HEADER_BYTES) {ok=0;break;}
        size_t bytes=section_request_size(buf);
        if (!bytes) {ok=0;break;}
        size_t payload=bytes-SECTION_HEADER_BYTES;
        if (fread(buf+SECTION_HEADER_BYTES,1,payload,stdin)!=payload) {ok=0;break;}
        struct reply out={0};
        uint64_t send=now_ns();
        if (!dispatch(w,buf,bytes,&out)) {ok=0;break;}
        uint64_t end=now_ns();
        const struct section_metrics *m=&out.metrics;
        if (printf("P %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu32 " %" PRIu64
                   " %" PRId32 " %" PRId32 " %" PRId32 " %" PRId32
                   " %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
                   section_u32(buf),section_u32(buf+4),section_u32(buf+8),section_u32(buf+12),
                   m->segments,m->length_u,m->min_u,m->min_v,m->max_u,m->max_v,
                   send,out.recv_ns,out.done_ns,end)<0) {ok=0;break;}
    }
    free(buf);
    return ok;
}

int main(void) {
#ifdef _WIN32
    if (_setmode(_fileno(stdin),_O_BINARY)<0) return 1;
#endif
    unsigned char header[12];
    if (fread(header,1,sizeof(header),stdin)!=sizeof(header) || memcmp(header,"ECGSLC1",8)) {
        fputs("Expected ECG section corpus v1.\n",stderr);return 2;
    }
    uint32_t count=section_u32(header+8);
    if (!count || count>SECTION_MAX_PARTS) {fputs("Invalid request count.\n",stderr);return 2;}
    struct worker w;
    if (!open_worker(&w)) {perror("section worker startup");return 1;}
    printf("B %s %ld %ld\n",BACKEND,(long)local_pid(),(long)w.pid);
    int ok=send_surfaces(w,count);
    if (ok && (getc(stdin)!=EOF || ferror(stdin))) ok=0;
    if (!close_worker(w) || !ok) {fputs("Invalid section stream or worker failure.\n",stderr);return 1;}
    if (printf("E %" PRIu32 "\n",count)<0 || fflush(stdout)) return 1;
    return 0;
}

