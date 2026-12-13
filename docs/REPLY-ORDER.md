# Replay six replies in any order

[Open order 36](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order) and select the fifth reply. The screen is **BBB**. Select the sixth. The last reply carries valid data from an older revision, and the screen becomes **BAB**. The three letters always represent the heart, lungs and brain, in that order. The displayed left lung volume jumps from 143.9 to 299.1 mL. The three large numbers stay the same.

| Panel | Frame A, initially visible | Frame B, newer | Main readout on both |
|---|---|---|---|
| Heart | 400 ms | 404 ms | 130.5 mmHg |
| Lungs | Symmetric, 540 ms | Obstructed, 540 ms | 299.1 mL on the right |
| Brain | Higher compliance, 344 ms | Lower compliance, 344 ms | 84.4 mmHg |

The frames are two synthetic screen revisions. Each panel uses its own model time. The physiology models generated the original rows in earlier runs. Here the QNX processes exchange those recorded rows. The browser renders their anatomy and waveforms.

## Test a C change

[Open Patch lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=patch). The starting renderer publishes any frame as soon as its three replies arrive. In order 36, B is ready at reply 5. At reply 6 the last lung reply completes A. A is valid but older, and the whole screen goes backwards.

[![The whole-frame renderer matches the first five replies but fails on the sixth. The grid shows failures grouped by final reply.](../evidence/patch-lab.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=patch)

- **Play both** shows the six replies before and after the change, at one second per reply. Select **Stop** to keep the current screen.
- **Swap 5 & 6** opens recorded order 35. This time B completes last. Swap back to order 36.
- **MsgSend** opens the measured IPC call for the selected client. **Frame diff** compares the selected screen with the QNX C reference.
- **Apply guard** requires a newer revision as well as all three panels. It switches between recorded C runs. No compiler runs in your browser.
- The six blocks group all 720 orders by the final reply. Each square represents one order. Choose any square or use the arrow keys in a block. In both captures, exactly the 360 orders ending in A fail before the change. Afterwards every screen matches.

```diff
-    if (*bits == 7u)
+    if (*bits == 7u && s->revision > r->visible.panel[0])
         memset(r->visible.panel, s->revision, 3);
```

The three bits track the three panels within one revision. All visible panels share one revision in this renderer, so checking panel zero is sufficient. A and B are ordered identifiers in this two-frame experiment. A real renderer needs an ordering rule for its own revision IDs.

Select **Save patch kit** to download the files, or generate the same ZIP from the repository. Use fresh output paths.

```sh
node tools/compare_frames.mjs --kit guard.zip --run 1
python tools/verify_patch.py
```

The Python command exports two fresh kits from the repository, compiles them locally with a C11 compiler, applies the patch with Git and compares every screen with the recorded QNX C outputs. No external archive is executed. To step through a kit by hand, extract it and run these commands inside its directory.

```sh
cc -std=c11 frame-repro.c -o replay
./replay --until 5
./replay
./replay --reference
cc -std=c11 renderer.c -o before
./before --save actual-before.json
git -c core.autocrlf=false apply --no-index revision.patch
cc -std=c11 renderer.c -o after
./after --save actual-after.json
```

The small test for order 36 exits 0, 1 and 0 in sequence. The full test exits 1 before the change and 0 afterwards. The patch updates one condition and the adapter name, producing the exact bytes of `fixed.c`. The Git option preserves line endings for this command only. With a different selection, the short test uses the prefix through the first mismatch of that order, or all six replies if it matches.

### Verify on a QNX guest

With QNX SDP 8 active and a trusted QNX 8.0.0 x86pc guest, rebuild and execute the same programs from the checkout. Use `--ssh-config PATH` if needed.

```sh
python tools/verify_patch.py --qnx-ssh YOUR_GUEST --out new-patch.json
node tools/check_order.mjs --list --patch-proof new-patch.json
```

The host checks the guest executable digest before each execution. The [included verification](../evidence/qnx-patch.json) records both builds, three prefix checks and four swap checks per capture. The verifier reconstructs the source, patch and terminal transcripts, and requires each full renderer to have the same ELF digest as the [archived C renderer](../evidence/qnx-renderers.json). A different compiler or SDK can change the ELF even if the screens agree. The replay checks display behavior on recorded sequences. The original [QNX experiment](QNX-TARGET.md#control-the-order-of-six-replies) measures IPC.

## Compare two builds

[Try Same score](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&scenario=shift). A host simulation delays one paint. Both builds pass all four local rules on 720 orders and both match exactly 4,319 of 4,320 reference screens. Only the location of the missing update changes.

| Order | Reply 4 | Reply 5 | Before | After | QNX at reply 5 |
|---|---|---|---|---|---|
| 36 | Brain B | Lungs B | AAA | BBB | BBB |
| 34 | Lungs B | Brain B | BBB | AAA | BBB |

Select **Fixed** and **New errors** to replay the two failures. **Swap 4 & 5** keeps the selected build while changing the measured order. In both orders the first four screens match and the sixth recovers. The host finds this pair by searching for a single adjacent swap inside the delivered prefix. It requires identical prior screen histories, identical reference screens at the differing reply and the same erroneous screen in opposite builds. There may be no such pair for a different comparison.

Open **Compare files** and select two `frames.json` recordings from the same bundled capture. The browser validates the order, panel letters and capture identity locally. A shared link is unavailable for local files. An **Offline report** from the hosted app embeds both observations, so share it only if you intend to share those data.

```sh
node tools/compare_frames.mjs --scenario shift --kit example.zip
node tools/compare_frames.mjs --before before.json --after after.json --json changes.json --junit after.xml
python tools/build_organ_offline.py
node tools/compare_frames.mjs --before before.json --after after.json --template build/ECG-Organ-Replay.html --html review.html
```

The strict CI gate exits **0** if every screen of the second build matches the recorded versioned renderer, **1** for any remaining mismatch and **2** for invalid inputs or file errors. The simulated change intentionally exits 1. Each screen counts once as an unchanged match, a fix, a new error or an unresolved difference. `changedWrong` counts the subset of unresolved differences where the erroneous screen also changed.

**Save comparison** includes observations, JUnit for each build, every differing callback, individual C replays for the selected order and, if a qualifying pair exists, `swap-repro.c`. No renderer source is imported. After extracting `example.zip`, run the following commands.

```sh
cc -std=c11 swap-repro.c -o swap
./swap --until 4
./swap --before
./swap --after
./swap --reference
```

The expected exits are 0, 1, 1 and 0. Before and after use embedded observations. The reference runs the revision-checked C adapter. Replace `deliver()` to exercise your renderer against the same two inputs.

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

## Check an 8-bit rollover

[Open Rollover](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=wrap). Start with order 36. Revision A is 255. B is its successor, 0. The fifth reply completes B, but the ordinary comparison `incoming > current` leaves A on screen. A comparison that works for the original A and B can fail when IDs wrap.

[![The six callbacks leave the display stuck on 255. The grid shows failures for every order at this starting ID.](../evidence/rollover.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order&tab=wrap)

Choose **Try next only**. The guard accepts adjacent updates correctly in all 184,320 orders. Now select **Skip one**. The rule rejects 32,256 valid pairs with a forward gap. **Apply fix** tests `delta > 0 && delta < 128`, where `delta` is the unsigned 8-bit difference.

| Rule | Failed orders out of 184,320 | Failed comparisons out of 65,536 |
|---|---:|---:|
| Greater than | 720 | 16,384 |
| Different | 92,160 | 32,768 |
| Next only | 0 | 32,256 |
| Include distance 128 | 0 | 256 |
| Forward half excluding 128 | 0 | 0 |

This experiment assumes a single epoch and a forward window smaller than half the counter range. The ordering follows [RFC 1982, section 3.2](https://www.rfc-editor.org/rfc/rfc1982.html#section-3.2). Exactly 128 steps is ambiguous. The example holds the screen at that distance. A real stream must resynchronize when this assumption breaks, including after a reset or an unbounded delay.

The recorded QNX runs supply six-callback release orders. The experiment assigns all 256 possible starting IDs to each of the 720 orders and checks every screen. The separate pair sweep also exercises skipped revisions. The [QNX C results](../evidence/qnx-rollover.json) cover the five named guards for both recordings. Custom expressions are parsed and compared locally.

```sh
node tools/check_rollover.mjs --rule plain --start 255 --order 36 --kit rollover.zip
node tools/check_rollover.mjs --expr "delta == 1" --from 0 --to 2
node tools/check_rollover.mjs --rule half --junit counter.xml --c-test counter.c
cc -std=c11 -O2 counter.c -o counter
./counter --case 255 36
./counter --pair 0 128
./counter --dump actual.txt
node tools/check_rollover.mjs --observed actual.txt
```

The first two commands intentionally exit 1. A full pass requires all **1,105,920 screens** and **65,536 pairs** to match. Edit `newer()` to test a replacement. Use **Load trace** to inspect the dump locally. The browser verifies screen history against the supplied decision table. The generated program also builds as C++17.

Run `python tools/capture_rollover.py` to compare all ten programs on a host. On a configured QNX SDP 8 host, add `--qnx-ssh TARGET_ALIAS --out repeat-counter.json` to cross-compile with `qcc` and run on an x86-64 QNX 8 target.
