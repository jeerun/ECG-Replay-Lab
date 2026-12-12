# Find an old sample behind the same number

[Open Organ replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab) · [Follow a pulse](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation) · [Run from source](../README.md#run-it)

A new renderer can pass a screenshot test while drawing the wrong sample. At 404 ms the recorded aortic pressure is 130.511639 mmHg. The preceding row is 130.506193 mmHg. Both render as **130.5**. A useful regression test needs to know which row the renderer used.

## Reproduce a four-millisecond error

1. Open [the recorded lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?beat=404&breath=540&arm=high&preset=obstructed). Select **Heart** and **Inject stale frame**. The host holds the previous row for that readout. The requested cursor stays on 404 ms. The 3D model and displayed values use 400 ms.
2. Choose **QNX evidence**. Find worker `29540387`, the selected row `heart.beats[7].samples[100]` and the four guest timestamps. Compare the raw values in [the archived pressure runs](../evidence/qnx-circulation-live.json).
3. Expand **Reproduce this test in CI** and choose **Save visible readouts**. Close the evidence panel and choose **Export test**. These two files serve different purposes.
4. Select **Restore & retest**. The requested and displayed samples now agree. The rounded pressure still says **130.5**. **Copy replay link** saves the sample positions and settings, including any active fault.

[![The scanner marks pairs with the same rounded display in orange.](../evidence/organ-scan.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab)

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
