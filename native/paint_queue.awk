# A job carries the source stamp of its tagged deadline. The argument to each
# service start is elapsed nanoseconds from the guest receiver's own origin.
function elapsed(stamp, origin,    a,b) {
    # Split milliseconds from sub-millisecond nanoseconds before subtraction.
    # Each high part fits exactly even for an absolute uint64 timestamp.
    a = length(stamp) - 6
    b = length(origin) - 6
    return ((a > 0 ? substr(stamp,1,a)+0 : 0) - (b > 0 ? substr(origin,1,b)+0 : 0)) * 1000000 \
        + (substr(stamp,a > 0 ? a+1 : 1)+0) - (substr(origin,b > 0 ? b+1 : 1)+0)
}
function ledger(policy, cost,    i,j,duration,head,tail,active,nextjob) {
    duration = cost * 1000000
    active = 0
    head = 1
    tail = 0
    for (i=1; i<=count; i++) {
        started[i] = ended[i] = removed[i] = successor[i] = -1
    }
    for (i=1; i<=count; i++) {
        # A ready completion promotes the already-waiting head before this read.
        while (active && ended[active] <= arrival[i]) {
            if (head > tail) {active=0; break}
            nextjob = queue[head++]
            started[nextjob] = ended[active]
            ended[nextjob] = started[nextjob] + duration
            active = nextjob
        }
        if (!active) {
            active = i
            started[i] = arrival[i]
            ended[i] = started[i] + duration
        } else if (policy == "latest" && head <= tail) {
            j = queue[tail]
            removed[j] = arrival[i]
            successor[j] = slot[i]
            queue[tail] = i
        } else {
            queue[++tail] = i
        }
    }
    while (head <= tail) {
        nextjob = queue[head++]
        started[nextjob] = ended[active]
        ended[nextjob] = started[nextjob] + duration
        active = nextjob
    }
    printf "POLICY %s %d\n", policy, cost
    for (i=1; i<=count; i++) {
        if (removed[i] >= 0) printf "J %d - - %.0f %d\n", slot[i], removed[i], successor[i]
        else printf "J %d %.0f %.0f - -\n", slot[i], started[i], ended[i]
    }
    print "ENDPOLICY"
}
BEGIN {
    print "PAINTQUEUE1"
    print "SYSTEM " system_name
    print "AUDITOR " auditor_hash
    print "CLOCK " clock_hash
    print "PID " worker_pid
}
$1 == "RUN" {
    name = ($2 == "normal" ? "reference" : "stall")
    origin = $4
    count = 0
    printf "RUN %s %s %s\n", name, $3, origin
}
$1 == "FRAME" {
    count++
    slot[count] = $2
    arrival[count] = elapsed($4, origin)
}
$1 == "END" {
    if (count != 64) exit 2
    for (cost=4; cost<=16; cost+=4) {
        ledger("fifo", cost)
        ledger("latest", cost)
    }
    print "ENDRUN"
}
END {print "END"}
