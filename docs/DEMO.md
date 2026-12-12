# Telemetry console demo

[Watch the 80-second English walkthrough](ecg-replay-demo.mp4) · [Inspect the opening replay frame](../evidence/replay-on-qnx.png) · [Download the filmed run](../evidence/filmed-run.json)

The browser runs on the host. A native process on the QNX 8.0.0 guest supplies the acquisition states, monotonic timestamps and diagnostic counters. The console displays synthetic ECG and a simulated source value of 72 BPM.

For the Developer Tooling & Host Tools demo, open **Regression inspector** on the Dashboard. Introduce one stale host sample, jump to its beat, and use the CLI to reproduce the saved failure. [Watch the investigation](host-tool-demo.mp4) · [Replay the exported fault](HOST-DIFF.md)

For the combined 3D scene, choose **Heart–brain simulation**. Replay ejection at beat 8, compare the two cerebral pressure peaks, then show the three QNX workers in the execution record. [Combined simulation guide](CIRCULATION.md) · [Watch the recorded screen](circulation.mp4)

For a heart-to-brain demonstration, choose **Heart to brain**, keep the **145%** afterload, and select beat **8**. Switch between **0.08** and **0.32** to show the change in bed pulse pressure at the same cardiac input. Use **Run pair on QNX** and point to both guest workers. [Presenter guide](CEREBRAL.md) · [Filmed cerebral study](heart-brain.mp4)

For a one-minute Bench rounds demo, open **Bench rounds** on the Dashboard and follow the pump, Doppler and pressure replay stations. The case sheet includes the raw session for offline checking. [Presenter steps](ROUNDS.md) · [Recorded case](bench-rounds-case.html)

For the afterload experiment, choose **Higher · 145%**, then **Run on QNX**. Choose **Enlarge heart** and **Inject tracer** to show washout at the onset of the resistance change. Return to both panels and compare the last challenge beat with the first recovery beat. [Simulation walkthrough](AFTERLOAD.md) · [Filmed QNX run](afterload-challenge.mp4)

## Presenter script

Start in Live with at least three seconds of original history. The video has English narration and open captions.

| Time | On screen | Narration |
| --- | --- | --- |
| 00:00–00:05 | Show both panels at 72 simulated BPM. Click **Replay last 3 s**. | Both displays receive the same synthetic ECG. Replay the last three seconds. |
| 00:05–00:12 | Open **Simulation** from the bench camera, compare the states and return to **Dashboard**. | Simulation follows the same run. The basic display reads seventy-two. QNX flags the replay. |
| 00:12–00:19 | Click **Freeze traces**, then click two samples on the right-hand trace. | Freeze the trace and place two time calipers. They measure a span on the recorded waveform while the receiver keeps running. |
| 00:19–00:26 | Resume the traces and inspect **Trend recorder**. | Delivery is nominally every forty milliseconds. The age plot shows how long ago these samples first arrived. |
| 00:26–00:33 | Show **Receiver diagnostics** in the side rail, including the monitor PID, packet messages and timer pulses. | The receiver panel identifies the QNX process and counts incoming packet messages and timer pulses. |
| 00:33–00:41 | Press **D** and watch the pulse count advance through the interruption. Show **SIGNAL LOST**. | Disconnect. Packet arrivals stop. Timer pulses keep coming, and the monitor reports signal lost after the half-second threshold. |
| 00:41–00:48 | Click **Live**. In **Test author**, replace “four” with “two” in the final stage and click **Generate plan**. | Live data restores the reading. A teammate can now shorten the recovery stage to two seconds and generate the plan offline. |
| 00:48–00:53 | Review all four stages. Click **Run plan**. | The preview gives every stage a duration. Run the test. |
| 00:53–01:02 | Follow the live trace, the native synthetic R–R tracker and passage into replay. | QNX measures amplitude and R to R timing from fresh samples. The opening interval was eight hundred thirty-two milliseconds. |
| 01:02–01:11 | Open **Event review**, expand the packet payload and inspect the expected and observed transitions. | Look at the packet record. One acquisition has two delivery times. The timeline compares the observed states with the four independent expectations. |
| 01:11–01:20 | Show **PASS**, click **Export JSON**, then **Save to library → Save current run**. Reopen the saved record. | Export the verdict and its evidence. Save this run in the local library, where another engineer can reopen the result and repeat the scenario. |

## Recorded observations

The opening still shows acquisition **#142** arriving again at **+9.487 s** after its first delivery at **+6.498 s**. The receiver had already accepted **#145**. The two calipers measured a **1,238.2 ms** interval on that run's frozen trace.

The opening native waveform readout was **832 ms** between synthetic landmarks and **1,083 source units** peak to peak. During the manual disconnection, the packet count held at **877** while timer pulses advanced from **3,567** to **3,618**.

The teammate's edit shortened the final LIVE stage from four seconds to two. This fresh run delivered **325 packets** to QNX monitor PID **2654238**. It observed **LIVE → STALE DATA → SIGNAL LOST → LIVE** and passed. Replay and recovery were each observed within the guest's **1 ms** nominal clock resolution. Loss was observed **502.78 ms** after the last arrival with a **500 ms** configured timeout. Each interval has one observation.

An earlier recording attempt completed the same four state transitions but failed the delivery-cadence check. Its final 49 intervals averaged **48.85 ms** against a **46 ms** upper bound, with a maximum of **130.15 ms**. The filmed run used the same policy and its final 49 intervals averaged **39.87 ms**. [Earlier failed run](../evidence/console-cadence-fail.json)

The exported JSON and locally saved record share run ID `28962f2d587b42b683c2c6895041a925`. The [26-second 3D bench clip](bench-3d.mp4) shows the physical source controls and cable motion in a separate QNX run.

For the packet-inspection follow-up, open **Flight recorder**, choose **First replay**, then select **Go to original**. The passing receipt shows the same ten samples under acquisition 51 at two receiver times. The **SIGNAL LOST** marker shows where the native timer fired during silence. [Watch the 20-second inspection](flight-recorder.mp4) · [Open the receipt guide](RECORDER.md)

## Virtual Doppler at the end of the demo

Open **Virtual Doppler**, select **Aligned**, press **Peak flow** and play **Listen to I/Q**. Switch to **Oblique** with the same cursor position. The measured volume falls from 68.72 to 34.36 mL. Select **Low PRF → First folded frame** to see forward flow wrap below zero. Run a custom acquisition on the QNX guest and point to the new worker PID. [Virtual Doppler guide](DOPPLER.md)

For an audience-led finish, open **Virtual Doppler → Blind comparison** and hand the controls to a reviewer. Ask them to read both velocity axes and choose which setting changed. After the reveal, use **Reacquire pair** and show the new guest PIDs beside the number of matched complex samples. [Watch the paired acquisition](doppler-blind-workflow.mp4)

To explain the reversal in the sampled Doppler shift, open **Pulse microscope → Peak shift**. Advance from sample 0 to 4. The slow channel records the two endpoints. Four faster steps capture almost two forward turns during the same half millisecond. Select **First fold** and then **Rest** to compare one missed turn and none. **Acquire on QNX** repeats both acquisitions and **Save pulse evidence** keeps the marked interval. [Pulse microscope film](doppler-pulse-workflow.mp4)
