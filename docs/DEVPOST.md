# ECG Replay Lab

**Category** · Developer Tooling & Host Tools

[Source on GitHub](https://github.com/jeerun/ECG-Replay-Lab) · [Open the regression](https://ecg-replay-judges.ember-hosted-preview.workers.dev/) · [Open the passing control](https://ecg-replay-judges.ember-hosted-preview.workers.dev/replay-studio/control) · [Reproduce both checks locally](../README.md#reproduce-both-examples)

## Can a stale frame look correct?

Open [Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) and choose **Inject stale frame**. Both aortic samples read 130.5 mmHg. The host caught the four-millisecond discrepancy using the original QNX worker, time and source row. Select **Scan all frames** to see why this matters. A rounded-value comparison misses 272 of 1,130 injected holds across five recorded windows. The identity check catches every hold and accepts all 1,130 clean controls. [Run the check in your own build](ORGAN-REPLAY.md)

[Follow a pulse in 3D](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation) to compare two cerebral response curves driven by the same aortic input. The **QNX evidence** view distinguishes the model clock from the measured IPC intervals. The lung experiment uses an independent breath cycle. All experiments use synthetic inputs for engineering tests.

## What if the value and timestamp both match?

[Swap the lung workers](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=routing) and restore routing. Both runs return 299.126057 mL at 540 ms for the right side. Their left responses differ. The checker detects all 251 substitutions from the worker ID and waveform identity, even with the same timestamp, index, and full right volume. The 251 correct bindings pass. Download an observation and [rerun the test with Node.js](ORGAN-REPLAY.md#swap-the-worker-at-the-same-time).

## From a CI failure to the QNX rows

In the [regression study](https://ecg-replay-judges.ember-hosted-preview.workers.dev/), select **Quick tour** to follow the evidence. Both examples use recorded QNX 8.0.0 output and synthetic inputs. Local AI needs no account or key. The hosted site opens directly in Replay Studio. The [full local app](../README.md#run-it) also includes the ECG Dashboard and signal bench.

[Open the linked arterial views](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=vessels&orbit=1) and select a vessel to check the same location in both views. **Orbit** controls the camera independently of **Play**. The atlas illustrates anatomy. The QNX measurements describe aggregate tracer amounts.

A biomedical developer gets a failed test named `no_worse@5840ms`. Opening the CI artifact checks the recorded QNX experiments, rebuilds the JUnit report and pauses both 3D brains at the failing sample. The engineer can read the four original worker rows, rerun the experiment on QNX or send the same artifact to a colleague working offline. [Watch the award demo](developer-tooling-demo.mp4) · [Download the actual CI artifact](../evidence/no-worse-5840.replay.zip) · [Verify it in a terminal](TOLERANCE-SWEEP.md#reopen-a-ci-artifact)

Open **CI job report** on the Dashboard to start from the failed build. The graph shows where the two error curves cross. At the first failure, **Open in 3D replay** takes the reviewer to the same sample. A downloaded report works offline and carries its own replay ZIP. [See the CI report](../evidence/replay-ci-job.png) · [Run the job on a workstation or GitHub Actions](TOLERANCE-SWEEP.md#run-a-replay-ci-job)

Open **Cerebral replay studio** on the Dashboard and choose **Quick tour**. Follow the two input windows from the brain atlas to the failed check, its QNX process and source line, then the independent repeat. In the [web workbench](../evidence/replay-workbench.png), choose **Ask this replay** and type “Why does this sample fail if it is within budget?” The answer links the exact inequality to its sample and native evidence. Judges can use Local AI offline in the standalone HTML report. The tour, report and replies in both AI modes use English only. In the running app, API AI supports follow-up questions through OpenAI. The host checks every returned citation against the recorded sample grid. [Try the recorded case](../evidence/replay-ci-job.html#ask-replay)

## Who uses it

Developers of biomedical displays need to tell whether a plausible change on screen came from the target calculation or from the host display. When reviewers have limited access to the target, an artifact containing the original readings lets them reproduce the failure independently.

## A reproducible failure in one minute

1. Open **Replay CI inspector** on the Dashboard. The host verifies the sample artifact and selects `no_worse@5840ms`. Point to the four QNX worker PIDs and line 299 in each original transcript.
2. Switch **Assertion** to **Budget** at the same 5.84 s sample. The candidate meets the 0.03 U budget. Switch back to **No worse**. The candidate's error exceeds the previous input by 0.00050045 U.
3. Select **Save replay bundle**. Open that ZIP on a second workstation, or feed it to the packaged CLI with both acceptance gates. The CLI regenerates 82 checks and exits 1. A separate 2.58 s study passes all 22 checks and exits 0. [Recorded handoff](ci-replay-bundle.mp4) · [Commands and example files](TOLERANCE-SWEEP.md#reopen-a-ci-artifact)

A reviewer can also select **Compare captures → Compare recorded rerun**. A separate QNX 8 guest produced four new worker transcripts. All 32,032 tracer values agree across the two executions. Reusing the reference as the candidate reproduces the values but fails the independent-repeat gate. [Watch the repeat check](qnx-repeat-comparison.mp4) · [Inspect the original and repeat worker IDs](../evidence/qnx-repeat-comparison.json)

## What actually runs on QNX

For the paired cerebral case, a QNX 8.0.0 guest runs the tracer experiment for each input window and airway model. Each process reads the upstream ventilation and transport transcripts and emits its PID and modeled readings on a 20 ms grid. The Windows host verifies the worker outputs, compares the gaps at integer precision, renders the anatomy and packages the result for CI. Both the archived target output and a connected-guest rerun are available in the workbench. [Guest tracer calculation](../native/origin_window.awk) · [Target acquisition and verification](../window_target.py) · [Offline artifact verification](../paired_ci_bundle.py)

The lab also measures execution on the guest. In **QNX IPC timing**, open a native request to separate message delivery, solver work and reply time using four guest monotonic-clock readings. The analysis exports to Perfetto. [Inspect the timing trace](QNX-IPC-TIMING.md)

## Try it

Open **ECG Replay Lab.exe** from the Windows bundle, or build the host monitor and run `py app.py` from source. The recorded experiments work offline. Connect a QNX guest to acquire fresh native results. The host CLI accepts a saved study and regression report so the same fault can be tested in a local build or CI. [Windows instructions](DESKTOP.md) · [Run from source](../README.md) · [Ten-minute codelab](CODELAB.md)

**Built with** · QNX SDP 8.0, C11, Python, Windows WebView2, JavaScript, Three.js and VirtualBox.

<details>
<summary>Additional simulations, native measurements and experiments</summary>

**Paired cerebral replay** cuts two synchronized 3D brains at the same anatomical plane. Sweep through the registered atlas in millimetres, inspect the arterial cross-sections and keep the QNX sample clock fixed. At 5.82–5.84 s, step through the recorded crossover between the two choices. The source and Windows app include all four worker transcripts and the offline anatomical mesh. [Watch the section sweep](paired-brain-section.mp4) · [Explore the section](TOLERANCE-SWEEP.md#explore-a-registered-anatomical-section) · [Replay the QNX comparison](paired-replay.mp4)

**Tolerance sweep** finds where the shortest passing tracer omission changes across 26 readout tolerances. In one recorded case the omission grows from 120 to 140 ms. In another it stays 80 ms long but shifts 20 ms earlier to reduce the largest cerebral tracer gap. Compare the two choices at the same sample, rerun both on QNX, then hand the four transcripts to another developer in one file. [Watch the sweep](tolerance-sweep.mp4) · [Replay the comparison](TOLERANCE-SWEEP.md) · [Inspect one tolerance band](robust-input-window.mp4)

**Minimize input** turns a failure on the lung-to-brain simulation into a small regression case. Give the host a readout time and an acceptable gap. It searches 4,095 contiguous entry windows, identifies the shortest omission that meets the budget, and shows how close the best shorter window came. Two QNX workers repeat the selected omission on the original airway waveforms. At 2.58 s, muting the first 120 ms of left-side tracer brings the paired cerebral inventories within 0.10 U. The 100 ms omission still leaves a 0.12932191 U gap. [Watch the demo](minimum-input-window.mp4) · [Reproduce the recorded result](MINIMUM-INPUT-WINDOW.md)

**Tracer source map** turns a difference in a cerebral readout into an experiment a developer can repeat. Select an interval on the heatmap and the host isolates that 20 ms portion of the tagged breath. Two QNX workers rerun the paired airway cases with that input withheld. At one readout, omitting an early interval narrows the gap while omitting a later one widens it. Export the point to reproduce its time, airway, input interval and original guest transcripts in the packaged CLI. [Watch the investigation](tracer-source-map.mp4) · [Inspect the evidence](TRACER-SOURCE-MAP.md)

**Cerebral tracer transit** lets a judge follow an input across two QNX processes. The first worker computes regional inflation. The second consumes those exact rows and calculates where a tagged breath goes over the next 20 seconds. In the obstructed test case the cerebral tracer peak shifts 260 ms later than in the symmetric control. Freeze either curve, open the input breath with its original process ID, then reproduce the same sample and its mass balance in the packaged CLI. [Watch the experiment](tracer-transit.mp4) · [Check the pipeline](TRACER-TRANSIT.md)

In **Lung mechanics**, one QNX guest computes regional ventilation while the host draws a breathing lung atlas and flow–volume loops. At 540 ms a fourfold increase in one branch’s resistance leaves the left compartment 155.2 mL behind the right. Switch to the symmetric control at the same time, export the native rows, and reproduce the result offline. In **Virtual echo**, steer an ultrasound beam through a heart phantom driven by a QNX cardiac solver, then export the same moving sector to DICOM. [Watch the lung experiment](lung-mechanics.mp4) · [Watch the virtual echo](virtual-echo.mp4)

**Paint cost sweep** gives the judge a reproducible renderer regression. The same QNX reads enter both queues at five paint costs. Keep latest passes the 0.3 mmHg cerebral and 60 ms freshness limits at the two settings either side of 19.00 ms, yet fails at 19.00 ms itself. On the valve timeline, **Longest** shows an open valve on one screen and a closed valve on the other for 6.75 ms. Export both display histories and native job rows into Perfetto. Open the trace back in the workstation to verify the events against the QNX sweep and restore the selected instant. The CI decision identifies which single policy passes the entire sampled window. [Watch the trace investigation](valve-timeline.mp4) · [Watch the sweep](policy-window.mp4) · [Reproduce the gate](FRAME-BUDGET.md#paint-cost-sweep)

**Queue policy trial** lets a judge set a display requirement and see which renderer meets it. At 519.959089 ms in the archived case, FIFO still shows an open valve from 420 ms while Keep latest shows a closed valve from 484 ms. Scrub both 3D displays, trace their held samples to the QNX worker and export the same decision the CLI returns. [Watch the trial](policy-trial.mp4) · [Reproduce the decision](FRAME-BUDGET.md#queue-policy-trial)

**Pressure residuals** finds display regressions when both valves look the same. On recovery beat 9 both valves are closed, while a delayed frame changes the displayed cerebral pressure by −0.32740549 mmHg. Open that interval in the paired brain sections, reveal the held inputs and rerun the pressure budget from the CLI. [See the recording](pressure-residual.mp4) · [Check the captured case](FRAME-BUDGET.md#pressure-residuals)

**13-beat valve scan** turns the timing incident into 26 CI cases. Only five cases in the archived study exceed an 18,999,999 ns display-disagreement budget. Choose one to see the opposite valve states in 3D, follow the corresponding QNX job rows, and export JUnit XML. [Watch the investigation](beat-scan.mp4) · [See the five failing tests](../evidence/beat-scan.junit.xml)

Select **Trace displayed frames** on the Dashboard. When two valve displays disagree at 519.959089 ms, the inspector identifies the held frames, shows which job displaced each missing frame, and opens the original QNX reply at the corresponding line. Export that cursor as JSON and reproduce it offline from the capture. [Watch the investigation](frame-lineage.mp4) · [Reproduce the result](FRAME-BUDGET.md#trace-displayed-frames)

**Receipt race** turns the recorded incident into a boundary test. The original receiver read arrived 329,394 ns before a waiting valve frame could start painting. On adjacent simulated reads just 1 ns apart, that frame switches from replaced to presented. The two displays then disagree for 19 ms. Four QNX worker transactions verify the queue decisions, and the paired valve close-up shows their consequence. [Watch the experiment](receipt-race.mp4) · [Run the CI gate](FRAME-BUDGET.md#receipt-race)

**Queue microscope** lets a judge trace an open valve on the wrong display back to a single pending slot. On the recorded clock, the next pulse arrives 329.394 µs before the current paint would free that slot. A separate QNX process reproduces the outcome and returns its original message timing, and a developer can verify the same case offline. [Watch the investigation](queue-microscope.mp4) · [Replay the evidence](FRAME-BUDGET.md#queue-microscope)

**Frame budget** shows a display regression a single performance threshold would miss. A quarter-millisecond cost change drops the tagged valve frame, and a further quarter millisecond restores it. The guest sweeps 640 combinations against measured QNX receiver timestamps. The host exposes the exact payloads on synchronized anatomical cutaways and exports a regression gate. [Watch the comparison](frame-budget.mp4) · [Repeat the check](FRAME-BUDGET.md)

**Renderer queue** lets a developer test two fixes against the same QNX timing incident. FIFO preserves a four-millisecond valve sample but presents it 33.228 ms late. Keeping the newest waiting frame discards that sample and restores the displayed 75% valve state eight milliseconds earlier. A judge can switch policies on paired anatomy, replay the case from the CLI, or inspect the measured reads and modeled paint intervals in Perfetto. [Watch the experiment](renderer-queue.mp4) · [Reproduce the decision](RENDERER-QUEUE.md)

**Receiver clock** turns a QNX timing trace into a reproducible visual regression. Pause a native pulse receiver for 48 ms and replay its measured delivery times over the same cardiac beat. At a 487 ms cursor, the reference shows a closed valve while the paused receiver holds a 35 ms old open-valve frame. An engineer can inspect the deadline and receive timestamp of every pulse, repeat the capture on QNX, and run a 32 ms inter-receipt budget in CI. [Watch Receiver clock](receiver-clock.mp4) · [Run the experiment](RECEIVER-CLOCK.md)

The **Display refresh** station tests whether a display policy preserves a short event. On beat 4, a 16 ms display initially shows both aortic valves open at a cursor where the native samples disagree. Moving the phase by 4 ms recovers the difference. The developer can see the held frame on the paired 3D models and gate the same choice in CI. **Run on QNX** repeats both cardiac acquisitions and computes the coverage table on the target. [Watch the display investigation](display-refresh.mp4) · [Inspect the recorded guest evidence](../evidence/refresh-target.json)

The mixed-rule case traces a net change of 66 unequal samples to 262 additions and 196 removals, checked against four direct worker replies. Select a changed interval and play both heart–brain protocols in step. On beat 4 at 484 ms the two aortic valves occupy different states, and the separate QNX event timestamps explain the gap. [Watch the paired anatomy](twin-replay.mp4) · [Inspect the changed intervals](rule-delta.mp4)

For the developer-tooling demo, open **Run evidence → Open regression case** on the Dashboard. One JSON file carries 20 original QNX replies. With a 6 mmHg threshold the 32 ms rule meets its budget, while a 40 ms hold exceeds it by 19 samples. Follow beat 4 at 128 ms into the simulation, then use the same file to reproduce the finding in CI. [Watch the case](regression-case.mp4) · [Replay the evidence](RULE-SWEEP.md#share-a-regression-case)

Open **Simulation studio** on the Dashboard. An 18-second replay links the anatomical view and pressure traces to samples from the same QNX acquisition. Open **Engineering workbench** at any sample to inspect the worker that produced the selected cerebral response. [Watch the combined simulation](studio.mp4)

The **Compare** tab answers a specific engineering question. With the same aortic input fed to two QNX workers, at which sample do their outputs differ most? A developer can save that sample with both outputs, reopen it offline and attach a CSV of the native beat to a test report. [Watch the paired replay](studio-pair.mp4) · [Open the example point](../evidence/studio-pair-point.json)

A conditional breakpoint makes a captured run behave like a debugger trace. In the example, the pressure difference crosses 6 mmHg at 460 ms and the 20 ms hold completes at 480 ms. Studio freezes the model there. Developers can attach the rule, all 20 matching windows and the original worker receipts to a ticket, or use the same file in CI. [Watch the breakpoint](studio-breakpoints.mp4) · [Reproduce all 20 stops](STUDIO.md#conditional-replay-breakpoints)

The **QNX cross-check** gives the breakpoint a second implementation. A QNX caller sends the rule and load to a native worker. The worker solves both arms, scans 2,743 paired pressure samples and returns its own trigger list. The host checks its independent replay against that reply. Judges can open a saved proof offline, inspect the original guest clocks and rerun verification from the command line. [Watch the guest check](studio-native-breakpoint.mp4) · [Inspect the saved transaction](../evidence/studio-native-breakpoint-proof.json)

In **Trigger scope**, align all 20 stops on their confirmation sample and inspect one event against the rest. On beat 8 the largest pressure difference precedes confirmation by one 4 ms sample. Select **Peak |Δ|** and **Confirm** to inspect that distinction on the anatomy and timeline, then export the sweeps or reproduce the same CSV from a saved native proof. [Watch the scope](studio-trigger-scope.mp4) · [Inspect the sample export](STUDIO.md#trigger-scope)

The **Afterload map** compares the full 13-beat protocols at 75% and 145% resistance on their shared 4 ms grid. Judges can open the first unequal interval sample in either 3D model, rerun both scanners on QNX and take home one proof file. An offline CI check reproduces all 2,743 rows and gates on the count of unequal samples. [Watch the two-load investigation](load-map.mp4) · [Open the captured guest pair](../evidence/load-map-proof.json)

**Rule sensitivity** answers a follow-up during a code review. Does the passing breakpoint still pass at the next sampled hold? Here a single setting meets a 625-sample allowance exactly, while its neighborhood gate fails at 644. Developers can reproduce all 99 settings from 18 guest requests, inspect an independently acquired direct check at the failing rule, and attach both original receipts. [Demo and verifier](RULE-SWEEP.md) · [Direct QNX evidence](../evidence/rule-sweep-witness.json)

### Detect a stale display sample

A convincing waveform can be wrong by one sample. Two displays can draw the same plausible heartbeat while disagreeing about its acquisition time. Engineers need a reference trace, a way to introduce a known fault and a test that identifies the first divergence. ECG Replay Lab puts those operations on a Windows workstation connected to QNX 8.0. [Watch the developer workflow](host-tool-demo.mp4)

Open **Regression inspector** on the Dashboard. The reference is a cardiac run and two cerebral runs from QNX with 2,743 matched aortic-pressure samples per run. Use **Test one stale sample** to substitute the previous pressure in a host-side candidate. The inspector shows the affected channel, beat, time and both values. Jump to that sample in the heart–brain simulation, then save the report. The same candidate fails in the command-line checker and the unmodified reference passes. Attach the CLI’s standalone pressure plot to a bug ticket so another engineer can inspect the same four-millisecond fault. [Watch the waveform investigation](waveform-debug.mp4) · [See the exported figure](../evidence/circulation-stale-figure.svg) · [Regression workflow](HOST-DIFF.md) · [Three native runs from the filmed study](../evidence/qnx-circulation-live.json)

### Additional QNX measurements

QNX SDP 8.0 cross-compiles the native workers. On the x86_64 QNX 8.0.0 guest, callers use `MsgSend` to hand bounded requests to separate solver processes. The solvers receive requests with `MsgReceive` and return results with `MsgReply`. The host compares the upstream digest, the native sample times and the aortic input across all three runs before presenting a complete study. The receipts retain executable fingerprints, caller/worker PIDs and timestamps from the guest monotonic clock. A saved study opens on a second workstation without a connected target. [Native cardiac worker](../native/loadstep_target.c) · [Cerebral worker](../native/cerebral_target.c) · [Install the target kit](QNX-TARGET.md)

The **QNX IPC timing** view plots four monotonic readings per native request. Engineers can compare worker compute time with the interval spent delivering and returning the message, then open the same nine intervals in Perfetto or verify the export from a terminal. [Watch the timing investigation](qnx-timing.mp4) · [Inspect the trace and query](QNX-IPC-TIMING.md)

The same approach checks a graphics pipeline. Select **Brain section**, move a cutting plane, then select **Check plane on QNX**. The host renders the intersection in 2D and 3D. A native geometry worker checks the deep surfaces on the guest. The filmed +11 mm coronal section produced 1,928 segments across those meshes. This test gives a biomedical visualization developer a repeatable check on clipping and coordinate transforms. [Watch the section check](circulation.mp4) · [Native slice receipt](../evidence/qnx-brain-section-filmed.json)

The same workbench can compare two matched captures against a per-request timing allowance. Reversing the supplied measured pair and allowing 2 ms extra round-trip time flags exactly one cerebral request. The original records keep their signed direction, process identities and guest timestamps in the comparison JSON, which the Windows CLI can reproduce offline. [Watch the paired timing check](qnx-compare.mp4) · [See the budget exceedance](../evidence/qnx-timing-limit.svg)

**Timing profile** records repeated measurements. In twelve consecutive acquisitions at the same load, one cerebral request exceeded an illustrative 9.8 ms limit. A developer can select the observation, inspect its original clock stamps and replay the result on a second workstation from all 36 native responses. [Watch the profiler](qnx-profile.mp4) · [Reproduce the batch from source evidence](TIMING-PROFILE.md)

### Evidence beyond a passing screenshot

- The ECG packet recorder exposes a different class of failure. In one capture, acquisition 51 arrived after 125 while the basic display still showed a plausible 72 BPM. Ten signed waveform samples identified the replay from 2.990 seconds earlier. [Flight recorder](RECORDER.md)
- A one-millisecond timeout change can change the decision during silence. Replaying 1,521 timeout settings on the guest and host produced the same 6,814 transition rows. [Policy replay proof](POLICY.md)
- An optional EEG decoder bench distinguishes implementation agreement from prediction quality. It replays public C3/C4 recordings, shows the native two-choice prediction before the task cue, and exposes mistakes. The classifier matched 7 of 15 held-out cues from one participant. Always choosing the more common class in that evaluation would match 8. [EEG replay guide](BCI.md)

</details>
