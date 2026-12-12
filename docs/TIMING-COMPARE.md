# Compare two QNX captures

Open **Compare runs** on the Dashboard, then **Open measured pair**. The reference and active studies contain the same 145% challenge, pressure samples, solver settings and executable fingerprints. The timings come from six separate QNX transactions. Each row compares one recorded request per run. Differences describe that pair of observations; repeat acquisitions are needed to characterize scheduling variability. [Watch the comparison](qnx-compare.mp4) · [View the operator screen](../evidence/qnx-compare.png)

Use **Timing profile** to see the spread across repeated acquisitions and inspect the slowest measured request. [Twelve-run profiling guide](TIMING-PROFILE.md)

## Find the phase that changed

The three columns compare the interval from send to receive, the worker's interval from receipt to completion, and the interval from completion to the caller's return. Every delta is the active duration minus its reference duration. Each duration is computed on its own guest monotonic clock. The studies may have different clock origins.

| Measured round trip | Reference | Repeat | Repeat minus reference |
| --- | ---: | ---: | ---: |
| Cardiac afterload | 11.200140 ms | 9.526349 ms | −1.673791 ms |
| Cerebral · C 0.08 | 10.896175 ms | 9.344749 ms | −1.551426 ms |
| Cerebral · C 0.32 | 12.009595 ms | 9.224807 ms | −2.784788 ms |

Select the last row for the largest observed difference. The worker interval was 2.678417 ms shorter on the repeat. Different caller and worker PIDs, raw timestamps, matching binary fingerprints and waveform hashes identify the inputs. [Reference study](../evidence/qnx-circulation-live.json) · [Repeat study](../evidence/qnx-timing-repeat.json)

## Set a timing allowance

The allowance is the permitted increase in each request's round-trip duration, in whole microseconds. A duration exactly on the limit passes. The default example uses 250 µs and all three calls are within budget. To see a failing case using the same measurements, select **Swap runs** and set the allowance to **2000 µs**. The C 0.32 request is now 2.784788 ms longer than its reference, exceeding the allowance by 784.788 µs. The other two requests stay within budget. [Passing report](../evidence/qnx-timing-comparison.json) · [One-call exceedance](../evidence/qnx-timing-limit.json) · [Exported timing figure](../evidence/qnx-timing-limit.svg)

For your own comparison, open or acquire the first study, choose **Pin active as reference**, and run the same protocol on QNX again or open a second saved study. Pinning a reference retains the verified receipt identities in the current browser tab when you return to the Dashboard. **Clear** releases the reference. The comparison requires matching workloads and distinct guest calls.

## Reproduce the report in CI

The command-line checker verifies both studies against the native archives, recalculates the signed nanosecond differences and checks the saved report. With the original argument order it returns 0. Reversing the arguments and replaying the saved 2000 µs policy returns 1. A mismatched workload, tampered report or invalid budget returns 2. The SVG contains the timing chart and phase breakdown and can be attached to an issue.

```powershell
py tools/qnx_compare.py evidence/qnx-circulation-live.json evidence/qnx-timing-repeat.json --report evidence/qnx-timing-comparison.json
py tools/qnx_compare.py evidence/qnx-timing-repeat.json evidence/qnx-circulation-live.json --report evidence/qnx-timing-limit.json --svg timing-limit.svg
```

From the extracted Windows application directory, the bundled checker runs offline.

```powershell
.\backend\ecg-backend.exe --compare-timing .\examples\qnx-timing-repeat.json .\examples\qnx-circulation-live.json --report .\examples\qnx-timing-limit.json --svg timing-limit.svg
```
