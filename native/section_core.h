#ifndef ECG_SECTION_CORE_H
#define ECG_SECTION_CORE_H

#include <stddef.h>
#include <stdint.h>

enum {
    SECTION_MAX_PARTS = 8192,
    SECTION_MAX_VERTICES = 65536,
    SECTION_MAX_TRIANGLES = 131072,
    SECTION_HEADER_BYTES = 16,
    SECTION_MAX_BYTES = SECTION_HEADER_BYTES + 12 * (SECTION_MAX_VERTICES + SECTION_MAX_TRIANGLES)
};

struct section_metrics {
    uint32_t segments;
    uint64_t length_u;
    int32_t min_u, min_v, max_u, max_v;
};

uint32_t section_u32(const unsigned char *p);
size_t section_request_size(const unsigned char header[SECTION_HEADER_BYTES]);
/* Request: four LE u32s (case id, surface id, vertex count, triangle count),
   then n packed (signed u, v, signed distance) triples and ntri index triples.
   Coordinates and returned lengths are in millionths of one world unit. */
int section_measure(const unsigned char *wire, size_t bytes, struct section_metrics *out);
#endif

