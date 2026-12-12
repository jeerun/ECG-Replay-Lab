# Afterload challenge

Open **Afterload challenge** from the Dashboard or the pump study. The model runs 13 consecutive beats with one change in systemic resistance. Select **Higher · 145%** or **Lower · 75%** to open a recorded QNX experiment. **Run on QNX** asks a connected guest to compute another complete experiment. **Save run** exports the displayed case with its waveforms, valve events and execution receipt.

[Watch the experiment](afterload-challenge.mp4) · [Inspect the filmed QNX run](../evidence/qnx-loadstep-filmed.json) · [Preview tracer washout](../evidence/afterload-motion.gif)

![Afterload simulation with a ventricular cutaway and linked pressure–volume loop](../evidence/afterload-challenge.png)

## Follow the transition

| Beats | Applied systemic resistance | What to inspect |
| --- | --- | --- |
| 1–3 | 100% | Watch the mitral valve open during filling and aortic valve open during ejection. The baseline sets the reference loop. |
| 4–8 | 75% or 145% | Jump to the first and last challenge beats. Compare the pressure–volume loop and the ejected volume of each beat. |
| 9–13 | 100% | Jump to the first recovery beat. Compare it with the last baseline beat. The resistance has returned to its original setting while the chamber and arterial volumes carry over from the challenge. |

Select **Enlarge heart** for a larger cutaway with live values and the scrubber. **Show both panels** brings back the pressure–volume plot. Use **Baseline outline** in the cutaway to compare the posed ventricular wall with the reference at the same model time within each beat. Drag to rotate the anatomy, or choose **Orbit**. The loop cursor and valve timing follow the selected instant. The volume trend integrates forward aortic flow over each complete beat. The anatomy and flow animation illustrate a synthetic left-heart model. The pressure and volume values come from the solver.

In the archived 145% run, the last baseline beat ejects 68.71 mL. The first challenge beat ejects 65.83 mL and the fifth ejects 54.72 mL. On release, the next beat ejects 57.94 mL. By beat 13 it reaches 68.70 mL. The 75% experiment moves in the opposite direction, reaching 80.25 mL on its fifth challenge beat.

## Inject a virtual tracer

Choose **Inject tracer** to mark the ventricular blood at the start of beat 4. The readout gives the percentage of the original tracer mass remaining in the ventricle. Repeat at the other resistance to compare the washout from the same starting point. With reduced motion enabled, use the scrubber or press play after the injection.

At the beginning of recovery, the tracer model retains 3.94% of its initial mass after the 145% challenge and 1.31% after the 75% challenge. Both use the same injection time.

The browser integrates the native aortic outflow divided by instantaneous ventricular volume. The model assumes a well-mixed chamber, fresh inflow and a single pass. Tracer mass stays constant while the aortic valve is closed. Filling can still dilute its concentration. The chamber tint illustrates concentration and the numeric readout tracks mass. The tracer does not change the simulated circulation.

## What runs on the guest

The host sends one setting to a native QNX caller. The caller uses synchronous IPC with a separate solver process. After 40 warm-up beats, the worker integrates 13 successive 840 ms beats with 0.25 ms integration steps. It carries the ventricular and arterial state across every boundary, including the resistance changes at the start of beats 4 and 9. Each beat contains 211 samples spaced 4 ms apart and four valve-event times at the native integration resolution.

The **QNX execution** panel shows the caller and worker PIDs, monotonic send and reply times, worker computation, executable fingerprint and waveform digest. In the filmed run, caller 25899042 received the result from worker 25903139 in 12.075 ms, including 11.806 ms of worker time. Those guest times measure computation and IPC. The 10.92 s playback clock follows simulated physiology.

Both recordings can be replayed without a guest. To independently check the source distribution and the filmed live export, run these commands in the checkout.

```powershell
py tools/loadstep_audit.py
py tools/loadstep_audit.py evidence/qnx-loadstep-filmed.json
```

[Install the QNX target kit](QNX-TARGET.md) · [Steady-state pump study](PUMP.md)
