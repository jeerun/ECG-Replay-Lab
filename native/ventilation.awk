# Two passive parallel airway/lung compartments. V is litres above the
# equilibrium volume at PEEP. dV/dt = (Paw - PEEP - V/C) / R in L/s.
# The pressure step changes flow immediately. Volume stays continuous.
function advance(v, goal, retention) { return goal + (v - goal) * retention }
BEGIN {
    if (preset != "symmetric" && preset != "obstructed") exit 2
    peep = 5
    drive = 10
    compliance = 0.035
    resistance_l = preset == "obstructed" ? 32 : 8
    resistance_r = 8
    step_ms = 20
    period_ms = 5000
    inspiration_ms = 1800
    keep_l = exp(-step_ms / (1000 * resistance_l * compliance))
    keep_r = exp(-step_ms / (1000 * resistance_r * compliance))
    vl = vr = 0
    # Warm up 24 complete cycles before emitting the 25th breath.
    for (cycle = 0; cycle < 24; cycle++) {
        for (t = 0; t < period_ms; t += step_ms) {
            goal = t < inspiration_ms ? drive * compliance : 0
            vl = advance(vl, goal, keep_l)
            vr = advance(vr, goal, keep_r)
        }
    }
    printf "VENTILATION1 %s %s\nSYSTEM %s\nSOURCE %s\nINTERPRETER %s\n", preset, worker_pid, system_name, model_hash, interpreter_hash
    for (t = 0; t <= period_ms; t += step_ms) {
        pressure = t % period_ms < inspiration_ms ? drive : 0
        ql = (pressure - vl / compliance) / resistance_l
        qr = (pressure - vr / compliance) / resistance_r
        printf "%d %.6f %.6f %.6f %.6f %.6f\n", t, peep + pressure, 1000 * vl, 1000 * vr, 1000 * ql, 1000 * qr
        vl = advance(vl, pressure * compliance, keep_l)
        vr = advance(vr, pressure * compliance, keep_r)
    }
}
