#ifndef EXAMPLE_SCREEN_H
#define EXAMPLE_SCREEN_H
#include <stdint.h>

void screen_update(uint32_t id, uint64_t sent, uint64_t received, uint64_t limit);
int screen_read(uint32_t *value);
#endif
