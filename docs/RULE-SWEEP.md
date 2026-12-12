# Rule sensitivity

Open **Afterload map → Rule sensitivity**. The matrix compares how two synthetic resistance protocols respond to 99 threshold and hold combinations. Select a threshold row and hold column with the mouse or arrow keys. Change the metric to inspect unequal sample counts or the number of confirmed stops for either load. The two axes use nine thresholds from 2 to 10 mmHg and eleven sampled holds from 0 to 80 ms. [Watch the investigation](rule-sweep.mp4)

![Rule matrix, selected interval counts and local CI budget](../evidence/rule-sweep.png)

## Reproduce a setting that passes on its own

1. Choose **Absolute**, **6 mmHg** and **32 ms**. The two protocols differ in interval membership at 625 of the 2,743 native beat/sample positions. The inclusive allowance of 625 accepts this setting.
2. Under **Neighborhood budget**, inspect the nine surrounding settings, including the selected one. One exceeds the same allowance. **Inspect worst setting** opens **6 mmHg / 40 ms**, with 644 unequal samples.
3. The **Direct cell check** at 6/40 includes two separately recorded guest transactions with the full 40 ms hold applied. The 75% guest result has 24 confirmed windows and the 145% result has 19. Both sets of original window boundaries and signed readings match the reconstruction. **Check selected rule on QNX** repeats these two direct transactions on a connected target. [Recorded direct pair](../evidence/rule-sweep-witness.json)
4. Open the cell's afterload map. Its cursor starts at the first unequal position, beat 4 at 128 ms for this rule. Select either load to inspect the original native recording on the linked anatomical model. [Afterload map controls](STUDIO.md#compare-two-afterload-protocols)

A larger hold can remove a short interval from one load while retaining an overlapping interval in the other. This can increase the unequal-sample count even as the number of stops falls. Occupancy covers the whole confirmed interval from onset through the last qualifying sample. Samples exactly on the threshold qualify, and each beat starts its own hold.

## Guest acquisition and host computation

For one direction, the guest executes 18 zero-hold scans. Each threshold runs once at 75% and once at 145%. A zero hold preserves every qualifying run's onset and last sample. The host uses those bounds to determine which runs survive each hold. It obtains the signed pressure difference at the new confirmation sample from the archived pressure pair. Studio independently scans the published pressures for every nonzero hold and compares the window fields. **Selected threshold receipts** identify the two original zero-hold workers. The direct cell check has separate PIDs and timestamps.

The default absolute capture contains 18 distinct transactions. The guest round trips sum to **416.448285 ms**. Elapsed guest-clock time from the first send to final reply is **5.190707433 s**, including the gaps between requests. The matrix's hold axis measures model time. [Absolute capture](../evidence/rule-sweep-absolute.json) · [Positive capture](../evidence/rule-sweep-above.json) · [Negative capture](../evidence/rule-sweep-below.json)

Changing direction opens the corresponding recording offline. Press **Run 18 scans on QNX** to acquire a new sweep. **Cancel sweep** stops dispatching further requests and lets any outstanding request finish. Studio replaces the displayed proof only after verifying the complete sweep. The JSON retains the original live guest replies, their executable and pressure fingerprints, and unsigned monotonic clock records. A saved proof opens offline. **Export CSV** writes a summary row for each of the 99 rules.

## Share a regression case

On the Dashboard, **Run evidence → Open regression case** opens the recorded investigation. At 6 mmHg, changing the hold from 32 ms to 40 ms moves the unequal-sample count from 625 to 644. Only one of the nine settings exceeds the inclusive 625-sample budget. The direct 40 ms checks found 24 windows at 75% resistance and 19 at 145%. The pressure traces mark beat 4 at 128 ms, where only the 75% protocol belongs to a qualifying window. In the original QNX reply that window begins at 128 ms, confirms at 168 ms after the hold, and ends at 276 ms. At each load, ΔP is the cerebral bed pressure at high compliance minus the pressure at low compliance. Open the beat map or 3D studio at the source sample, then use **← Case review** to return to the same evidence file. [Watch the case](regression-case.mp4) · [Recorded case](../evidence/regression-case.json)

![Regression case showing the neighboring rule, its source beat and QNX receipts](../evidence/regression-case.png)

To capture another case, select a nominal rule and budget in **Rule sensitivity**, then select **Review regression case**. A case requires the nominal rule to pass and at least one adjacent setting to exceed the same budget. The host selects the neighbor with the most unequal samples. Ties use the first threshold, then hold, in ascending order. Attach a direct paired proof for that exact rule or request both load scans with a connected QNX guest. Opening a saved case and displaying the example both work offline.

A second recorded case uses the negative-pressure direction and a 278-sample budget. The nominal rule passes with 278 unequal samples. The 40 ms neighbor reaches 297. At beat 4, 388 ms the 145% protocol alone belongs to a confirmed window. Its two direct guest replies were collected using **Run two QNX scans**. Open the file with **Open case** to inspect the other load and pressure sign. [Negative-direction case](../evidence/regression-case-below.json)

The JSON contains the original 18 zero-hold replies, both direct replies, the nominal setting, the budget and the reported finding. Another copy of ECG Replay Lab supplies the matching heart and cerebral source recordings. Its verifier checks the native intervals and recomputes the finding, pressure values and cursor from those recordings. The CRC32 identifies accidental file changes. The guest timestamps are unsigned.

Run the same check from the source checkout with Node.js. The verifier prints the measured counts and source sample as JSON.

```powershell
node tools/verify-regression-case.mjs evidence/regression-case.json
node tools/verify-regression-case.mjs evidence/regression-case.json --gate
```

In the extracted Windows app, use `examples/regression-case.json` as the input path. Verification exits **0** for a valid case. Adding **--gate** exits **1** when the neighborhood regression reproduces. Invalid evidence or arguments exit **2**.

## Inspect changed samples

In **Regression case**, choose **Open threshold + hold example**, then **Explain changed samples**. The nominal 5 mmHg / 16 ms rule has 559 unequal positions. The 6 mmHg / 20 ms neighbor has 625. Both loads use the same 2,743 paired sample positions. Exactly 363 positions are unequal under both rules, 196 become equal and 262 become unequal. The net change of 66 is distributed across 69 contiguous intervals. The table splits at beat boundaries and when either load mask changes. [Watch the debugger](rule-delta.mp4) · [Exported mixed case](../evidence/regression-case-mixed.json)

At beat 4, select the interval beginning at 84 ms to inspect seven removed positions, then the interval at 128 ms to inspect 17 added positions. Each cursor step advances four milliseconds. The state table distinguishes the time when a threshold is first met from the later sample at which the hold is confirmed. A short excursion still appears in the verified zero-hold recording even if it never produces a stop. In the hold-only example, the 75% signal qualifies from 448 through 484 ms. The 32 ms rule triggers at 480 ms. The excursion lasts 36 ms and falls short of the 40 ms hold.

**Direct QNX comparison** adds two independently captured nominal replies to the two worst-setting replies inside the mixed case. The 75% / 145% stop counts are 27 / 24 at nominal settings and 25 / 20 at the worst settings. Expand the comparison to see each worker PID and guest round trip. The companion file can be opened offline or replaced with a fresh pair from a connected guest. The host reconstructs pending and dropped states from the native interval boundaries. [Recorded nominal pair](../evidence/rule-delta-nominal.json)

```powershell
node tools/verify-regression-case.mjs evidence/regression-case-mixed.json --nominal-proof evidence/rule-delta-nominal.json
node tools/verify-regression-case.mjs evidence/regression-case-mixed.json --delta-csv
```

The browser and CLI export the same CSV in beat and sample order. Each mask uses bit 0 for 75% resistance and bit 1 for 145%. A sample contributes to the unequal count when exactly one load is inside a qualifying window.

![Native rule change debugger and sample cursor](../evidence/rule-delta.png)

### Replay the two load protocols

Choose **Two-load replay** in Regression case. Both 3D fields use the cursor selected in the debugger. Drag one camera to change the angle of both. **Play beat** advances the common clock to the end of the selected beat. The ventricle motion, valve openings and pressure–volume loops use the original cardiac rows. Both cerebral fields use the high-compliance recording for their respective loads. The curves have shared axes, and each dot marks the current ventricular volume and pressure. [Watch the paired replay](twin-replay.mp4)

On beat 4 choose **Valve closing gap**. The 145% valve closes at native event time 481.75 ms and the 75% valve at 484.5 ms. At the shared **484 ms** sample the 75% valve is open and the 145% valve is closed. **Coronal brain section** applies the same offset in millimeters to both anatomical fields while the pressure readouts remain tied to the selected model sample. Both load protocols share reference anatomical geometry. Choose **Display refresh** below the models to inspect whether a frame policy preserves the native closing event. The linked station keeps the beat and native cursor. **Return to case** reopens the investigation in the same tab. [Display timing controls and CI](DISPLAY-REFRESH.md) [Paired anatomy and pressure loops](../evidence/twin-replay.png)

## Repeat the check in CI

From the source checkout, these commands reproduce the 6/32 neighborhood failure, verify the separate 6/40 direct measurement, and export the signed-direction grid.

```powershell
node tools/rule_sweep.mjs --threshold 6 --hold 32 --max-unequal 625
node tools/rule_sweep.mjs --witness evidence/rule-sweep-witness.json
node tools/rule_sweep.mjs --proof evidence/rule-sweep-below.json --csv
```

The neighborhood includes the selected cell and the immediate sampled neighbor on each side of each axis. Interior selections cover nine cells, edges six, corners four. A cell exceeds the budget only when its count is strictly greater than the allowance. The CLI returns 0 on success, 1 for a budget exceedance and 2 for invalid evidence or arguments. The CSV and neighborhood gate are separate command modes. [CLI](../tools/rule_sweep.mjs)

To acquire a new set of native replies from a configured guest, run the capture tool from the checkout. It verifies each reply and publishes a complete bundle after all 18 requests finish. [Capture tool](../tools/capture_rule_sweep.py)

```powershell
py tools/capture_rule_sweep.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config --direction absolute --out build/rule-sweep-repeat.json
```
