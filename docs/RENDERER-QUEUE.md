# Renderer queue

Open **Renderer queue** in the QNX timing tools on the Dashboard. The archived case opens with beat 4, a stalled receiver, an 8 ms paint cost and a cursor at 520 ms. Select **Paired anatomy**. The two views follow the same 75% resistance protocol. The left display uses FIFO and the right one keeps the newest pending frame. [Watch the investigation](renderer-queue.mp4)

![Timing scope, selected snapshots, frame outcomes and native valve states](../evidence/renderer-queue.png)

To investigate the effect of paint duration across 160 sampled settings, open **Frame budget**. [Frame budget experiment](FRAME-BUDGET.md)

## Reproduce the disagreement

The recorded cardiac solver closes the 145% valve at 481.75 ms and the 75% valve at 484.50 ms. At the 484 ms sample one valve is open and one is closed. By the 488 ms source sample both have closed. These are synthetic valve states from two resistance protocols. The modeled renderers can show older snapshots of those states. [Cardiac closing events](DISPLAY-REFRESH.md)

| Tagged payload | Measured receiver read | FIFO with 8 ms service | Keep latest with 8 ms service |
| --- | ---: | --- | --- |
| Slot 29 · 468 ms | 501.227947 ms | Presents at 509.227947 ms | Presents at 509.227947 ms |
| Slot 30 · 484 ms | 501.228430 ms | Presents at 517.227947 ms | Replaced by slot 31 at 501.228703 ms |
| Slot 31 · 500 ms | 501.228703 ms | Presents at 525.227947 ms | Presents at 517.227947 ms |

At 520 ms, FIFO displays the 484 ms sample and Keep latest displays the 500 ms sample. Under the 75% protocol the native valve is closed. FIFO still shows it open. In the timeline, **Valve match** moves the FIFO cursor to 525.227947 ms, when its displayed valve agrees again. The 75% disagreement lasted 37.227947 ms for FIFO and 29.227947 ms for Keep latest. Selecting **Inspect** changes the policy used by this jump. **Follow closing sample** locates the tagged payload and its FIFO presentation when available.

Select a slot in **Tagged frame** to inspect its measured receive time and jump to each modeled outcome. In **Paired anatomy** you can rotate both cameras, switch to **Coronal brain section**, change the resistance protocol, or switch **Compare** to **Source / selected policy**. The pressure readouts and valve geometry come from the exact source row displayed in each pane.

## What runs on QNX

1. The existing guest probe collects a reference and a stalled receiver trace. Each has 64 tagged deadlines, spaced 16 ms apart, and a monotonic timestamp taken after each QNX pulse read. The stalled receiver requests a 48 ms pause after slot 28. [Clock capture method](RECEIVER-CLOCK.md)
2. The experiment assigns each tag the cardiac snapshot at its programmed deadline. The painter starts work only after the receiver reads the tag. Model paint cost is a fixed 4, 8, 12 or 16 ms. FIFO retains all waiters in arrival order. Keep latest retains one pending frame and replaces that waiter when a newer arrival is read. The active paint always finishes. If a completion coincides with a read, the renderer first presents the finished frame and starts the prior waiter.
3. An awk program on QNX uses the original verified pulse transcript to compute every job start, finish or replacement. The two runs, four costs, two policies and 64 tags produce **1,024 decisions**. The guest reports its process ID and the hashes of the clock and auditor, together with the original ledger. The JavaScript host replays all schedules and checks every ledger row. A separate Python verifier reconstructs them independently. [Guest queue auditor](../native/paint_queue.awk) · [Archived QNX ledger](../evidence/paint-queue-target.json) · [Python verifier](../tools/paint_queue_target.py)

**Capture & audit on QNX** measures a fresh pair of receiver runs and audits both on the configured guest. **Audit saved clock on QNX** accepts the JSON saved from Receiver clock and reruns the ledger for those exact timestamps. **Save audited capture** exports the clock and audit together. **Open capture** checks that bundle offline. The **Receiver clock** link can reopen a newly measured trace in the same browser tab to compare the receive-time sampling experiment.

The capture records actual guest pulse reads. Frame payloads, queue service times, presentations and their effects on the anatomical display are replay calculations. A physical display latency measurement would require a presentation timestamp or a sensor at the display. Native capture and audit records are unsigned. The anatomical views cover one 840 ms modeled beat. The complete ledger and trace also include the remaining tagged receipts and the queue draining after the beat.

## Reproduce the checks

```powershell
node tools/paint_queue.mjs --run stall --beat 4 --cost 8 --policy fifo --time 520 --require-gap
node tools/paint_queue.mjs --run stall --beat 4 --cost 8 --policy latest --time 520 --require-gap
node tools/paint_queue.mjs --study paint-queue-study.json --policy fifo --csv
node tools/paint_queue.mjs --trace | Set-Content -Encoding ascii paint-queue.trace.json
```

The example FIFO gate exits **0** because it eventually presents the recorded 484 ms closing sample within the beat. The Keep latest gate exits **1** because it replaces that payload. A gated beat with no sampled native closing difference or invalid inputs exits **2**. The check tests event preservation. An old frame can satisfy it, as the 33.227947 ms lag in the FIFO case demonstrates. The ordinary inspection reports the held sample, its age and the next valve agreement. CSV contains all 64 tagged payload outcomes for the chosen run, cost and policy. [CLI](../tools/paint_queue.mjs)

**Export Perfetto trace** includes all 64 reads and programmed deadlines for the selected receiver run, both modeled paint schedules, pending replacements, source valve closures and disagreement intervals. Real receiver events and virtual painters have distinct process groups. Perfetto Trace Processor v59.1 decoded all 395 timed events in the archived 8 ms stalled case, including the 8,000,000 ns FIFO service interval for slot 30. [Example Perfetto trace](../evidence/paint-queue.trace.json)
