# Promote waiting work at a service completion before processing a simultaneous arrival.
# Preserve uint64 absolute stamps as strings; subtract millisecond parts before scaling.
function elapsed(stamp, origin,    a,b,hi,lo) {
    a = length(stamp) - 6
    b = length(origin) - 6
    hi = (a > 0 ? substr(stamp,1,a)+0 : 0) - (b > 0 ? substr(origin,1,b)+0 : 0)
    lo = (substr(stamp,a > 0 ? a+1 : 1)+0) - (substr(origin,b > 0 ? b+1 : 1)+0)
    return hi * 1000000 + lo
}
function finish(job, stamp) {
    if (slot[job] == 30) tag_finish = sprintf("%.0f", stamp)
    if (stamp <= 840000000) presented++
}
function cell(policy, cost,    i,head,tail,active,duration,ends,displaced) {
    duration = cost * 1000
    active = 0
    head = 1
    tail = 0
    presented = replaced = 0
    tag_finish = tag_loss = by = "-"
    for (i=1; i<=count; i++) {
        while (active && ends <= arrival[i]) {
            finish(active, ends)
            if (head > tail) {active = 0; break}
            active = queue[head++]
            ends += duration
        }
        if (!active) {
            active = i
            ends = arrival[i] + duration
        } else if (policy == "latest" && head <= tail) {
            displaced = queue[tail]
            if (arrival[i] <= 840000000) replaced++
            if (slot[displaced] == 30) {
                tag_loss = sprintf("%.0f", arrival[i])
                by = slot[i]
            }
            queue[tail] = i
        } else {
            queue[++tail] = i
        }
    }
    while (active) {
        finish(active, ends)
        if (head > tail) break
        active = queue[head++]
        ends += duration
    }
    printf "C %d %s %s %s %s %d %d\n", cost, policy, tag_finish, tag_loss, by, presented, replaced
}
BEGIN {
    print "FRAMEBUDGET1"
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
    for (cost=250; cost<=40000; cost+=250) {
        cell("fifo", cost)
        cell("latest", cost)
    }
    print "ENDRUN"
}
END {print "END"}
