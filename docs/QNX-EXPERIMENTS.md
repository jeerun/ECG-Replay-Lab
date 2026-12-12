# From QNX messages to a host regression test

[Open Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) or open `ECG-Organ-Replay.html` from the [replay-examples artifact](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml). The browser reads recorded runs. All signals in these experiments are synthetic. The anatomical views illustrate the selected sample for software testing.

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

For a fresh capture, use a QNX 8.0.0 x86_64 development guest with `openssl` and `awk`, a known OpenSSH host alias and a non-interactive SSH login. Activate QNX SDP 8 for the recovery cross-build. Substitute your own alias for `ecg-bench`. Both capture tools accept `--ssh-config` for a separate OpenSSH config.

```sh
python tools/capture_qnx_recovery.py --qnx-ssh ecg-bench --runs 30 --out new-recovery.json
node tools/check_recovery.mjs --verify new-recovery.json --policy guard
python tools/check_qnx_bit.py --capture new-bit.json --qnx-ssh ecg-bench
python tools/check_qnx_bit.py --verify new-bit.json
```

**Open capture** loads a local JSON file in the corresponding experiment. A shared URL selects a view of the bundled data. To share your own run, use **Offline report**. Imported recordings are labelled **Origin unverified**. Digests and protocol checks can detect inconsistent data, but cannot authenticate a file's author. Local files supply data only. The capture tools execute the fixed programs from this checkout.

The [browser check](../tools/check_trace_browser.py) disconnects the lab from the network and compares exported JUnit with the command-line tools. The Actions artifact includes `trace/recovery/Recovery-report.html`, both policy reports, a Perfetto trace and the `trace/one-bit/` comparisons. [Inspect the host cache separately](ORGAN-REPLAY.md#debug-a-host-cache).
