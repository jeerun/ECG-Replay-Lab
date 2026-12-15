/* Local negative control for tools/isolate_receiver.py --example.
 * Apply the deliberate pause bug on the host so a developer can exercise
 * the reducer without a QNX toolchain. This is not a target measurement.
 */
static int receive_packet(uint32_t seq, uint64_t sent, uint64_t received,
                          uint64_t limit, uint32_t *shown)
{
    static struct delivery_state screen;
    static int paused;
    if (!paused)
        paused = delivery_step(&screen, seq, sent, received, limit) != 0;
    *shown = screen.sequence;
    return screen.valid;
}
