# Display refresh

Open **Display refresh** under **Run evidence** on the Dashboard. The workstation compares a 4 ms native sample grid with a periodic display that holds its most recent frame. It replays two modeled resistance protocols at the same source time. Frames start at the selected phase in each beat. The experiment uses model time and makes no measurement of the laptop display's refresh rate. [Watch the demo](display-refresh.mp4)

![Native valve states, held frames and phase coverage at 484 ms](../evidence/display-refresh.png)

To replay a measured guest receiver schedule, open **Receiver clock** in the station header. Its reference trace and controlled 48 ms pause use tagged QNX timer pulses. [Receiver clock experiment](RECEIVER-CLOCK.md)

## Reproduce the missed valve closure

1. Choose beat **4**, native time **484 ms**, frame period **16 ms** and phase **0 ms**. At 75% resistance the native valve is open and aortic pressure is 108.20 mmHg. At 145% it is closed and pressure is 119.39 mmHg. The solver reports closing events at 484.50 and 481.75 ms respectively.
2. At that cursor the latest display frame is from **480 ms**, when both valves were open. The next display frame arrives at 496 ms. Enable **Drive 3D from display frames** and choose **View in 3D** to replay the held geometry and readings. Each panel identifies its native and displayed valve state.
3. Set **Frame phase** to **4 ms**, or select the observing phase in the timing scope. This moves a frame to 484 ms. The 145% valve now appears closed in the same 3D view.
4. Change beat, period and offset to explore other cases. Before the first frame of a beat the display has no sample and the models remain blank. **Copy setup link** under **QNX acquisition and CI** preserves the beat, native cursor, period, phase and 3D input mode.

Each beat includes 211 source positions from 0 through 840 ms. A native closing gap requires different valve states at a source sample between the two closing timestamps, endpoints included. Closing events use the solver's 0.25 ms clock. A display policy observes the gap when at least one such sample is a frame. The eight available periods yield 39 phase choices per beat. Across 13 beats there are 507 checks. Five beats have a sampled closing gap. Of their 195 checks, 40 observe it and 155 miss it. The remaining 312 have no native closing difference to test.

## QNX and host verification

**Run on QNX** starts two fresh native cardiac transactions on the connected guest. A target-side awk program reads their output, compares the two valve states and reports the phase masks for each beat and period. The portable record contains the original guest audit text, two solver headers, hashes, process IDs and monotonic clock readings. **Open audit** verifies a saved record against the bundled source before replacing the current evidence. **Save audit** exports the displayed record. These are unsigned records of a synthetic workload. [Original QNX audit](../evidence/refresh-target.json) · [Target phase calculation](../native/refresh_phase.awk)

The host reconstructs the two solver outputs, verifies the source hashes, and recomputes all 104 beat/period masks. Export CSV writes all 507 individual policy outcomes. The CLI uses the same verifier and CSV implementation as the browser.

```powershell
node tools/refresh_audit.mjs --beat 4 --period 16 --phase 0 --time 484 --require-visible
node tools/refresh_audit.mjs --beat 4 --period 16 --phase 4 --time 484 --require-visible
node tools/refresh_audit.mjs --target refresh-capture.json --csv
```

With **--require-visible**, the first command exits **1** for a missed native gap. The second exits **0** for an observed gap. An inconclusive gated beat or invalid evidence exits **2**. Ordinary inspection allows beats with no native gap and reports their status. The extracted Windows folder includes the same CLI launcher for use with Node.js.

To acquire independent evidence from a source checkout with a connected target, run the capture tool with an SSH alias and an unused output filename. The archived audit can also be checked offline with Python. [Capture and verification tool](../tools/refresh_target.py)

```powershell
py tools/refresh_target.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config --out build/fresh-refresh-audit.json
py tools/refresh_target.py evidence/refresh-target.json
```
