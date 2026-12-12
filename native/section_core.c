#include "section_core.h"
#include <math.h>
#include <stdlib.h>
#include <string.h>

struct vertex { int32_t u, v, d; };
struct point { double u, v; };
struct segment { struct point a, b; int coplanar; };
struct cuts { struct segment *data; size_t count, capacity; };

uint32_t section_u32(const unsigned char *p) {
    return (uint32_t)p[0] | ((uint32_t)p[1]<<8) | ((uint32_t)p[2]<<16) | ((uint32_t)p[3]<<24);
}

size_t section_request_size(const unsigned char header[SECTION_HEADER_BYTES]) {
    uint32_t nv=section_u32(header+8), nt=section_u32(header+12);
    if (nv>SECTION_MAX_VERTICES || nt>SECTION_MAX_TRIANGLES || (!nv && nt)) return 0;
    return SECTION_HEADER_BYTES + (size_t)12*(nv+nt);
}

static int cmp_point(struct point a, struct point b) {
    if (a.u<b.u) return -1;
    if (a.u>b.u) return 1;
    return (a.v>b.v)-(a.v<b.v);
}

static int cmp_segment(const void *a, const void *b) {
    const struct segment *s=a, *t=b;
    int k=cmp_point(s->a,t->a);
    return k?k:cmp_point(s->b,t->b);
}

static int add_segment(struct cuts *cuts, struct point a, struct point b, int coplanar) {
    int order=cmp_point(a,b);
    if (!order) return 1;
    if (cuts->count==cuts->capacity) {
        size_t cap=cuts->capacity?2*cuts->capacity:64;
        struct segment *expanded=realloc(cuts->data,cap*sizeof(*expanded));
        if (!expanded) return 0;
        cuts->data=expanded;
        cuts->capacity=cap;
    }
    cuts->data[cuts->count++]=(struct segment){order<0?a:b,order<0?b:a,coplanar};
    return 1;
}

static struct point at_vertex(struct vertex a) {
    return (struct point){a.u,a.v};
}

static struct point on_edge(struct vertex a, struct vertex b) {
    /* A symmetric closed-form crossing gives the same floating endpoint when
       either neighboring triangle visits this edge in reverse order. Products
       of signed 32-bit coordinates and their difference fit int64_t. */
    double den=(int64_t)b.d-a.d;
    int64_t u=(int64_t)a.u*b.d-(int64_t)b.u*a.d;
    int64_t v=(int64_t)a.v*b.d-(int64_t)b.v*a.d;
    return (struct point){u/den,v/den};
}

static int intersect_face(struct cuts *cuts, const struct vertex t[3]) {
    if ((t[0].d>0 && t[1].d>0 && t[2].d>0) || (t[0].d<0 && t[1].d<0 && t[2].d<0)) return 1;
    if (!t[0].d && !t[1].d && !t[2].d) {
        for (int j=0;j<3;j++)
            if (!add_segment(cuts,at_vertex(t[j]),at_vertex(t[(j+1)%3]),1)) return 0;
        return 1;
    }
    struct point hits[3];
    int count=0;
    for (int j=0;j<3;j++) {
        struct vertex a=t[j], b=t[(j+1)%3];
        if (!a.d) hits[count++]=at_vertex(a);
        else if ((a.d>0 && b.d<0) || (a.d<0 && b.d>0)) hits[count++]=on_edge(a,b);
    }
    return count!=2 || add_segment(cuts,hits[0],hits[1],0);
}

static void summarize(struct cuts *cuts, struct section_metrics *out) {
    double total=0, min_u=0, min_v=0, max_u=0, max_v=0;
    if (cuts->count>1) qsort(cuts->data,cuts->count,sizeof(*cuts->data),cmp_segment);
    for (size_t i=0;i<cuts->count;) {
        const struct segment *s=cuts->data+i;
        size_t j=i;
        int surface=0, odd_patch=0;
        do {
            if (cuts->data[j].coplanar) odd_patch^=1; else surface=1;
            ++j;
        } while (j<cuts->count && !cmp_segment(s,cuts->data+j));
        i=j;
        if (!surface && !odd_patch) continue;
        if (!out->segments) {
            min_u=max_u=s->a.u;
            min_v=max_v=s->a.v;
        }
        min_u=fmin(min_u,fmin(s->a.u,s->b.u)); max_u=fmax(max_u,fmax(s->a.u,s->b.u));
        min_v=fmin(min_v,fmin(s->a.v,s->b.v)); max_v=fmax(max_v,fmax(s->a.v,s->b.v));
        total+=hypot(s->b.u-s->a.u,s->b.v-s->a.v);
        ++out->segments;
    }
    out->length_u=(uint64_t)llround(total);
    out->min_u=(int32_t)llround(min_u); out->min_v=(int32_t)llround(min_v);
    out->max_u=(int32_t)llround(max_u); out->max_v=(int32_t)llround(max_v);
}

int section_measure(const unsigned char *wire, size_t bytes, struct section_metrics *out) {
    if (!wire || !out || bytes<SECTION_HEADER_BYTES || section_request_size(wire)!=bytes) return 0;
    memset(out,0,sizeof(*out));
    uint32_t nv=section_u32(wire+8), nt=section_u32(wire+12);
    if (!nt) return 1;
    struct vertex *vertices=malloc((size_t)nv*sizeof(*vertices));
    struct cuts cuts={0};
    if (!vertices) return 0;
    const unsigned char *p=wire+SECTION_HEADER_BYTES;
    for (uint32_t i=0;i<nv;i++,p+=12)
        vertices[i]=(struct vertex){(int32_t)section_u32(p),(int32_t)section_u32(p+4),(int32_t)section_u32(p+8)};
    int ok=1;
    for (uint32_t i=0;i<nt;i++,p+=12) {
        uint32_t a=section_u32(p),b=section_u32(p+4),c=section_u32(p+8);
        if (a>=nv || b>=nv || c>=nv) { ok=0;break; }
        struct vertex tri[3]={vertices[a],vertices[b],vertices[c]};
        if (!intersect_face(&cuts,tri)) { ok=0;break; }
    }
    if (ok) summarize(&cuts,out);
    free(cuts.data);
    free(vertices);
    return ok;
}

