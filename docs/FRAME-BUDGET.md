# Frame budget

Open **Frame budget** from the Dashboard and select reference, Keep latest, beat 4. Compare 18.75 and 19.00 ms, then advance one setting to compare 19.00 and 19.25 ms. The experiment asks whether slot 30, a snapshot of a brief difference between two simulated aortic valves, reaches the modeled display during the 840 ms beat. [Watch the investigation](frame-budget.mp4)

![Frame budget workbench showing the measured receiver and the sampled paint costs](../evidence/frame-budget.png)

## A frame disappears and returns

The receiver reads the same tagged pulses in all three comparisons. With one pending slot, an arrival can replace a waiting frame. A change in paint duration also changes when the renderer takes the next frame out of that slot. The captured beat has one tagged split-valve sample, at 484 ms. The 145% resistance valve has already closed there and the 75% valve is still open.

| Modeled work per frame | What happens to slot 30 on the recorded reference run |
| ---: | --- |
| 18.75 ms | Its paint completes at 513.209089 ms. |
| 19.00 ms | Slot 31 replaces it at 500.629695 ms. |
| 19.25 ms | Its paint completes at 507.459089 ms. |

At the first completion, the 18.75 ms renderer shows the 484 ms source sample while the 19.00 ms renderer still shows the 468 ms source sample. Open paired anatomy at that cursor and choose 145% resistance. The 18.75 ms pane shows a closed aortic valve and the 19.00 ms pane shows an open valve. At 75%, both of those frames show an open valve. Select **Aortic valve close-up** to look through the aortic root at the three modeled leaflets. Each pane uses the valve state and flow from its held QNX sample. **Next change** in the anatomy toolbar moves both panes to the next pair of costs with a different outcome. The coronal view uses the linked cerebral simulation evaluated at each pane’s held sample. [Paired valve close-up](../evidence/frame-budget-valve.png)

The full sweep samples 160 service times from 250 through 40,000 µs. Each mark represents one evaluated cost. A range passes only when every selected mark preserves the tagged sample within the beat. A higher passing cost can lie beyond a failing one. Other beats can have no split at the source. FIFO can retain the payload and still present it after the beat ends. On the stalled trace this happens between 26.75 and 27 ms.

## Queue microscope

Open **Queue microscope** from paired anatomy to inspect the same receiver and paint-cost pair. The receiver lane uses the original QNX pulse timestamps. The two paint lanes show the modeled schedules. Step to tag 30 and then to the next receipt. The active and waiting slots explain why two displays show different source samples at the same cursor. [Watch the microscope](queue-microscope.mp4)

![Measured receipts above the modeled paint intervals for adjacent settings](../evidence/queue-microscope.png)

On the archived reference run, QNX reads tag 30 at **484.836877 ms**. Both renderers are still working on tag 29. The next read, tag 31, arrives at **500.629695 ms**. The ordering of that read and the completion of tag 29 determines whether tag 30 begins painting.

| Fixed paint time | Projected completion of tag 29 | What tag 31 finds |
| ---: | ---: | --- |
| 18.75 ms | 494.459089 ms | Tag 30 has been painting for 6.170606 ms. Tag 31 waits. |
| 19.00 ms | 500.959089 ms | Tag 30 is still waiting. Tag 31 replaces it with 0.329394 ms left on tag 29. |
| 19.25 ms | 488.209089 ms | Tag 30 has been painting for 12.420606 ms. Tag 31 waits. |

For Keep latest, an in-service paint runs to completion. Only the waiting frame can be replaced. A completion at exactly the same timestamp as an incoming receipt promotes the waiting frame first. FIFO also shows the time margin, but retains every waiting frame. Return to the valve witness to see which of those queued samples reached each display.

### Repeat the native IPC check

The guest coordinator sends all 64 recorded reads for each selected paint cost through a QNX message channel. A separate process recomputes the queue and replies. The receipt includes both PIDs, the executable and clock fingerprints, and the measured IPC timestamps. Its replay decisions use integer nanoseconds relative to the recorded run. IPC round-trip duration measures this verification request. [Guest worker](../native/queue_probe.c) · [Archived IPC receipt](../evidence/queue-probe-target.json)

```powershell
node tools/queue_microscope.mjs --run reference --policy latest --beat 4 --lower-us 18750 --upper-us 19000 --probe evidence/queue-probe-target.json
```

In the extracted Windows package use `examples/queue-probe-target.json` for the proof path. Use `--study FILE` when checking a new capture. The archived receipt supports the default pair offline. The connected workbench can run another pair on the guest and export its proof. To reopen that investigation offline, load the saved study, select its receiver, policy and paint costs, then open its IPC receipt. The receipt must match both the clock and the selected costs. [Command-line inspector](../tools/queue_microscope.mjs) · [Install the guest worker](QNX-TARGET.md)

**IPC trace** exports the verified native transactions in Perfetto format. The two coordinator round trips in this archived run took **21.349 µs** and **15.785 µs**. Inside them, the worker recorded **0.925 µs** and **1.052 µs** between receiving the request and preparing its reply. Select either span to inspect its process and cost setting. The trace starts at the first native send. The older pulse acquisition and the virtual paint times have separate time origins. [Example Perfetto trace](../evidence/queue-probe-ipc.trace.json)

```powershell
node tools/queue_microscope.mjs --probe evidence/queue-probe-target.json --trace | Set-Content -Encoding ascii queue-ipc.trace.json
```

## Receipt race

Select **Receipt race** to change the arrival time of one read while retaining its original payload, deadline, and position in the queue. The reference lane replays the measured clock. The candidate lane replays the same 64 tags with a single modeled timestamp. Both painters use the same service time. [Watch the one-nanosecond experiment](receipt-race.mp4)

![Receipt race with the before, tie and after results and their effect on the valve display](../evidence/receipt-race.png)

On reference beat 4 with Keep latest and 19 ms service, tag 29 finishes at **500.959089 ms**. The real receiver read tag 31 at **500.629695 ms**. These are the outcomes of moving that read:

| Tag 31 read, relative to the clock origin | Outcome for the waiting tag 30 |
| --- | --- |
| 500.629695 ms, measured | Tag 31 replaces tag 30. |
| 500.959088 ms, modeled | One nanosecond before promotion, tag 31 still replaces tag 30. |
| 500.959089 ms, modeled | A simultaneous completion promotes tag 30 before the read. Tag 30 reaches the display at 519.959089 ms. |
| 500.959090 ms, modeled | Tag 30 is already in service and reaches the display at the same time. |

The smallest shift from the measured read that preserves this frame is **+329,394 ns**. The two adjacent modeled trials differ by **1 ns**. At 519.959089 ms the original display holds the 500 ms sample. The candidate holds the 484 ms sample. At 75% resistance those frames show a closed and an open valve, respectively. They agree again at **538.959089 ms**. Select the highlighted interval for a paired close-up, or play through it in slow motion. At 145% resistance the two display lanes show the same valve state throughout this beat.

Bounds keep the challenger at or after its programmed deadline and preserve receipt order, receiver pause constraints, and integer time precision. The reference trace permits tag 31 between 500.000000 and 516.818762 ms inclusive. Other runs can have a different range. FIFO retains a waiting tag on either side of its promotion. A beat without a closing-state difference can still be inspected as a queue experiment.

### Inspect the two pressure channels

The pressure scope follows the exact source frame held by each display. The aortic trace uses the recorded QNX cardiac run. The cerebral bed trace uses the linked QNX vascular simulation at 0.32 mL/mmHg compliance. At **519.959089 ms** the 75% lanes read:

| Display | Source tag and sample | Aortic pressure | Cerebral bed pressure |
| --- | --- | ---: | ---: |
| Original reads | #31 · 500 ms | 106.718671 mmHg | 78.59480205 mmHg |
| Retimed read | #30 · 484 ms | 108.198180 mmHg | 78.46049012 mmHg |

The underlying physiology is identical in the two replays. The held frames produce a displayed difference of **+1.479509 mmHg** for the aorta and **−0.13431193 mmHg** for the cerebral bed. Scrub the graph or select **Open heart** or **Open brain** to inspect both samples at the chosen time. The shaded region marks opposing displayed valve states. The original QNX pressure samples stay on the dotted source trace.

The CSV includes the original and retimed tag IDs, source times, pressure samples and identifying hashes at every presentation or source sample boundary inside the selected window. Reproduce the default event window from the checkout:

```powershell
node tools/receipt_race.mjs --proof evidence/receipt-race-target.json --pressure-csv --load 75 --window event
```

[Example event-window CSV](../evidence/receipt-race-pressure.csv) · [Heart–brain pressure scope](../evidence/receipt-race-pressure.png)

### 13-beat valve scan

On the Dashboard, select **Event review**, then **13-beat valve scan** under **Run evidence**. Each column is a beat and each row is an afterload protocol. The two inputs in each cell use the same recorded cardiac samples. One renderer follows the measured receiver reads, and the other follows the selected retiming of one read. The highlighted intervals start when the two displays show opposite aortic valve states and end when they agree again. [Watch the scan](beat-scan.mp4)

![Valve disagreement by beat, including the paired display traces for one selected cell](../evidence/beat-scan.png)

The archived reference uses Keep latest, 19 ms per paint, and a candidate read for tag 31 at 500.959089 ms. Each of the 26 cells has two completed frames available for comparison from 25.959089 ms through the end of the 840 ms beat, giving 814.040911 ms of coverage per cell. Here are the results for the two protocol arms:

| Beats | Protocol phase | 75% arm | 145% arm |
| --- | --- | --- | --- |
| 1–3 | Baseline | 0 ms | 0 ms |
| 4–8 | Afterload step | 19 ms on each beat | 0 ms |
| 9–13 | Recovery | 0 ms | 0 ms |

For each affected beat, the original display holds a closed valve from tag 31 while the retimed display holds an open valve from tag 30, starting at **519.959089 ms** and ending just before **538.959089 ms**. Select a cell, then **Open paired valves** to inspect the two 3D frames or **Trace frames** to inspect the receiver and worker rows. Use **13-beat valve scan** in either view to return to the selected cell. Changing the receipt time, queue policy or paint cost updates the scan.

**Allowed per cell** is the maximum total disagreement time in one beat of one protocol. A cell at exactly the allowance passes. With an allowance of 19,000,000 ns all 26 pass, while 18,999,999 ns yields five failures. The limit is a developer-selected display regression budget. The host evaluates it using the recorded cardiac trajectories and queue results. A matching QNX worker receipt verifies the trial inputs and jobs used for both displays. [Archived scan JSON](../evidence/beat-scan.json) · [JUnit XML at 18,999,999 ns](../evidence/beat-scan.junit.xml)

To reproduce the scan or print the JUnit results for a CI job, run:

```powershell
node tools/receipt_race.mjs --beat-scan --proof evidence/receipt-race-target.json
node tools/receipt_race.mjs --beat-scan --max-disagreement-ns 18999999 --junit --proof evidence/receipt-race-target.json
```

The CLI writes the report to stdout and verification messages to stderr. The gated command exits 0 within budget, 1 for a budget violation, and 2 for an invalid request or unusable evidence. In the Windows package use `examples/receipt-race-target.json` for the receipt path. Use `--study FILE` with a saved study and a matching receipt to reproduce another receiver capture.

### Pressure residuals

On the Dashboard, open **Event review → Pressure residuals**. For each of the 13 beats in each protocol arm, the inspector compares the pressures shown by the original and retimed displays **only while their aortic valves have the same open or closed state**. The chart shows the largest absolute difference in each cell with its sign preserved (retimed minus original). Select a bar to see both source tags, pressures and hold times. [Watch the investigation](pressure-residual.mp4)

![Signed pressure differences across both protocol arms with a cerebral pressure witness on beat 9](../evidence/pressure-residual.png)

In the archived experiment, 21 of the 26 cells have a nonzero pressure difference during valve agreement. The five exceptions are the 75% protocol on beats 4–8. On those beats the two valves differ during the frame substitution, so that interval is excluded from this pressure check.

| Channel | Largest absolute difference, signed | Original display | Retimed display |
| --- | --- | ---: | ---: |
| Aorta, beat 9 of the 145% protocol | +1.136504 mmHg | 116.270304 | 117.406808 |
| Cerebral bed, beat 9 of the 75% protocol | −0.32740549 mmHg | 74.92009051 | 74.59268502 |

Both peak intervals begin at 519.959089 ms and end just before 538.959089 ms. Beat 9 starts recovery at 100% resistance in both arms. Their separate recorded pressure trajectories reflect the preceding steps. The original display holds tag 31 (500 ms source sample) while the retimed display holds tag 30 (484 ms). Select the cerebral channel, then open the paired brain sections. **Play pressure interval · 1/50×** shows the numerical difference emerge, persist and disappear across the two displays. **Trace these frames** opens the underlying queue rows, and **Pressure residuals** returns to the selected cell.

The recorded QNX cardiac trajectories drive the linked QNX cerebral runs at 0.32 mL/mmHg compliance. The host reconstructs the display holds using the verified receiver clock. Supplying a matching QNX worker receipt verifies both replay inputs and their queue outcomes. All times before both displays have completed a frame are excluded. An interval with no comparable valve state has no score. [Archived pressure report](../evidence/pressure-residual.json)

To reproduce the archived audit, print the JSON or gate the maximum absolute displayed difference in a channel:

```powershell
node tools/receipt_race.mjs --pressure-residual --proof evidence/receipt-race-target.json
node tools/receipt_race.mjs --pressure-residual --channel brain --max-delta-mmhg 0.32740549 --proof evidence/receipt-race-target.json
```

The second command passes at equality. Change the allowance to `0.32740548` to get exit 1. The comparison uses integer units of 0.00000001 mmHg to preserve the solver's decimal output. The additional digits describe the simulated samples. A fully scored run within budget exits 0, an observed exceedance exits 1, and an invalid request or an otherwise incomplete gate exits 2. Use `--study FILE` to select another saved clock; use `examples/receipt-race-target.json` as the archive path in the Windows bundle.

### Trace displayed frames

Select **Trace displayed frames** on the Dashboard to open the archived disagreement. From the pressure scope, move the cursor to follow the source sample held by each display. From paired anatomy, select **Trace these frames** to inspect the frames at the current 3D cursor. Opening the heart or brain from the scope carries that cursor and resistance into the paired views. [Watch the investigation](frame-lineage.mp4)

![Two frame histories and the QNX worker rows behind the valve disagreement](../evidence/frame-lineage.png)

At **519.959089 ms**, both painters have just completed a job. The original lane presents tag 31 (source sample 500 ms). The retimed lane presents tag 30 (source sample 484 ms). Each worker replay also records the fate of the other lane's frame.

| Input to the guest replay | Frame that reached the display | What happened to the other frame |
| --- | --- | --- |
| Recorded reads | #31 began painting at 500.959089 ms and finished at 519.959089 ms. | #31 replaced the waiting #30 at 500.629695 ms. |
| Read #31 retimed to 500.959089 ms | #30 began painting at 500.959089 ms and finished at 519.959089 ms. | #32 replaced the waiting #31 at 516.818762 ms. |

Expand **QNX worker evidence** on either lane to see its transaction identity and original job rows. The line numbers refer to the first line of the receipt's `stdout` as line 1. On the archived original input, lines 42 and 43 record the replacement of #30 and presentation of #31. On the retimed input, lines 184 and 185 record the presentation of #30 and replacement of #31. The receipt timestamps come from the QNX receiver. The worker calculates service, replacement and presentation times using the selected paint cost. [Archived worker receipt](../evidence/receipt-race-target.json)

Select **Export frame trace** to save the cursor, receiver identity, held frames and counterpart outcomes. When the selected input has verified worker evidence, the export includes the native rows and trial fingerprints. Reproduce the archived export in PowerShell:

```powershell
node tools/receipt_race.mjs --lineage --cursor-ns 519959089 --proof evidence/receipt-race-target.json
```

Use `--at-ns` to choose the input read time and `--cursor-ns` to choose when to observe the displays. Omit `--proof` to inspect a host replay, or pass `--study FILE` to reopen a saved receiver acquisition. In the portable Windows bundle the receipt is under `examples/`. [Example frame trace](../evidence/frame-lineage.json)

### Verify the retimed inputs

The existing QNX queue probe processes each distinct feasible input on the guest. The archive contains four real IPC transactions. Each transaction has its own input SHA-256, timestamps, process IDs, queue snapshots and 64 job outcomes. The host reconstructs every input from the untouched pulse capture before checking the replies. The exposure strip accumulates intervals in which the two displays hold opposite native valve states. It counts only times when both displays have a completed frame. [Native receipt](../evidence/receipt-race-target.json) · [Guest replay verifier](../tools/receipt_race_target.py)

```powershell
node tools/receipt_race.mjs --cost-us 19000 --at-ns 500959089 --proof evidence/receipt-race-target.json --require-flip
node tools/receipt_race.mjs --cost-us 19000 --at-ns 500959088 --require-flip
```

The first command exits 0 because the candidate changes whether the tagged closing sample appears during the beat. The second exits 1 because the baseline and candidate both discard it. Invalid evidence, an inadmissible timestamp or an inapplicable gate exits 2. In the Windows ZIP use `examples/receipt-race-target.json` as the proof path. Use `--study FILE` to check a saved receiver study. The original receipt times are measured on QNX. The read-time adjustment and resulting valve exposure are predictions from replay. [CLI](../tools/receipt_race.mjs)

### Paint cost sweep

Choose **Dashboard → Event review → Paint cost sweep**. Each column is a tested frame paint time. Each row uses one queue policy throughout. Select a cell to see its pressure or age witness, inspect the original and retimed samples, and reveal the native job row. **Trace frame** opens the worker transcript at the same replay cursor. **Adjacent paint cost replay** compares the same policy at two neighboring costs on a shared clock. [Watch the sweep](policy-window.mp4) · [Workstation image](../evidence/policy-window.png)

The archived sweep uses one reference receiver and one adjustment to the read of tag 31, at 500,959,089 ns. Both policies consume the same recorded and retimed inputs at every cost. QNX worker replies cover 22 IPC transactions and 1,408 job rows across the ten cost and policy combinations. For each cost, the host reconstructs the displayed source age and the maximum matched-valve pressure change over 13 beats at two resistance settings. Coverage at each cost starts at the first common completed frame. The decision applies to the sampled costs. [Original study and worker transcripts](../evidence/policy-window.json)

| Paint cost | Keep latest peak cerebral change | Keep latest oldest sample | At 0.3 mmHg and 60 ms |
| --- | ---: | ---: | --- |
| 18.50 ms | 0 mmHg | 56.459088 ms | Pass |
| 18.75 ms | 0 mmHg | 55.209088 ms | Pass |
| 19.00 ms | 0.32740549 mmHg | 54.959088 ms | Fail on pressure |
| 19.25 ms | 0 mmHg | 55.209088 ms | Pass |
| 19.50 ms | 0 mmHg | 55.959088 ms | Pass |

For a visible timing difference, select **Keep latest** at **19.00 ms** and compare it with **18.75 ms** on beat **9**, **75%** resistance. The first valve disagreement begins at **250.709089 ms**. The 19.00 ms renderer holds tag 13 from 212 ms with the valve closed. The 18.75 ms renderer already holds tag 14 from 228 ms with the valve open. Both show open at **253.959089 ms**. The 3.25 ms interval illustrates cross-cost display timing. The pressure gate above compares each setting to its own original input. [Paired valves at the first disagreement](../evidence/policy-window-valves.png)

Try a **164 ms** age allowance with the **0.3 mmHg** pressure limit. At least one policy passes in every column. FIFO qualifies only at the first three costs and Keep latest misses the middle one, so the whole-window gate still fails. With a **0.32740549 mmHg** allowance and **60 ms**, Keep latest passes all five. Limits are inclusive.

Select **Run sweep on QNX** to submit the same receiver clock and read adjustment to both policies at each cost again. To investigate a different capture, open its case in **Queue policy trial** and follow **Paint cost sweep**. The connected guest runs five neighboring costs around that case, shifting the range inward at the ends of the worker’s grid. **Save sweep** saves the whole input and every receipt together. **Export decision** records the budgets, policy decisions, and evidence for each sampled cost. An interrupted run keeps the preceding verified result available.

```powershell
node tools/policy_window.mjs evidence/policy-window.json --channel brain --max-delta-mmhg 0.3 --max-age-ns 164000000
node tools/policy_window.mjs evidence/policy-window.json --channel brain --max-delta-mmhg 0.32740549 --max-age-ns 60000000
```

The first command exits 1 and the second exits 0. Invalid inputs exit 2. Both commands print JSON in the same format the workstation exports. The Windows ZIP provides the sample at `examples/policy-window.json`. The receiver timestamps and worker IPC evidence come from QNX. Frame presentation times and physiological samples describe the simulation. [Command-line verifier](../tools/policy_window.mjs)

#### Valve disagreement timeline

In **Paint cost sweep**, select **Keep latest** at **19.00 ms**, then scroll to **Adjacent paint costs**. Compare **18.75 ms** at beat **9**, **75%** resistance. The upper level on each track indicates an open valve. The highlighted intervals show when the two displays hold opposite valve states. Select **Longest** to stop both anatomical views at the beginning of the longer interval. Choose **Zoom to interval** to see the frame tags on either side of the transition, then use **Full beat** to return to the overview. Expand **Held QNX jobs** to see the tagged samples and their worker stdout lines. [Watch the investigation](valve-timeline.mp4) · [Workstation image](../evidence/valve-timeline.png)

| Replay time, start inclusive and end exclusive | Duration | 19.00 ms at interval start | 18.75 ms at interval start |
| --- | ---: | --- | --- |
| 250.709089 to 253.959089 ms | 3.25 ms | Closed, tag 13, line 167 | Open, tag 14, line 97 |
| 513.209089 to 519.959089 ms | 6.75 ms | Open, tag 29, line 183 | Closed, tag 30, line 113 |

The common display coverage starts at 25.959089 ms and ends at 840 ms. Opposite states occupy exactly 10 ms of that interval. At the start of the longer disagreement, the held cerebral-bed samples read **74.19367605** and **74.59268502 mmHg**. Moving the cursor to the exclusive end shows both valves closed. The host merges adjacent stretches of disagreement even when the held frames change inside them. [QNX sweep and worker transcripts](../evidence/policy-window.json)

**Export Perfetto trace** saves the selected cost pair, policy, beat, resistance setting and cursor. In Perfetto, open the exported JSON and run the supplied SQL in the query pane. Its result includes start time, duration, total disagreement, frame tags, worker lines and proof hashes. The timestamps of measured pulse reads use the receiver clock. Paint and hold tracks replay a queue model against that clock. The native QNX worker’s absolute IPC timestamps are recorded separately in the trace metadata. [Example trace](../evidence/valve-timeline.trace.json) · [Perfetto SQL](../tools/valve_timeline.sql) · [Query results from Perfetto](../evidence/valve-timeline-perfetto.csv)

To restore a frame, open the matching sweep and choose **Open trace…**. The workstation regenerates the complete trace and compares its events and evidence fields before restoring the cursor. A trace exported without a cursor opens at the first disagreement or, if both valves agree throughout, the first shared display tick.

```powershell
node tools/policy_window.mjs evidence/policy-window.json --verify-trace evidence/valve-timeline.trace.json

$pair = '--cost-us','19000','--neighbor-us','18750','--policy','latest','--beat','9','--load','75'
node tools/policy_window.mjs evidence/policy-window.json --intervals @pair --max-disagreement-ns 10000000
node tools/policy_window.mjs evidence/policy-window.json --trace @pair --cursor-ns 250709089
```

The interval command exits 0 at a limit of 10,000,000 ns and exits 1 if the limit drops by one nanosecond. Invalid selections, a cursor outside shared coverage and traces that fail verification exit 2. The trace command prints the same JSON the workstation exports at that cursor. In the Windows bundle use `examples/` for the sweep and trace files. [CLI](../tools/policy_window.mjs)

### Queue policy trial

Open **Dashboard → Event review → Queue policy trial**. Select a pressure channel, enter a maximum pressure change and a maximum source age, then select **Apply budgets**. The graph plots each policy’s two worst values. Its shaded area shows where a policy meets both requirements. Select a pressure or age witness to seek the time at which that limit mattered. [Watch the recorded trial](policy-trial.mp4) · [Workstation image](../evidence/policy-trial.png) · [Download the case](../evidence/policy-trial-case.json)

The QNX receiver recorded 64 reads. The experiment replays the same original inputs and the same one-read adjustment through FIFO and Keep latest at a 19 ms paint cost. Each policy has its own QNX worker receipt. The host checks the worker’s job rows and verifies that both policies consumed identical input streams. The two axes describe separate properties of each policy.

- **Peak pressure change** compares its retimed display to its own original display while their aortic valve states agree. The maximum covers 13 beats at both resistance settings. Select the cerebral bed or aorta to change channels.
- **Maximum source age** is the cursor time minus the timestamp of the source sample held on its retimed display. The comparison starts when both policies have frames and ends just before the beat boundary. The oldest integer nanosecond of each hold is one tick before its end. Pressure and age can reach their maxima at different times.

| Archived cerebral pressure budget | Source-age budget | Eligible policies |
| --- | --- | --- |
| 0.3 mmHg | 60 ms | Neither |
| 0.32740549 mmHg | 60 ms | Keep latest |
| 0.3 mmHg | 164 ms | FIFO |
| 0.32740549 mmHg | 164 ms | Both |

At **519.959089 ms**, beat **9**, **75%** resistance, open the paired valves or brain sections. FIFO holds tag **26**, sampled at 420 ms with the valve open and cerebral pressure at 72.58790276 mmHg. Keep latest holds tag **30**, sampled at 484 ms with the valve closed and cerebral pressure at 74.59268502 mmHg. **Trace this frame** opens the selected policy’s original and retimed native job rows. The two readings in this view compare policies at the same cursor. The pressure budget independently compares each policy to its own baseline.

Use **Capture on QNX** with a connected guest to acquire a fresh receiver study and run both policy audits. The host selects a feasible read adjustment on that capture. Use **Save case** to carry the verified study and both worker receipts to another machine. The anatomy replays synthetic physiology. Receiver timestamps and IPC replies come from QNX, and display presentation times come from the replayed queues.

```powershell
node tools/policy_trial.mjs evidence/policy-trial-case.json --channel brain --max-delta-mmhg 0.32740549 --max-age-ns 60000000
node tools/policy_trial.mjs evidence/policy-trial-case.json --cursor-ns 519959089 --beat 9 --load 75
```

The first command produces the same JSON as **Export decision**. An exit code of 0 means at least one policy meets both inclusive limits. Code 1 means neither meets them. Code 2 indicates invalid arguments or evidence. The second command prints both sampled pressure pairs, the held tags and the corresponding lines of native stdout. In the Windows ZIP use `examples/policy-trial-case.json` as the case path. [CLI](../tools/policy_trial.mjs)

## Reproduce in CI

```powershell
node tools/frame_budget.mjs --run reference --policy latest --beat 4 --min-us 18750 --max-us 18750 --require-all-visible
node tools/frame_budget.mjs --run reference --policy latest --beat 4 --min-us 18750 --max-us 19250 --require-all-visible
node tools/frame_budget.mjs --run reference --policy latest --beat 4 --min-us 18750 --max-us 19250 --csv
```

The first gate exits 0. The second exits 1 because the middle cost replaces the frame. A gated beat without a source split, an invalid range or an invalid capture exits 2. Use `--study PATH` to run a saved workbench study in CI. CSV includes the outcome and its relative guest-clock time in integer nanoseconds. [Command-line tool](../tools/frame_budget.mjs) · [Three-cost CSV from the archived capture](../evidence/frame-budget-window.csv)

## What the target executes

- A native QNX program timestamps pulse reads with its monotonic clock for two receiver schedules. Each run contains 64 tags. The reference proceeds normally. The other run requests a 48 ms pause. The separately recorded QNX cardiac solver supplies the valve states. [Receiver clock](RECEIVER-CLOCK.md) · [Cardiac evidence](DISPLAY-REFRESH.md)
- A guest awk program consumes the measured reads and schedules two modeled renderers at every sampled cost. Across both receiver runs it processes 40,960 tagged jobs and reports 640 summary rows. Each row carries the outcome of slot 30 and the in-beat presentation and replacement counts. [Guest implementation](../native/frame_budget.awk) · [Recorded stdout and fingerprints](../evidence/frame-budget-target.json)
- The browser and the CLI independently reconstruct the guest table from the recorded clock. A separate Python checker reconstructs it from the original QNX responses. The study binds the clock and auditor using SHA-256. The receipt is unsigned. [Host replay](../web/frame-budget-data.js) · [Python checker](../tools/frame_budget_target.py)

Use a connected guest to capture a fresh timer pair or to audit a saved Receiver clock JSON. A fresh run may produce different intervals and outcomes. Save the clock and audit together, then reopen the study to reproduce that particular run offline. A link to a newly captured study carries the receiver and auditor stdout fingerprints together with the cursor and sweep settings. Reloading in the same tab restores the verified data when available. A colleague opening the link in another browser can provide the matching study JSON to reopen the same instant. All anatomy and physiology are synthetic. Paint durations are experiment inputs and presentation times are queue predictions. Measuring a physical display would require independent presentation timestamps.
