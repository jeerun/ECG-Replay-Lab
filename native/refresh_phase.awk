# The load-step solver emits one header, then B/S/E records and 211 sample
# rows per beat. E's third event is the aortic closure in quarter-ms ticks.
function reject() { bad = 1; exit 2 }
BEGIN { periods = split("4 8 12 16 20 24 32 40", p, " ") }
FNR == 1 {
    if (NF != 9 || $1 != "LOADSTEP1" || $2 != "qnx") reject()
    load = $9 + 0
    if ((load != 75 && load != 145) || seen[load]++) reject()
    beat = 0
    next
}
$1 == "B" {
    if (NF != 3 || $2 != beat || (beat && rows[load,beat] != 211)) reject()
    beat++
    next
}
$1 == "S" { next }
$1 == "E" {
    if (NF != 5 || $4 !~ /^[0-9]+$/ || $4 <= 0 || $4 >= 3360 || events[load,beat]++) reject()
    closing[load,beat] = $4 + 0
    next
}
{
    t = 4 * rows[load,beat]
    if (NF != 9 || $1 != t || !events[load,beat] || $9 !~ /^[01]$/ || t > 840) reject()
    valve[load,beat,t] = $9 + 0
    rows[load,beat]++
}
END {
    if (bad || seen[75] != 1 || seen[145] != 1) exit 2
    for (b = 1; b <= 13; b++) {
        if (rows[75,b] != 211 || rows[145,b] != 211 || !events[75,b] || !events[145,b]) exit 2
        a = closing[75,b]; z = closing[145,b]
        lo = a < z ? a : z; hi = a > z ? a : z
        n = 0
        for (t = 0; t <= 840; t += 4)
            if (4*t >= lo && 4*t <= hi && valve[75,b,t] != valve[145,b,t]) times[++n] = t
        printf "BEAT %d %d %d %d", b,a,z,n
        for (i = 1; i <= n; i++) printf " %d", times[i]
        printf "\n"
        for (j = 1; j <= periods; j++) {
            mask = 0
            for (phase = 0; phase < p[j]; phase += 4) {
                for (i = 1; i <= n; i++) if (times[i] % p[j] == phase) {
                    mask += 2 ^ (phase/4)
                    break
                }
            }
            printf "PHASE %d %d %d\n", b,p[j],mask
        }
    }
}
