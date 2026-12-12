# From QNX messages to a host regression test

[Open Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) or open `ECG-Organ-Replay.html` from the [replay-examples artifact](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml). The browser reads recorded runs. All signals in these experiments are synthetic. The anatomical views illustrate the selected sample for software testing.

## Can the same reply arrive too late?

[![Two QNX calls at the first reply. The inherited server has answered while the fixed server is still waiting.](../evidence/qnx-priority.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=priority&policy=inherit&zoom=first&at=53950)

1. Open [Priority lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=priority). The display client has priority 20, the heart server starts at 12 and a background thread at 16 competes for CPU 0. At the 4 ms budget the fixed channel is still waiting. Select **Inherit** at the same cursor position. The 404 ms sample is available.
2. Select **Zoom to first reply** and **Play both**. In run 1 the inherited call finishes in 53.95 µs. The fixed call takes 8.146 ms. Each lane starts at its own send. The striped intervals show elapsed time inside the background job. Select **At reply** on the fixed lane to see the same pressure arrive late.
3. Select [9 ms](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=priority&budget=9000). Exactly 16 fixed calls exceed it. Try **No load**. Without competing work, the fixed channel has the shorter median on this guest. Use the run chart, **Slowest** and the guest record to inspect individual calls.

| Background CPU target | Server policy | Effective priority after receive | Median | P95 | Over 4 ms |
|---|---|---:|---:|---:|---:|
| None | Fixed | 12 | 2.73 µs | 3.406 µs | 0 / 32 |
| None | Inherit | 20 | 13.61 µs | 381.665 µs | 0 / 32 |
| 8 ms | Fixed | 12 | 9.006 ms | 9.773 ms | 32 / 32 |
| 8 ms | Inherit | 20 | 13.07 µs | 157.03 µs | 0 / 32 |

The [native probe](../native/priority_target.c) runs 32 separate processes on a QNX 8.0.0 x86pc development guest. Each process makes four sequential calls. Every condition occupies each position eight times. All 128 replies carry the identical 130.511639 mmHg model value, prepared before timing begins. The 404 ms point belongs to the simulated beat. The 4 ms budget belongs to this software test. It has no clinical meaning.

Each process pins its participating threads to CPU 0, sets `SCHED_FIFO` and creates a private channel per call. The fixed channel adds `_NTO_CHF_FIXED_PRIORITY`. Without that flag the receiver inherits the sender's priority. The probe checks the sender from `_msg_info.priority` and reads the server's effective priority with `SchedGet` before and after `MsgReceive`. See QNX's [message inheritance](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Priority_inheritance_messages.html), [ChannelCreate flags](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/c/channelcreate.html) and [scheduling parameters](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/s/sched_param.html).

The [guest records](../evidence/qnx-priority.json) contain user-space `CLOCK_MONOTONIC` timestamps around `MsgSend`, just after `MsgReceive` and just before `MsgReply`. These intervals include scheduling delays. The P16 workload targets 8 ms of `CLOCK_THREAD_CPUTIME_ID`. Its elapsed interval overlapped the fixed server's wait in 32 of 32 loaded calls and began after the client's return in all 32 inherited calls. The probe does not trace individual context switches. Timings depend on the guest, host and competing work. P95 uses the nearest rank. A new recording can have different outcomes.

### Gate a run and inspect the trace

With Node.js 22 or later, choose unused output filenames. Use the first command to reproduce the deliberate failure. Run the remaining commands independently.

```sh
node tools/check_priority.mjs --policy fixed --budget-us 4000 --junit fixed.xml
node tools/check_priority.mjs --policy inherit --budget-us 4000 --junit inherit.xml --csv times.csv --run 1 --trace priority.trace.json
node tools/check_priority.mjs --load idle --policy fixed
python tools/build_organ_offline.py
node tools/check_priority.mjs --policy fixed --html Priority-report.html
```

Exit `0` means all selected calls met the budget, `1` means at least one was late and `2` indicates an invalid input or command. A reply exactly on the limit passes. Budgets accept 1–20,000 whole microseconds. JUnit checks all runs of the chosen policy and load. CSV preserves every condition, thread ID, original clock and verdict. HTML opens at the same selection without network access.

**Perfetto trace** exports the selected run's four calls in guest order, including the gaps. In [Perfetto](https://ui.perfetto.dev/) inspect **Display**, **Heart** and **Background**. Apply [the query](../tools/qnx_priority.sql) in the SQL panel or use the Trace Processor CLI.

```sh
trace_processor_shell query -f tools/qnx_priority.sql priority.trace.json
```

For run 1, the fixed loaded call spends 8,142,189 ns from send to server receipt. The background interval overlaps 8,092,339 ns of it. The inherited call spends 1,523 ns and has zero overlap. The query reports `CHECK` when required intervals are absent, repeated or inconsistent. The [Node verifier](../web/organ-priority-data.js) checks the original capture independently of the trace.

### Will an experiment that works once repeat?

Open [Budget sweep at the original edge](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=priority&record=pair&budget=8145&focus=edge). A useful threshold for this experiment should reveal a miss on the loaded fixed channel and allow the three controls to pass. This prediction differs from a production requirement that every call finish on time.

[![The first 128 predictions hold. A later call contradicts one of them.](../evidence/qnx-priority-sweep.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=priority&record=pair&budget=8145&focus=edge)

1. Start at **4 ms**. All 256 calls across two recordings match the predicted pattern. The [later capture](../evidence/qnx-priority-repeat.json) used the same binary and 32 new process IDs on the same VM. All of its clocks follow the first recording.
2. Select **Try original edge**. The largest whole-microsecond budget that separated all original calls was 8,145 µs. On the second capture it predicts 127 of 128 outcomes correctly. Choose **Inspect run 11** to see the exception. The fixed call took 8,125,003 ns, finishing 19,997 ns before that limit. This timely reply breaks the prediction.
3. Return to **Budget sweep** and choose **Try shared edge**. At 8,125 µs the same call is 3 ns over. With the chart focused, press Right Arrow once to test 8,126 µs. The call is now 997 ns under. These margins describe arithmetic on recorded timestamps. They cannot establish the accuracy of the guest clock or the timing of a future call.

The lower bound is the slowest of the three controls rounded up to the next whole microsecond. The upper bound is the fastest loaded fixed call rounded up, minus 1 µs. The observed ranges are 394–8,145 µs and 352–8,125 µs. Their intersection covers 394–8,125 µs. Click the graph or use the arrow keys to examine any of the 20,000 integer budgets.

```sh
node tools/check_priority.mjs --record pair --budget-us 4000 --junit pattern.xml --csv bands.csv
node tools/check_priority.mjs --record pair --budget-us 8145 --junit edge.xml --html Budget-sweep-report.html
node tools/check_priority.mjs --record repeat --policy fixed --run 11 --budget-us 8145 --trace exception.trace.json
```

The paired commands return 0 and 1 respectively. The last command gates all 32 loaded fixed calls in the second recording. It returns 1 for the 31 late calls and exports the one timely call's run for inspection. Build the offline HTML template first as shown above. The tests independently enumerate all 5,120,000 call and budget combinations to check the compressed CSV. The graph changes only where a measured response crosses a threshold.

To compare a new capture against the first one, add `--verify new-priority.json` to the paired command or open that file in Priority lab and select **Budget sweep**. This comparison needs the same ELF, no reused process IDs and later clocks from the same guest boot. Standalone timing checks accept other verified builds of the pinned source. The collector and offline checks cannot authenticate the machine that produced an imported file.

## What happens when the worker stops replying?

[![A failed request still displays the preceding sample at 130.5 mmHg](../evidence/qnx-recovery.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=recovery)

1. Open [QNX recovery](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=recovery). The host requested beat 8 at 404 ms. The previous sample at 400 ms reads 130.506193 mmHg. The requested sample reads 130.511639. Both round to **130.5**.
2. Select **Mark missing**. The model stays at the last available shape and the numeric readout clears. **Retry request** receives the 404 ms sample from a replacement PID.
3. Select **Timeout**, then **Slowest**. Follow the caller and worker lanes. The same worker retries successfully after the late reply fails. Use **Trace JSON** to inspect this run in a [Perfetto-compatible trace viewer](https://perfetto.dev/docs/getting-started/other-formats).

The [native test](../native/recovery_target.c) created its own workers on a QNX 8.0.0 x86pc guest. Each of the [30 recorded invocations](../evidence/qnx-recovery.json) includes all three cases. Two normal requests and two sets of three requests give **240 calls**.

| Case | Second request for 404 ms | What the application does next |
|---|---|---|
| Healthy | Caller receives the requested sample | Completes the pair |
| Worker exit | Worker receives the request and exits with code 42 before replying. `MsgSend` returns `ESRCH`. | Reaps the worker, starts a replacement and retries 404 ms |
| Timeout | A 40 ms timeout expires. `MsgSend` returns `ETIMEDOUT`. The caller then releases the waiting worker. Its late `MsgReply` fails with `ESRCH`. | Retries 404 ms on the original worker |

The archive preserves the original standard output for each run. Its source manifest includes the transitive dependency `pump_model.c`. We completed that manifest after the capture by rebuilding the probe and matching the executable digest against all 30 guest runs.

The caller arms [TimerTimeout](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timertimeout.html) for the send and reply states. Pipes coordinate the delayed [MsgReply](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreply.html) and carry independent worker observations. The application handles each [MsgSend](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html) error, chooses when to retry and decides what to display.

The chart measures elapsed time around the second call using the guest monotonic clock. It includes waiting and scheduling. The 400 and 404 ms labels are positions in the synthetic waveform. The animation spaces events for readability. Each trace exports a single run, with elapsed time relative to the first send, source PID, result, model time and executable digest. These are user-space observations from one virtual machine. They establish no latency bound.

### Check both display policies

Run from the checkout with Node.js 22 or newer and Python 3.11 or newer. Use fresh filenames for all outputs. The first command deliberately exits 1.

```sh
node tools/check_recovery.mjs --policy hold --junit hold.xml
node tools/check_recovery.mjs --policy guard --junit guard.xml --run 1 --trace QNX.trace.json
python tools/build_organ_offline.py
node tools/check_recovery.mjs --policy guard --html Recovery-report.html
```

**Hold** reuses the 400 ms reading on all 60 errors. **Guard** marks all 60 unavailable and presents all 180 successful replies, including all 60 retries. JUnit checks the full capture even when `--run` selects one run for a trace or HTML report. The [reader](../web/organ-recovery-data.js) checks source digests, cross-built and guest ELF identity, transcripts, call order, PID transitions, timeouts and values against the [recorded heartbeat](../evidence/qnx-circulation-live.json).

### Measure recovery in Perfetto

The [recovery query](../tools/qnx_recovery.sql) pairs the failed send, the worker event and the retry by scenario and request number. Run the following command with Perfetto Trace Processor 59.1, or open the JSON in Perfetto and paste the SQL into the query editor. The Actions artifact keeps a copy of the SQL next to the trace.

```sh
trace_processor_shell query -f tools/qnx_recovery.sql QNX.trace.json
```

For run 1 the result includes the following guest intervals in nanoseconds.

| Scenario | Caller error | First PID | Retry PID | Blocked | Recovery | Late reply after timeout |
|---|---|---:|---:|---:|---:|---:|
| Worker exit | ESRCH | 16494647 | 16498743 | 11,322 | 10,386,911 | — |
| Timeout | ETIMEDOUT | 16502839 | 16502839 | 40,310,434 | 66,817 | 51,117 |

`blocked_ns` ends when the failed send returns. `recovery_ns` starts there and ends when the retry returns. `late_reply_ns` measures when the worker tried to reply after the timeout. Expect **PASS** for each retry. A missing scenario, duplicate retry, wrong worker transition or missing late-reply marker yields **CHECK**. This query inspects a single trace. Use the recording verifier above to check the full transcript and both host policies.

## Can a one-bit edit change only one side?

[![One-bit source comparison with synchronized lung views and the left volume gap at 700 ms](../evidence/one-bit.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=bit)

Open [One-bit test](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=bit) and select **Peak gap**. Both workers use the same airway pressure input. At 700 ms the left volume changes from 171.361361 to 283.925551 mL. The right volume stays at 321.270563 mL. Select **Right volume** to see the overlapping traces. Amber on the 3D model follows the magnitude of the left volume difference.

Four separate QNX processes ran the [ventilation model](../native/ventilation.awk) over the same five seconds, with a sample every 20 ms including both endpoints. [The capture](../evidence/qnx-one-bit.json) includes the baseline source and all four raw outputs. The [host verifier](../tools/check_qnx_bit.py) reconstructs the edits, checks the source and interpreter fingerprints, then checks each emitted waveform against the model.

| Change relative to baseline | Left volume | Left flow | Right volume, right flow, pressure |
|---|---|---|---|
| Change `T` to `t` in the opening comment, XOR `0x20` | Identical | Identical | Identical |
| Change resistance `32` to `12` on line 10, ASCII `3` to `1`, XOR `0x02` | 251 differences | 251 differences | Identical |
| Restore the original source in a new process | Identical | Identical | Identical |

The first command checks that the controls and the expected mutation behave as recorded. The second deliberately exits 1 because two of five waveforms changed.

```sh
python tools/check_qnx_bit.py --junit controls.xml
python tools/check_qnx_bit.py --case changed --junit changed.xml
python tools/check_qnx_bit.py --case comment --junit comment.xml
python tools/check_qnx_bit.py --case restored --junit restored.xml
```

## Record a new experiment

For a fresh capture, use a QNX 8.0.0 x86_64 development guest with `openssl` and `awk`, a known OpenSSH host alias and a non-interactive SSH login. Activate QNX SDP 8 for the priority and recovery cross-builds. Use an isolated guest where the account can set FIFO priorities 7, 12, 16 and 20 and bind its threads to CPU 0. The priority probe accepts groups of four runs, from 4 to 60. Substitute your own alias for `ecg-bench`. All three capture tools accept `--ssh-config` for a separate OpenSSH config.

```sh
python tools/capture_qnx_priority.py --qnx-ssh ecg-bench --runs 32 --out new-priority.json
node tools/check_priority.mjs --verify new-priority.json --policy inherit --budget-us 4000
python tools/capture_qnx_recovery.py --qnx-ssh ecg-bench --runs 30 --out new-recovery.json
node tools/check_recovery.mjs --verify new-recovery.json --policy guard
python tools/check_qnx_bit.py --capture new-bit.json --qnx-ssh ecg-bench
python tools/check_qnx_bit.py --verify new-bit.json
```

**Open capture** loads a local JSON file in the corresponding experiment. A shared URL selects a view of the bundled data. To share your own run, use **Offline report**. Imported recordings are labelled **Origin unverified**. Digests and protocol checks can detect inconsistent data, but cannot authenticate a file's author. Local files supply data only. The capture tools execute the fixed programs from this checkout.

The [browser check](../tools/check_trace_browser.py) disconnects the lab from the network and compares exported JUnit with the command-line tools. The Actions artifact includes `trace/priority/Priority-report.html`, `trace/priority/Budget-sweep-report.html`, `trace/recovery/Recovery-report.html`, both sets of policy results, their Perfetto traces and the `trace/one-bit/` comparisons. [Inspect the host cache separately](ORGAN-REPLAY.md#debug-a-host-cache).
