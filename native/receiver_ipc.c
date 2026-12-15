/* Replay a trusted receiver in a separate QNX 8 process.
 * qcc -Vgcc_ntox86_64 -std=c11 -O2 receiver_ipc.c -o trace
 * arrivals.h contains only validated packet IDs, timestamps and a budget.
 * Measurements are userspace observations around synchronous messages.
 */
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"
#include "receiver.h"
#include <string.h>
#include <sys/neutrino.h>
#include <sys/netmgr.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

struct replay_request {
    uint32_t ordinal, seq;
    uint64_t sent_us, received_us;
};
#include "arrivals.h"
#define ROWS (sizeof requests / sizeof requests[0])

struct replay_reply {
    struct replay_request received;
    uint64_t enter_ns, leave_ns;
    uint32_t shown;
    int visible;
};
struct replay_observation {
    struct replay_reply reply;
    uint64_t send_ns, return_ns;
};
static struct replay_observation log_rows[ROWS];
static uint64_t epoch_ns;

static uint64_t now_ns(void)
{
    struct timespec t;
    if (clock_gettime(CLOCK_MONOTONIC, &t)) _exit(2);
    return (uint64_t)t.tv_sec * UINT64_C(1000000000) + t.tv_nsec - epoch_ns;
}

static int submit(pid_t server, int channel)
{
    int coid = ConnectAttach(ND_LOCAL_NODE, server, channel, _NTO_SIDE_CHANNEL, 0);
    if (coid < 0) return 2;
    for (size_t i = 0; i < ROWS; i++) {
        const struct replay_request *p = &requests[i];
        struct replay_observation *obs = &log_rows[i];
        struct replay_reply *reply = &obs->reply;
        obs->send_ns = now_ns();
        if (MsgSend(coid, p, sizeof *p, reply, sizeof *reply)) return 2;
        obs->return_ns = now_ns();
        const struct replay_request *r = &reply->received;
        if (r->ordinal != p->ordinal || r->seq != p->seq ||
            r->sent_us != p->sent_us || r->received_us != p->received_us ||
            obs->send_ns > reply->enter_ns || reply->enter_ns > reply->leave_ns ||
            reply->leave_ns > obs->return_ns || (reply->visible != 0 && reply->visible != 1)) return 2;
    }
    if (ConnectDetach(coid)) return 2;
    /* Keep all formatting and writes out of the measured loop. */
    printf("IPC 1 %ld %ld %d %d %zu %" PRIu64 "\n",
           (long)getpid(), (long)server, channel, coid, ROWS, age_limit);
    for (size_t i = 0; i < ROWS; i++) {
        const struct replay_observation *obs = &log_rows[i];
        const struct replay_reply *reply = &obs->reply;
        const struct replay_request *r = &reply->received;
        printf("%" PRIu32 " %" PRIu32 " %" PRIu64 " %" PRIu64 " ",
               r->ordinal, r->seq, r->sent_us, r->received_us);
        if (reply->visible) printf("%" PRIu32, reply->shown);
        else putchar('-');
        printf(" %" PRIu64 " %" PRIu64 " %" PRIu64 " %" PRIu64 "\n",
               obs->send_ns, reply->enter_ns, reply->leave_ns, obs->return_ns);
    }
    return fflush(stdout) || ferror(stdout) ? 2 : 0;
}

int main(void)
{
    pid_t server = getpid();
    int channel = ChannelCreate(0);
    if (channel < 0) return 2;
    epoch_ns = now_ns();
    pid_t client = fork();
    if (client < 0) return 2;
    alarm(25);
    if (!client) _exit(submit(server, channel));
    for (size_t i = 0; i < ROWS; i++) {
        struct _msg_info info;
        struct replay_reply reply = {0};
        struct replay_request *packet = &reply.received;
        rcvid_t id = MsgReceive(channel, packet, sizeof *packet, &info);
        reply.enter_ns = now_ns();
        if (id <= 0 || info.pid != client || info.msglen != (ssize_t)sizeof *packet ||
            info.srcmsglen != (ssize_t)sizeof *packet || packet->ordinal != i + 1) return 2;
        reply.visible = receive_packet(packet->seq, packet->sent_us, packet->received_us,
                                       age_limit, &reply.shown);
        reply.leave_ns = now_ns();
        if (MsgReply(id, 0, &reply, sizeof reply)) return 2;
    }
    int status;
    if (waitpid(client, &status, 0) != client || !WIFEXITED(status) || ChannelDestroy(channel)) return 2;
    return WEXITSTATUS(status);
}
