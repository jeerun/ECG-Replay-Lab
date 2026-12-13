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

## Compare with C on QNX

[Delay one update](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=hold). The browser holds the visible A frame for one extra callback in order 36. All six inputs stay the same. The four rules pass in **720/720** orders because each screen stays coherent, never goes backwards or gets ahead of its inputs, and finishes on B.

[![The held update passes all 720 orders. The QNX comparison finds one screen at reply five of order 36.](../evidence/held-update.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=hold)

Choose **Replay #36**. The fifth reply completes B, but the host still shows A. Select **Show QNX frame** and watch the left lung. Switch back with **Show delay**, then advance one reply. Both screens now show B. This example deliberately injects a delay on the host. It measures callback order. Display latency in milliseconds is outside the scope of this check.

On **Host test**, select **Save frames.json**. From the repository, run the checks with Node.js 22 or later and unused output names.

```sh
node tools/check_order.mjs --observed frames.json --junit rules.xml
node tools/check_order.mjs --observed frames.json --against versioned --junit comparison.xml
```

The first command exits 0. The second exits 1 and records one failure in 720 test cases. Of 4,320 screen updates, only order 36 at step 5 differs. The CLI prints `host AAA | QNX BBB`. **Inspect run → Comparison JUnit** exports the same comparison. **JUnit** alone checks just the four rules.

A project can require the exact behavior of a known renderer in addition to the four rules. Choose `arrival`, `panel`, `batch` or `versioned` with `--against`. Matching a broken reference still fails the rules. The comparison covers the three revision identifiers after each callback. It does not compare pixels or infer how long a frame stayed visible.

## Replay the first difference

[Open Frame diff](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=hold&tab=diff). At reply five of order 36, the host still shows AAA and the recorded C reference shows BBB. Both right lungs read 299.1 mL. The left volumes differ by **155.2 mL**. Select **Next reply** to see both screens return to BBB. **Replay** pauses at the first difference.

* **Sample IDs** shows each visible revision's source waveform, sample index, worker PID, client PID and full QNX receive ID. Select **Inspect IPC** to find the matching input in this trial. An initial A can be visible before that input arrives.
* **Play breath** and **Play beat** reconstruct a cycle from the recorded source signals. Drag the chart or use its arrow keys. **Back to reply** restores the actual sample times. Previewing a cycle does not add callbacks to the test.
* [Zoom in on the heart](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=hold&tab=diff&organ=heart&zoom=1) to separate 400 and 404 ms. [Inspect the brain](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=hold&tab=diff&organ=brain&depth=15) to see the pressure difference on a shared atlas. Anatomy is illustrative. Amber highlights the left lung volume difference when 3D is available.
* **Offline report** packages the selected order, host history and reference. Opening it verifies the evidence and regenerates the selected C and comparison JUnit checksums. **Copy link** preserves the organ, waveform zoom, layer, slice depth and highlight setting on bundled examples. Local observations stay on the host.

**Save C replay** writes one self-contained source file. To reproduce the same file from the repository, choose an unused output path. The generator exits 1 for this deliberate failure and still writes the file.

```sh
node tools/check_order.mjs --scenario hold --repro frame-repro.c --junit comparison.xml
```

Compile with `cc -std=c11 frame-repro.c -o replay` or `c++ -std=c++17 -x c++ frame-repro.c -o replay`. Run the commands separately.

| Command | Expected exit | Last comparison |
|---|---:|---|
| `./replay --until 4` | 0 | AAA matches AAA |
| `./replay` | 1 | AAA differs from BBB |
| `./replay --reference` | 0 | BBB matches BBB |

The program keeps every input from the start through the first differing callback. A matching order keeps all six. This is the shortest **prefix of the chosen order** with a difference. Other combinations might reproduce the same issue. The C exit status covers only that prefix. The CLI still evaluates all 720 orders, even with `--order 35`. Edit `deliver()` to test a change. Rerun the full suite before accepting a fix.

Use `--policy batch` or `--observed frames.json` in place of `--scenario hold`. Choose `--against POLICY` to switch the reference from `versioned`. Use `--run 2` with a built-in example to replay the second capture. For an imported observation, the generated adapter returns the recorded screen history as a stub. Replace it with your code to test the implementation. The tool never reconstructs executable logic from an uploaded file.

### Verify the five-reply example on QNX

The [recorded checks](../evidence/qnx-frame-diff.json) cover both published captures. Each C program was cross-built for QNX x86_64 and run three ways. The host delay is deliberate. The replay tests the screen logic using recorded inputs without rerunning the IPC experiment.

```sh
python tools/capture_renderers.py --frame-diff --qnx-ssh TARGET_ALIAS --out checks.json
node tools/check_order.mjs --list --frame-proof checks.json
```

The first command needs QNX SDP 8, Node.js and a configured SSH alias. It compares the target executable hash to the local build and checks all six outputs before writing. The second command checks source hashes, matching ELF hashes, arguments, statuses and every output line. The default `--list` uses the pinned examples, including the four full renderers below.

## Use C or C++ without a Node runtime

[Select C / C++](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=host&driver=c&policy=versioned) and choose **Save C test**. One source file contains the adapter, the six synthetic inputs and all 720 recorded orders. You can also export the same file with `node tools/check_order.mjs --policy versioned --c-test renderer.c`.

```sh
cc -std=c11 renderer.c -o renderer
./renderer --focus stale 36 35
./renderer --save frames.json
```

For C++17 with GCC or Clang, compile with `c++ -std=c++17 -x c++ renderer.c -o renderer`. Change `Renderer`, `create_renderer()` and `deliver()` to drive your display. Each trial starts fresh. Return a `Screen` with exactly three revision letters in heart, lungs, brain order after each reply. Wait for your display to finish processing the callback before reading it. Run on the host, or use `qcc -Vgcc_ntox86_64 -std=c11 renderer.c -o renderer` with QNX SDP 8 and run the resulting program on a matching QNX target.

The executable exits 0 on pass, 1 on a rule violation and 2 for invalid input or I/O errors. A full run with `--save` writes a new file even when a rule fails. Choose **Open JSON** and select that file. The browser reads observations locally. It never runs imported code.

## Reproduce the native reference

The [recorded C executions](../evidence/qnx-renderers.json) replay the two six-client captures with each of the four C adapters on QNX 8.0.0 x86_64. These eight deterministic replays are separate from the live IPC experiment below. The capture tool compares the cross-built executable hash with the guest copy, reads the actual `frames.json` from the target, checks it byte for byte and keeps the ordered three-letter screens with the command output.

```sh
node tools/check_order.mjs --list
python tools/capture_renderers.py --qnx-ssh TARGET_ALIAS --out native.json
node tools/check_order.mjs --list --reference native.json
```

Only the middle command needs a configured QNX SDP 8 installation, Node.js and an SSH target with a verified host key. Use an existing SSH alias for `TARGET_ALIAS`. The tool builds the eight supplied examples and runs them in temporary guest directories. The last command checks the new source hashes, paired executable hashes, exit codes and all 34,560 screen states against the two captures. Local output has no published file digest. A receipt supports reproduction. Independent machine attestation would require an additional trust mechanism.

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
