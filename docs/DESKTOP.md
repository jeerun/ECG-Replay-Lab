# ECG Replay Lab for Windows

Extract the entire `ECG-Replay-Lab-Windows-x64.zip` archive, open the **ECG Replay Lab** folder and double-click **ECG Replay Lab.exe**. Keep the adjacent DLLs and `backend` folder together. The app runs under your Windows account and listens on a loopback port selected at startup. Closing the window ends that session and its monitor connection.

From the Dashboard choose **3D replay → Take a tour**. **Replay fault** pauses at a wrong wrist ID. Use **Replay IPC** to inspect the QNX messages. **Test a fix** compares four display rules. **Reproduce** exports C, QNX logs and JUnit XML for the [wrist regression](SIGNAL-LINKS.md#test-a-wrist-fix). Use **All tools → Dashboard** to return to the console. This workspace always uses the [recorded test runs](SIGNAL-LINKS.md), even when a live target is configured for the console.

Use x64 Windows with .NET Framework 4.8 or later and the Microsoft Edge WebView2 Runtime. The packaged app was tested on Windows x64 build 26300 with runtime 158.0.4370.61. Python and the host monitor are bundled. The desktop executable is unsigned. On a managed device, use your organization's software approval process if application control blocks launch.

Open **Simulation studio** on the Dashboard for a guided replay with heart and brain anatomy, model waveforms, EEG review and native process timings. The packaged archive supports offline replay. [Studio controls](STUDIO.md)

For a paired pressure replay, open **Simulation studio → Compare → Open point** and select `examples/studio-pair-point.json` from the Windows folder. The app validates the receipts and restores the recorded comparison at 476 ms. [Paired replay guide](STUDIO.md#compare-cerebral-pressure)

For a conditional stop, select **Compare → Breakpoints → Open report** and open `examples/studio-breakpoints.json`. After closing the settings, **Continue** advances from beat 8 at 480 ms to beat 9 at 212 ms. [Breakpoint controls](STUDIO.md#conditional-replay-breakpoints)

To inspect the native calculation, choose **QNX cross-check → Open proof** in the breakpoint settings and select `examples/studio-native-breakpoint-proof.json`. This restores the Studio point and the scanner's original transaction. **Run on QNX** obtains a new receipt on a connected target with the updated guest kit installed. [Native cross-check and portable CLI](STUDIO.md#verify-the-breakpoint-on-qnx)

Open **Trigger scope** in Studio to align the events from the selected study. **Rule & receipt** opens its breakpoint and QNX comparison. After **Open proof**, close the dialog and use **Export CSV** to save every aligned sweep from that case. [Trigger scope and sample times](STUDIO.md#trigger-scope)

Select **Load map** in Studio for a sample-aligned comparison of two recorded resistance challenges. The Windows example `examples/load-map-proof.json` opens under **QNX cross-check → Open proof**. It restores both original guest replies and checks the entire CSV offline. **Open 75% source** and **Open 145% source** reopen the corresponding native sample in Studio. [Two-load guide](STUDIO.md#compare-two-afterload-protocols)

## Run the portable regression CLI

Open PowerShell in the extracted **ECG Replay Lab** folder. The bundled backend can check a saved study offline. It uses the included Python runtime, native source fingerprints and recorded QNX and host transcripts. This command runs independently of the desktop window.

```powershell
.\backend\ecg-backend.exe --diff .\examples\qnx-circulation-live.json
.\backend\ecg-backend.exe --diff .\examples\qnx-circulation-live.json --report .\examples\circulation-stale-report.json
```

The first command checks all 5,486 inlet rows and returns exit code **0**. The second reproduces the 4 ms stale sample at beat 8 and returns **1**. An invalid input or an edited saved result returns **2**. PowerShell exposes that status as `$LASTEXITCODE`. To check an integration's own samples, pass `--candidate <file.json>`. Add `--out <result.json>` to save the recomputed report or `--svg trace.svg` to export the full beat and a sample-level inset for a bug ticket. [Candidate format and CI examples](HOST-DIFF.md)

Open **QNX IPC timing** on the Dashboard to compare the three guest requests. The Windows bundle includes their Perfetto trace under `examples`. Run `.\backend\ecg-backend.exe --check-trace .\examples\qnx-circulation-live.json .\examples\qnx-timing.trace.json` to verify it offline. [Timing guide](QNX-IPC-TIMING.md)

**Compare runs** opens a pair of measured QNX captures and lets you set an allowed increase per call. The same budget can run from the bundled CLI with `--compare-timing`. [Reproduce the passing and failing examples](TIMING-COMPARE.md)

**Timing profile** plots twelve repeated acquisitions and can reopen a selected native call. The Windows bundle includes the twelve-run profile, a CI report and the packed guest output in `examples`. [Open or reproduce the timing profile](TIMING-PROFILE.md)

## Run the combined heart and brain simulation

Choose **Heart–brain simulation** in the Dashboard side panel. The recorded study is available offline. **Open study** restores the filmed case from `examples/qnx-circulation-live.json`. With a connected guest, **Run on QNX** collects the cardiac trace and both cerebral responses. [Coupled simulation walkthrough](CIRCULATION.md)

## Follow the pressure pulse into the brain

Open **Heart to brain** on the Dashboard. Select a beat and change compliance to compare its pressure and flow responses. **Open study** can restore the filmed position from `examples/qnx-cerebral-filmed.json`. **Run pair on QNX** acquires the two cases on a connected guest. Open **Valve timing** for the upstream aortic opening comparison. [Heart-to-brain guide](CEREBRAL.md)

## Watch a resistance change across 13 beats

Open **Afterload challenge** on the Dashboard. Both recorded experiments work offline. A connected QNX guest with the afterload worker installed enables **Run on QNX**. [Simulation and target setup](AFTERLOAD.md)

## Review a three-station case

Choose **Bench rounds** on the Dashboard. The packaged recording opens offline. **Run on QNX** collects a fresh pump solve, Doppler acquisition and pressure receiver challenge on the connected guest. **Save session** and **Export case sheet** preserve the result for another reviewer. [Bench rounds guide](ROUNDS.md)

## Listen to and measure a Doppler acquisition

Open **Virtual Doppler** from the Dashboard. Each recorded acquisition contains complex samples from the target. Select **Oblique**, then **Low PRF**, to compare the beam angle and sampling limit. **Listen to I/Q** plays one beat on demand. Use the VTI calipers and **Export study** to save a printable report with its native capture. A connected QNX guest enables **Acquire on QNX** at custom settings. [Doppler guide](DOPPLER.md)

Choose **Blind comparison** in the Virtual Doppler navigation to review four paired recordings offline. A connected guest enables **Reacquire pair** after the settings are disclosed. **Save pair JSON** exports both references and two new native receipts for a separate audit.

Open **Pulse microscope** to inspect a single interval in a matched pair of QNX recordings. **Open pair JSON** accepts aligned 8 and 2 kHz pairs exported from these two Doppler screens. **Save pulse evidence** includes the selected interval so a colleague can reopen the same observation. The ZIP includes the pulse marked in the film at `examples/qnx-doppler-pulse-live.json`. [Pulse evidence example](../evidence/qnx-doppler-pulse-live.json)

## Compare two QNX pressure captures

Open **Pressure replay** from the Dashboard. Under **Compare captures**, choose **Open saved JSON** and select `examples/qnx-freshness-filmed.json` from the extracted folder. The app verifies the saved exchanges locally and opens the selected run. Expand **Inspect silent interval** to see when the QNX timer reported loss. **Open recording** returns to the bundled reference. [Pressure replay guide](FRESHNESS.md)

## Slice review on this device

Choose **Slice stack** from the Dashboard, select a plane and open **Review worksheet**. **Pin slice** saves its pose and the note to the local application data directory. Reopen the app to continue the same worksheet, even if the loopback port changes. **Export printable review** saves an HTML file with the actual contours, millimetre scale, notes and the archived QNX measurements. Open the file in a browser to read or print it offline. [Example review](slice-review-example.html) · [Study guide](SLICE-STACK.md)

## Use the dashboard and simulation

- The **Telemetry console** dashboard opens at `/`. Wait until **Replay last 3 s** becomes available, then press it. The basic display keeps its simulated 72 BPM. The freshness monitor reports **STALE DATA** and clears its current BPM.
- Click the live **Bench camera** in the dashboard's right rail or open **Simulation** in the top navigation to enter `/simulation`. Use **Displays** for a close-up, drag to orbit, or select **Bench** to restore the wide view. Select **Dashboard** to switch back. Both views use the same active receiver and run. F11 toggles full screen.
- Select **Flight recorder → First replay** to inspect the recorded source samples, original delivery and repeat from the bundled passing QNX trial. The source selector also opens the failing target trial and a snapshot of the current monitor. Use **Import JSON** to open an exported evidence file. [Flight recorder guide](RECORDER.md)
- In **Flight recorder → Compare runs**, select a stage to compare two QNX receipts. The `examples/qnx-cadence-repeat.json` file beside the app contains a third capture you can import. **Export stage evidence** opens the Windows Save dialog. [Compare QNX runs](COMPARE.md)
- The dashboard's **Cardiac activation** shortcut opens the beating heart. In **Physiology**, toggle **Activation map**, orbit the anatomical heart, open **Cutaway** or switch to **Electrode field**. Try **Source B → Reveal second lead** on an active ventricular beat. The two sources match on the selected ECG lead while the perpendicular reading differs. [Physiology guide](PHYSIOLOGY.md)
- **Inside heart** shows the atlas in section alongside its cut 3D surface. Use **Reference MRI** to view recorded four-chamber and short-axis examples offline. The model keeps its selected beat while reviewing a recording. **Export image** saves the current anatomical figure as a PNG. A connected target offers **Compute on QNX** for custom poses, while **Recorded QNX checks** includes the measured guest timings offline. [Section walkthrough](inside-heart.mp4)
- Choose **Cardiac pump** on the Dashboard to inspect the three recorded QNX beats. **Export study** saves a standalone illustrated report with both waveforms as CSV. A configured guest enables custom systemic resistance and repeat executions. [Pump study guide](PUMP.md) · [Example study](pump-study-example.html)
- In **Policy Lab**, use the short gap to compare the native receiver at two adjacent timeouts. The app includes the target capture and proof for offline inspection. [Policy guide](POLICY.md)
- Open **Saved runs** and select **Save current run** to keep a completed scenario or manual snapshot. The library stores JSON under `%LOCALAPPDATA%\ECG Replay Lab\runs` and survives closing the app. **Export JSON** saves evidence to a path you choose in the Windows Save dialog. In **Test author**, **Save JSON** saves the plan for a later **Import plan**.

## Choose the local or QNX monitor

The portable app starts in **Host simulation** with no target configured. To select a backend explicitly, close the app and relaunch it from PowerShell in the extracted folder.

```powershell
& '.\ECG Replay Lab.exe' --host
```

For a QNX run, install the native monitor at `/tmp/ecg-qnx` on the guest and configure Windows OpenSSH so the account can connect without an interactive prompt. Substitute your SSH alias and configuration file in the following command. An alias in your regular OpenSSH configuration needs only `--qnx-ssh`. [QNX build and deployment](NATIVE.md)

```powershell
& '.\ECG Replay Lab.exe' --qnx-ssh ecg-bench --ssh-config 'C:\lab\ssh_config'
```

To use QNX by default, provide an OpenSSH config containing a `Host ecg-bench` entry. The launcher checks an explicit `--ssh-config` first, then `target-ssh-config` beside the executable, then the path in `ECG_SSH_CONFIG`. A launcher in the project's `build\desktop` also checks `build\target\ssh_config`. When the selected target fails at startup, the app starts a local monitor and shows **Host simulation · QNX unavailable** in the window title. The receiver label and evidence export identify the backend that actually produced the run.

## Build from source

From the project root, use 64-bit Python, a C11 GCC or Clang toolchain, PowerShell and the .NET Framework x64 C# compiler. Set `CC` to the compiler executable if it is outside PATH. The first build downloads the pinned Microsoft WebView2 SDK from NuGet and checks its SHA-256 digest. The installed app uses its bundled assets offline.

```powershell
py -m pip install pyinstaller==6.22.3
py desktop/build_windows.py
```

Run `build\desktop\ECG Replay Lab.exe` to test the unpacked application. Distribute `build\ECG-Replay-Lab-Windows-x64.zip`, which includes the backend, runtime libraries and applicable license notices. [Bundle script](../desktop/build_windows.py) · [Native shell](../desktop/Shell.cs)
