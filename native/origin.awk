# Rerun the tracer with one interval's input omitted from the selected branch.
# The two input files are verbatim transcripts from the QNX ventilation and
# full tracer runs. Compare at their published eight-decimal precision.
FILENAME == "ventilation.txt" {
    if (FNR == 1 && ($1 != "VENTILATION1" || $2 != preset)) invalid = 1
    if (FNR <= 4) next
    j = FNR - 5
    if (j > 250 || NF != 6 || $1 != j*20) invalid = 1
    volume[j,0] = $3
    volume[j,1] = $4
    nlung++
    next
}
FILENAME == "transit.txt" {
    if (FNR == 1 && ($1 != "TRANSIT1" || $2 != preset)) invalid = 1
    if (FNR == 4 && ($1 != "INPUT" || $3 != vent_hash)) invalid = 1
    if (FNR <= 5) next
    j = FNR - 6
    if (j > 1000 || NF != 8 || $1 != j*20) invalid = 1
    for (k=0;k<4;k++) baseline[j,k] = $(k+2)
    nfull++
}
function record(j,    k, muted, difference) {
    printf "%d", j*20
    for (k=0;k<4;k++) {
        muted[k] = sprintf("%.8f", pool[k]+0)
        printf " %s", muted[k]
    }
    for (k=0;k<4;k++) {
        difference = baseline[j,k]-muted[k]
        printf " %.8f", difference
    }
    printf "\n"
}
END {
    if (invalid || nlung!=251 || nfull!=1001 || source_index<0 || source_index>=90 ||
        (side!="both" && side!="left" && side!="right")) exit 2
    printf "ORIGIN1 %s %d %s %s\nSYSTEM %s\nSOURCE %s\nVENTILATION %s\nTRANSIT %s\nINTERPRETER %s\n", preset,source_index,side,worker_pid,system_name,model_hash,vent_hash,transit_hash,interpreter_hash
    dt = .02
    p = 1-exp(-dt/2.8)
    a = 1-exp(-dt/1.5)
    b = 1-exp(-dt/2.0)
    record(0)
    for (i=0;i<1000;i++) {
        j = i%250
        inflow = 0
        for (s=0;s<=1;s++) {
            delta = volume[j+1,s]-volume[j,s]
            omit = i==source_index && (side=="both" || (side=="left" && s==0) || (side=="right" && s==1))
            fresh = (i<90 && delta>0 && !omit) ? 0.1*delta : 0
            expired = delta<0 ? pool[s]*(-delta)/(1200+volume[j,s]) : 0
            pool[s] += fresh-expired
            flow = pool[s]*p
            pool[s] -= flow
            inflow += flow
        }
        out = pool[2]*a
        brain_out = pool[3]*b
        pool[2] += inflow-out
        pool[3] += 0.15*out-brain_out
        record(i+1)
    }
}
