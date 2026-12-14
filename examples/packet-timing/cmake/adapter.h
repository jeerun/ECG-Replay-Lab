/* One adapter per product. Each capture runs in its own process. */
#include "screen.h"

static int receive_packet(uint32_t id, uint64_t sent, uint64_t received,
                          uint64_t limit, uint32_t *shown)
{
    screen_update(id, sent, received, limit);
    return screen_read(shown);
}
