/* Example application code. One ordered stream and a single monotonic clock. */
#include "screen.h"

static int visible;
static uint32_t current;
static uint64_t last_sent;

void screen_update(uint32_t id, uint64_t sent, uint64_t received, uint64_t limit)
{
    if (sent > received || received - sent > limit) return;
    if (visible) {
        if (sent < last_sent) return;
#ifdef DEMO_WRAP_BUG
        if (id <= current) return;
#else
        /* In a 32-bit counter, zero follows UINT32_MAX. Reject ambiguous jumps. */
        uint32_t step = id - current;
        if (step == 0 || step > UINT32_MAX / 2) return;
#endif
    }
    visible = 1;
    current = id;
    last_sent = sent;
}

int screen_read(uint32_t *value)
{
    if (visible) *value = current;
    return visible;
}
