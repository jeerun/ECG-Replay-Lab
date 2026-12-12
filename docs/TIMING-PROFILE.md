# Profile repeated QNX requests

Open **Timing profile** on the Dashboard. The shipped recording contains twelve consecutive acquisitions at 145% afterload. Each acquisition calls the cardiac solver, then the low- and high-compliance cerebral solvers. Select any of the 36 points, or choose **Inspect slowest**. **Open acquisition in waterfall** restores that measured triple in the workstation, including the selected worker, guest clocks and anatomical study. [Watch the recorded investigation](qnx-profile.mp4) · [View the measured profile](../evidence/qnx-profile.png)

## Read the observations

The vertical axis is native round-trip time. Run number gives acquisition order. All three lanes use the same scale. A dashed line marks the median elapsed time within each arm. MAD is the median of the absolute distances from that arm's median. Each sample covers the guest caller’s synchronous send through its return; the guest clock excludes host rendering and SSH transfer. These descriptive statistics apply to this twelve-run batch on the QNX 8 x86_64 guest.

| Request | Median | MAD | Maximum | Run |
| --- | ---: | ---: | ---: | ---: |
| Cardiac | 9.014725 ms | 0.5620115 ms | 9.594803 ms | 10 |
| Cerebral · C 0.08 | 9.391724 ms | 0.3102325 ms | 9.790158 ms | 4 |
| Cerebral · C 0.32 | 9.362673 ms | 0.2244825 ms | 9.880158 ms | 9 |

At an illustrative absolute limit of **9,800 µs**, one of 36 observations exceeds the limit. In run 9, the high-compliance worker took 3,949 ns from send to receive, 9,658,154 ns from receive to completion, and 218,055 ns from completion to the caller's return. The measured round trip exceeds the selected limit by 80,158 ns. This limit is a configurable test policy. [Compact capture](../evidence/qnx-timing-profile.json) · [Report for the 9,800 µs limit](../evidence/qnx-profile-report.json)

## Collect on a connected guest

Set the afterload in the acquisition controls. **Capture 12 on QNX** runs one request at a time and retains each complete, verified triple. Choose **Stop after this run** to keep the finished runs. An interrupted triple contributes zero plotted observations. If an error occurs before the first new triple completes, the previous profile stays available. The compact profile can be exported, imported, or restored when returning from the Dashboard in the same tab. Captures remain bound to the original model settings, waveforms and native executable fingerprints.

## Replay the gate on a host

The offline checker rebuilds the native study inputs from the pinned archives, checks the receipt order and identity, and recomputes every statistic. The saved report includes the full compact profile and selected limit. A verified profile with all calls within the limit exits with 0. An observed exceedance exits with 1, and invalid evidence exits with 2.

```powershell
py tools/qnx_profile.py evidence/qnx-timing-profile.json
py tools/qnx_profile.py evidence/qnx-timing-profile.json --max-roundtrip-us 10000
py tools/qnx_profile.py evidence/qnx-timing-profile.json --report evidence/qnx-profile-report.json --stdout evidence/qnx-profile-stdout.json.gz
```

The third command reproduces the single exceedance using both the report and the original guest output. From the extracted Windows app, run the same check with the bundled backend.

```powershell
.\backend\ecg-backend.exe --profile-timing .\examples\qnx-timing-profile.json --report .\examples\qnx-profile-report.json --stdout .\examples\qnx-profile-stdout.json.gz
```

## Inspect the original guest evidence

The shipped gzip file contains all 36 native response headers and the three distinct sampled waveform bodies. Each header references its body by SHA-256. The verifier reconstructs the original standard output of each call, runs the native-format decoder, and compares the PID, all four clock readings, duration and waveform identity to the compact profile. The recording also contains the guest system identifier and the SHA-256 digest read from each deployed executable. [Losslessly packed responses](../evidence/qnx-profile-stdout.json.gz) · [Recorder and verifier](../tools/qnx_profile_capture.py)

To collect a second batch with raw output, choose a new output directory and use the SSH alias and configuration for your own target. The browser's compact export contains the receipts. The command-line recorder also retains every native response for independent checking.

```powershell
py tools/qnx_profile_capture.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config --directory build/profile-run-02
py tools/qnx_profile_capture.py verify --directory build/profile-run-02
```
