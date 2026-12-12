# Minimum input window

At the 2.58 s readout, the raised-resistance airway model holds 0.37157327 U less tracer in its cerebral compartment than the symmetric model. How little of the tagged breath would you have to omit to bring that gap within 0.10 U? In this replay the answer is the first **120 ms of left-lung tracer entry**. U is the tracer unit of the software test phantom. [Watch the investigation](minimum-input-window.mp4) · [Open the workstation image](../evidence/minimum-input-window.png)

## Reproduce the 120 ms result

With the local host running on port 8765 you can open the preselected investigation directly. [Open Minimize input](http://127.0.0.1:8765/origins?workspace=window&ms=2580&side=left&budget=0.10)

1. From **Tracer source map**, select **Minimize input**. Choose **Left resistance ×4** and **Left lung**.
2. Keep the initial **2.58 s** target. For a different readout, move **Replay time** and select **Use replay time as target**. Enter **0.10** in **Gap budget** and select **Apply**. The budget applies to the absolute difference between the two whole cerebral inventories.
3. Inspect the selected entry interval and the best shorter interval. The **Absolute cerebral gap** plot shows the original and post-omission gaps over 20 s. Choose **Play replay** and switch between **Original** and **With omission** to compare tracer movement while the optimization target stays fixed.
4. Expand **QNX window verification** for the selected interval. Compare the native gap with the host prediction, then choose **Export investigation** to save the verified window. Each transcript includes the process identity and all 1,001 sample times. [Recorded QNX evidence](../evidence/qnx-origin-window.json)

| Tracer withheld on the left | Raised-resistance brain (U) | Symmetric brain (U) | Signed difference (U) |
| --- | ---: | ---: | ---: |
| None | 1.66226228 | 2.03383555 | −0.37157327 |
| First 100 ms · best shorter interval | 1.57093586 | 1.70025777 | −0.12932191 |
| First 120 ms · shortest interval within budget | 1.55394497 | 1.64771850 | −0.09377353 |

The input pulse has 90 entries of 20 ms each. The search considers every nonempty contiguous range, including the full pulse. At this readout 294 of the 4,095 ranges meet the budget. The best of the 441 shorter possibilities, counting an empty range once, still exceeds the budget by 0.02932191 U. A range includes its start and excludes its end. The 120 ms result omits entries 0 through 5.

Select the **Right lung** and keep the same budget and readout to see a case with no passing interval. The two presets use the same right-side input. The search continues to score the complete cerebral compartment, including the left branch. Move the readout to **0.00 s** to see an already-passing case, where the shortest omission is empty.

## What runs on the host and guest

The host reconstructs the contribution of each 20 ms input from the original QNX ventilation and transport recordings. The tracer model is linear for a fixed ventilation waveform, so summing the tagged inputs within a window gives the cerebral tracer that window contributed. The host subtracts this amount from each full inventory and scores the difference between the two resulting inventories. It prefers the shortest passing duration, then the smallest absolute gap and then the earliest start. At each readout it compares the whole cerebral pool for both airway cases. [Browser search](../web/origin-window.js) · [Transport equations and units](TRACER-TRANSIT.md)

Each predicted post-omission inventory and the nonnegative budget are rounded separately to the nearest 0.00000001 U, with half ticks rounded upward. The host subtracts the two integer inventories to obtain a signed gap and compares its magnitude to the integer budget, including equality. QNX supplies its own eight-decimal inventories from a forward transport replay. Keeping the predicted and observed gaps separate makes a decision at the last published digit inspectable. [Host verification](../window_target.py) · [Guest worker](../native/origin_window.awk)

For the chosen window the guest reruns one process per airway case, omits the specified tracer entry on the requested side, and advances the model for 20 seconds. The original breath still determines inflation and washout. The receipt binds the two upstream transcripts, the omission program, the interpreter and the worker process to its output. The archive makes the demonstrated pair available offline. A connected guest can run a new window. [QNX evidence](../evidence/qnx-origin-window.json) · [Original QNX transit](../evidence/qnx-transit.json) · [Ventilation inputs](../evidence/qnx-ventilation.json)

The recorded six-entry omission ran on **QNX 8.0.0 x86pc**. These process IDs and stdout hashes identify the two complete transcripts.

| Airway case | QNX worker PID | SHA-256 of stdout |
| --- | ---: | --- |
| Symmetric | 823320 | `4b2538dc367fca53bf6693cceed1801c401855f41643c9e37980ee9eefe92ce6` |
| Left resistance ×4 | 991256 | `886c3068d2e137b3b4f958d45c18d7a132c23f74cea7e80c752121da6487f1db` |

The tolerance sweep compares all 26 settings and replays both inputs where the winning choice changes. [Reproduce a paired comparison](TOLERANCE-SWEEP.md)

## Find a minimum input across a readout band

Select a readout tolerance of **±100 ms**, retain a 0.10 U gap budget, and leave the target at **2.58 s**. This asks for one contiguous portion of left-lung tracer entry to withhold in both airway cases. The same omission must pass at every sampled readout from **2.48 through 2.68 s**, including both ends. The 20 ms model clock gives 11 observations. [Watch the experiment](robust-input-window.mp4) · [Workstation capture](../evidence/robust-input-window.png)

| Tolerance around 2.58 s | Shortest passing omission | Largest absolute gap with this omission | Readout at that maximum |
| ---: | --- | ---: | ---: |
| Point only | 0–120 ms | 0.09377353 U | 2.58 s |
| ±80 ms | 0–120 ms | 0.09899763 U | 2.50 s |
| ±100 ms | 0–140 ms | 0.06912541 U | 2.48 s |

The host evaluates all 4,095 nonempty candidate windows against the required samples. For ±100 ms, 268 pass. Every one of the 526 shorter alternatives, including the unmodified baseline, fails. The closest of these is 0–120 ms, which reaches 0.10023913 U at 2.48 s. For equal durations the host chooses the smallest worst absolute gap, then the earliest entry. A band that extends beyond a recording boundary is reported as unavailable.

QNX reruns the 0–140 ms omission once per airway case and returns both complete 20 s transcripts. The host reads the retained cerebral tracer columns from those receipts to check all 11 points. Select the worst readout to move the anatomical replay to 2.48 s while keeping the search centered at 2.58 s. **Export investigation** saves the target, budget, tolerance and transcripts together. [Replayable QNX investigation](../evidence/qnx-robust-window.json)

Run the following command from the source checkout to verify the minimum, enforce the native gate across the full band, and export the sample table. The CSV marks every required row and the earliest row attaining the largest absolute gap. The CLI returns 1 for a valid case that fails its native gate and 2 for an invalid case.

```powershell
py app.py --verify-origin-window evidence/qnx-robust-window.json --require-native-pass --timing-csv robust-samples.csv
```

## Timing margin of a fixed omission

Keep the 0–120 ms left-lung omission and the 2.58 s target. In **Timing margin**, inspect the previous failing sample and then the first passing sample of the target's run. Both controls move the replay cursor while the omission, target and budget stay fixed. The signed gap is the selected airway model's retained cerebral tracer minus the reference's. [Watch the boundary crossing](tracer-timing-margin.mp4) · [View the timing panel](../evidence/tracer-timing-margin.png)

| Readout | Shift from target | QNX signed gap | Within 0.10 U |
| --- | ---: | ---: | --- |
| 2.48 s | −100 ms | −0.10023913 U | Fail |
| 2.50 s | −80 ms | −0.09899763 U | Pass |
| 2.58 s | 0 ms | −0.09377353 U | Pass |

The target's uninterrupted passing samples extend from **2.50 s through 20.00 s**, with 80 ms of earlier headroom and 17,420 ms of later headroom. Of all 1,001 readouts, 949 pass. Those include an earlier, separate passing run. Every verdict refers to one sampled model readout on the 20 ms grid. The recording ends at 20.00 s. [QNX worker transcripts](../evidence/qnx-origin-window.json)

For an omission with verified transcripts, the host reads both retained cerebral amounts from QNX stdout. For the unchanged baseline it uses the paired original QNX recordings. Other windows show a host prediction until a matching QNX rerun is available. **Export sample table** writes a CSV with a signed gap, pass flag, timing target, input interval and source on every row. An exported investigation carries the transcripts so the same table can be reconstructed offline.

## Replay from the command line

Choose **Open investigation…** to restore the saved budget and target in the app. From the source checkout, verify the archived experiment or your exported file.

```powershell
py app.py --verify-origin-window evidence/qnx-origin-window.json
py app.py --verify-origin-window saved-window.json
py app.py --verify-origin-window saved-window.json --require-native-pass
py app.py --verify-origin-window saved-window.json --timing-margin --timing-csv samples.csv
py app.py --verify-origin-window saved-window.json --require-margin-ms 80
```

For a saved point, the Python verifier recomputes the search at its saved side, readout time and budget using reverse sensitivities through the transfer equations. It also checks the candidate against the native worker transcripts. A valid verification exits with code 0. Add `--require-native-pass` in CI to return code 1 when the observed QNX gap exceeds the saved budget. Invalid input or failed verification exits with code 2. In the extracted Windows package, run `.\backend\ecg-backend.exe --verify-origin-window saved-window.json`. [Python verifier](../window_target.py) · [Direct replay tests](../tests/test_origin_window.mjs)

For an automated timing check, `--require-margin-ms N` requires all recorded samples from the target minus N ms through the target plus N ms to exist and pass, including both endpoints. Use a multiple of 20 ms. For the documented investigation, 80 ms exits with 0 and 100 ms exits with 1. Malformed inputs exit with 2.
