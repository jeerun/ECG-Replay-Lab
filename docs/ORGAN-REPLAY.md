# Find an old sample behind the same number

[Open Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) · [Follow a pulse](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation) · [Run from source](../README.md#run-it)

A new renderer can pass a screenshot test while drawing the wrong sample. At 404 ms the recorded aortic pressure is 130.511639 mmHg. The preceding row is 130.506193 mmHg. Both render as **130.5**. A useful regression test needs to know which row the renderer used.

## Reproduce a four-millisecond error

1. Open [the recorded lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?beat=404&breath=540&arm=high&preset=obstructed). Select **Heart** and **Inject stale frame**. The host holds the previous row for that readout. The requested cursor stays on 404 ms. The 3D model and displayed values use 400 ms.
2. Choose **QNX evidence**. Find worker `29540387`, the selected row `heart.beats[7].samples[100]` and the four guest timestamps. Compare the raw values in [the archived pressure runs](../evidence/qnx-circulation-live.json).
3. Expand **Reproduce this test in CI** and choose **Save visible readouts**. Close the evidence panel and choose **Export test**. These two files serve different purposes.
4. Select **Restore & retest**. The requested and displayed samples now agree. The rounded pressure still says **130.5**. **Copy replay link** saves the sample positions and settings, including any active fault.

[![The scanner marks pairs with the same rounded display in orange.](../evidence/organ-scan.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab)

## Check the samples around a valve event

[Inspect the opening](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation&camera=valve&beat=256) or [inspect the closing](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation&camera=valve&edge=close&beat=484). Select either time below the valve. The animation, flow marker and pressure cursor all use the selected QNX sample. **QNX evidence** shows the source row, native timestamps and the worker's IPC receipt.

The [native model](../native/loadstep_model.c) checks for transitions at [four ticks per millisecond](../native/pump_model.h) and publishes a sample every 4 ms. The marker between the buttons locates the event within those 16 ticks. On the eighth beat of the [recorded run](../evidence/qnx-circulation-live.json), the offset depends on where the transition lands.

| Event | Previous sample | Native event | First sample after the event | Offset |
| --- | --- | --- | --- | --- |
| Opening | Row 63 · 252 ms | 254.25 ms | Row 64 · 256 ms | 1.75 ms |
| Closing | Row 120 · 480 ms | 481.75 ms | Row 121 · 484 ms | 2.25 ms |

Row numbers start at zero. These offsets describe the model's sampling grid. The guest monotonic clock measures IPC separately. The view uses illustrative leaflet geometry with motion driven by the recorded valve state and flow.

Choose **Export curves** and run the checker from the repository root. Use a fresh output path.

```sh
node tools/check_organ_replay.mjs --curves qnx-pressure-beat-8.csv --junit curves.xml
```

The checker reads the original event log and compares all 211 CSV rows independently of the browser export code. It expects the 13 canonical, unquoted fields from this version of the lab. Keep the original decimal precision. The last three fields contain the event name, native time and offset only on the first published row at or after a transition. An event exactly on the grid has offset zero.

For a negative control, copy the CSV and change the opening offset in row 64 from `1.75` to `0`. All three pressure curves stay identical. The checker reports `sample_offset_ms`, exits with code 1 and links the failed row to its reference view. JUnit includes every failure. The command prints up to ten. A matching file exits with code 0. Invalid input, invalid options and existing output paths return 2.

## Take the lab offline

On the hosted site, choose **Save offline lab**. The host pauses playback, verifies the portable bundle and saves the selected window, signal settings and fault in a single HTML file. Reopen it in a recent desktop browser, even with the network disconnected. The 3D views, recorded evidence, scan, JSON imports, CSV and CLI handoff remain available. The copy button creates a link to the public web version. Regression studio and source links go online only when opened.

For a generic copy from the checkout, use `python3 tools/build_organ_offline.py` and open `build/ECG-Organ-Replay.html`. The builder uses only the Python standard library. Its output contains the required JavaScript modules, 3D assets, license notices and two QNX recordings. A SHA-256 check binds the archive to its loader. An entirely replaced file still requires an independent trust check. The browser needs JavaScript, Web Crypto and gzip streams.

## Find every hidden case in these windows

Choose **Scan all frames**. Each strip covers one recorded window. Select a row, drag its cursor or use the arrow buttons to jump between equal readouts. **Replay this frame** opens that pair in the viewer. **Export scan CSV** includes unrounded values, worker IDs, times and waveform hashes.

| QNX worker | Primary signal | One step | Adjacent pairs | Same at one decimal |
| --- | --- | ---: | ---: | ---: |
| 29540387 | Aortic pressure | 4 ms | 210 | 6 |
| 29618211 | Cerebral pressure, compliance 0.08 | 4 ms | 210 | 19 |
| 29696035 | Cerebral pressure, compliance 0.32 | 4 ms | 210 | 99 |
| 42598504 | Right volume, equal airway resistance | 20 ms | 250 | 74 |
| 42717288 | Right volume, fourfold left resistance | 20 ms | 250 | 74 |

The scanner tests every adjacent pair once and repeats each request with the correct sample. The first row in each window has no predecessor. **272 of 1,130** injected holds share the requested one-decimal value. Even two decimals leave 86 ties. Identity checks catch all 1,130 holds and accept all 1,130 clean controls. These counts describe a controlled fault campaign over the five windows. They do not estimate a real-world failure rate or device reliability.

## Swap the worker at the same time

[Open the lung routing simulation](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=routing) or choose **Swap workers**. The host expects a right-side sample from the run with four times the left airway resistance. It deliberately binds the corresponding sample from the symmetric run. The recordings come from separate QNX worker executions. The error is injected on the host.

[![Lung routing simulation with a wrong process ID at 540 ms and overlapping right volume](../evidence/organ-routing.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=routing)

| At 540 ms, row 27 | Requested | Initially displayed |
| --- | ---: | ---: |
| Left airway resistance | 4× | 1× |
| QNX worker PID | 42717288 | 42598504 |
| Right volume | 299.126057 mL | 299.126057 mL |
| Left volume for context | 143.928720 mL | 299.126057 mL |
| Waveform SHA-256 prefix | `a8a9ddc9d445` | `d042710440e7` |

1. Choose **Save readout** to export `routing.json`. Check the failure with the first command below. The file contains the requested signal and time, displayed text and selected source row. It carries no injected-fault flag or verdict.
2. Choose **Restore routing** and **Save readout** again. Save the second file as `restored.json`. The time, row, raw right volume and displayed text still match. Only `pid` and `waveform` change. The second command passes.
3. Choose **Play breath** or scrub the graph. It compares the two left-volume curves for context. The verifier tests the right readout independently. **Copy link** preserves the selected sample and routing state.
4. Run the entire recorded breath with the last command. The checker looks for exactly those two source mismatches on every injected case and a clean result on each correct binding. Use a fresh path for each JUnit report.

```sh
node tools/check_organ_replay.mjs --observed routing.json
node tools/check_organ_replay.mjs --observed restored.json
node tools/check_organ_replay.mjs --routing --junit routing.xml
```

All 251 recorded right volumes agree at full precision across the two settings, including the first row. The left volumes differ at every step. The host detected all 251 substitutions and accepted 251 correct controls. This is a separate campaign from the 1,130 adjacent pairs. A PID identifies a process within a trial. A full waveform hash binds the measurement to the recorded run. Neither establishes the authenticity of a sender.

## Debug a host cache

[Open Trace inspector](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=trace). Imagine a widget that skips a refresh whenever its label is unchanged. On each request the widget formats a number and binds a row for the graph, tooltip and evidence view. A cached number can still be right after its binding is wrong.

[![The trace inspector shows a different QNX worker despite the same right lung volume, index and time](../evidence/organ-trace.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=trace&row=23)

The example makes 16 requests per widget. The heart and brain visit the samples immediately before and at their peaks. The lung widget changes resistance while paused at 540 ms. The strip shows request order. The horizontal axis in the graph uses the selected signal's own model clock.

| Cache key | Verified | Requests with the wrong binding |
| --- | ---: | --- |
| [Text only](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=trace) | 45 / 48 | 10, 23, 44 |
| [Text + time](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=trace&key=time) | 47 / 48 | 23 |
| [Sample identity](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=trace&key=identity) | 48 / 48 | None |

1. Select **Next mismatch** to stop at request 23. The right volume agrees. The two left volumes in the graph explain why the underlying runs are different. Open **QNX source rows & CLI** to see both original guest stdout lines. **Save one readout** isolates the exact observation for a single assertion.
2. Choose **Replay in lab**, then **Restore routing**. **Back to trace** returns to the unmodified failure. For a stale heart or brain row, choose **Restore & retest**. **Inspect** reads the text and source fields actually bound to the visible panels.
3. Choose **Text + time**, then **Sample identity**. Each switch reruns all 48 requests. The final key includes worker PID, waveform SHA-256 and the row within this fixed recording window. In a continuous acquisition, include a run or window identifier so a reused PID and a reset row counter cannot alias another capture.

### From a failed job to a portable report

From the repository root, generate a capture using the [standalone Python example](../tools/host_cache_example.py). It reads the QNX recordings and implements the cache independently of the JavaScript verifier. Python 3.10+ and Node.js 22+ suffice. On Windows you can use `py -3` in place of `python`.

```sh
python tools/build_organ_offline.py
python tools/host_cache_example.py --key text --out text.json
node tools/check_organ_replay.mjs --observed text.json --html trace.html --junit trace.xml
```

The last command writes both reports and deliberately exits 1. Open `trace.html` offline in a modern desktop browser. It starts at the first mismatch. For a passing control, run the commands below.

```sh
python tools/host_cache_example.py --key identity --out identity.json
node tools/check_organ_replay.mjs --observed identity.json --junit identity.xml
```

The control exits 0. Use `--key time` for the intermediate failure. Use new output paths each time. `--html` uses the offline lab built in this checkout. Use `--template path/to/ECG-Organ-Replay.html` to select an unmodified lab you trust. Always regenerate it after editing the verifier. The report checks the embedded capture and compares freshly generated JUnit with its saved digest when it opens. The digests detect accidental changes. They do not authenticate an author.

The [browser integration check](../tools/check_trace_browser.py) also opens the report without network access, reproduces the bindings, and compares browser JSON with Python and browser JUnit byte for byte with Node. The `replay-examples` Actions artifact includes `trace/Trace-report.html`, three captures and their XML files. Playwright and Chrome are only needed for this separate integration check.

### Inspect your own capture

Choose **Open JSON** in the inspector or drop a readouts file on the Organ replay page. **Open test** accepts both replay recipes and readouts. Use the arrow keys on the strip to move by one request. **Next mismatch** and the previous button wrap. **JUnit** and **Readouts** save the full checked capture. **Offline report** on the hosted site adds the current selection and the 3D lab. The generic lab is downloaded and verified locally. No observation data is uploaded or written into a URL. Treat exported reports as copies of your data.

A local capture is never silently replaced by a corrected trace. **Try cache example** starts a separate run and **Back to file** returns to the capture. Only exact matches, one-step holds and a verified 1× → 4× lung routing substitution have a corresponding lab action. A text-only change, unknown source, future sample or larger time shift stays inspectable without inventing a cause or offering an approximate replay.

## Reply order

[Open order 36](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=order). The screen starts on A. The fifth callback brings the last B sample. The sixth brings an older lung sample. Step between callbacks five and six to check the left volume and the visible revision of each panel. **Swap last two** opens a second recorded trial. **Try frame + revision** keeps the original order and changes the publication rule.

Select **720 orders** for the smallest number of adjacent swaps that flips one check. **QNX timing** links the same step to the client PID, two 64-bit receive IDs and a trace for Perfetto. **Host test** exports a standalone renderer test. [Review the four checks and return your own results](REPLY-ORDER.md).

## Key lab

[Open Key lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=keylab). Each widget caches one sample. For each ordered pair, the first request fills the slot. The next one reuses it when every selected field matches. A wrong binding means the slot came from a different worker, waveform or row.

1. Start with **Worker PID** and **Time**. The original five recordings each have a different PID. All 474,609 within-widget pairs pass. On replay, either of two QNX workers can return any waveform. The same key now confuses **1,848** pairs out of 1,898,436.
2. At 540 ms both lung signals show **299.1 mL** on the right. The requested left volume is **143.9 mL**, but the cache still holds **299.1 mL**. **Play** or scrub to inspect neighboring samples. **Test at 540 ms** restores this case. The four regression tests always use their fixed points.
3. Select **Add Waveform**. The key now separates the signals. Try **New worker** and remove **Worker PID** to see an identical brain sample change producers. **Use sample identity** restores PID, waveform and row.
4. **32 keys** combines the row fields with the column fields. Switch between **Original** and **Replay**. Select a failing cell and **First collision** to compare the first pair a full scan would flag. The phone layout abbreviates large counts in cells. The totals above give exact counts.
5. Choose **Offline** on the hosted site to download a standalone HTML copy that opens at the current selection. **Copy link** carries only the bundled experiment and view settings. Opening a local recording disables these two actions.

### Test an application key

From the checkout with Node.js 22 or later, choose new output names. No packages are required. The first two test invocations for PID and time intentionally fail.

```sh
node tools/check_keylab.mjs --list
node tools/check_keylab.mjs --fields pid,time_ms --test focused.test.mjs --full-test sweep.test.mjs --junit focused.xml
node --test focused.test.mjs
node --test sweep.test.mjs
node tools/check_keylab.mjs --fields pid,waveform,index --full-test identity.test.mjs
node --test identity.test.mjs
```

A clean key exits 0. The CLI returns 1 for an observed collision and 2 for invalid input or output. Use `--fields none` to model one constant key. `--list` reports all combinations. The fields are `text` (one decimal), `time_ms`, `pid`, `waveform` (SHA-256) and `index` (zero-based row). Pairs never cross widget boundaries.

**Save Node test** exports four cases. **JUnit** describes the same cases and includes the total number of wrong replay pairs. **Evidence → Full Node suite** exports the standalone six-test sweep, one test per widget and scenario. Replace `cacheKey(sample)` with your application's deterministic string function. Run the file directly with `node --test`. Only run code you trust.

For example, change `sample.index` to `sample.index % 128` in the identity key. The four focused cases still pass. The full sweep catches 166 incorrect original heart pairs alone. [Compare rows 0 and 128](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=keylab&run=1&capture=3daa2b630a3fe98a&pair=replay.1.257) or choose **Evidence → 7-bit example**. Select **Alternate samples** to inspect the two poses.

Failures from a bundled sweep include a link for the first collision in each affected group. It encodes the run, a prefix of its output digest and two one-based ordinals. Original ordinals count input rows. Replay ordinals count replies. The viewer verifies the recording, checks both ordinals and displays the two stored samples. It cannot verify the developer's custom function. No function or custom key value is sent to the site. A new local recording has no public replay link.

### Why four tests work here

Each of the 32 keys is a subset of five equality checks. For any two distinct samples, a key collides if every field it uses agrees. Over these windows there are three maximal sets of agreeing fields. Each needs a distinct witness. Removing any one of these three tests lets at least one failing key through.

| Test | First and next QNX replies | Fields that still agree |
| --- | --- | --- |
| New waveform | 477 and 979 | Display, time, PID, row |
| New worker | 2,021 and 2,022 | Display, time, waveform, row |
| Next row | 201 and 203 | Display, PID, waveform |
| Exact repeat | 2,021 twice | All five |

The last test is a positive control that uses one stored reply twice. The host verifies the four verdicts against the full sweep for all 32 subsets on each load. Six keys pass both scenarios. The two smallest are PID + waveform + row and PID + waveform + time. Row and time identify one another on each uniform sampling grid here. Other sampling schedules, cache designs or transformations need separate tests.

### Inspect QNX timing

[Go to the slowest reply of run 1](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=keylab&tab=timing&call=1253). **Timing** plots each call in capture order on a logarithmic scale. Click a dot, use the reply slider or compare the other worker at the same row. **First** and **Next** return to the current test samples. P50 and P99 use nearest ranks over 2,270 round trips in the selected run.

[Run 1](../evidence/qnx-keylab.json) and [run 2](../evidence/qnx-keylab-repeat.json) used separate processes on **one QNX 8.0.0 x86pc VM**. Each replay worker served all 1,135 rows. Each run recorded 2,270 synchronous exchanges. Afterward the [native controller](../native/keylab_target.c) evaluated 32 keys for 2,373,045 ordered pairs in memory, or 75,937,440 key comparisons per run. [Python](../tools/capture_keylab.py) groups projected tuples independently. [JavaScript](../web/organ-keylab.js) counts field agreement patterns. Both check the guest totals.

```sh
python tools/capture_keylab.py --verify evidence/qnx-keylab.json
python tools/capture_keylab.py --verify evidence/qnx-keylab-repeat.json
node tools/check_keylab.mjs --fields pid,waveform,index --trace keylab.trace.json
trace_processor_shell query --format csv -f tools/qnx_keylab.sql keylab.trace.json
```

The optional last command uses Perfetto Trace Processor. [The SQL query](../tools/qnx_keylab.sql) joins two process tracks per request, checks durations and reports all three intervals in nanoseconds. The controller timestamps the call around `MsgSend`. The worker timestamps completion of `MsgReceive` and the instant before `MsgReply`. These user-space intervals include any scheduling delays. They characterize these executions only. For another run, [capture a new target recording](QNX-TARGET.md#run-two-replay-workers).

## Pair map

[Open the brain map](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=map) or choose **Pair map** in the offline lab. The horizontal axis selects the first request, the vertical axis the second. The edge profiles use the original pressures or volumes in sample order. Blue marks equal one-decimal labels. The mint diagonal repeats the same source row. Orange marks a different row returned under the selected key.

| Widget | Rows across its windows | Ordered pairs | Text only errors | Text + time errors | Sample identity errors |
| --- | ---: | ---: | ---: | ---: | ---: |
| [Heart](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=map&widget=heart&key=text) | 211 | 44,521 | 64 | 0 | 0 |
| [Lungs](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=map&widget=lungs&key=time&x=28&y=279) | 502 | 252,004 | 7,342 | 502 | 0 |
| [Brain](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=map) | 422 | 178,084 | 1,854 | 4 | 0 |
| **Total** | **1,135** | **474,609** | **9,260** | **506** | **0** |

The sweep includes every ordered pair within each widget, including transitions between its two worker recordings and 1,135 self transitions. Each pair starts with an empty cache. Every key gets two requests. This is complete coverage of two-step inputs in these recorded windows, with one slot per widget. It gives no guarantee about longer histories, other recordings or a different host.

**Why four brain mismatches?** At 344 ms both labels read 84.4 mmHg. The underlying rows hold 84.41937902 and 84.39748123 mmHg. At 756 ms the labels both read 88.5 mmHg. Either worker can populate the cache first. Select **Next mismatch** and **Swap order** to visit the four transitions. Press the arrow keys over the focused map to move one sample. Shift moves ten. Switch the key while keeping the selected pair. **Save inputs** exports the two actions. **JUnit** checks the entire selected widget.

### Check a map in CI

The [compact recording](../evidence/qnx-cache-map.json) covers 95 guest invocations. Both readers recompute the input fingerprints and compare every recorded reuse decision with the source rows. The Node command defaults to the pinned map. To check a new run, add `--verify my-map.json`. Use new output names.

```sh
python tools/capture_cache_map.py --verify evidence/qnx-cache-map.json
node tools/check_cache_map.mjs --key time --widget brain --first-failure brain.json --junit brain-time.xml
node tools/replay_cache.mjs --replay brain.json --key time
node tools/check_cache_map.mjs --key identity --junit identity.xml
node tools/replay_cache.mjs --verify evidence/qnx-cache-brain.json --trace brain.trace.json
```

The time check and the cold replay both exit 1. The first example is batch 67, pair 3,115. The 197-byte input file contains the high worker request and then the low worker request at 344 ms. A [fresh QNX process](../evidence/qnx-cache-brain.json) ran that input with the same ELF and recorded all six replies. The identity check exits 0. Its JUnit suite has one test per widget. The last command checks the separate guest recording and exports the actual timing of the six calls.

### What the compact map preserves

The [capture tool](../tools/capture_cache_map.py) runs the same [cache executable](../native/cache_target.c) on chunks of up to 5,000 pairs. For each chunk, all pairs run with one key before the next key begins. The first action of every pair resets the cache. The host checks the writer, source row and clock order of every call before creating the compact map.

The map orders widgets as heart, lungs and brain. Within a widget, the first request varies fastest. Times increase within each signal, with symmetric before obstructed and low before high. Each ASCII digit is the second reply's writer mask. Bit 0 records a reuse with text, bit 1 with text and time, bit 2 with sample identity. A reuse is correct on the diagonal. Each batch stores its guest header and raw output SHA-256. Timestamps stay in the separate raw transcripts.

The compact map can be checked offline for input and decision consistency. Rechecking all 2,847,654 message timestamps requires the matching raw transcripts. A new capture generates different timestamps and output hashes. Use its own map alongside those transcripts. [Capture the sweep on QNX](QNX-TARGET.md#exercise-every-ordered-pair).

## Reduce failure

[Inspect request 10,000](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=reduce&inspect=10000) or open **Reduce 10k requests** in the offline lab. A small reference host keeps one cache entry per widget. Every request resolves a synthetic signal and a time against the five archived QNX organ workers. The reference host decides whether to reuse a sample. The verifier independently checks the PID, waveform fingerprint, sample index, time, value and formatted label.

| Cache key | Wrong bindings in the 10,000-request run | What goes wrong |
| --- | ---: | --- |
| [Text only](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=reduce&case=stress&key=text&inspect=13&row=13&original=text) | 909 | 908 heart transitions from 840 to 0 ms, plus one switch between lung workers |
| [Text + time](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=reduce&inspect=10000) | 1 | The lung workers have exactly the same right volume at 540 ms |
| [Sample identity](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=reduce&inspect=10000&key=identity) | 0 | PID, waveform SHA-256 and row identify the source for this workload |

1. With **Text + time**, choose **Slowest**. Request 9,818 took 687.302 µs and returned the right sample. **Next failure** selects request 10,000. It took 1.640 µs and reused the binding written by request 1. The requested left volume is 143.9 mL. The returned row has 299.1 mL.
2. Choose [**Zoom in**](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=reduce&inspect=10000&zoom=9980) to inspect 21 neighboring calls. The full chart shows the peak per column. In the detail view every bar is one call, with its duration on a log(1 + ns) or linear scale. The three colors divide the bar in proportion to delivery, service and return. Click the bar or move the slider with the arrow keys. Orange marks an incorrect binding.
3. Select **Writer #1** to see the call that supplied the cached sample. The arrows follow only reads of that entry. The first read is request 12. **Last read #10,000** takes you back to the failure. **Cold replay** below stays on the reduced inputs while you inspect other calls.
4. **First only** and **Second only** each pass from an empty cache. **Both** fails under Text + time. **Try sample identity** makes both pass. The smaller timing bar below the source table comes from a separate short QNX run, when available. The original timing remains on the upper chart.
5. **Save 209 bytes** exports `requests.json`. This file holds only two requests. **Open test** accepts it on another machine. **JUnit** follows the currently selected key and trial. **QNX run** and **Perfetto** export the full measurement, including all three policies.

Each of the two inputs is necessary under this cache model. The verifier replays every request for the affected widget up to the selected failure and checks its observed binding. It retains the request that actually populated the slot and the failing request. The pair must reproduce the same incorrect binding. Neither single request can fail on a cold cache. Other hosts can have more state or different invalidation policies.

### Follow a cache entry

**Entry JSON** exports the same file from the write or any of its reads. Recreate it with Node.js on a host with the checkout.

```sh
node tools/replay_cache.mjs --follow evidence/qnx-cache-10k.json --key time --at 10000 --out entry.json
```

The QNX server reports which request wrote each entry. Request 1 supplied **909 reads**. The first 908 returned the requested sample. The last one matched the displayed value and time but needed a different worker. Under `--key identity`, request 10,000 writes a new entry and has no later reads. Repeated writes of the same sample have separate histories. Use `--batch N` to select a different cold start in a capture with several batches.

The `ecg-cache-entry/v1` report binds the write and all subsequent reads of that entry to the SHA-256 of the original QNX output. Request and batch numbers start at one. Signal rows start at zero. Each `round_trip_ns` measures send to return for that call. Each `since_writer_reply_ns` measures the interval from the writer's reply timestamp to the server receiving that read. For request 10,000 these intervals are 1,640 and 106,091,338 ns respectively. The report describes one captured schedule. `--follow` exits successfully when the evidence verifies, even if the host returned a wrong binding. Use `--replay` for a build gate.

### Generate tests from the recorded run

Run these commands from a checkout with Node.js 22+ and Python 3. Use new output names on each run.

```sh
python tools/capture_qnx_cache.py --verify evidence/qnx-cache-10k.json
node tools/replay_cache.mjs --verify evidence/qnx-cache-10k.json --key text --readouts full.json --trace stress.trace.json
node tools/replay_cache.mjs --suite full.json --key text --out cases
node tools/replay_cache.mjs --reduce full.json --at 10000 --key text --out requests.json
node tools/replay_cache.mjs --replay cases/02-lungs.json --key time --junit failing.xml
node tools/replay_cache.mjs --replay cases/02-lungs.json --key identity --junit fixed.xml
```

`--verify` checks the integrity and replay of the guest record. A correct recording can include failed bindings. `--suite` requires a match for the entire selected policy and produces `01-heart.json` (186 bytes) and `02-lungs.json` (209 bytes). `--at` uses one-based request numbers. `--replay` exits 1 for the expected time-key failure, 0 after the identity fix and 2 for invalid input. To test the two requests in the independent Python implementation, run the following commands. The second command reports the wrong worker and exits 1.

```sh
python tools/host_cache_example.py --key time --requests requests.json --out observed.json
node tools/check_organ_replay.mjs --observed observed.json
```

The `ecg-cache-sequence/v1` format accepts 1–10,000 ordered requests up to 8 MiB. It rejects readout fields or verdicts. Use `heart`, `brain/low` or `brain/high` at 0–840 ms in 4 ms steps, or `lungs/symmetric` or `lungs/obstructed` at 0–5,000 ms in 20 ms steps.

```json
{
  "schema": "ecg-cache-sequence/v1",
  "requests": [
    {"signal": "lungs/symmetric", "requested_ms": 540},
    {"signal": "lungs/obstructed", "requested_ms": 540}
  ]
}
```

For a capture from a different host, use **Reduce failure** in Trace inspector or **Test cache** in Compare builds. A single observed mismatch can lack the earlier write. In that case the browser labels a possible explanation **Generated two-step test**. The CLI requires `--generate` instead of `--reduce` to export that hypothesis. It refuses an unverified source or a failure that none of the keys reproduces. Replaying a matching pair establishes that the reference cache can produce the observation. Instrument the original host to identify its cause.

### Read the QNX cache evidence

The [C probe](../native/cache_target.c) runs three policies on the same requests in a QNX 8.0.0 x86pc guest. The [large run](../evidence/qnx-cache-10k.json) has 30,000 synchronous calls. A [separate control run](../evidence/qnx-cache.json) has 192 calls across three policies. Each policy covers the original 48 requests plus four pairs and their eight single-request controls. The two recordings have the same ELF digest. Their times are observations on this guest and workload. They do not specify a deadline or predict device latency.

The [Python reader](../tools/capture_qnx_cache.py) and [JavaScript reader](../web/organ-cache-guest.js) check the encoded input digest, executable identity, output digest, reply bindings, original cache writers and guest clock order. The first four stdout lines identify the system, ELF, input table and guest threads. Each later line has nine fields. The policy, absolute request and writer are zero-based. The source PID and row identify the archived signal. The last four integers are guest monotonic timestamps in nanoseconds. Hashes detect inconsistencies. They cannot authenticate an untrusted recorder.

Open `stress.trace.json` in Perfetto or query it using the [SQL file](../tools/qnx_cache.sql). The table uses one-based request and writer numbers within each batch. Every verified call should produce one row.

```sh
trace_processor_shell query --format csv -f tools/qnx_cache.sql stress.trace.json
```

[Run the probe on your QNX guest](QNX-TARGET.md#replay-a-cache-failure-on-qnx) · [Inspect the offline browser and CLI checks](../tools/check_trace_browser.py)

## Compare builds

[Open the comparison](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=compare). Two simulated changes replay the same three requests against the same five-worker dataset. The primary readouts stay at 130.5 mmHg, 299.1 mL and 86.2 mmHg across all three captures. A score alone hides a new error.

| Request | [Before](../evidence/organ-readouts.json) | [Patch A](../evidence/organ-patch-a.json) | [Patch B](../evidence/organ-patch-b.json) |
|---|---|---|---|
| Heart at 404 ms | Row 100 at 400 ms | Row 101 at 404 ms | Row 101 at 404 ms |
| Right volume at 540 ms | PID 42717288 | PID 42598504 | PID 42717288 |
| Brain at 404 ms | Pass | Pass | Pass |
| Passed | 2 / 3 | 2 / 3 | 3 / 3 |

[![The two builds both pass two checks. The right volume and time agree, but the after column points to another lung worker.](../evidence/build-comparison.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?test=compare&patch=a&row=2&side=after)

1. Toggle **Before** and **After** on the heart. The white ring moves between two adjacent source rows. **Inspect lungs** opens the new failure. The right volume agrees to all recorded digits. The plot uses the two workers’ left volumes to show which recording the readout came from.
2. With the lungs selected, choose **Save one request**. The 629-byte `request.json` includes just the two bindings. Drop it on Organ replay, choose **Open test**, or run `node tools/check_organ_replay.mjs --repro request.json`. The command reproduces the lung failure and exits 1. A single request cannot establish that a whole build passed.
3. Choose **Try Patch B**. The right volume now comes from the requested worker. The three primary labels still look identical.

For your own builds choose **Open files**. Provide a [readouts JSON](#instrument-a-different-host) from each run. Captures need the same signal and requested model time at each position. Repeated requests are paired by file order. A change of displayed time, worker or waveform is a test result. A change of *requested* signal, time or count makes the inputs incomparable.

Run each command independently from the checkout. Use fresh output paths. The two Patch A commands should return 1. The Patch B command should return 0.

```sh
python tools/build_organ_offline.py
node tools/check_organ_replay.mjs --compare evidence/organ-readouts.json evidence/organ-patch-a.json --first-failure first.json --junit a.xml --html compare.html
node tools/check_organ_replay.mjs --repro first.json --junit one.xml
node tools/check_organ_replay.mjs --compare evidence/organ-readouts.json evidence/organ-patch-b.json --junit b.xml
```

The checker independently validates both sides. JUnit counts every failure in the candidate, including existing failures. `--first-failure` writes just the first failing candidate request and its baseline binding. A passing build creates no failure file. Invalid inputs or output errors exit 2.

The hosted page processes the captures locally. **Offline report** includes both captures and the selected row. On open the viewer checks the report and recomputes the JUnit digest against the bundled QNX data. The digest checks consistency and cannot authenticate a device. Share the single request if you want to omit other observations.

[CI](../tools/check_trace_browser.py) captures the stale and restored panels in an offline browser. To reconstruct Patch A it substitutes the single readout exported by **Swap workers** into the restored set. CI checks all three inputs against the fixtures, compares the browser and Node XML byte for byte and reopens the saved comparison. The files are in `trace/comparison/` inside the [workflow artifact](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml).

## Use the verifier in a build

Run from the checkout with Node.js 22 or newer. The CLI uses the bundled recordings and the same [comparison code](../web/organ-data.js) as the browser. It needs no install, device or API key.

```sh
node tools/check_organ_replay.mjs --scan --junit scan.xml
node tools/check_organ_replay.mjs --demo matched
node tools/check_organ_replay.mjs --demo heart
```

The scan expects detected injections and clean controls. The last command deliberately returns 1. Substitute `lungs` or `brain` for another example. The [GitHub workflow](../.github/workflows/replay-examples.yml) reruns the scan and includes the five-worker JUnit report with its downloadable examples.

For your own renderer, write [a readout file](../evidence/organ-readouts.json) or copy `readouts.json` from step 3 to the checkout. Run the first command below to check what the host presented. The second command checks an exported replay recipe against both recordings and its saved verdict.

```sh
node tools/check_organ_replay.mjs --observed readouts.json --junit observed.xml
node tools/check_organ_replay.mjs organ-replay-heart.json --junit replay.xml
```

Exit 0 means the check passed. Exit 1 means a valid test found a mismatch. Exit 2 means invalid input, an invalid recording or an output error. Use a fresh JUnit path each time. The CLI refuses to overwrite files.

### Instrument a different host

Capture the primary readout at the point where your UI binds it. Supply the requested model time separately from the row actually used. This example is deliberately stale.

```json
{
  "schema": "ecg-organ-observations/v1",
  "observations": [{
    "signal": "heart",
    "requested_ms": 404,
    "text": "130.5",
    "shown": {
      "pid": 29540387,
      "waveform": "3b92e7a973b7cff7d55ebe602c95eafd7696ed0493d5cb6d7c1e217b14a9d6d1",
      "index": 100,
      "time_ms": 400,
      "value": 130.506193
    }
  }]
}
```

Supply 1–10,000 observations per UTF-8 JSON file, up to 8 MiB. The signal is `heart`, `brain/low`, `brain/high`, `lungs/symmetric` or `lungs/obstructed`. The requested time must belong to that signal's recorded grid. The verifier independently resolves the expected worker PID, waveform SHA-256, zero-based index within the window, timestamp, full-precision value and one-decimal text. There is no fault flag in this file.

The browser captures visible panels only. A phone or expanded panel may yield a single observation. This checks the software presentation boundary. It cannot verify physical display scan-out or prove a submitted observation was captured by a particular machine.

## Read the experiment clocks

[![Pressure comparison with both response curves and a shared aortic input](../evidence/organ-circulation.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation)

- **Heart and brain.** [One cardiac worker](../native/loadstep_target.c) supplies the aortic input for [two cerebral workers](../native/cerebral_target.c). **Circulation → Follow pulse** steps through beat 8 at 145% afterload. Opening occurs at 254.25 ms. The first 4 ms grid point after opening is 256 ms. Aortic pressure peaks at 404 ms. Changing cerebral compliance from 0.08 to 0.32 mL/mmHg moves the sampled response peak from 496 to 636 ms. The 92 and 232 ms intervals are differences between model peaks. **Export curves** writes all 211 rows and the three worker IDs.
- **Guest execution.** Under **QNX evidence**, Send → Receive → Done → Reply uses the guest monotonic clock. Worker `29696035` recorded 11.578917 ms of computation and a 12.009595 ms IPC round trip for its run. Playback speed and simulated pressure timing do not change these recorded measurements.
- **Lungs.** Two [AWK worker runs](../native/ventilation.awk) use a separate five-second breath. The host checks the [captured stdout](../evidence/qnx-ventilation.json) against the displayed samples. Choose **Largest gap** at 540 ms. Changing left resistance from 1× to 4× reduces the left volume from 299.1 to 143.9 mL. The right volume stays at 299.1 mL. A different worker can therefore produce the same right-side value. Host elapsed time includes SSH and process startup.

The public site plays archived QNX 8.0.0 experiments. It validates pinned file digests after normalizing CRLF to LF. A digest detects changes relative to this checkout. For a fresh run, use the [QNX setup](QNX-TARGET.md) and [native comparison workflow](HOST-DIFF.md). All inputs are synthetic. Anatomical layers illustrate the experiments. The lungs in Circulation are a static reference. Organ replay maps the separate compartment volumes to motion. These views have no medical use.

[Heart credits](../web/HEART-CREDITS.txt) · [Lung credits](../web/LUNG-CREDITS.txt) · [Brain credits](../web/BRAIN-CREDITS.txt) · [Three.js license](../web/THREE-LICENSE.txt)

## Two clocks, one display

[Open Body replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=body). The heart and cerebral views follow one 840 ms beat sampled every 4 ms. The lungs follow a separate 5,000 ms breath sampled every 20 ms. Their phases meet again after **105 seconds**, or 125 beats and 21 breaths.

[![Cerebral, cardiac and breathing signals shown together at 101,204 ms with a coronal section and the two sample clocks.](../evidence/body-replay.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=body)

1. Choose **Guided replay** to follow the two clocks, or select a point on a trace. Use **Valve**, **Airway** or **Section** to inspect the same instant.
2. At **101,204 ms**, the beat is at 404 ms. The last published lung sample is at 1,200 ms. With the 4× resistance recording, the left volume is 235.7 mL.
3. Choose **Lock to 6 beats**. Six beats last 5,040 ms. Resetting the respiratory index on this schedule selects the 400 ms sample instead, reading 116.5 mL. The cardiac sample stays at 404 ms.
4. Use **Max error** and compare both positions. Restore timestamp selection and check the full period in **QNX evidence**.

```sh
node tools/check_clocks.mjs --ms 101204 --kit clocks.zip --sample selected.json
node tools/check_clocks.mjs --locked --junit six-beats.xml
```

The second command deliberately exits 1. It first differs at 5,000 ms and selects an incorrect row on **25,000 of 26,250** display ticks. Timestamp selection matches every reference row. To grade another implementation, extract the kit and edit `select_lung()` in the supplied C program.

```sh
cc -std=c11 -O2 clock_replay.c -o clocks
./clocks --dump > observed.txt
```

From the checkout, use `node tools/check_clocks.mjs --observed observed.txt --junit observed.xml` with the actual path to the dump. Each row lists the time in milliseconds, beat index, reference lung index, six-beat lung index and selected lung index. Indices start at zero. The tool checks every input column before grading the last one.

The [QNX program](../native/clock_replay.c) creates separate cardiac and respiratory producers. A collector releases each logical tick with `MsgReceive` and `MsgReply`. Each of the [two target runs](../evidence/qnx-clocks.json) covers 26,250 cardiac and 5,250 respiratory messages. Reproduce with `python tools/capture_clocks.py --qnx-ssh TARGET_ALIAS --out repeat-clocks.json` on a configured QNX SDP 8 host with an x86-64 QNX 8 target. Guest runtime is separate from model time.

The processes publish row indices. The host looks up the recorded synthetic signals and animates the anatomical reference. Flow highlights and deformations are illustrative. For packet faults involving the same clocks, try [Sensor lab](SENSOR-LAB.md).
