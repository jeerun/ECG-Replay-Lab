# Virtual first-pass marker. The input is the unmodified six-column, 20 ms
# QNX ventilation waveform. Regional volume differences give the exact
# inspired/expired displacement over each source interval, including switches.
# Pools hold arbitrary tracer units. Only the first inspiration carries marker.
function record(t) {
    printf "%d %.8f %.8f %.8f %.8f %.8f %.8f %.8f\n", t, gas[0], gas[1], artery, brain, exhaled, drained, introduced
}
{
    if (NF != 6 || $1 != (NR-1)*20) malformed = 1
    volume[NR-1,0] = $3
    volume[NR-1,1] = $4
}
END {
    if (NR != 251 || malformed || (preset != "obstructed" && preset != "symmetric")) exit 2
    printf "TRANSIT1 %s %s\nSYSTEM %s\nSOURCE %s\nINPUT %s %s %s\nINTERPRETER %s\n", preset, worker_pid, system_name, model_hash, input_hash, upstream_stdout_hash, upstream_pid, interpreter_hash
    dt = 0.020
    pulmonary_fraction = 1-exp(-dt/2.8)
    arterial_fraction = 1-exp(-dt/1.5)
    cerebral_fraction = 1-exp(-dt/2.0)
    record(0)
    for (i=0; i<1000; i++) {
        j = i%250
        uptake = 0
        for (s=0; s<=1; s++) {
            delta = volume[j+1,s]-volume[j,s]
            fresh = (i<90 && delta>0) ? 0.1*delta : 0
            expired = (delta<0) ? gas[s]*(-delta)/(1200+volume[j,s]) : 0
            introduced += fresh
            exhaled += expired
            gas[s] += fresh-expired
            transfer = gas[s]*pulmonary_fraction
            gas[s] -= transfer
            uptake += transfer
        }
        # Each vascular transfer uses the mass resident at the start of the
        # step. New arrivals begin their vascular residence at the next sample.
        distribution = artery*arterial_fraction
        cerebral_out = brain*cerebral_fraction
        artery += uptake-distribution
        brain += 0.15*distribution-cerebral_out
        drained += 0.85*distribution+cerebral_out
        record((i+1)*20)
    }
}
