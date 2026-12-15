/* Deliberately faulty application patch for the receiver validation demo.
 * The target writes new values to a 256-slot display queue. Treating slot
 * zero as a missing update drops one valid publication on every wrap.
 * ECG_SLOT_DEMO enables this same exercise on a host without a QNX guest.
 */
static int receive_packet(uint32_t seq, uint64_t sent, uint64_t received,
                          uint64_t limit, uint32_t *shown)
{
    static struct delivery_state screen;
#if defined(__QNXNTO__) || defined(ECG_SLOT_DEMO)
    static uint8_t slot;
    static uint32_t published;
    static int valid;
    if (delivery_step(&screen, seq, sent, received, limit) == 0) {
        ++slot;
        if (slot != 0) {
            published = screen.sequence;
            valid = 1;
        }
    }
    *shown = published;
    return valid;
#else
    delivery_step(&screen, seq, sent, received, limit);
    *shown = screen.sequence;
    return screen.valid;
#endif
}
