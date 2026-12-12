# Simulation studio

Open **Simulation studio** from the ECG Replay Lab Dashboard. **Play tour** spends 18 seconds on one beat. The overview shows both organs, then the camera moves to aortic ejection, cerebral pressure and a coronal brain section. Pause the tour to inspect the sample. Selecting a chapter opens its start directly. Drag the anatomy to orbit, use the wheel to zoom or focus the canvas and use the arrow keys. With reduced motion enabled, camera changes are immediate. [Watch the studio](studio.mp4)

![Heart–brain replay workspace](../evidence/studio.png)

## Follow a native sample

The opening case uses beat 8, high cerebral compliance and the acquisition that contains the longest measured guest round trip in the bundled timing profile. Select **Play beat** for a repeating beat at the chosen speed. Click the graph or drag the sample slider to inspect both models on the 4 ms output grid. Changing compliance keeps the beat and cursor position. Aortic root and cerebral bed pressure share the middle graph and its pressure scale. Outflow and runoff have separate scales. [Native source and pressure-link checks](CIRCULATION.md)

Select **Coronal section** and move the plane in millimetres. The inset contours and clipped 3D atlas use the same plane. The anatomy uses reference meshes, with illustrative alignment between heart and head. The cerebral circulation model receives the upstream aortic pressure as input. The model and atlas support engineering experiments with synthetic physiology.

## Compare cerebral pressure

Open **Compare** under **Signal review**. The solid and dashed traces share the same pressure scale. The gold trace shows pressure at 0.32 minus pressure at 0.08 mL/mmHg. Both cerebral workers receive the exact same aortic inlet waveform. **3D · mL/mmHg** selects which one drives the cerebral anatomy. Switching it preserves the two traces and their shared cursor. [Watch the comparison](studio-pair.mp4)

![Cerebral pressure responses and their signed difference beside the 3D brain](../evidence/studio-pair.png)

Select the peak control to jump to the earliest sample with the largest absolute difference in the current beat. Each of the thirteen beat buttons takes you to that beat's own maximum. The values on screen are rounded for reading. Peak selection uses the original eight decimal places of cerebral pressure. Select either colored pressure readout to inspect its QNX caller, worker and four guest timestamps.

In run 9, beat 8, the largest difference falls at **476 ms**. The 0.08 arm records **94.10274625 mmHg**, the 0.32 arm records **87.94132610 mmHg**, and their signed difference is **−6.16142015 mmHg**. The largest absolute difference in the entire 145% protocol occurs in beat 4, also at 476 ms, with a signed difference of **−8.97307058 mmHg**. Different compliance is an intentional model setting. These differences describe the model response.

### Conditional replay breakpoints

In **Compare**, select **Breakpoints**. Choose the absolute pressure difference or one signed direction, set a threshold in mmHg, set a minimum hold in milliseconds, then select **Apply rule**. The host scans the published QNX samples from all 13 beats and lists each qualifying interval once. The default 6 mmHg threshold and 20 ms hold are an example engineering rule. [Watch the replay stop on a sample](studio-breakpoints.mp4)

![The Studio pressure chart and brain view at the confirmed breakpoint](../evidence/studio-breakpoints.png)

**Continue** advances the model clock from the current cursor to the next confirmed stop, crossing beat boundaries when needed. **Pause** keeps the current sample. In the settings table, select any stop to jump to it directly. The graph shows the qualifying interval and its confirmation time alongside the pressure curves. Click either pressure readout to inspect its recorded guest clocks.

The difference is high-compliance pressure minus low-compliance pressure. Equality at the threshold qualifies. For each continuous run of qualifying native samples, the first sample starts the hold. The first sample at or after the requested elapsed duration confirms it. A zero hold confirms at the first sample. Each beat starts a new evaluation. Times on the chart refer to the modeled beat.

In the supplied example, 20 intervals satisfy the default rule. Beat 8 reaches the threshold at 460 ms, peaks at 476 ms and confirms at **480 ms** with a signed difference of **−6.14715104 mmHg**. Its last qualifying sample is 492 ms. From that stop, **Continue** reaches beat 9 at **212 ms**. [Example report with native receipts](../evidence/studio-breakpoints.json)

**Save report** in the breakpoint settings stores the applied rule, every qualifying window and a verified comparison point including its three native receipts. In another Studio, choose **Open report** to recompute the windows and restore the original cursor. The Windows app includes the example under `examples/studio-breakpoints.json`. The source CLI can repeat the check in CI using Node.js.

```powershell
node tools/studio_breakpoint.mjs evidence/studio-breakpoints.json
node tools/studio_breakpoint.mjs evidence/studio-breakpoints.json --fail-on-hit
```

The first command returns 0 for the verified example. The second returns 1 because the applied rule found at least one interval. An invalid report returns 2. The checker validates the ordered windows and reconstructs the exported sample against the same local QNX references used by Studio. [Checker source](../tools/studio_breakpoint.mjs)

### Compare two afterload protocols

Select **Load map** in the Studio header to open both recorded heart–brain studies with the applied rule and the current beat and sample. Open the map directly to start at its first unequal sample. Each horizontal row is one beat. The colors distinguish samples inside a confirmed interval at 75% resistance, 145%, or both. The two settings describe resistance during the challenge portion of each recorded protocol. [Watch the load comparison](load-map.mp4)

![Confirmed interval map for the two QNX load protocols and their signed pressure curves](../evidence/load-map.png)

At either load the plotted signal is high-compliance cerebral bed pressure minus low-compliance pressure. **First difference** locates the first sample that belongs to a qualifying interval in only one load. The map includes the first and last samples of every interval whose hold succeeds. With the default rule, the 75% run's beat 4 already belongs to such an interval at **128 ms**. Its signed difference is **+6.07524109 mmHg** and the 145% run's is **+5.24858872 mmHg**. The 20 ms hold confirms the 75% event later. The 25 and 20 stops cover 474 samples exclusive to the 75% protocol, 151 exclusive to 145%, and 491 shared.

Click the map to inspect the paired curves, use the arrow keys for beat and sample navigation, then select **Open 75% source** or **Open 145% source**. Studio opens the original archive for that protocol with the same rule, beat and native sample. Both records can also be selected under **Acquisition**. **Save point** and **Open point** retain those archived receipts. The Studio header's **Load map** link returns the current cursor to the comparison.

**Run both on QNX** issues the 75% request first and waits for its reply before sending the 145% request. Expand each receipt to inspect its original monotonic timestamps, process IDs, executable digest and pressure-pair fingerprint. A valid pair is displayed together. **Save proof** includes both original guest replies and the SHA-256 of the complete 2,743-row CSV. **Open proof** rebuilds the map against the bundled sources and verifies the raw replies before replacing the current rule. The source CSV contains the two actual resistance settings for every beat, both signed pressure readings at eight decimal places, and the two interval flags. [Live paired proof](../evidence/load-map-proof.json)

The example contains separate measured round trips of **21.577069 ms** at 75% and **21.902197 ms** at 145%. QNX measures these intervals on its guest clock. The horizontal map axis uses simulated time within a beat. Independent guest captures have unsigned clock records.

```powershell
node tools/load_map.mjs --proof evidence/load-map-proof.json
node tools/load_map.mjs --proof evidence/load-map-proof.json --csv
node tools/load_map.mjs --proof evidence/load-map-proof.json --max-unequal 625
```

The last command gates on samples present in exactly one load's confirmed intervals. The supplied pair has **625** such samples and passes an inclusive budget of 625. A budget of 624 returns exit code 1. Invalid inputs return 2. An engineer can also compute a map for another rule using `--direction below --threshold 6.25 --hold 21`. [Offline checker](../tools/load_map.mjs)

Choose **Rule sensitivity** in the map header to inspect a matrix of thresholds and holds. It links back to the first unequal sample for any selected rule. [Sweep controls and CI example](RULE-SWEEP.md)

### Trigger scope

Select **Trigger scope** under **Signal review**, or choose **Open trigger scope** above the confirmed stops in the breakpoint dialog. The host plots every qualifying interval on the same signed pressure and time axes. Zero is each interval's confirmation sample. The gold sweep is the selected event. Other sweeps stay visible so a developer can compare their shapes before and after confirmation. The shaded band is the observed hold. The horizontal bracket spans the qualifying samples within the displayed window. [Watch the scope](studio-trigger-scope.mp4)

![Trigger-aligned QNX pressure samples beside the linked anatomy](../evidence/studio-trigger-scope.png)

In the 145% study, select beat 8. **Onset** seeks to 460 ms. **Peak |Δ|** reaches −6.16142015 mmHg at 476 ms, four milliseconds before **Confirm** at 480 ms. **Last** seeks to 492 ms. The landmark buttons move the model even when a landmark is outside the visible sweep. Click the chart or use its arrow keys to move by one published sample. The same beat and cursor drive the anatomical view and the full-beat Compare chart.

Use **Rule & receipt** to change the pressure threshold or hold, inspect the native comparison or request a new scan on a connected QNX guest. The scope identifies the origin of the matching receipt. Changing the rule invalidates that comparison until a matching recording or a new worker result is available.

**Export CSV** writes one row per visible sample per event with absolute beat time, time relative to confirmation, signed difference to eight decimals, the applied rule and separate landmark flags. The 145% default study has 819 rows over 20 stops. Beat 10 confirms at 76 ms, so its first relative sample is −76 ms. The preceding beat contributes no samples. A zero-hit rule exports the column headers. From the source checkout, the same export can be reproduced from a saved report or a native proof.

```powershell
node tools/studio_breakpoint.mjs evidence/studio-native-breakpoint-proof.json --scope-csv
```

### Verify the breakpoint on QNX

Open **Compare → Breakpoints** and inspect **QNX cross-check**. Studio evaluates the selected acquisition on the host. The separate guest scanner receives the load and rule in a synchronous QNX message, solves the low- and high-compliance models and computes the intervals itself. It returns their start, confirmation, end, peak and signed pressure differences. Each side quantizes the model pressures to the published eight decimal places before comparing them. [Watch the cross-check](studio-native-breakpoint.mp4)

![QNX cross-check inside Simulation Studio](../evidence/studio-native-breakpoint.png)

The pressure fingerprint covers all **2,743 ordered low/high sample pairs** across 13 beats, including each beat's endpoints. The app checks this fingerprint, both source waveform hashes and every ordered stop. Expand **Worker receipt** for the separate caller and worker PIDs, four guest timestamps, binary SHA-256 and captured stdout digest. The scanner has its own transaction and measures the time to recompute both models and scan their differences. The three source transactions remain available under **QNX execution**.

With a connected target, **Run on QNX** performs a new transaction for the applied rule. The target kit includes the fingerprinted scanner alongside the other eight guest programs. The Windows app also opens the five bundled QNX cases offline. They cover the default rule at 75% and 145% load, both signed directions at 145%, and a zero-hit example. The panel identifies the displayed result as recorded, live or reopened. [Target installation](QNX-TARGET.md)

**Save proof** exports the original native stdout and receipt together with the complete host report. **Open proof** checks both before restoring the cursor. The bundled example reopens profile run 9, beat 8 at 480 ms. A separate live scanner request verified the same 20 windows in this file. Its worker ran for **25.477455 ms**, with a **25.699789 ms** send-to-reply interval in this acquisition. These guest timings and the model's 480 ms cursor use separate clocks. [Download the portable proof](../evidence/studio-native-breakpoint-proof.json)

From the source checkout, the following command verifies both the host report and the native proof. Append `--fail-on-hit` to gate on qualifying windows. The exit codes are 0 for a match, 1 for a reported comparison difference or a hit on the enabled gate, and 2 for invalid evidence.

```powershell
node tools/studio_breakpoint.mjs evidence/studio-native-breakpoint-proof.json
```

From the extracted Windows application directory, use the bundled executable to verify the **native receipt** against the shipped pressure records. Omit the filename to check all five recorded cases. Independently acquired receipts contain unsigned guest clocks. SHA-256 identifies the binary and stdout, while FNV-1a is the comparison checksum over the paired fixed-point pressure samples.

```powershell
.\backend\ecg-backend.exe --check-breakpoint-receipt .\examples\studio-native-breakpoint-proof.json
```

### Reopen an evidence point

**Save point** downloads a small JSON containing the three native receipts, source waveform fingerprint, study settings, native sample and signed pressure difference. **Open point** validates the file before restoring the beat, time, active arm, named camera preset and coronal plane offset. The preset reopens at its reference angle. The same point opens offline in the Windows app. [Download the filmed point](../evidence/studio-pair-point.json)

For a profile run the host also checks each receipt against the archived run. For an independent acquisition it verifies waveforms, executable fingerprints, sample matches, guest-clock relationships and the file checksum. Independent captures carry unsigned guest timing records. [Guest timing definitions](QNX-IPC-TIMING.md)

From the source checkout, use Node.js to verify the same file or export the native beat as CSV. A verified point returns exit code 0. Invalid input returns 2.

```powershell
node tools/studio_pair.mjs evidence/studio-pair-point.json
node tools/studio_pair.mjs evidence/studio-pair-point.json --csv
```

CSV output includes one row per published sample, the common inlet, both cerebral pressures, their signed difference and a column identifying the saved cursor. [Checker source](../tools/studio_pair.mjs)

## Inspect a QNX acquisition

Use **Acquisition** to select one of twelve archived runs. **QNX execution** shows all three process pairs and their send-to-reply intervals. Select any transaction to inspect dispatch, computation and reply intervals against the four original guest timestamps. **Open IPC waterfall** carries that worker into the full trace. In the default run, the 0.32 mL/mmHg cerebral request took 9.880158 ms on the guest. The simulated beat has its own clock. **Engineering workbench** opens the selected study and cerebral request at the current beat and sample. [Guest timing definitions](QNX-IPC-TIMING.md) · [Profile and source receipts](TIMING-PROFILE.md)

With a configured guest, **Run on QNX** acquires the cardiac protocol and both cerebral responses in sequence. The host verifies the three replies, their waveforms and the pressure linkage before switching the display. An interrupted acquisition leaves the previous study available. Returning to Studio in the same tab reopens the last study, view and sample.

## Review recorded EEG

Select **EEG** under **Signal review**, choose a held-out trial and use its own playback or sample slider. The C3 and C4 channels come from a separate PhysioNet motor-imagery recording. The independent EEG clock and participant identify a different experiment from the simulated circulation. **Inspect motor imagery trials** opens the archived QNX classifier decisions and recorded task cues. [EEG provenance](../web/BCI-CREDITS.txt)
