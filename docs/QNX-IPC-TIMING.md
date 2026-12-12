# QNX IPC timing

Choose **QNX IPC timing** on the Dashboard. Select a cardiac or cerebral request to inspect its caller, worker and four guest clock readings. Open **Model and guest clocks** below the chart for the executable and waveform fingerprints. Each colored segment is the elapsed time between two readings from the native program. The default view aligns all three sends at zero so the request durations can be compared. [Watch the capture and export](qnx-timing.mp4) · [View the timing diagram](../evidence/qnx-timing.png)

Use **Compare runs** to hold one acquisition as a reference, compare the three phase durations with a second capture and replay the same timing allowance in CI. [Paired capture workflow](TIMING-COMPARE.md)

## What the guest measured

The caller takes a monotonic timestamp immediately before `MsgSend`. The worker stamps the return from `MsgReceive`, validates the request, runs the solver and stamps its completion before `MsgReply`. The fourth reading is taken by the caller when `MsgSend` returns. The reply interval therefore includes delivery back to the caller. The measurements cover the solver request; starting the worker and opening its channel happen earlier. [Cardiac worker](../native/loadstep_target.c) · [Cerebral worker](../native/cerebral_target.c)

| Saved request | Send to receive | Receive to done | Done to return | Round trip |
| --- | ---: | ---: | ---: | ---: |
| Cardiac afterload | 2.868 µs | 10.755324 ms | 441.948 µs | 11.200140 ms |
| Cerebral, C 0.08 | 4.769 µs | 10.699440 ms | 191.966 µs | 10.896175 ms |
| Cerebral, C 0.32 | 2.251 µs | 11.578917 ms | 428.427 µs | 12.009595 ms |

These values come from one acquisition on the QNX 8 x86_64 guest. Opening its saved live study enables a shared elapsed-time axis. The first send and final reply are 763.376991 ms apart, including the gaps between the three requests. Independent archive cases use a separate zero for each request. The 4 ms spacing in the physiological model is a separate clock. [Source study](../evidence/qnx-circulation-live.json)

## Inspect the trace in Perfetto

Use the timing panel’s export control to save a Chrome Trace Event JSON file. Open it in Perfetto to inspect nine intervals on three named tracks. Each interval’s arguments include the real caller and worker PIDs, original timestamps and SHA-256 fingerprints. The thread and process numbers used to lay out the three display tracks are local to the export. [Sample trace](../evidence/qnx-timing.trace.json) · [Perfetto supported formats](https://perfetto.dev/docs/getting-started/other-formats)

With Perfetto Trace Processor on your path, run the included SQL to obtain the start and duration of each slice in nanoseconds. The query also returns the original guest clocks for comparison. Perfetto Trace Processor v59.1 reproduced all nine start offsets and durations in the supplied example to the nanosecond. [Timing query](../tools/qnx_ipc_timing.sql)

```powershell
trace_processor query -f tools/qnx_ipc_timing.sql evidence/qnx-timing.trace.json
```

## Verify a capture offline

From the source checkout, the checker audits the saved study against the bundled native recordings, then compares all nine exported intervals, timing origins, track assignments, PIDs and fingerprints. A match returns 0. Invalid evidence returns 2. The Windows ZIP includes the same checker and example files.

```powershell
py tools/qnx_timing_audit.py evidence/qnx-circulation-live.json evidence/qnx-timing.trace.json
```

From the extracted Windows application folder, run the following command.

```powershell
.\backend\ecg-backend.exe --check-trace .\examples\qnx-circulation-live.json .\examples\qnx-timing.trace.json
```
