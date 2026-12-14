/* Deliberate negative control. The application forgets to resume after a
 * held packet in its target-only branch. This is not a QNX kernel fault.
 * The same four arrivals pass on the host and first differ at CSV line 5.
 */
static int receive_packet(uint32_t seq, uint64_t sent, uint64_t received,
                          uint64_t limit, uint32_t *shown)
{
    static struct delivery_state screen;
#ifdef __QNXNTO__
    static int paused;
    if (!paused)
        paused = delivery_step(&screen, seq, sent, received, limit) != 0;
#else
    delivery_step(&screen, seq, sent, received, limit);
#endif
    *shown = screen.sequence;
    return screen.valid;
}
