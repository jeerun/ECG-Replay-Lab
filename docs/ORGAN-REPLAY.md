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

Supply 1–10,000 observations per file. The signal is `heart`, `brain/low`, `brain/high`, `lungs/symmetric` or `lungs/obstructed`. The requested time must belong to that signal's recorded grid. The verifier independently resolves the expected worker PID, waveform SHA-256, zero-based index within the window, timestamp, full-precision value and one-decimal text. There is no fault flag in this file.

The browser captures visible panels only. A phone or expanded panel may yield a single observation. This checks the software presentation boundary. It cannot verify physical display scan-out or prove a submitted observation was captured by a particular machine.

## Read the experiment clocks

[![Pressure comparison with both response curves and a shared aortic input](../evidence/organ-circulation.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=circulation)

- **Heart and brain.** [One cardiac worker](../native/loadstep_target.c) supplies the aortic input for [two cerebral workers](../native/cerebral_target.c). **Circulation → Follow pulse** steps through beat 8 at 145% afterload. Opening occurs at 254.25 ms. The first 4 ms grid point after opening is 256 ms. Aortic pressure peaks at 404 ms. Changing cerebral compliance from 0.08 to 0.32 mL/mmHg moves the sampled response peak from 496 to 636 ms. The 92 and 232 ms intervals are differences between model peaks. **Export curves** writes all 211 rows and the three worker IDs.
- **Guest execution.** Under **QNX evidence**, Send → Receive → Done → Reply uses the guest monotonic clock. Worker `29696035` recorded 11.578917 ms of computation and a 12.009595 ms IPC round trip for its run. Playback speed and simulated pressure timing do not change these recorded measurements.
- **Lungs.** Two [AWK worker runs](../native/ventilation.awk) use a separate five-second breath. The host checks the [captured stdout](../evidence/qnx-ventilation.json) against the displayed samples. Choose **Largest gap** at 540 ms. Changing left resistance from 1× to 4× reduces the left volume from 299.1 to 143.9 mL. The right volume stays at 299.1 mL. A different worker can therefore produce the same right-side value. Host elapsed time includes SSH and process startup.

The public site plays archived QNX 8.0.0 experiments. It validates pinned file digests after normalizing CRLF to LF. A digest detects changes relative to this checkout. For a fresh run, use the [QNX setup](QNX-TARGET.md) and [native comparison workflow](HOST-DIFF.md). All inputs are synthetic. Anatomical layers illustrate the experiments. The lungs in Circulation are a static reference. Organ replay maps the separate compartment volumes to motion. These views have no medical use.

[Heart credits](../web/HEART-CREDITS.txt) · [Lung credits](../web/LUNG-CREDITS.txt) · [Brain credits](../web/BRAIN-CREDITS.txt) · [Three.js license](../web/THREE-LICENSE.txt)
