# Host regression inspector

Open **Heart–brain circulation → Host regression inspector** on the Dashboard. The inspector checks two cerebral inlet channels against the pressure, model time and waveform fingerprint of their cardiac source. A complete protocol has 2,743 samples in each arm. The receipt table in the saved report also identifies each original guest executable, worker and IPC send/reply clock.

Choose **Test one stale sample** to replace one host-side observation with the preceding QNX sample. At 145% load the destination is beat 8 at 320 ms, with compliance 0.08 mL/mmHg. It expects 124.315538 mmHg and receives 123.409004 mmHg from 316 ms. The report identifies a four-millisecond age and one differing row among 5,486. **Inspect sample** positions both anatomical models and the charts at that location. **Clear candidate** restores the reference comparison. The built-in test preserves all three native records.

## Read the synchronized waveforms

The protocol navigator shows the native aortic pulse throughout baseline, challenge and recovery. Select a beat to compare the aortic source and both cerebral bed pressure traces. Switch the flow channel between proximal inflow and distal runoff. Compliance values in the legends are in mL/mmHg. Click either chart or move its cursor with the arrow keys to inspect the same 4 ms sample in the anatomical view.

The shaded interval on the beat chart is expanded in **Sample microscope**. Native aortic pressure forms a continuous trace through the acquired samples. Hollow squares locate each host observation. The lower chart shows the signed residual in mmHg at each sample. When testing a stale observation, the marked source and destination clocks show where the four-millisecond age arose. A channel or identity mismatch may have a zero pressure residual. **Save plot PNG** exports the current window, units, cursor and host comparison state. [Captured workstation graph](../evidence/host-waveforms.png)

## Check another display implementation

1. Save the active native study using **Save study**. Use **Save candidate template** in the inspector to export a passing observation bound to its cardiac waveform.
2. Emit candidate rows from the host display pipeline and choose **Open candidate JSON**. Each destination uses a one-based beat, native time within that beat in milliseconds, and compliance in thousandths of a mL/mmHg (80 or 320). `source_beat` and `source_time_ms` describe the actual observation consumed. The expected channel is `ao_mmhg`. Pressure is in mmHg.
3. **Save report** preserves the complete sparse candidate, origin, three native transaction identities, verdict and first mismatch. Keep the original study with it.

The JSON below is a reproducible stale observation at 145% afterload. A sparse candidate supplies only its named destination rows. Every omitted row retains its original captured cerebral inlet sample. A producer can supply all 5,486 rows to exercise its entire output.

```json
{
  "schema": "ecg-circulation-candidate/v1",
  "source_waveform_sha256": "3b92e7a973b7cff7d55ebe602c95eafd7696ed0493d5cb6d7c1e217b14a9d6d1",
  "samples": [
    {"compliance_milli": 80, "beat": 8, "time_ms": 320, "source_beat": 8,
     "source_time_ms": 316, "channel": "ao_mmhg", "ao_mmhg": 123.409004}
  ]
}
```

## Replay in continuous integration

```powershell
py tools/circulation_diff.py evidence/qnx-circulation-live.json
py tools/circulation_diff.py study.json --candidate candidate.json --out result.json
py tools/circulation_diff.py study.json --report host-regression-fail.json
```

The CLI audits the native study against the archived host and QNX transcripts, then computes the comparison independently. A matching full study exits with **0**. A reproduced regression exits with **1**, including when replaying a saved FAIL report. Invalid files, a changed saved verdict, or a report attached to a different set of guest transactions exit with **2**. The candidate timestamp uses the model clock. The send/reply fields use the QNX guest's monotonic IPC clock.


## Attach a figure to a regression

Generate a standalone SVG directly from the same verified study and report. The upper plot follows aortic and cerebral pressure through a full beat. The lower plot enlarges the native source and individual host observations around the first fault. The cursor falls back to the saved study position for a matching reference or a mismatched source digest. A failing comparison still writes the figure and returns exit code 1 for CI. [View the exported figure](../evidence/circulation-stale-figure.svg) · [Use the filmed report](../evidence/circulation-stale-report.json)

```powershell
py tools/circulation_diff.py evidence/qnx-circulation-live.json --report evidence/circulation-stale-report.json --svg trace.svg
```
