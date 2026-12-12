# ECG Replay Lab

Find the QNX sample that broke a build. This host tool replays a biomedical test from its JUnit result down to the original worker output and the matching 3D anatomy.

**[Open the failing replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/)** · [Compare a passing run](https://ecg-replay-judges.ember-hosted-preview.workers.dev/replay-studio/control) · [Build the host](#run-it) · [Run on QNX 8.0](docs/QNX-TARGET.md)

## Try it in a minute

1. Open the failing replay and select **Quick tour**. At 5,840 ms the new error is 0.00833487 U. It fits the 0.03000000 U budget but exceeds the previous error of 0.00783442 U. That explains the failed `no_worse` assertion.
2. In **Ask this replay**, choose **Local AI** and ask “Which QNX workers produced this sample?” Follow a citation to inspect the recorded output. No account or API key is needed.
3. Reproduce the result from the repository root with Python 3. On Windows, replace `python3` with `py`. Run the commands separately.

```sh
python3 app.py --run-replay-ci evidence/no-worse-5840.replay.zip --compare-capture evidence/qnx-repeat-candidate.json --out-dir build/regression
python3 app.py --run-replay-ci evidence/budget-2480.replay.zip --out-dir build/control
```

The first command exits with code 1 because 24 of 82 checks fail. The control exits with code 0 and passes all 22 checks. Open `review.html` in either output directory, or run the [same cases in GitHub Actions](.github/workflows/replay-ci.yml). The hosted demo and these commands use recorded QNX 8.0.0 output with synthetic inputs. Live capture requires a configured target.

[![QNX replay workbench with linked brain views, worker measurements and a sample comparison](evidence/replay-workbench.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/)

## Explore the workbench

**Developer Tooling & Host Tools** · Open **Replay CI inspector** on the Dashboard. The host opens a CI artifact, checks its QNX transcripts and regenerates all 82 JUnit assertions. It stops at the selected failure, with the two 3D brains, the four worker output rows and the pass/fail comparison on one clock. Save any in-band assertion as a replay bundle for another workstation or a CI job. [Watch the award demo](docs/developer-tooling-demo.mp4) · [Watch the handoff](docs/ci-replay-bundle.mp4) · [Try the failing artifact](evidence/no-worse-5840.replay.zip) · [Try a passing study](evidence/budget-2480.replay.zip) · [Run the checks](docs/TOLERANCE-SWEEP.md#reopen-a-ci-artifact) · [Compare 32,032 measurements from a second QNX capture](docs/TOLERANCE-SWEEP.md#compare-independent-qnx-captures)

**Cerebral replay studio** opens two linked brain views with a QNX measurement beneath each. Choose **Quick tour** for a four-step walkthrough in English. It takes you from the first failed check at 5,840 ms to the worst failure at 6,160 ms, its original QNX rows and the independent repeat. Drag the graph or ask a question to inspect a sample yourself. [See the workbench](evidence/replay-workbench.png) · [Watch the studio demo](docs/replay-theatre.mp4) · [Explore the two recorded studies](docs/TOLERANCE-SWEEP.md#cerebral-replay-studio)

**CI job report** opens the first failed check at 5,840 ms. Step through the sample grid, inspect four lines of QNX stdout, then download the embedded replay to open that check on the paired anatomy. A manual GitHub Actions job generates the same offline report, JUnit and replay artifacts for a regression or a passing control. [Open the example from a local checkout](evidence/replay-ci-job.html) · [Run the CI job](docs/TOLERANCE-SWEEP.md#run-a-replay-ci-job)

**Ask this replay** opens in **Local AI** mode. The browser can explain six topics and link each answer to recorded samples in a single offline HTML file. The replay interface, reports and replies in both AI modes use English only. In the running web app, **API AI** adds follow-up questions with OpenAI GPT-5.4 mini. A reviewer can use the host's configured key or enter a key for the current page. [See the two modes](evidence/replay-ai-modes.png) · [Try the offline example](evidence/replay-ci-job.html#ask-replay) · [Run the demo](docs/TOLERANCE-SWEEP.md#ask-this-replay)

**Cloudflare judge site** runs the two recorded QNX studies independently of the developer's PC. **Local AI** works without a key. **My API key** lets each reviewer explicitly use their own OpenAI billing through the site operator’s Worker. When enabled, **Demo AI** lets any visitor use the operator’s OpenAI credits. The app sets no question cap or expiry and never switches to a personal key automatically. [Build and preview the website](cloudflare/README.md)

**Paired cerebral replay** cuts two synchronized 3D brains at the same anatomical plane. Sweep through the registered atlas in millimetres, inspect the arterial cross-sections and keep the QNX sample clock fixed. At 5.82–5.84 s, step through the recorded crossover between the two choices. The source and Windows app include all four worker transcripts and the offline anatomical mesh. [Watch the section sweep](docs/paired-brain-section.mp4) · [Explore the section](docs/TOLERANCE-SWEEP.md#explore-a-registered-anatomical-section) · [Replay the QNX comparison](docs/paired-replay.mp4)

**Tolerance sweep** finds where the shortest passing tracer omission changes across 26 readout tolerances. In one recorded case the omission grows from 120 to 140 ms. In another it stays 80 ms long but shifts 20 ms earlier to reduce the largest cerebral tracer gap. Compare the two choices at the same sample, rerun both on QNX, then hand the four transcripts to another developer in one file. [Watch the sweep](docs/tolerance-sweep.mp4) · [Replay the comparison](docs/TOLERANCE-SWEEP.md) · [Inspect one tolerance band](docs/robust-input-window.mp4)

**Minimize input** finds the shortest part of a virtual breath that accounts for a cerebral tracer discrepancy. At 2.58 s the host tests all 4,095 contiguous entry windows. Withholding the first 120 ms of left-lung tracer brings the gap from 0.37157327 to 0.09377353 model units, within the 0.10 U budget. Follow the paired QNX replays through lung, artery and brain, then reproduce the result offline. [Watch the demo](docs/minimum-input-window.mp4) · [Inspect the experiment](docs/MINIMUM-INPUT-WINDOW.md)

**Tracer source map** explains the gap between two cerebral curves. At 2.58 s, the first 20 ms of left-lung tracer entry accounts for a −0.05828 U difference. A later interval contributes +0.00362 U and partly offsets the early loss. Select either interval, watch its isolated path and inspect the paired QNX reruns that withheld it. Both checks work in the offline demo. [Watch the investigation](docs/tracer-source-map.mp4) · [Reproduce the two points](docs/TRACER-SOURCE-MAP.md)

**Cerebral tracer transit** connects the lung model to arterial transport and a cerebral vascular compartment. Follow a tagged breath, compare two airway resistances at the same cursor and open the exact upstream QNX run. At 2.58 s the two cerebral tracer inventories differ by 0.37157327 model units. [Watch the transit](docs/tracer-transit.mp4) · [Reproduce the sample](docs/TRACER-TRANSIT.md)

Open **Lung mechanics** on the Dashboard. Pause at the greatest difference in filling, switch between the symmetric and obstructed airway at the same instant, and inspect the exact QNX output behind each lung. **Virtual echo** opens the cardiac ultrasound phantom with an adjustable M-mode beam, directional flow and DICOM cine export. [Lung mechanics](docs/LUNG-MECHANICS.md) · [Virtual echocardiography](docs/VIRTUAL-ECHO.md)

Open **Event review → Paint cost sweep** to find a renderer that meets both its pressure and freshness limits at every sampled paint cost. On the archived QNX reads, Keep latest passes at 18.75 ms, fails at 19.00 ms and passes again at 19.25 ms. Select **Longest** on the valve timeline to see why the two displays disagree for 6.75 ms. Export the frame and queue history to Perfetto, or reopen the trace to restore the same 3D frame. [Watch the timeline](docs/valve-timeline.mp4) · [Verify the exported trace](docs/FRAME-BUDGET.md#valve-disagreement-timeline) · [Watch the sweep](docs/policy-window.mp4) · [Reproduce the five-cost test](docs/FRAME-BUDGET.md#paint-cost-sweep)

Open **Event review → Queue policy trial** to decide which queue meets a display’s pressure and freshness budgets. On the archived QNX run, FIFO’s oldest displayed sample is nearly 164 ms old. Keep latest stays under 55 ms but the retimed read changes the simulated cerebral pressure by up to 0.32740549 mmHg. Inspect both held samples in the brain or valve cutaways and trace them to the QNX worker. [Watch the trial](docs/policy-trial.mp4) · [Replay the decision in CI](docs/FRAME-BUDGET.md#queue-policy-trial)

**Simulation studio** opens the heart, brain and native guest transactions in one workspace. Follow a modeled pulse from the aortic valve to the cerebral pressure peak, cut through the brain atlas, then inspect the selected worker on the QNX IPC waterfall. The signal rail also plays independently recorded C3/C4 EEG trials. [Watch the studio](docs/studio.mp4) · [Use the replay controls](docs/STUDIO.md)

**A host-side regression workbench for QNX 8.0 biomedical software.** Open **Regression inspector** on the Dashboard. Load a captured study, introduce one stale sample in a host-side candidate, and jump to the first discrepancy on the native beat clock. Save the comparison and rerun it from the command line. [Watch the developer workflow](docs/host-tool-demo.mp4) · [Reproduce the regression](docs/HOST-DIFF.md) · [Inspect the sample-level pressure plot](evidence/circulation-stale-figure.svg) · [Hackathon project brief](docs/DEVPOST.md)

Open **Event review → Pressure residuals** to investigate a display mismatch that a valve-state check misses. Both valves are closed on recovery beat 9, yet the two cerebral pressure readings differ by 0.32740549 mmHg. Open the paired brain sections, replay the 19 ms hold, and export the underlying frame comparison. [Watch the replay](docs/pressure-residual.mp4) · [Reproduce the pressure gate](docs/FRAME-BUDGET.md#pressure-residuals)

On the Dashboard, open **Event review → 13-beat valve scan**. In the archived replay, only beats 4 through 8 of the 75% afterload protocol show a valve disagreement. Inspect either display in 3D, follow its native frame history, or publish a JUnit result for each of the 26 beat and protocol combinations. [Watch the scan](docs/beat-scan.mp4) · [Reproduce the CI result](docs/FRAME-BUDGET.md#13-beat-valve-scan)

Open **Trace displayed frames** on the Dashboard to investigate a disagreement between two simulated valve displays. Follow either frame from its source sample through the queue to the exact job row returned by the QNX worker. The browser and CLI can export the same trace at any selected cursor. [Watch the investigation](docs/frame-lineage.mp4) · [Reproduce the archived case](docs/FRAME-BUDGET.md#trace-displayed-frames)

**Receipt race** replays the same 64 QNX reads while shifting just one timestamp. Moving the candidate by one nanosecond across a queue boundary preserves a valve frame for 19 ms on the simulated display. Step across the boundary, open the valve close-up, and reproduce the result in CI. [Watch the replay](docs/receipt-race.mp4) · [Run the experiment](docs/FRAME-BUDGET.md#receipt-race)

**Queue microscope** traces a missed valve frame to a 329.394 µs ordering difference. Replay the pulse and both paint queues, then ask a separate QNX process to check the decision across a real message channel. [Watch the native investigation](docs/queue-microscope.mp4) · [Reproduce the witness](docs/FRAME-BUDGET.md#queue-microscope)

**Frame budget** finds the paint times at which a display loses a four-millisecond valve sample. In the archived reference run, the sample appears at 18.75 ms, disappears at 19.00 ms and returns at 19.25 ms. Open both valve cutaways at a shared cursor and run the same sampled-range gate in CI. [Watch the replay](docs/frame-budget.mp4) · [Reproduce the three settings](docs/FRAME-BUDGET.md)

**Renderer queue** replays one measured QNX pulse train through two display policies. At beat 4 and 520 ms, the FIFO renderer still shows the 75% valve open while the latest-frame renderer shows it closed. Inspect the tagged frame that made the difference, jump to recovery on paired 3D anatomy, or reproduce the same gate in CI. The guest independently checks all 1,024 paint decisions. [Watch the investigation](docs/renderer-queue.mp4) · [Reproduce the queue comparison](docs/RENDERER-QUEUE.md)

**Receiver clock** measures what happens when a QNX display receiver stops reading for 48 ms. Replay the measured schedule on beat 4 at 487 ms. The reference receiver shows the closed aortic valve while the paused receiver still displays the open valve from 452 ms. Compare the anatomy, inspect all tagged receipts and run the same timing gate in CI. [Watch the receiver investigation](docs/receiver-clock.mp4) · [Reproduce the measurement](docs/RECEIVER-CLOCK.md)

**Display refresh** reproduces an event that a periodic display can miss. At beat 4 and 484 ms the modeled aortic valves differ; a 16 ms display at phase zero still shows both open. Shift the phase by 4 ms to recover the event in the timing scope and on the paired 3D models. The QNX guest runs both cardiac solvers and audits the full phase table. [Watch the 18-second demo](docs/display-refresh.mp4) · [Replay the CI check](docs/DISPLAY-REFRESH.md)

**Two-load anatomy replay** puts the native 75% and 145% resistance protocols side by side on a single sample clock. Inspect the aortic valve closing gap at 484 ms, follow the pressure–volume loops, or sweep a coronal plane through both brains. **Rule change debugger** explains all 69 changed intervals in the mixed case and opens each sample on the same models. [Watch the synchronized anatomy](docs/twin-replay.mp4) · [Watch the debugger](docs/rule-delta.mp4) · [Reproduce the comparison](docs/RULE-SWEEP.md#inspect-changed-samples)

**Regression case** packages a passing rule, its failing neighbor and 20 original QNX replies in one file. Open **Run evidence → Open regression case** on the Dashboard, jump from the pressure traces to the same beat in the 3D studio, or replay the case in CI. [Watch the case](docs/regression-case.mp4) · [Run the verifier](docs/RULE-SWEEP.md#share-a-regression-case) · [Example case](evidence/regression-case.json)

**Rule sensitivity** maps a pressure breakpoint over 99 settings per direction. A 6 mmHg / 32 ms rule passes a 625-sample allowance on its own, while a nearby 40 ms rule fails with 644. Inspect both independent positive-hold guest replies or repeat the neighborhood check in CI. [Watch the rule sweep](docs/rule-sweep.mp4) · [Reproduce the failure](docs/RULE-SWEEP.md)

**Afterload map** compares confirmed pressure intervals across 75% and 145% resistance challenges. Follow the first unequal sample directly into either 3D replay, repeat both scans on QNX, and reproduce the map from the saved pair offline. [Watch the comparison](docs/load-map.mp4) · [Reproduce the two-load check](docs/STUDIO.md#compare-two-afterload-protocols)

**Trigger scope** aligns all confirmed pressure changes at the sample where the rule fired. Select one sweep, jump between its onset and peak on the heart–brain model, and export the aligned native samples for regression analysis. [Watch the scope](docs/studio-trigger-scope.mp4) · [Reproduce its CSV](docs/STUDIO.md#trigger-scope)

**QNX cross-check** runs the breakpoint in a separate guest process. The worker recomputes both pressure streams from the native model while Studio scans the recorded samples. Compare the fingerprint of all 2,743 pressure pairs, inspect each trigger and save the original guest reply. [Watch a native cross-check](docs/studio-native-breakpoint.mp4) · [Reproduce the result](docs/STUDIO.md#verify-the-breakpoint-on-qnx)

**Conditional breakpoints** replay a QNX capture to the first sample that meets a pressure threshold for the specified hold. A saved report reproduces all stops offline and can fail a CI job on a match. [Watch a breakpoint](docs/studio-breakpoints.mp4) · [Inspect the rule and example](docs/STUDIO.md#conditional-replay-breakpoints)

**Compare cerebral pressure** overlays the two native compliance responses at the same QNX sample and opens either worker receipt. Jump to the largest pressure difference in a beat, save that sample, and reopen it on another workstation. [Watch the comparison](docs/studio-pair.mp4) · [Reproduce the exported point](docs/STUDIO.md#compare-cerebral-pressure)

**QNX IPC timing** shows the send, receive, solve and reply boundaries of all three native requests. Select a worker, inspect elapsed time at microsecond resolution and export a trace for Perfetto or the offline checker. [Watch the timing view](docs/qnx-timing.mp4) · [Inspect the guest clocks](docs/QNX-IPC-TIMING.md) · [Compare two measured runs against a timing budget](docs/TIMING-COMPARE.md)

**Timing profile** measures twelve consecutive acquisitions and opens any of the 36 native requests in the IPC waterfall. A 9,800 µs limit marks one observed request in the shipped batch. The Windows CLI reproduces that result from the original guest output. [Watch the slowest-call investigation](docs/qnx-profile.mp4) · [Profile a QNX target](docs/TIMING-PROFILE.md)

**The ECG keeps moving. How old are the samples?** ECG Replay Lab is an offline test instrument for engineers developing ECG display software on QNX. Press **Replay last 3 s** and both displays keep plotting the same synthetic samples. The deliberately simple **Basic display** trusts arrivals and holds its simulated 72 BPM. The **Freshness monitor** shows **STALE DATA**, clears its current BPM to **--**, and leaves the trace visible for inspection.

**Heart–brain simulation** places the beating ventricle and cerebral arteries in one rotatable scene. At beat 8 you can freeze the aortic pressure peak at 404 ms and follow the downstream pressure peak to 496 or 636 ms. Run the three acquisitions on QNX or reopen the filmed case offline. [Watch the coupled simulation](docs/circulation.mp4) · [Follow one pulse](docs/CIRCULATION.md)

**Heart to brain** follows one aortic pulse into a modeled cerebral vascular bed on QNX. Hold beat 8 and change arterial compliance. The same input produces a bed pulse of 16.82 or 5.88 mmHg. Rotate the anatomical atlas, scrub the matched pressure and flow curves, then inspect the two native IPC receipts. [Watch Heart to brain](docs/heart-brain.mp4) · [Explore the study and valve comparison](docs/CEREBRAL.md)

**Afterload challenge** follows one moving left ventricle through 13 consecutive beats. Change resistance for five beats, release it, then compare the chamber, valve motion and pressure–volume loop with the baseline. One native QNX worker computes the entire sequence. [Watch the afterload experiment](docs/afterload-challenge.mp4) · [Open the simulation guide](docs/AFTERLOAD.md)

**Start with Bench rounds.** Open it on the Dashboard to follow one modeled beat through the heart cutaway, Doppler gate and pressure receiver. **Run on QNX** acquires three new guest receipts. **Play walkthrough** steps through the recorded case offline. [Watch Bench rounds](docs/bench-rounds.mp4) · [Open the case sheet](docs/bench-rounds-case.html) · [Follow the one-minute demo](docs/ROUNDS.md)

In **Pressure replay**, select **Inspect decision** to compare the original ten samples with their replay, or show the timer pulses between the last two observations before signal loss. Export the selected decision with its native reply. [Watch the decision trace](docs/decision-trace.mp4) · [Read the filmed loss decision](docs/receiver-decision.html)

[Watch the QNX walkthrough](docs/ecg-replay-demo.mp4) · [Watch the interactive 3D bench](docs/bench-3d.mp4) · [Read the demo script](docs/DEMO.md) · [Try the ten-minute codelab](docs/CODELAB.md)

![Two modeled ECG displays connected to the synthetic source on the 3D bench](evidence/bench-3d.png)

**Pressure freshness challenge** follows a plausible pressure beat through replay, silence and recovery. Inspect the original and replayed packet side by side, follow the QNX timer through the gap, and export the selected evidence. [Watch the pressure challenge](docs/freshness-workflow.mp4) · [Work through the capture](docs/FRESHNESS.md)

**Pulse microscope** shows what happens between two consecutive Doppler pulses. At the peak of the recorded beat, the same 0.5 ms interval reads −26 Hz at 2 kHz and +3,974 Hz at 8 kHz. Inspect the five raw complex samples, follow the two turns between endpoints, and repeat the pair on QNX. [Watch the pulse inspection](docs/doppler-pulse-workflow.mp4) · [Check the marked interval](evidence/qnx-doppler-pulse-live.json)

**Blind comparison** puts two QNX Doppler spectra on a linked cursor. Lock a reading, reveal the guest settings and request two fresh acquisitions to check whether each waveform reproduces. [Watch a blind comparison](docs/doppler-blind-workflow.mp4) · [Inspect a paired QNX export](evidence/qnx-doppler-pair-live.json)

**Virtual Doppler** lets you change the beam angle over the same modeled left-ventricular outflow. Review the signed spectrum from native I/Q samples, hear a beat or measure its velocity–time integral. The aligned and 60° recordings both start with 68.71 mL of source stroke volume. [Doppler experiment](docs/DOPPLER.md) · [Watch the acquisition](docs/doppler-workflow.mp4)

## Run it

On Windows, use the portable desktop app or build from source. The app opens the telemetry console and saves runs on this device. [Windows desktop guide](docs/DESKTOP.md)

For the source build, open PowerShell in this repository with Python 3 and a C11 GCC or Clang compiler installed. Build the host monitor once, then use the second command to launch. The source demo uses Python's standard library and local browser assets. On a POSIX host use `python3` in place of `py`.

```powershell
py native/build.py host
py app.py
```

Open **Dashboard** for both traces and the live miniature bench in its right rail. Click the miniature or **Simulation** to orbit the modeled instruments, zoom into the cables or operate the source's three mode keys. Select **Dashboard** to return to the same run. Both views display the current backend's observations. **Saved runs** opens this device's evidence library. [Telemetry](http://127.0.0.1:8765/) · [3D bench](http://127.0.0.1:8765/simulation) · [Saved runs](http://127.0.0.1:8765/runs)

The QNX 8 x86_64 target kit includes the ECG monitor and fingerprinted section, caliper, pump, Doppler, afterload, cerebral, EEG and receiver-clock workers. Install them on the guest to run geometry checks and custom left-heart load studies from the Windows app. [Target kit installation](docs/QNX-TARGET.md)

For the verified target configuration, cross-build with `py native/build.py qnx`, deploy the ELF to the guest, and launch with the command below. Our target was QNX 8.0.0 x86_64 on VirtualBox. [Target setup and deployment](docs/NATIVE.md)

```powershell
py app.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```

## Try two interactive experiments

Choose **Cardiac activation** below the dashboard camera to see the anatomical heart beat. Use **Activation map** to show electrical spread, and **Cutaway** to inspect the valves and septum. In **Physiology**, slow a beat and adjust AV delay while the ECG follows the same clock. Switch to **Electrode field → Source B → Reveal second lead**. The field on the torso changes while the primary ECG remains identical. A perpendicular pair exposes the difference. All geometry and controls are available offline. [Watch the two experiments](docs/physiology-simulation.mp4) · [Model and anatomy credit](docs/PHYSIOLOGY.md)

Open **Inside heart** to cut through the beating atlas in a four-chamber or short-axis plane. Slide through depth and compare a frozen cross-section with the synthetic ECG. Choose **Reference MRI** to play a separately acquired example of that view. **Compute on QNX** freezes the current geometry and independently intersects all 43 surfaces on the guest. Inspect the receiver's per-surface timings and export the receipt, or choose **Export image** to save the current section figure. [Presentation image](evidence/inside-heart-plate.png) · [Native section receipts](evidence/qnx-heart-sections.json) · [See the linked 2D and 3D views](docs/inside-heart.mp4) · [Reference recordings and licenses](web/CINE-CREDITS.txt)

Open **Slice stack** on the Dashboard to spread nine short-axis sections apart, orbit around them and scan through the ventricles. Switch between the rest and contraction poses at the same plane offset. The profile shows summed contour lengths recorded on QNX. Use **Review worksheet** to pin slices with notes and export a self-contained illustrated report. A connected QNX target can recheck a selected slice against its archived fingerprint and all 43 surface results. [Watch the scan](docs/slice-stack.mp4) · [Review guide and reproduction](docs/SLICE-STACK.md) · [Example worksheet](docs/slice-review-example.html)

Choose **Measure** in Slice stack to place the same line across the rest and contraction images. It shows the calibrated endpoint distance and the portions lying inside the selected surface. The connected QNX guest independently checks those portions from 3D triangles. Pin the line with a note to export both views in a printable review. [Watch the calipers](docs/caliper-workflow.mp4) · [Review an annotated example](docs/caliper-review-example.html) · [QNX audit](evidence/qnx-caliper-checks.json)

Open **Cardiac pump** to change systemic resistance and follow one beat through the cutaway, pressure traces and ventricular pressure–volume loop. Raising resistance from 100% to 145% in the bundled QNX recordings reduced modeled stroke volume from 68.71 to 54.68 mL. With a connected guest, choose a custom resistance and repeat the native solve to compare the waveforms and IPC receipts. [Pump study guide](docs/PUMP.md) · [Watch the study](docs/pump-workflow.mp4) · [Example report](docs/pump-study-example.html)

Open **Policy Lab** and try a 352 ms then a 353 ms timeout on the short silence. The decision changes on a recorded QNX timer schedule. A target build replayed every integer setting from 80 to 1,600 ms and matched the host's 6,814 transitions. [Reproduce the sweep](docs/POLICY.md) · [Target transcript verification](evidence/qnx-policy-target-proof.json)

## The opening ten seconds

1. Let three seconds of original samples accumulate, then press **Replay last 3 s**. Both traces continue. Only the freshness monitor clears the current BPM.
2. Look at the delivery interval and **Age since first delivery** graphs. A repeated packet has a recent arrival time and an older original delivery time. Select **Freeze traces**, then click two samples on either frozen waveform to measure their time separation. The receiver continues running.
3. Press **Disconnect**. New arrivals stop and the monitor reports **SIGNAL LOST** after its silence timeout. Press **Live** and the next advancing acquisition restores the readout.

**Run full preset** starts a clean 17-second trial with 5 s live, 6 s replaying the preceding 3 s twice, 2 s disconnected and 4 s live. In **Test author**, change a duration in English or JSON, inspect the validated preview and run again. The optional host-side OpenAI author has fixture coverage for valid plans, invalid output, refusals and timeouts. A live API check requires a configured key. [Author guide](docs/AUTHOR.md) · [Preset JSON](scenarios/replay-loss-recovery.json)

After a trial, select **Saved runs → Save current run**. Reopen a record to see its receiver, timing, checks and transitions, export its JSON, or rerun its saved plan on the active backend. Manual captures can be inspected and exported. The library displays the latest 100 saves and retains older evidence locally.

## Inspect a recorded replay

Open **Flight recorder → First replay**. The passing target capture contains all 375 deliveries. Select acquisition **51** to compare its ten signed samples and digest with the original delivery **2,989.584 ms** earlier. Step through the two-second disconnect to see where delivery stops and when the timer reports **SIGNAL LOST**. Switch to the failing capture to inspect the rejected cadence check, or import your own evidence JSON. Playback uses a snapshot and the live monitor keeps acquiring. [Open Flight recorder](http://127.0.0.1:8765/recorder) · [Watch the 20-second replay inspection](docs/flight-recorder.mp4) · [Recorder controls](docs/RECORDER.md) · [Full QNX capture](evidence/qnx-flight-recorder.json)

![Flight recorder at the first replay of acquisition 51](evidence/flight-recorder.png)

## Compare two target runs

Choose **Flight recorder → Compare runs** to inspect the delivery intervals from two recordings. In the initial live stage both receivers observed 124 intervals. The passing run averaged **39.874 ms**. The failing run averaged **49.707 ms**, above the **46 ms** upper limit. In the failing run, deliveries **109 → 110** were **137.208 ms** apart, within the separate **200 ms** single-interval limit. Open the packet pair to see the receiver times, or export the stage evidence as JSON. [Comparison guide](docs/COMPARE.md)

To verify the downloaded comparison against both source ledgers with Python, run the following command. It checks all 248 intervals, both longest packet pairs, percentiles, stage means and the signed difference.

```powershell
py verify.py --comparison evidence/qnx-stage-1-comparison.json evidence/qnx-flight-recorder.json evidence/qnx-instrumented-cadence-fail.json
```

A fresh execution of the preset on the QNX guest delivered all 375 packets and passed the same checks. Its first-stage mean was **39.862 ms**. Import the receipt as a reference to reproduce that comparison. The Windows ZIP includes a copy in its `examples` folder. [Repeat QNX capture](evidence/qnx-cadence-repeat.json)

## What ran on QNX

The runner acquires ten synthetic samples every 40 ms and retains the original sequence numbers and payloads in a replay snapshot. A guest bridge sends the packets to a separate C monitor over QNX message passing. The monitor sees packets and native timer pulses. It tracks the last arrival, the highest sequence accepted and when acquisition last advanced. A flat waveform with advancing sequences passes. Ordered delivery and preserved acquisition identity are assumptions of this experiment. An upstream source that puts new numbers on old samples falls outside its scope. [Runner](bench.py) · [Shared receiver policy](native/monitor.c) · [Native IPC and timer](native/qnx.c)

In the saved QNX run, acquisition **51** arrived after the monitor had accepted **125**. Its sample digest matched the original. Replay delivered 150 packets at a mean interval of **39.87 ms** over 149 intervals. In a historical five-run series recorded before the waveform instrumentation was added, all 13 checks passed each time. [Packet ledger](evidence/qnx-preset.json) · [Five QNX trials](evidence/qnx-series.json) · [Host run](evidence/host-preset.json)

| Receiver interval | QNX series, 5 observations per interval |
| --- | --- |
| First replay arrival to STALE DATA | All five recorded intervals fell below the guest-reported 1 ms clock resolution |
| Last arrival to SIGNAL LOST | Median 506.2 ms, range 505.5–508.8 ms, at a 500 ms timeout |
| First fresh recovery arrival to LIVE | All five recorded intervals fell below the guest-reported 1 ms clock resolution |

In a later idle-client probe, **58 QNX timer pulses** woke the receiver while its packet count held at three. In this one trial, loss was recorded **539.1 ms** after the last arrival and **259.8 ms** before the client queried the monitor. The timer was set to 10 ms and its longest observed gap was 52.9 ms. All intervals use the guest's monotonic clock. These are observations on a virtual machine. The SHA-256 fields identify the matching guest and local executables used for that probe, before the waveform instruments were added. [Pulse counters and timestamps](evidence/receiver-pulses.json) · [Probe source](native/check_transport.py)

## Synthetic waveform measurements

The native receiver measures the interval between rising 500-unit threshold crossings in the **fresh synthetic fixture**, with an 80-sample refractory period. Each sample represents 4 ms of source time. The trend recorder labels its R–R axis in milliseconds and scales it to the visible landmarks, making sample-grid quantization visible. Peak-to-peak amplitude is the range of the latest completed block of 250 accepted samples, in source units. Replay, loss, reset and sequence gaps clear these measurements. The displayed 72 BPM remains the generator's simulated setting. [Measurement code](native/landmarks.c) · [Known-interval fixtures](native/test_landmarks.c)

We ran the full QNX preset twice with these instruments enabled. Both runs produced the expected state sequence and all 375 deliveries. **The first run failed** the delivery cadence check in its initial live stage, with a mean of 49.71 ms outside the 34–46 ms acceptance band. **The repeat passed** the same checks; its three active stages averaged 39.86–39.87 ms. The repeat recorded nine synthetic intervals of 832 or 836 ms across the two live stages. At the end of recovery the last complete block spanned 1067 source units. Each timing check uses receiver timestamps from its own run. [Failed cadence check](evidence/qnx-instrumented-cadence-fail.json) · [Passing instrumented run](evidence/qnx-instrumented.json)

## Verify and extend

```powershell
py verify.py
```

With Node.js available, the verifier also exercises the browser's cadence calculations against QNX receipts. It rebuilds the host adapter, checks fake-clock boundaries and runs a saved plan through the application. It then suppresses stale detection in a temporary build and checks that the replay verdict fails. To repeat the idle-client probe on the configured guest, run `py native/check_transport.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config`. [Verification code](verify.py)

To add a scenario, save a validated JSON plan in `scenarios/` and run it from the repository root with `py app.py --run scenarios/your-plan.json --evidence build/your-result.json`. Add explicit expected states to the regression fixtures when contributing a new test case. For a receiver change, run the host verifier and repeat the target trial. The project source is MIT-licensed. The bundled Three.js and OrbitControls sources retain their upstream notice. [Regression fixtures](tests/test_bench.py) · [Project license](LICENSE) · [Three.js license](web/THREE-LICENSE.txt) · [Reference anatomy credits](web/HEART-CREDITS.txt) · [MRI media licenses](web/CINE-CREDITS.txt)
