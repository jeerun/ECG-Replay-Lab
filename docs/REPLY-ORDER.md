# Replay six replies in any order

[Open order 36](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order) and select the fifth reply. The screen is **BBB**. Select the sixth. The last reply carries valid data from an older revision, and the screen becomes **BAB**. The three letters always represent the heart, lungs and brain, in that order. The displayed left lung volume jumps from 143.9 to 299.1 mL. The three large numbers stay the same.

| Panel | Frame A, initially visible | Frame B, newer | Main readout on both |
|---|---|---|---|
| Heart | 400 ms | 404 ms | 130.5 mmHg |
| Lungs | Symmetric, 540 ms | Obstructed, 540 ms | 299.1 mL on the right |
| Brain | Higher compliance, 344 ms | Lower compliance, 344 ms | 84.4 mmHg |

The frames are two synthetic screen revisions. Each panel uses its own model time. The physiology models generated the original rows in earlier runs. Here the QNX processes exchange those recorded rows. The browser renders their anatomy and waveforms.

## Isolate one failing check

[Compare orders 36 and 35](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=map). Keep **Old at end** selected. Each square represents a measured order, left to right and then down. The outline marks the selection. A dot marks the closest order with the opposite result. The two highlighted rows in the comparison are the lung replies. Select either row to replay that exact step. Use the arrow keys on the grid to move one square or row.

[![Two observed orders one swap apart, with different results for the last screen](../evidence/order-map.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=map)

The search counts how many pairs of replies change relative order. This equals the fewest adjacent swaps connecting two permutations. A tie goes to the lower order number. If every order has the same result, the search returns no alternative. Order 35 ends on B but still mixes frames at step three.

| Policy | Mixed at any step | A panel went backwards | Old at end | Before delivery | Passed all checks |
|---|---:|---:|---:|---:|---:|
| Each reply | 720 | 630 | 630 | 0 | 0 |
| Newest per panel | 720 | 0 | 0 | 0 | 0 |
| Whole frame | 0 | 360 | 360 | 0 | 360 |
| Frame + revision | 0 | 0 | 0 | 0 | 720 |

Counts are **orders per run**. A single order can break several rules. Every callback must leave a complete frame on screen. An individual panel may never go from B to A or show B before that panel's B reply. The final screen must be BBB. A renderer can retain AAA until the last callback and still pass. The checks make no assertion about the time to first display.

## Run your own renderer

Select **Save Node test** in [Host test](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=host&policy=versioned), or create the same file from a checkout with Node.js 22 or later. The exported file runs on its own.

```sh
node tools/check_order.mjs --list
node tools/check_order.mjs --policy versioned --test renderer.test.mjs
node renderer.test.mjs --focus stale 36 35
node --test renderer.test.mjs
node renderer.test.mjs --save frames.json
node tools/check_order.mjs --observed frames.json --junit result.xml
```

Edit `createRenderer()` in the generated file. The harness calls it once per order. Its returned function receives a frozen sample record for each callback. Return a string such as `BAB` describing the visible revisions immediately after processing that sample. The adapter is synchronous. A renderer that schedules delayed painting needs its own synchronization before returning a screen.

As a negative control, remove `&& revision > screen[0]` from the versioned example. Run with a new output filename. The focused check fails on 36 and passes on 35. The full run fails 360 orders and still writes the frames. Focus accepts one or two order numbers and one of `any`, `mixed`, `backward`, `stale` or `early`. Only the full run exports observations.

Choose **Open JSON** and open the new frames file. The lab finds the first broken step. Select **Your renderer** to return to the imported results after comparing built-in policies. An imported file contains the guest output hash and 720 ordered lists of six visible revisions. It contains no executable renderer. Its contents stay in the browser. A saved **Offline report** includes these observations, so review the file before sharing it. Public replay links describe bundled cases only.

The host CLI returns 0 for success, 1 for a valid recording with failures, and 2 for invalid input, output or usage. It writes only new files. To make a portable report and a row for every completion, first build the single-file lab.

```sh
python tools/build_organ_offline.py
node tools/check_order.mjs --observed frames.json --csv all.csv --html report.html --template build/ECG-Organ-Replay.html
```

## What ran on QNX

Two [recorded](../evidence/qnx-order.json) [executions](../evidence/qnx-order-repeat.json) used one QNX 8.0.0 x86pc guest, the same executable and separate process IDs. [The C sequencer](../native/order_target.c) starts six client processes. Every client sends one request per trial. The server uses [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html) to record all six receive IDs. It chooses an ID for each [MsgReply](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreply.html). Each client checks the returned row and echoes it to the server. Receipt of that echo gates the next release. The server acknowledges all six echoes before accepting the next trial.

All 6! release orders ran once per execution. That gives 4,320 sample exchanges and 4,320 echo exchanges in each run. The measured waits include deliberate controls. The counts describe this finite workload. They do not estimate failure probability, scheduler behavior or production latency.

[![Client requests with separate hold, resume and echo intervals](../evidence/order-timing.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=timing)

The raw `ORDER1` line stores server PID, channel and client PIDs. Slots 0 to 2 represent heart, lungs and brain for A. Slots 3 to 5 represent the same panels for B. Each `O` line stores trial number, receive order, release order and four six-digit screen histories. Bits 0 to 2 denote panels displaying B. Each `R` line stores slot, client PID, receive ID, echo ID and five monotonic nanosecond timestamps. These bracket send, receive, reply, return to the client and receipt of the echo. The host keeps 64-bit IDs as decimal strings.

```sh
python tools/capture_order.py --verify evidence/qnx-order.json
python tools/capture_order.py --verify evidence/qnx-order-repeat.json
node tools/check_order.mjs --policy versioned --trace order.trace.json
trace_processor_shell query --format csv -f tools/qnx_order.sql order.trace.json
```

The optional [Perfetto query](../tools/qnx_order.sql) pairs each client `MsgSend` with one server `Release to echo` span by trial and step. The expected output has 4,320 rows. `total_ns` covers the data call through client return. `echo_ns` measures the additional time until the server receives the echo. The final acknowledgement is outside both intervals. The source PID identifies the earlier model worker. The client PID identifies the process requesting that row during this experiment.

[Python](../tools/capture_order.py) derives expected screens from the positions of the replies. [JavaScript](../web/organ-order.js) simulates the four policies and checks the histories and timing barriers. The browser pins the two published captures by digest. A fresh local capture has structural and consistency checks only. Recomputed hashes alone cannot establish provenance. [Record a new run on a QNX guest](QNX-TARGET.md#control-the-order-of-six-replies).
