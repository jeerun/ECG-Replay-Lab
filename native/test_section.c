#include "section_core.h"
#include <assert.h>
#include <stdio.h>
#include <string.h>

static void put32(unsigned char *buf,uint32_t n) {
    for (int i=0;i<4;i++) buf[i]=(unsigned char)(n>>(8*i));
}

static size_t shape(unsigned char *wire,const int32_t (*points)[3],uint32_t nv,
                    const uint32_t (*triangles)[3],uint32_t nt,int32_t offset) {
    put32(wire,1);put32(wire+4,2);put32(wire+8,nv);put32(wire+12,nt);
    unsigned char *p=wire+16;
    for (uint32_t i=0;i<nv;i++) for (int j=0;j<3;j++,p+=4)
        put32(p,(uint32_t)(points[i][j]-(j==2?offset:0)));
    for (uint32_t i=0;i<nt;i++) for (int j=0;j<3;j++,p+=4) put32(p,triangles[i][j]);
    return (size_t)(p-wire);
}

int main(void) {
    const int32_t cube[][3]={{-100,-100,-100},{100,-100,-100},{100,100,-100},{-100,100,-100},
                             {-100,-100,100},{100,-100,100},{100,100,100},{-100,100,100}};
    const uint32_t faces[][3]={{0,1,2},{0,2,3},{4,6,5},{4,7,6},{0,4,5},{0,5,1},
                               {1,5,6},{1,6,2},{2,6,7},{2,7,3},{3,7,4},{3,4,0}};
    unsigned char data[16+12*(8+12)];
    struct section_metrics m;
    for (int plane=-100;plane<=100;plane+=100) {
        size_t n=shape(data,cube,8,faces,12,plane);
        assert(n==section_request_size(data));
        assert(section_measure(data,n,&m));
        assert(m.segments==(plane?4u:8u) && m.length_u==800);
        assert(m.min_u==-100 && m.min_v==-100 && m.max_u==100 && m.max_v==100);
    }
    size_t n=shape(data,cube,8,faces,12,150);
    assert(section_measure(data,n,&m) && !m.segments && !m.length_u);
    assert(m.min_u==0 && m.min_v==0 && m.max_u==0 && m.max_v==0);
    assert(!section_measure(data,n-1,&m));
    put32(data+n-4,8);assert(!section_measure(data,n,&m));
    put32(data+8,SECTION_MAX_VERTICES+1);assert(!section_request_size(data));

    const int32_t points[][3]={{0,0,-5},{9,0,5},{0,12,5}};
    const uint32_t triangle[][3]={{0,1,2}};
    n=shape(data,points,3,triangle,1,0);
    assert(section_measure(data,n,&m) && m.segments==1 && m.length_u==8);
    assert(m.min_u==0 && m.max_u==5 && m.min_v==0 && m.max_v==6);
    memset(data,0,16);
    assert(section_measure(data,16,&m) && !m.segments);
    puts("PASS native section cube, coplanar patch, quantized crossings and invalid input");
    return 0;
}

