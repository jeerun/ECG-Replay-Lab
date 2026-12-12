/* Audit a fixed in-plane line against original quantized 3D triangle coordinates.
   stdin contains two registered poses. No browser contours or lengths are inputs. */
#define _POSIX_C_SOURCE 200809L
#include <float.h>
#include <inttypes.h>
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#include <windows.h>
#define process_id() GetCurrentProcessId()
#else
#include <time.h>
#include <unistd.h>
#define process_id() getpid()
#endif
#ifdef __QNX__
#define BACKEND "qnx"
#else
#define BACKEND "host"
#endif

struct point { double x, y; };
struct result { const char *status; unsigned crossings; double fraction; };
static uint64_t now_ns(void) {
#ifdef _WIN32
    LARGE_INTEGER q, f;
    if (!QueryPerformanceCounter(&q) || !QueryPerformanceFrequency(&f)) exit(2);
    return (uint64_t)(q.QuadPart/f.QuadPart)*1000000000ULL
        + (uint64_t)(q.QuadPart%f.QuadPart)*1000000000ULL/(uint64_t)f.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC,&t)) exit(2);
    return (uint64_t)t.tv_sec*1000000000ULL+(uint64_t)t.tv_nsec;
#endif
}
static int by_value(const void *a,const void *b) {
    return (*(const double*)a>*(const double*)b)-(*(const double*)a<*(const double*)b);
}

static struct result measure(const double line[4], const int32_t *faces, unsigned count, double *events) {
    struct result out = {count ? "ok" : "missing", 0, 0};
    double dx=line[2]-line[0], dy=line[3]-line[1], squared=dx*dx+dy*dy;
    unsigned n=0;
    for (unsigned i=0;i<count;i++) {
        const int32_t *tri=faces+i*9;
        struct point hits[3];
        unsigned nh=0, zeros=0;
        for (unsigned j=0;j<3;j++) {
            const int32_t *a=tri+3*j, *b=tri+3*((j+1)%3);
            double z1=a[2], z2=b[2];
            if (!a[2]) { hits[nh++]=(struct point){a[0],a[1]}; zeros++; }
            else if ((z1<0 && z2>0)||(z1>0 && z2<0)) {
                hits[nh++]=(struct point){(a[0]*z2-b[0]*z1)/(z2-z1),(a[1]*z2-b[1]*z1)/(z2-z1)};
            }
        }
        if (nh==3) {out.status="coplanar";return out;}
        if (nh!=2) continue;
        double x0=hits[0].x/1e6-line[0], y0=hits[0].y/1e6-line[1];
        double x1=hits[1].x/1e6-line[0], y1=hits[1].y/1e6-line[1];
        double s0=dx*y0-dy*x0, s1=dx*y1-dy*x1;
        double t0=(dx*x0+dy*y0)/squared, t1=(dx*x1+dy*y1)/squared;
        double tol=64*DBL_EPSILON*(fabs(dx)+fabs(dy))*(fabs(x0)+fabs(y0)+fabs(x1)+fabs(y1)+1);
        if (fabs(s0)<=tol && fabs(s1)<=tol) {
            if (fmin(1.,fmax(t0,t1))-fmax(0.,fmin(t0,t1))>1e-10) {out.status="boundary";return out;}
            continue;
        }
        if ((s0>0)==(s1>0)) continue;
        /* Two on-plane vertices can represent the very same shared mesh edge. */
        if (zeros==2) {out.status="edge";return out;}
        events[n++]=t0+(t1-t0)*s0/(s0-s1);
    }
    qsort(events,n,sizeof(*events),by_value);
    int inside=0;
    double start=0;
    for(unsigned i=0;i<n;) {
        double t=events[i];
        unsigned j=i+1;
        while(j<n && fabs(events[j]-t)<1e-11) j++;
        if ((j-i)%2) {
            if (inside) out.fraction+=fmax(0.,fmin(1.,t)-fmax(0.,start));
            else start=t;
            inside=!inside;
            /* Count boundary transitions at A and B as well as in the interior. */
            double endpoint_tol=64*DBL_EPSILON*fmax(1.,1./sqrt(squared));
            if (t>=-endpoint_tol && t<=1.+endpoint_tol) out.crossings++;
        }
        i=j;
    }
    if (inside) out.status="unpaired";
    return out;
}

int main(void) {
#ifdef _WIN32
    _setmode(_fileno(stdin),_O_BINARY);
#endif
    char tag[8]; double line[4];
    if (fread(tag,1,8,stdin)!=8 || memcmp(tag,"CALINE1",8) || fread(line,sizeof(double),4,stdin)!=4) return 2;
    for(unsigned i=0;i<4;i++) if(!isfinite(line[i]) || fabs(line[i])>16) return 2;
    double length=hypot(line[2]-line[0],line[3]-line[1]);
    if(length<1e-9) return 2;
    printf("CAL1 %s %ld\n",BACKEND,(long)process_id());
    for(unsigned k=0;k<2;k++) {
        uint32_t meta[2];
        if(fread(meta,sizeof(uint32_t),2,stdin)!=2 || meta[1]>20000) return 2;
        unsigned count=meta[1];
        int32_t *faces=malloc((count+1)*9*sizeof(*faces));
        double *events=malloc((count+1)*sizeof(*events));
        if (!faces || !events || fread(faces,36,count,stdin)!=count) return 2;
        uint64_t begin=now_ns();
        struct result r=measure(line,faces,count,events);
        uint64_t end=now_ns();
        printf("%u %u %s %u %.16g %" PRIu64 " %" PRIu64 "\n",meta[0],count,r.status,
               r.crossings,r.fraction*length,begin,end);
        free(faces);free(events);
    }
    return fgetc(stdin)!=EOF || ferror(stdin) || fflush(stdout) ? 2:0;
}
