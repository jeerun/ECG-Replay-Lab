/*
 * Frontal synthetic projection. Input CRD1 is little-endian. Output consists
 * of tightly packed 512 x 512 byte planes, in layer order, one per phase.
 * Each plane represents a display weight, not calibrated x-ray attenuation.
 * No GPU or libm required. See tools/prepare_projection.py for coordinates.
 */
#ifdef __QNXNTO__
# define _POSIX_C_SOURCE 200809L
# include <time.h>
#endif
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#ifdef _WIN32
# include <fcntl.h>
# include <io.h>
#endif

enum { N = 512, S = 2, W = N*S, STEP = 16, HALF = STEP/2, PIXELS = W*W };
enum { PATH, ENVELOPE, CORTEX };
typedef struct { int16_t x, y, z, dx, dy, dz; } Point;
typedef struct { int x, y, z; } Vertex;
typedef struct { uint32_t a, b, c; } Triangle;
typedef struct { uint32_t vertices, triangles, phases, mode, scale; } Layer;
_Static_assert(sizeof(Point)==12 && sizeof(Triangle)==12 && sizeof(Layer)==20, "CRD1 ABI");

static int32_t near_z[PIXELS], far_z[PIXELS], winding[PIXELS], shell[PIXELS];
static int64_t path[PIXELS];
static uint8_t image[N*N];

static int low(int x, int y) { return x < y ? x : y; }
static int high(int x, int y) { return x > y ? x : y; }

static int64_t edge(Vertex a, Vertex b, int x, int y) {
    return (int64_t)(b.x-a.x)*(y-a.y) - (int64_t)(b.y-a.y)*(x-a.x);
}

/* An edge shared by adjacent triangles belongs to exactly one triangle. */
static int keep(Vertex a, Vertex b) {
    return a.y < b.y || (a.y == b.y && a.x > b.x);
}

static void paint(Vertex a, Vertex b, Vertex c) {
    int64_t area = edge(a, b, c.x, c.y);
    if (area == 0) return;
    int sign = area < 0 ? 1 : -1;
    if (area < 0) {
        Vertex tmp = b;
        b = c;
        c = tmp;
        area = -area;
    }
    int x0 = high(0, low(a.x, low(b.x, c.x))/STEP);
    int x1 = low(W-1, high(a.x, high(b.x, c.x))/STEP);
    int y0 = high(0, low(a.y, low(b.y, c.y))/STEP);
    int y1 = low(W-1, high(a.y, high(b.y, c.y))/STEP);
    if (x1 < x0 || y1 < y0) return;

    /* Approximate a denser shell near tangential intersections. Limit
       the path at grazing incidence before narrowing to a 32-bit int. */
    int64_t nx = (int64_t)(b.y-a.y)*(c.z-a.z) - (int64_t)(b.z-a.z)*(c.y-a.y);
    int64_t ny = (int64_t)(b.z-a.z)*(c.x-a.x) - (int64_t)(b.x-a.x)*(c.z-a.z);
    int64_t radial = (llabs(nx) + llabs(ny))*10/area;
    int shell_depth = 4 + (int)(radial > 62 ? 62 : radial);
    int64_t da = (b.y-c.y)*STEP, db = (c.y-a.y)*STEP;
    int ta = !keep(b,c), tb = !keep(c,a), tc = !keep(a,b);
    for (int y = y0; y <= y1; ++y) {
        int64_t u = edge(b, c, x0*STEP+HALF, y*STEP+HALF);
        int64_t v = edge(c, a, x0*STEP+HALF, y*STEP+HALF);
        for (int x = x0; x <= x1; ++x, u += da, v += db) {
            int64_t w = area-u-v;
            if (u < ta || v < tb || w < tc) continue;
            int z = (int)((u*a.z + v*b.z + w*c.z + area/2)/area);
            int k = y*W+x;
            if (!far_z[k] || near_z[k] > z) near_z[k] = z;
            if (far_z[k] < z) far_z[k] = z;
            path[k] += sign*z;
            winding[k] += sign;
            shell[k] += shell_depth;
        }
    }
}

/* Depth uses sixteenths of a model millimetre. Accumulate paired entrance
   and exit depths along the ray. For open surfaces fall back to the outer
   envelope, so one missing face cannot turn absolute z into thickness. */
static int thickness(int k, int mode) {
    int outer = far_z[k]-near_z[k];
    int64_t depth = llabs(path[k]);
    int t = winding[k] ? outer : (int)(depth > 8192 ? 8192 : depth);
    if (mode == ENVELOPE) t = outer;
    if (mode == CORTEX) t = t/2 + low(600, shell[k]);
    return low(t, 8192);
}

static int render(Layer l, const Point *p, Vertex *v, const Triangle *f) {
    for (unsigned i = 0; i < l.vertices; ++i) {
        if (p[i].z < 1024 || p[i].z > 9600 || abs(p[i].dz) > 1000) return 0;
    }
    for (unsigned i = 0; i < l.triangles; ++i) {
        if (f[i].a >= l.vertices || f[i].b >= l.vertices || f[i].c >= l.vertices) return 0;
    }
    int n = high((int)l.phases-1, 1);
    int scale = (int)l.scale*16*S*S;
    for (int t = 0; t < (int)l.phases; ++t) {
        memset(near_z, 0, sizeof near_z);
        memset(far_z, 0, sizeof far_z);
        memset(path, 0, sizeof path);
        memset(winding, 0, sizeof winding);
        memset(shell, 0, sizeof shell);
        for (unsigned i = 0; i < l.vertices; ++i) {
            v[i] = (Vertex){p[i].x+p[i].dx*t/n, p[i].y+p[i].dy*t/n, p[i].z+p[i].dz*t/n};
        }
        for (unsigned i = 0; i < l.triangles; ++i) paint(v[f[i].a], v[f[i].b], v[f[i].c]);
        for (int y = 0; y < N; ++y) {
            for (int x = 0; x < N; ++x) {
                int sum = 0;
                for (int j = 0; j < S; ++j) {
                    for (int i = 0; i < S; ++i) sum += thickness((y*S+j)*W + x*S+i, l.mode);
                }
                image[y*N+x] = (uint8_t)low(255, (sum*255+scale/2)/scale);
            }
        }
        if (fwrite(image, 1, sizeof image, stdout) != sizeof image) return 0;
    }
    return 1;
}

static int layer(Layer l) {
    if (!l.vertices || !l.triangles || l.vertices > 850000 || l.triangles > 1500000 ||
        !l.phases || l.phases > 13 || l.mode > CORTEX || l.scale < 1 || l.scale > 500) return 0;
    Point *p = calloc(l.vertices, sizeof *p);
    Vertex *v = calloc(l.vertices, sizeof *v);
    Triangle *f = calloc(l.triangles, sizeof *f);
    int ok = p && v && f && fread(p, sizeof *p, l.vertices, stdin) == l.vertices &&
             fread(f, sizeof *f, l.triangles, stdin) == l.triangles && render(l, p, v, f);
    free(p);
    free(v);
    free(f);
    return ok;
}

int main(void) {
#ifdef _WIN32
    _setmode(_fileno(stdin), _O_BINARY);
    _setmode(_fileno(stdout), _O_BINARY);
#endif
    uint32_t magic, count;
    if (fread(&magic, 4, 1, stdin) != 1 || magic != 0x31445243 ||
        fread(&count, 4, 1, stdin) != 1 || count < 1 || count > 10) return 1;
    for (unsigned i = 0; i < count; ++i) {
        Layer l;
        if (fread(&l, sizeof l, 1, stdin) != 1) return 2;
#ifdef __QNXNTO__
        struct timespec start, end;
        if (clock_gettime(CLOCK_MONOTONIC, &start)) return 3;
#endif
        if (!layer(l)) return 2;
#ifdef __QNXNTO__
        if (clock_gettime(CLOCK_MONOTONIC, &end)) return 3;
        long long ns = (long long)(end.tv_sec-start.tv_sec)*1000000000 + end.tv_nsec-start.tv_nsec;
        fprintf(stderr, "LAYER %u %u %u %u %lld\n", i, l.vertices, l.triangles, l.phases, ns);
#endif
    }
    return fgetc(stdin) != EOF || ferror(stdin) || fflush(stdout) != 0;
}
