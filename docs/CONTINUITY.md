# Follow a QNX publisher handoff

[Replay incident](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&demo=1) · [IPC timeline](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&panel=ipc) · [Step C](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&panel=source) · [Timing failure](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&recording=B&panel=timing&camera=chest)

At 5.361273782 s in recording A, two displays would show opposite valve states. The pulse observer has received frame 268. The polling observer still has frame 252. Both had the **same publisher, payloads and clock** until a controlled exit. The host can show exactly when each path caught up.

[![QNX monitor incident report showing open and closed aortic valve views, held samples, frame numbers, timing and source transcript references](../evidence/qnx-handoff.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&compare=1)

## Walk through one incident

1. In **QNX monitor**, open **IPC**. Select the disconnect pulse, confirmation and activation reply in sequence. **Step C** follows recorded observations in the supervisor and publishers. Toggle the raw record to match each timestamp to a transcript line. Stepping moves between observations, with no inferred instructions between them.
2. Select **Compare gap**. Rotate or zoom to inspect both displays together. Loop the handoff at quarter speed. Move the cursor across the empty region in the polling lane. A missing sample stays blank in the signal trace. The model keeps the last delivered frame and labels the hold.
3. Open **QNX evidence → Impact**. Pick the [largest right lung difference](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&compare=1&camera=lungs&ns=6001180957). At 6.001180957 s the latest readings are 340.16 and 46.60 mL above model equilibrium. Their sample times differ by 960 ms. Use the lung layer controls to isolate the airways and pulmonary vessels.
4. Switch to [recording B](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&recording=B&panel=timing&camera=chest). The pulse path received every frame. **Timing** locates frame 279, which arrived 45.079465 ms after its scheduled time. The pre-send timestamp accounts for 45.068409 ms of that interval. The remaining 11.056 µs includes the path to the receiver's timestamp. The observations alone cannot explain what delayed the sender.
5. In **CI check**, change the loss and delay limits. Select a failed run to reopen the relevant frame. Export a PNG at the current camera pose, or save the transcripts, source, hashes and test results for another developer.

### Compare the images

Select **X-ray** at the largest lung gap, or use **Compare pixels** at the end of the guided replay. [Open the signed difference](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&camera=film&compare=1&subtract=1) and select **First match**. Both paths now show frame 301. The [visual regression check](PROJECTION.md) exports these two states and verifies three identical sets of native depth planes, recorded separately from IPC timing.

## Where QNX ends and the host begins

The [C probe](../native/continuity.c) runs on a QNX 8.0.0 x86 guest. The web app needs no guest connection. It reconstructs the two displays from the guest's recorded user-space timestamps.

- **Publisher M** sends one of 420 numbered rows every 20 ms against an absolute monotonic schedule. The [receiver](../native/continuity.c#L177) checks the PID, sequence and all four values before replying. The primary writes a marker to a pipe just before [exiting with status 42](../native/continuity.c#L104). The supervisor reads that audit pipe after the run.
- **QNX** delivers `_PULSE_CODE_COIDDEATH` to the supervisor's [channel](../native/continuity.c#L155). A separate one-second monotonic timer delivers polling ticks to that same channel. See QNX's [ChannelCreate documentation](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/channelcreate.html).
- **The application** keeps the same connection attached for both observers. A pulse alone cannot establish that the original server is dead. The supervisor [checks the returned connection ID and `_NTO_COF_DEAD`](../native/continuity.c#L188) using [ConnectServerInfo](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/connectserverinfo.html). Each observer independently activates its own already running standby, E for disconnect and P for poll, through a synchronous message and reply. Each [standby](../native/continuity.c#L84) starts at the next future slot. It never fills skipped slots with late copies.
- **The host** verifies the input hashes, C source, transcript digests, packet contents, process identities, event order and clock relationships in [continuity-data.js](../web/continuity-data.js). Both CLI and web use the [same report functions](../web/continuity-report.js). The IPC view and default trace export show application observations. The separate kernel recordings below include instrumented thread transitions.

### Read the clocks separately

Recording A, exit after frame 252, uses a marker at 5.041144187 s relative to the run epoch. A marker is a user-space observation before exit. It does not time kernel channel destruction.

| Observation | Disconnect path | One-second poll |
| --- | ---: | ---: |
| First notification after the marker | 37.103 µs | 959.955719 ms |
| Connection check completed after marker | 37.657 µs | 959.960313 ms |
| Activation reply observed after marker | 52.709 µs | 960.033379 ms |
| First backup frame after marker | 20.161583 ms | 980.108763 ms |
| Last primary receipt to first backup receipt | 20.172944 ms | 980.120124 ms |
| First backup frame | 253 | 301 |
| Missing frames | 0 | 48 |

Interarrival measures two successive receipt timestamps. The CI delay instead starts at `epoch + sequence × 20 ms` and ends at the receiver's timestamp just after `MsgReceive`. The data reply timestamp precedes `MsgReply`. It cannot establish when the sender resumed. The timer, supervisors and messages all run inside the guest. Browser drawing, SSH transfer and host wall time are excluded.

| Captured guest | Exit after | Pulse missed | Poll missed | Pulse delays over 20 ms | Largest pulse delay |
| --- | ---: | ---: | ---: | ---: | ---: |
| [A, 1 vCPU](../evidence/qnx-continuity.json) | 252 | 0 | 48 | 0 | 4.824794 ms |
| A | 295 | 0 | 5 | 0 | 16.368625 ms |
| [B, 2 vCPUs](../evidence/qnx-continuity-repeat.json) | 252 | 0 | 48 | 6 | 45.079465 ms |
| B | 295 | 0 | 5 | 5 | 49.333794 ms |

The two exits bracket different phases of the poll timer. Both guests used the same ELF. The CPU counts describe the VM configurations and are recorded separately from probe output. These examples do not establish why a run differed, a worst-case bound or a scheduling guarantee.

## Inspect the kernel recordings

[Inspect frame 300](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&panel=kernel&camera=lungs) · [Trace the wake-up](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&panel=kernel&trace=wake) · [Try the timer change](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=continuity&panel=kernel&test=timer&camera=lungs)

Selecting **Kernel** on A or B switches to **K**, a separate instrumented run on one vCPU. A and B contain application timestamps only. Do not use a thread event from K to explain a delay on B.

- **Wake** follows the selected pulse from its kernel event through READY, RUNNING and receive. **Arm** follows the application's activation request. **Frame** follows a data message. Choose a point to see its PID and traceprinter line. **Raw** exposes the filtered rows.
- In K, choose **Queued 1**. The pulse publisher sent frame 300 while the supervisor was arming the polling standby. The sender spent 3.629 µs in SEND, then 0.806 µs waiting for a reply. **Compare #299** shows a direct transition to REPLY. The [QNX MsgSend reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html) explains the two blocking states.
- **Timer test** compares K with T. One change to the first expiry adds half of the 20 ms period. The interval remains one second. Select **Check repeat** for the same two builds measured again. Use **After poll** and **Before poll** to switch exit phase. The numbers below describe the 539 actual data messages per run. Shared frames count once.

| Capture | First tick | SEND waits after poll | SEND waits before poll |
| --- | ---: | --- | --- |
| [K](../evidence/qnx-continuity-traced.json) · [events](../evidence/qnx-kernel.json) | 1.000 s | Pulse #300, 3.629 µs | Pulse #300, 2.375 µs |
| [T](../evidence/qnx-continuity-offset.json) · [events](../evidence/qnx-kernel-offset.json) | 1.010 s | Poll #315, 11.219 µs | None |
| [K2](../evidence/qnx-continuity-traced-repeat.json) · [events](../evidence/qnx-kernel-traced-repeat.json) | 1.000 s | Pulse #300, 1.665 µs | Pulse #300, 2.075 µs |
| [T2](../evidence/qnx-continuity-offset-repeat.json) · [events](../evidence/qnx-kernel-offset-repeat.json) | 1.010 s | None | None |

The first comparison has equal totals but different affected messages. The independent T2 result shows why a single run cannot prove that an input change removes contention. Polling still misses 48 or 5 frames. SEND blocking by itself does not establish a delay violation.

```sh
node tools/check_continuity.mjs --recording K
node tools/check_continuity.mjs --recording K --reject-queued --kernel-csv messages.csv --kernel-trace kernel.trace.json
node tools/check_continuity.mjs --recording T --reject-queued --junit timer.xml --kit timer.zip
node tools/check_continuity.mjs --recording K2 --reject-queued
node tools/check_continuity.mjs --recording T2 --reject-queued
```

Expect exits **0, 1, 1, 1, 0**. The optional `--reject-queued` check covers all data publishers, independent of the display path selected for loss and delay. With the offline template below, add `--html blocked.html` to the T command. It opens on the poll publisher's frame 315 while CI still grades pulse-path receipts. The report preserves the policy and limits.

### From QNX events to a displayed sample

The [collector](../tools/capture_kernel.py) runs [tracelogger](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/t/tracelogger.html) for 11 seconds on an isolated guest. The host uses [traceprinter](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/t/traceprinter.html) and keeps only numeric thread and communication records for the four probe processes plus clock and buffer metadata. The published excerpts contain original line numbers and digests. The raw, system-wide KEV file is excluded.

The [host verifier](../web/continuity-kernel.js) reconstructs cycle counts across 32-bit rollovers, verifies the buffer sequence and joins sends and receives by destination PID and receive ID. It checks the sending thread's blocking state, the reply recipient and the application receipt sequence. A queue wait is the interval from THSEND to THREPLY for that sender. Durations use the cycle rate recorded in the trace. Application and kernel clocks have separate origins. The viewer looks up the corresponding message instead of subtracting timestamps across clocks. The kernel trace export contains only the four selected processes. Filtering and tracing can change observed timings.

To collect a pair, use a dedicated one-CPU test VM with the instrumented kernel and permission to run tracelogger. Tracing is system-wide. Keep unrelated workloads off that guest. Run from the checkout with QNX SDP 8, Node.js and Python available. Use fresh output directories.

```sh
python tools/capture_kernel.py --qnx-ssh ISOLATED_VM --out-dir control
python tools/capture_kernel.py --qnx-ssh ISOLATED_VM --offset-poll --out-dir shifted
node tools/check_continuity.mjs --input control/capture.json --kernel control/kernel.json --reject-queued
```

Select both JSON files together in **QNX evidence → Files** to replay a new local trace. A mismatched pair, unknown build, incomplete observation or unsupported trace layout stops verification. Fresh timings, CPU states and the SEND count may differ.

## Repeat the check offline

From the checkout, use Node.js 22 or later. Generating the self-contained HTML template also needs Python. The portable Windows distribution includes the template. Choose fresh output names.

```sh
node tools/check_continuity.mjs --recording A
node tools/check_continuity.mjs --recording A --policy poll
node tools/check_continuity.mjs --recording B --max-delay-ms off
python tools/build_organ_offline.py
node tools/check_continuity.mjs --recording B --html delay.html --junit delay.xml --json delay.json --trace delay.trace.json --csv frames.csv --kit incident.zip
```

The expected exit codes for these four Node commands are **0, 1, 0, 1**. The final failure writes the reports before exiting. Open `delay.html` offline to inspect frame 279. The [browser regression check](../tools/check_trace_browser.py) verifies that the HTML opens at the expected observation and reproduces the CLI's JUnit result. The [example workflow](../.github/workflows/replay-examples.yml) checks passing controls and intentional failures.

| Option | Scope |
| --- | --- |
| `--policy pulse` or `--policy poll` | Select the policy to grade across **both** exits. Both paths stay in the evidence. |
| `--max-missed 0` | Allow 0 to 419 missed frames per run. |
| `--max-delay-ms 20` | Fail if any delivered frame exceeds the limit. Choose 0 to 1000 whole milliseconds or `off`. Equality passes. |
| `--case early` or `--case late` | Select the view for HTML, trace and CSV. The JUnit verdict still covers both runs. |
| `--template FILE` | Use a trusted, fresh offline HTML template from this build. |
| `--header continuity_rows.h` | Recreate the exact table consumed by the C probe. |

Exit 0 means both runs passed the requested policy. Exit 1 means a verified recording exceeded a limit. Exit 2 means the input, arguments or output destination could not be used. Existing files are never replaced. The JSON and kit include display impact for both exits. The trace uses Chrome trace-event format and opens in Perfetto.

## Collect another run on your own guest

Use a configured QNX SDP 8 environment with `qcc` for `gcc_ntox86_64` and a reachable QNX 8.0.0 x86 test VM. Choose an SSH alias for your guest. The [collector](../tools/capture_continuity.py) builds one probe and runs the early and late cases on the same boot.

```sh
python tools/capture_continuity.py --qnx-ssh YOUR_ALIAS --out capture.json
node tools/check_continuity.mjs --input capture.json --html local.html
```

For a dedicated SSH configuration, add `--ssh-config PATH` to the first command. The second command uses the template built above. You can also load the JSON through **QNX evidence → Files**. Imported captures are checked locally and marked **Unattested** unless identical to a pinned recording. Hashes establish consistency with the recorded inputs, not the identity of a remote machine. Keep trusted code and imported data separate.

## What the models represent

The [circulation recording](../evidence/qnx-circulation-live.json) supplies the eighth simulated heart beat and cerebral pressure cycle at every fifth 4 ms sample. The [ventilation recording](../evidence/qnx-ventilation.json) supplies the obstructed preset at 20 ms intervals. The probe repeats the 840 ms circulation and 5 s breathing cycles, sending aortic and cerebral bed pressures plus left and right volume changes as integer hundredths. Valve flow and illustrative motion are linked to the received sample index. They are not additional readings from the IPC payload.

Impact reconstructs a display that holds the last received value on each path. It splits the interval from the primary marker to the later first backup receipt at every observed arrival. The measured time spent showing different frames and the largest gap between model timestamps are separate quantities. No polling measurement is interpolated during the gap.

Thorax, vessel, lung and neural surfaces come from separately registered reference models. See the [geometry preparation](../tools/prepare_thorax.py) and [thorax and brain](../web/BRAIN-CREDITS.txt), [heart](../web/HEART-CREDITS.txt) and [lung](../web/LUNG-CREDITS.txt) credits. The opening valve and breathing mechanics are illustrative. All signals in this experiment are synthetic. This is an engineering replay for software tests and has no clinical use.
