/* ECG Replay Lab | Single-stream delivery check | C11
 *
 * cc -std=c11 -O2 delivery.c -o delivery
 * qcc -Vgcc_ntox86_64 -std=c11 -O2 delivery.c -o delivery
 * ./delivery --demo
 * ./delivery --budget-us 100000 --check transport < packets.csv > result.txt
 * ./delivery --budget-us 100000 --check display < observed.csv > result.txt
 *
 * CSV in receive order, one clock in microseconds, no sensor values needed.
 * sequence,sent_us,received_us[,displayed_sequence]
 * Use "-" if no value is displayed in the optional fourth column.
 * Exit 0 pass, 1 failed check, 2 bad data or transport error.
 * Include with ECG_DELIVERY_LIBRARY defined for the state and step function.
 * A reference policy for software testing, not a device control algorithm.
 */
#if defined(__MINGW32__) && !defined(__USE_MINGW_ANSI_STDIO)
#define __USE_MINGW_ANSI_STDIO 1
#endif
#if !defined(_WIN32) && !defined(__wasm__)
#define _POSIX_C_SOURCE 200809L
#if defined(__QNXNTO__) && !defined(_QNX_SOURCE)
#define _QNX_SOURCE 1
#endif
#endif
#include <stdint.h>

enum delivery_reason { LATE = 1, REPEAT = 2, REORDERED = 4, TIME_REVERSED = 8 };

#if defined(__wasm__)
__attribute__((export_name("delivery_flags")))
#endif
unsigned delivery_flags(int valid, uint32_t last, uint64_t last_sent,
                        uint32_t seq, uint64_t sent, uint64_t received, uint64_t budget)
{
    unsigned flags = received - sent > budget ? LATE : 0;
    if (valid) {
        uint32_t distance = seq - last;
        if (!distance) flags |= REPEAT;
        else if (distance >= UINT32_C(0x80000000)) flags |= REORDERED;
        else if (sent < last_sent) flags |= TIME_REVERSED;
    }
    return flags;
}

struct delivery_state { int valid; uint32_t sequence; uint64_t sent_us; };

/* Caller guarantees a common clock and sent_us <= received_us.
 * Compare with the last accepted packet, including across a 32-bit wrap.
 * Start a fresh state after a source reset or a change of clock domain.
 */
unsigned delivery_step(struct delivery_state *state, uint32_t sequence, uint64_t sent_us,
                       uint64_t received_us, uint64_t budget_us)
{
    unsigned flags = delivery_flags(state->valid, state->sequence, state->sent_us,
                                    sequence, sent_us, received_us, budget_us);
    if (!flags) {
        state->valid = 1;
        state->sequence = sequence;
        state->sent_us = sent_us;
    }
    return flags;
}

/* Capture only numeric metadata. Fill a preallocated array in the receiver
 * and flush it from a noncritical context after the capture is complete.
 * Use visible = 0 when the observed display is blank. Never wrap the buffer.
 */
#ifdef ECG_DELIVERY_LIBRARY
#include <inttypes.h>
#include <stddef.h>
#include <stdio.h>
struct delivery_record {
    uint32_t sequence;
    uint64_t sent_us, received_us;
    int visible;
    uint32_t displayed_sequence;
};

static inline int delivery_write_csv(FILE *out, const struct delivery_record *records,
                                     size_t count, int observed)
{
    if (!out || !records || !count || count > 20000 || (observed != 0 && observed != 1)) return -1;
    for (size_t i = 0; i < count; i++) {
        const struct delivery_record *p = records + i;
        if (p->sent_us > p->received_us || p->received_us > UINT64_C(9007199254740991) ||
            (i && p->received_us < p[-1].received_us) ||
            (observed && p->visible != 0 && p->visible != 1)) return -1;
    }
    if (fprintf(out, "sequence,sent_us,received_us%s\n", observed ? ",displayed_sequence" : "") < 0) return -1;
    for (size_t i = 0; i < count; i++) {
        const struct delivery_record *p = records + i;
        if (fprintf(out, "%" PRIu32 ",%" PRIu64 ",%" PRIu64, p->sequence, p->sent_us, p->received_us) < 0) return -1;
        if (observed) {
            if (p->visible) {
                if (fprintf(out, ",%" PRIu32, p->displayed_sequence) < 0) return -1;
            } else if (fputs(",-", out) == EOF) return -1;
        }
        if (fputc('\n', out) == EOF) return -1;
    }
    return fflush(out) || ferror(out) ? -1 : 0;
}
#endif

#if !defined(ECG_DELIVERY_LIBRARY) && !defined(__wasm__)
#include <inttypes.h>
#include <stdio.h>
#include <string.h>
#include <stdlib.h>
#ifdef _WIN32
#include <windows.h>
#include <fcntl.h>
#include <io.h>
#else
#include <errno.h>
#include <time.h>
#endif
#ifdef __QNXNTO__
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/utsname.h>
#include <sys/wait.h>
#include <unistd.h>
#endif
#define MAX_STAMP UINT64_C(9007199254740991)
#define MAX_BUDGET UINT64_C(60000000)
#define MAX_PACKETS 20000

struct packet { uint32_t sequence; uint64_t sent, received; int finish; };
struct decision { struct delivery_state state; unsigned flags; };
static uint64_t budget = 100000, last_received;
static unsigned rows, bad, mismatches;
static int observed, display_check, demo;
#ifdef __QNXNTO__
static int connection;
#endif

static uint64_t nanos(void)
{
#ifdef _WIN32
    LARGE_INTEGER t, f;
    if (!QueryPerformanceFrequency(&f) || !QueryPerformanceCounter(&t)) exit(2);
    return ((uint64_t)t.QuadPart / f.QuadPart) * UINT64_C(1000000000) +
        ((uint64_t)t.QuadPart % f.QuadPart) * UINT64_C(1000000000) / f.QuadPart;
#else
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t) != 0) exit(2);
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + (uint64_t)t.tv_nsec;
#endif
}

static void delay_ms(unsigned ms)
{
#ifdef _WIN32
    Sleep(ms);
#else
    struct timespec t = {0, (long)ms * 1000000L};
    while (nanosleep(&t, &t) != 0) if (errno != EINTR) exit(2);
#endif
}

static int number(const char **p, uint64_t max, uint64_t *out)
{
    const char *s = *p;
    uint64_t n = 0;
    if (*s < '0' || *s > '9' || (*s == '0' && s[1] >= '0' && s[1] <= '9')) return 0;
    do {
        uint64_t digit = (unsigned)(*s++ - '0');
        if (n > (max - digit) / 10) return 0;
        n = 10 * n + digit;
    } while (*s >= '0' && *s <= '9');
    *p = s;
    *out = n;
    return 1;
}

/* Do not accept truncated lines, embedded NULs or extra payload columns. */
static int read_line(char out[128])
{
    size_t n = 0;
    int c;
    while ((c = getchar()) != EOF && c != '\n') {
        if (c == '\r') {
            if (getchar() != '\n') return -1;
            break;
        }
        if (c < 32 || c > 126 || n == 127) return -1;
        out[n++] = (char)c;
    }
    out[n] = '\0';
    if (ferror(stdin)) return -1;
    return c == EOF && !n ? 0 : 1;
}

static void print_seq(int valid, uint32_t n)
{
    if (valid) printf(" %" PRIu32, n);
    else printf(" -");
}

static void decide(struct decision *d, const struct packet *p)
{
    d->flags = delivery_step(&d->state, p->sequence, p->sent, p->received, budget);
}

static int emit(const struct packet *p, int shown, uint32_t current)
{
    static struct decision d;
    uint64_t roundtrip = 0;
    if (rows >= MAX_PACKETS || p->sent > p->received || p->received < last_received) return 0;
#ifdef __QNXNTO__
    uint64_t start = nanos();
    if (MsgSend(connection, p, sizeof *p, &d, sizeof d) != 0) return 0;
    roundtrip = nanos() - start;
#else
    decide(&d, p);
#endif
    last_received = p->received;
    ++rows;
    if (d.flags) ++bad;
    if (observed && (shown != d.state.valid || (shown && d.state.sequence != current))) ++mismatches;
    printf("E %" PRIu32 " %" PRIu64 " %" PRIu64, p->sequence, p->sent, p->received);
    print_seq(shown, current);
    printf(" %u", d.flags);
    print_seq(d.state.valid, d.state.sequence);
    printf(" %" PRIu64 "\n", roundtrip);
    return !ferror(stdout);
}

static int sample(uint32_t sequence, uint64_t sent)
{
    const struct packet p = {sequence, sent, nanos()/1000, 0};
    return emit(&p, 0, 0);
}

static int experiment(void)
{
    uint64_t now = nanos()/1000, held;
    delay_ms(3);
    if (!sample(700, now)) return 0;
    held = nanos()/1000;
    delay_ms(12);
    now = nanos()/1000;
    delay_ms(3);
    if (!sample(702, now)) return 0;
    delay_ms(126);
    if (!sample(701, held)) return 0;
    now = nanos()/1000;
    delay_ms(2);
    if (!sample(703, now)) return 0;
    delay_ms(4);
    if (!sample(703, now)) return 0;
    now = nanos()/1000;
    delay_ms(3);
    if (!sample(704, now)) return 0;
    now = nanos()/1000;
    delay_ms(135);
    if (!sample(705, now)) return 0;
    now = nanos()/1000;
    delay_ms(2);
    return sample(706, now);
}

static int read_packets(void)
{
    char line[128];
    int ok;
    while ((ok = read_line(line)) > 0) {
        const char *s = line;
        struct packet p = {0};
        uint64_t seq, current = 0;
        int shown = 0;
        if (!number(&s, UINT32_MAX, &seq) || *s++ != ',' ||
            !number(&s, MAX_STAMP, &p.sent) || *s++ != ',' ||
            !number(&s, MAX_STAMP, &p.received)) return 0;
        if (observed) {
            if (*s++ != ',') return 0;
            if (*s == '-') ++s;
            else if (!(shown = number(&s, UINT32_MAX, &current))) return 0;
        }
        p.sequence = (uint32_t)seq;
        if (*s || !emit(&p, shown, (uint32_t)current)) return 0;
    }
    return ok == 0 && rows > 0;
}

static int publish(void)
{
    int result;
    printf(" %" PRIu64 " %s %s\n", budget, display_check ? "display" : "transport",
           demo ? "demo" : observed ? "csv4" : "csv3");
    if (!(demo ? experiment() : read_packets())) {
        fprintf(stderr, "Invalid input or delivery failure at CSV line %u.\n", rows + 2);
        return 2;
    }
    result = (display_check ? mismatches : bad) ? 1 : 0;
    printf("END %u %u %u %d\n", rows, bad, mismatches, result);
    if (fflush(stdout) || ferror(stdout)) return 2;
    return result;
}

#ifdef __QNXNTO__
/* On the target the publisher submits the packet metadata to a second process.
 * The monitor never receives the displayed sequence used for scoring. */
static int run_qnx(void)
{
    struct utsname os;
    struct decision d = {0};
    pid_t monitor = getpid(), sender;
    int status, channel;
    if (uname(&os) || strcmp(os.sysname, "QNX") || strncmp(os.release, "8.", 2)) return 2;
    channel = ChannelCreate(0);
    if (channel < 0 || (sender = fork()) < 0) return 2;
    alarm(45);
    if (!sender) {
        struct packet done = {0,0,0,1};
        connection = ConnectAttach(ND_LOCAL_NODE, monitor, channel, _NTO_SIDE_CHANNEL, 0);
        if (connection < 0) _exit(2);
        printf("DELIVERY 1 QNX %s %ld %ld %d %d", os.release, (long)monitor, (long)getpid(), channel, connection);
        int rc = publish();
        if (MsgSend(connection, &done, sizeof done, NULL, 0) != 0 || ConnectDetach(connection)) _exit(2);
        _exit(rc);
    }
    for (;;) {
        struct _msg_info info;
        struct packet message;
        rcvid_t id = MsgReceive(channel, &message, sizeof message, &info);
        if (id <= 0 || info.pid != sender || info.msglen != (ssize_t)sizeof message ||
            info.srcmsglen != (ssize_t)sizeof message) return 2;
        if (message.finish) {
            if (MsgReply(id, 0, NULL, 0)) return 2;
            break;
        }
        decide(&d, &message);
        if (MsgReply(id, 0, &d, sizeof d)) return 2;
    }
    if (waitpid(sender, &status, 0) != sender || !WIFEXITED(status) || ChannelDestroy(channel)) return 2;
    return WEXITSTATUS(status);
}
#endif

int main(int argc, char **argv)
{
    int checked = 0, timed = 0;
    for (int i = 1; i < argc; ++i) {
        if (!strcmp(argv[i], "--demo") && !demo) demo = 1;
        else if (!strcmp(argv[i], "--check") && !checked && i+1 < argc) {
            checked = 1;
            if (!strcmp(argv[++i], "display")) display_check = 1;
            else if (strcmp(argv[i], "transport")) return 2;
        } else if (!strcmp(argv[i], "--budget-us") && !timed && i+1 < argc) {
            const char *s = argv[++i];
            timed = 1;
            if (!number(&s, MAX_BUDGET, &budget) || *s || !budget) return 2;
        } else return 2;
    }
    if (!demo) {
        char line[128];
#ifdef _WIN32
        if (_setmode(_fileno(stdin), _O_BINARY) < 0) return 2;
#endif
        if (read_line(line) != 1) return 2;
        if (!strcmp(line, "sequence,sent_us,received_us,displayed_sequence")) observed = 1;
        else if (strcmp(line, "sequence,sent_us,received_us")) return 2;
    }
    if (display_check && !observed) return 2;
#ifdef __QNXNTO__
    return run_qnx();
#else
    printf("DELIVERY 1 HOST - - - - -");
    return publish();
#endif
}
#endif
