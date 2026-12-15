# Test packet delivery in your application

[Run a live browser test](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery) · [Compare two screens](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bug) · [Open your data](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=file)

A monitor shows the latest value it receives. When packet 71 arrives after 72, should the screen go back to 71? A firmware team can test delivery and a UI team can test what the receiver did about it. Only sequence numbers and timestamps are needed.

## Try it in under a minute

1. In the simulation, select **Run live test → Inject delay**. The browser sends generated messages over a local `MessageChannel`, delays one and measures the actual arrival times. The capture stops when that message returns.
2. Read **If unchecked** and **With guard**. The first assumes a receiver that displays every arrival. The second keeps the last accepted number. Neither is a measurement of a physical display.
3. Raise **Time limit** from 100 to 500 ms. A packet can be under the new limit and still out of order. Select points on the graph, move the slider or use the arrow buttons.
4. Choose **QNX example → Compare fix**. Both input streams have the same late packet. One screen went back to 71. The second kept 72. Switch between **Transport** and **Display** to see why one check still fails.
5. Select **View IPC** to inspect the sender, monitor, decision and native request time. **IPC timing → Browser to QNX** opens the result of a separate browser capture sent to a QNX guest.

The [3D anatomy and wrist study](SIGNAL-LINKS.md#test-a-wrist-fix) use recorded synthetic signals. The live test creates fresh local messages. QNX examples in the public viewer are saved runs. On a configured local installation, **Run on QNX** executes a new native test.

## Review test results

Open [Build check](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=limit) from the simulation. **See trigger** selects the out-of-order packet that the example application held. **Jump to error** returns to the missed update. Select a column or use the arrow keys. The horizontal axis counts arrivals in receive order. The vertical steps show the ordering of displayed IDs within this window, including wrap. A cross means the display differs from the guard. The long strip marks errors across the full run.

**20K packets** reconstructs the synthetic CSVs and checks their SHA-256 digests against both [Windows and QNX runs](../evidence/qnx-receiver-limit.json). **Show corrected build** selects the other recorded run. **Get C test** includes the original input, generated C test, receiver headers and local CMake and Node.js examples. **Counter wrap** uses the original CTest output from the [screen library](../examples/packet-timing/cmake). The two cases deliberately introduce application errors.

### Check a team's own files

Choose [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results) and select the JSON receipt and CSV files together. The viewer matches CSVs by digest, so duplicate names from different directories work. Analyze only packet metadata. Files stay in the browser.

| Test producer | Files to select | Release check |
| --- | --- | --- |
| [CTest](#test-an-existing-cmake-library) | `host.json` + `host.csv` or `qnx.json` + `qnx.csv` | All display decisions must match. |
| Two CTest builds | Open one pair and choose **Add second build**. Or choose all four files. | JSON selection order sets Before and After. **Swap builds** reverses them. Only After must pass. |
| Host and target via CTest | One host pair and one QNX pair from the same test | The viewer assigns roles from the receipts. Both must pass. Two identical wrong results fail. |
| [Python receiver test](#test-your-c-function-from-a-checkout) | `receiver.json` + `host.csv` and also `qnx.csv` when the guest ran | Every tested platform must pass. Use `receiver.json` for this format. |

For a first run, select **Get CMake example → How to create your first test files**. The three commands work from the extracted directory. With just a CSV, use **Open one CSV** or **Compare CSVs** to rescore the log without verifying a build receipt.

**Save report** creates a printable HTML summary with no scripts or external assets. **Test results** saves the display logs, receipts, JUnit XML per build, Markdown for code review, a machine-readable verdict and the HTML. A paired check includes `changes.csv` with all mismatches. Share only with the owners of those logs.

### Match the test executable

After rebuilding a library, an old report can still show a pass. In **My results**, select **Check program** and choose the test executable produced by that build. Use the linked CTest program, for example `ecg_screen_rollover` or `ecg_screen_rollover.exe`. A different build, a different test or a stripped copy can have a different SHA-256.

The browser hashes the selected program locally. It never runs the file, uploads it or adds it to the report. A mismatch pauses exports. Choose the right file or remove the optional check to review just the logs. The HTML marks individual matches and the JSON exposes `program_verified` per build. A match means the file digest agrees with the receipt. It cannot authenticate the receipt or establish which machine ran the program.

### Check the same output in CI

Run these commands from a checkout or the [extracted CMake example](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip) with Node.js 22.12+ and new output filenames.

```sh
node tools/review_build.mjs --ctest evidence/qnx-ctest/rollover-bug.json --after evidence/qnx-ctest/rollover-fixed.json --input examples/packet-timing/rollover.csv --markdown review.md --html review.html --json review.json
node tools/review_build.mjs --example limit
node tools/review_build.mjs --example fixed
```

The expected exits are 0, 1 and 0. The second command identifies CSV line 20001, where the QNX application missed #20000. Exit 2 means the inputs are incomplete, inconsistent or unreadable, or the output cannot be written. A failing display check still produces reports. Use `--changes changes.csv` for the full difference list.

For a real project point `--ctest` and optionally `--after` at your build receipts with adjacent CSVs of the same stem. For a run of `tools/check_receiver.py` use `node tools/review_build.mjs --receiver host-check/receiver.json --input examples/packet-timing/bug.csv`. The command reads logs and regenerates the C test in memory. It never executes a program from the results directory.

The verifier checks each output CSV byte for byte, rebuilds `test_receiver.c` from the numeric arrivals and limit, scores every decision and compares the verdicts. Keep CSV line endings unchanged. If the original capture included a prior display column, the outputs alone cannot prove its input hash. Use **Verification details → Check original CSV** or `--input` to verify the canonical input. The platform and program digests are claims in the receipt. These files are unsigned, so establish their origin through your own CI or rerun the tests on a trusted target.

For CTest, `--program` verifies the single program, the After program in a comparison or the QNX program in a cross-platform check. Use `--other-program` for Before or Host. Supply either or both files, up to 128 MiB each. The reviewer exits 2 before writing any report if the specified program fails to match. Python receiver tests normally keep only the program digests.

### Check builds in GitHub Actions

Use the [build check action](../actions/build-check/action.yml) after running the tests or retrieving the results into your workspace. This example expects a JSON and CSV pair from each CTest build, one original capture and the two linked test executables. It requires Node.js 22.12+ and Bash. All paths are relative to the workspace.

```yaml
- name: Check this host and QNX build
  id: display
  uses: jeerun/ECG-Replay-Lab/actions/build-check@440b9c9e8da0ea8b945d96888b7f733c5c648e3d
  with:
    ctest: runs/host/host.json
    after: runs/target/qnx.json
    input: tests/rollover.csv
    require: host-qnx
    program: runs/target/ecg_screen_rollover
    other-program: runs/host/ecg_screen_rollover
- name: Read the display verdict
  if: always() && steps.display.outputs.reports != ''
  env:
    REPORTS: ${{ steps.display.outputs.reports }}
  run: cat "$REPORTS/review.json"
```

- **Require both platforms** with `require: host-qnx`. Two host builds or a missing QNX result stop the job. Use `require: qnx` when a single QNX result is enough. The same options work with `--require` on the CLI.
- **Compare versions** by supplying two CTest receipts from the same platform. The second build must pass. For a host and QNX pair the order is irrelevant and both must pass.
- **Review a Python run** by replacing `ctest` and `after` with `receiver: runs/receiver.json`. Keep the matching `host.csv` and optional `qnx.csv` next to it. Omit program paths when the binaries are unavailable. The report distinguishes recorded digests from checked files.

The action returns `verdict` (`pass`, `fail` or `invalid`), `gate`, `line`, `programs-matched` and `reports`. For a valid review it writes `review.md` to the job summary and saves HTML, Markdown and JSON in the runner’s temporary directory. A display failure still produces these files. With `input` the first failing row is annotated in the capture. Invalid results do not produce reports. The summary can contain packet IDs and digests. Use synthetic or approved test inputs.

The [project workflow](../.github/workflows/replay-examples.yml) builds a fresh Linux CTest executable, compares its output to a recorded QNX run, and checks that a different executable cannot produce a passing report. See [the packet action](#github-actions) if you only have CSV logs.

## Run the same receiver on a host and QNX

[Open the recorded comparison](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=target). **Show C change** explains the failure. **Try corrected build** switches to the second recorded run. **Platform kit** includes the inputs, two headers, exact test source, observed CSVs and run records. No toolchain is needed to inspect the result.

| Arrival | Host | QNX with the application fault | QNX after correction |
| --- | --- | --- | --- |
| #70 | 70 | 70 | 70 |
| #72 | 72 | 72 | 72 |
| #71 arrives late | 72 | 72 | 72 |
| #73 | 73 | **72** | 73 |

The [negative control](../examples/packet-timing/stuck-on-target.h) deliberately leaves the application paused after the first hold in the `__QNXNTO__` branch. This isolates a failure that a host build alone cannot exercise. The corrected code evaluates each arrival. The same C source was compiled for Windows x64 and QNX 8.0.0 x86-64 in each run. The [platform records](../evidence/qnx-delivery.json) tie the two receiver headers, frozen C test, executable hashes and observed outputs together. This test checks application decisions. Use [View IPC](#run-on-a-qnx-guest) for separate message timing measurements.

**Already building a library?** [Connect your CMake target](#test-an-existing-cmake-library) once. Every capture gets a separate CTest entry.

### Test your C function from a checkout

Start with a local run. Use Python 3.11+, Node.js 22.12+ and a C11 compiler on PATH or in `CC`. Use a fresh output folder for each invocation.

```sh
python tools/check_receiver.py --input examples/packet-timing/bug.csv --out host-check
```

`host-check/host.csv` contains the new receiver's output. `host-check/host-changes.csv` shows the fix at line 4. A three-column input also works. The optional fourth column records the previous display for comparison. The callback receives only the sequence, send time, receive time and limit.

To test your own build, edit `receive_packet` in the kit's `receiver.h` and pass `--receiver path/to/receiver.h`. Use a self-contained header. This command compiles and executes C code. Run only trusted headers on a development host and an isolated test target. The hosted page never accepts C source for execution.

With a [configured QNX guest](#run-on-a-qnx-guest), replace `lab-guest` with your SSH alias. Run each command separately. The first intentionally exits 1. The next exits 0.

```sh
python tools/check_receiver.py --input examples/packet-timing/bug.csv --receiver examples/packet-timing/stuck-on-target.h --qnx-ssh lab-guest --out fault
python tools/check_receiver.py --input examples/packet-timing/bug.csv --qnx-ssh lab-guest --out corrected
```

The command generates a fresh test from validated packet numbers and timestamps. It builds the test on the host, cross-compiles it with `qcc` and checks the transferred program digest on the guest. Both runs start with empty state. The executable contains the fixed inputs. Keep it and the reports inside your test environment. `--budget-us` sets the limit in microseconds (default 100000). `--ssh-config` selects a local SSH config.

| Output | What to inspect |
| --- | --- |
| `receiver.json` | Overall verdict, first platform difference, source hashes and executable hashes. Host-only runs leave the QNX and agreement fields null. |
| `host.csv` and `qnx.csv` | Every display decision. Use [Compare builds](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files) with host first. |
| `platform-changes.csv` | Every arrival where either build misses the reference. `same_display` can be 1 when both are wrong. |
| `host.xml`, `qnx.xml` and the corresponding JSON files | JUnit and detailed results for each platform. A four-column input also produces changes against the previous display. |
| `platform.html` | Optional offline comparison with Host and QNX labels. First run `python tools/build_organ_offline.py` and add `--html` to the receiver command. Each platform also gets a standalone report. |

QNX files and the platform comparison appear only when a target is selected. Exit 0 requires every tested build to match the reference. Exit 1 means a display mismatch. Exit 2 covers input, build, execution or verification errors. Two builds agreeing with each other is insufficient to pass. An imported HTML report labels its sides for convenience. The labels alone cannot establish which hardware ran a test.

### Reproduce the 20,000-packet boundary

The [generator](../examples/packet-timing/make_limit.py) swaps two adjacent arrivals just before the final packet. The deliberate target fault appears **once**, at CSV line 20,001. The [recorded results](../evidence/qnx-receiver-limit.json) show 20,000 on the host and 19,999 on the QNX display. Removing `--receiver` in a new output folder gives 20,000 matching decisions. The [automated test](../tests/test_delivery_receiver.py) also regenerates and verifies both CSV digests with JavaScript.

```sh
python examples/packet-timing/make_limit.py limit.csv
python tools/check_receiver.py --input limit.csv --receiver examples/packet-timing/stuck-on-target.h --qnx-ssh lab-guest --out limit-fault
```

### Isolate a receiver failure

[Try the 20,000 → 3 reduction](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=isolate). **Replay search** shows the four trials after the full run. Uncheck a packet to see what happened without it. **Show corrected build** keeps your selection. **Copy link** shares the example selection and version.

[![The last column shows Windows advancing to 20000 while the QNX application stays at 19999.](../evidence/qnx-isolation.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=isolate)

| Source line | Arrival | Age | Expected action | Windows | QNX app | Corrected QNX app |
| ---: | ---: | ---: | --- | ---: | ---: | ---: |
| 19999 | 19999 | 2 ms | Display | 19999 | 19999 | 19999 |
| 20000 | 19998 | 4 ms | Hold the newer packet | 19999 | 19999 | 19999 |
| 20001 | 20000 | 3 ms | Resume | 20000 | **19999** | 20000 |

The last arrival reveals a deliberate error in the application's target-only branch. With only the first two arrivals, the frozen app still looks correct. Remove either earlier arrival and the hold never happens.

We ran all seven nonempty selections in arrival order with two headers on Windows x64 and a QNX 8.0 x86-64 guest. Only the original QNX application with all three packets failed. Node and the browser verify the [saved results](../evidence/qnx-isolation.json), reconstruct the original lines and C tests and rescore the 28 display streams. Use [Check program](#match-the-test-executable) with a local binary to verify its identity separately.

#### Run the reduction without QNX

Select **Run locally → Developer tools** in the example, download [the standalone developer tools](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip) or use a checkout. From the extracted directory, with Python 3.11+, Node.js 22.12+ and a C11 compiler, run the following command.

```sh
python tools/isolate_receiver.py --example --out isolated
```

Open `isolated/isolation.html`. This version deliberately pauses a **host** receiver. It uses the same 20,000 synthetic arrivals and a fresh reference control. Add `--qnx-ssh lab-guest` for the target-only version, choosing a new output folder.

#### Verify the example offline

From the checkout, use Node.js 22.12+ and new output paths.

```sh
node tools/check_isolation.mjs --zip isolated.zip
node tools/check_isolation.mjs --mask 5 --fixed --zip two-packets.zip
```

For `--mask`, add 1 for the first arrival, 2 for the second and 4 for the third. The default is 7. The ZIP contains a CMake project, both headers, the chosen version as `receiver.h` and the selected results. See `START HERE.txt`. The command exits 0 when the recordings match, including the expected failure, or 2 for invalid evidence or an output error.

#### Reduce a failure in your own code

Use the [host toolchain](#test-your-c-function-from-a-checkout) and a trusted, self-contained C header. Each trial compiles and runs code. The first example checks a local callback and a proposed fix. The second uses the generated `limit.csv` above and a [configured QNX guest](#run-on-a-qnx-guest).

```sh
python tools/isolate_receiver.py --input packets.csv --receiver receiver.h --corrected candidate.h --out local-failure
python tools/isolate_receiver.py --input limit.csv --receiver examples/packet-timing/stuck-on-target.h --qnx-ssh lab-guest --compare-guard --subsets --out target-failure
```

Each run starts from empty state. The reducer preserves packet order and timestamps. A prior display column never enters the receiver. Use `--budget-us` to change the default 100 ms limit. The search preserves the first mismatch's original line, packet number, expected display and observed display. In QNX mode, the host must also pass. Inconsistent output on a repeated input stops the run.

| File | What to do |
| --- | --- |
| `isolation.html` | Open the standalone summary. Check the first wrong display and the search history. |
| `regression.zip` | Share a clean reference receiver, reduced input, results and original line mapping. The archive omits application headers and binaries. Review the packet metadata before sharing. A reduction may retain every row. |
| `reduced/review.html` | Inspect the failing run. You can also load `receiver.json` and its CSV outputs from this directory in [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results). |
| `control/review.html` and `full-control/review.html` | Inspect the replacement on the retained input and on the entire original capture. |
| `validation.html` | Read the combined verdict, the first errors and a map of the entire run offline. |
| `validation.json` | Privately recheck both versions and inputs. This file contains **all** timestamps and display observations. |
| `validation-summary.json`, `validation.md`, `validation.csv` and `validation.xml` | Read the machine summary, Markdown report, changed displays and JUnit results. |
| `subsets.json` | With `--subsets` and at most four retained rows, inspect every nonempty selection. |

The reducer tries short windows ending at the first error, then removes groups of rows. `--trials` limits the search to 32 probes by default, up to 256. Capture, confirmation, controls and optional subset runs are separate. The report says when the trial limit prevented a complete check. A completed check means removing any single retained arrival loses this exact failure. Other smaller combinations may exist.

With a replacement, the reducer exits 0 only when the original failure reproduces and the replacement passes **both** inputs on every tested platform. Either test failing returns 1. Without a replacement a successful reproduction returns 0. Invalid files, setup errors and an original that does not reproduce return 2. For a single build use `tools/check_receiver.py`.

### Test a fix on both inputs

[Open Test a fix](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate). The first patch fixes the original failure at #20000. Both builds pass the three retained packets. In the full replay the Windows app passes, but the trial QNX app displays #255 at #256. **Next error** takes you to #512. **Show corrected build** keeps the cursor on the same arrival. **Original failure** returns to the old error.

[![The 20,000-packet test shows all 78 errors on QNX and zooms in on the stale display at packet 256.](../evidence/qnx-fix-check.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate)

| Recorded C test | Windows | QNX 8.0 x86-64 guest |
| --- | --- | --- |
| Original, 20,000 arrivals | Pass | 1 error at #20000 |
| Trial replacement, reduced 3 | Pass | Pass |
| Trial replacement, 20,000 | Pass | 78 new errors, #256 through #19968 |
| Corrected receiver, both inputs | Pass | Pass |

The [trial header](../examples/packet-timing/slot-zero.h) deliberately skips a valid update whenever its 8-bit slot counter wraps to zero. The fault is in the example application. The guest runs a native C test with the same input and frozen expectations as the host. The browser replays these **recorded** outputs. The chart maps the distinct display values in the current window to ordered levels. Amber marks on the overview indicate one or more errors. The counter counts every wrong display.

**Get C test** exports the independent test of the first 256 arrivals. Expand **See the C change** for the 255 and 257 alternatives. All three prefixes ran from empty state with both headers on both platforms. The trial passes at 255, fails at 256 and still has one mismatch at 257, even though its last display is correct again. The guard passes all three.

#### Recheck the recordings or run new tests

```sh
node tools/check_fix.mjs --example trial --require-qnx --html trial.html --zip test.zip --prefix 256
node tools/check_fix.mjs --example guard --require-qnx --html verified.html --capture validation.json
python tools/isolate_receiver.py --example --trial-fix --out host-trial
```

The first and third commands deliberately exit 1. The middle command exits 0. The Python example exercises the failure on your host. Add `--qnx-ssh lab` with a configured QNX guest to activate only the target branch. To record both synthetic versions and all six prefix runs afresh, use `python tools/record_fix_examples.py --qnx-ssh lab --out recordings`. It writes a new directory and leaves the published [recordings](../evidence/qnx-fix-validation.json) unchanged.

#### Use the results of your own build

```sh
python tools/isolate_receiver.py --input packets.csv --receiver old.h --corrected new.h --out work
node tools/check_fix.mjs --input work/validation.json --original old.h --candidate new.h --packets packets.csv --junit results.xml
```

Open `work/validation.json` in [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results) or **Open validation.json**. The browser checks the file locally. **Check files** compares either C header with both runs after normalizing Windows line endings. To verify a separate input file, select its CSV with the validation and optional QNX logs or choose **Check files → Choose input CSV** later. The check covers every arrival, the original column layout and the canonical CSV digest. A mismatch pauses report export until you choose the right file or remove the optional check. Header checks do not run source. Use the same CLI command with `--require-qnx` for a saved host and QNX pair. Missing evidence or a mismatched source file exits 2. Reports identify the executable hashes supplied by the runner. A digest comparison alone cannot attest who built a program or where it ran.

The build check action can verify the same result after your trusted job has generated the files. Check out this project alongside your application or pin the action to a reviewed revision. Here the project is checked out into `lab` and all other paths are relative to the workspace.

```yaml
- name: Verify the replacement
  uses: ./lab/actions/build-check
  with:
    validation: work/validation.json
    input: packets.csv
    original: old.h
    candidate: new.h
    require: host-qnx
```

The `validation` gate reports the number of matching headers in `headers-matched`. It annotates the original CSV line for a failed replacement, mapping a reduced error back to the full input. The runner saves `review.html`, `review.json`, `review.md` and `review.xml`. Review summaries contain packet IDs and hashes. Keep complete captures and raw validation files in your trusted environment.

### Distinguish a valid zero from a blank display

[Download the rollover files](https://ecg-replay-lab.pages.dev/downloads/receiver-zero.zip) or choose **Rollover files** in [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results). This separate recording uses a 37,500 µs age limit. The first arrival misses it by one microsecond. The second lands exactly on the limit. Both replacement headers pass this two-packet regression test.

1. Extract the ZIP. Choose the four files inside **Trial** together. The browser checks the original CSV, the validation and two QNX runs. The trial app mistakenly treats sequence zero as blank on the target.
2. At arrival 130, the counter wraps from 4294967295 to 0. The trial returns a blank display. **Next error** visits a duplicate, a reordered packet and a reversed send timestamp. Each should keep zero on screen. In **Timing data**, `-` means blank and `0` is a valid display.
3. Select **Check files**. Choose `Source/trial.h` for the candidate and `Source/original.h` for the original. Try `Source/fixed.h` as the trial candidate to see how a mismatched header pauses exports.
4. **Clear files** and choose the four files in **Fixed**. All 513 displays match in both QNX runs. The corrected code uses the validity flag independently of the sequence value.

The archive includes CLI commands and instructions for reproducing the application branches on a host without a QNX guest. The host exercise reproduces display decisions. Recording new message timings requires QNX.

### Compare QNX reply times

[Start at #256](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&timing=1). The trial returned #255 in 1.451 µs. The corrected build returned #256 in 1.467 µs. Select **Max** on the trial graph to jump to [#9335](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&timing=1&packet=9335). That reply took 869.415 µs and displayed the correct value. Timing cannot tell you whether an update was missed.

[![The same 20,000 arrivals on two QNX builds. Amber marks 78 missed trial displays. The corrected build matches every expected value.](../evidence/qnx-receiver-timing.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&timing=1)

- Each dot represents a round trip. The horizontal axis follows CSV arrival order. Both plots use the same logarithmic scale in microseconds. Amber marks a display mismatch. **Next error** moves the shared cursor to the next mismatch. **Run 2** keeps the same arrival and switches both builds to their second recording.
- Select a dot, drag across a plot or use the slider and arrow keys. The bars split the selected reply into three intervals using the four application timestamps. Their lengths use the slower of the two selected replies as the scale. The guest clock includes scheduling. Packet age comes from the replay input.
- **View message** opens the original build at the selected arrival. **Copy link** shares only a built-in example, run, view and arrival. The public replay contains synthetic inputs and measured QNX VM timings.
- In **My results**, open a validation and two matching logs, then choose **Compare timing**. Here the graphs show two runs of your own program. Link sharing is unavailable. **Timing data** exports the two visible recordings as a single CSV with nanosecond intervals and one row per arrival. Treat this file as private.

### Follow one reply across QNX processes

[Open the recording at #256](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&packet=256). The first reply took 1.451 µs and returned #255 even though the application received #256. **Run 2** shows the same error in a different process pair. Select **Show corrected build** to check the exact same arrival. **Back to test** keeps your place on the display graph.

[![Two QNX processes exchange packet 256. The application receives 256 but replies with 255.](../evidence/qnx-receiver-trace.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1&packet=256)

In the [native probe](../native/receiver_ipc.c), a client submits only an ordinal, sequence number and the two replay timestamps using `MsgSend`. A different process checks the sender ID and request length after `MsgReceive`, calls the selected application header and uses `MsgReply` to echo the request with its chosen display. The client verifies every request field before continuing. Each process uses `CLOCK_MONOTONIC`. The graph shows call boundaries observed by the application, including scheduling time. These measurements describe a single-vCPU QNX 8.0 x86-64 VM. The 3,000 µs packet age at #256 belongs to a separate synthetic clock.

The [saved evidence](../evidence/qnx-receiver-ipc.json) covers each build twice with 20,000 messages and twice more with the 257-message prefix. That is 81,028 round trips. For the full runs, the recorder checks all echoed packets and replies against the direct displays, then stores four unsigned LEB128 time deltas per arrival. The verifier reconstructs the complete text, including every nanosecond stamp, and checks the original SHA-256 before drawing either run. The program hash and PID pair are in **How the QNX capture works**. The two runs of each executable have different processes and timings.

```sh
node tools/check_receiver_ipc.mjs --example trial --zip qnx-probe.zip --html missed.html
node tools/check_receiver_ipc.mjs --example guard --repeat --perfetto confirmed.perfetto.json
node tools/check_receiver_ipc.mjs --example trial --short --csv first-257.csv
```

The trial commands exit 1 because the deliberate fault was reproduced. The guard exits 0. Invalid evidence exits 2. The source ZIP contains the selected C program, frozen input, receipt, displayed CSV, offline report and two process lanes in trace event format. Timing alone cannot fail the display gate.

#### Check two runs without a guest

In [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results), choose **Get sample files**. Extract the ZIP and drop the three JSON files together. **Run 2** keeps the same packet selected. Both logs reproduce all 78 errors. Select **Back to test** and **Save report** to keep a summary with the two log digests, median, 95th percentile and maximum round-trip time. **Remove logs** excludes those measurements from later reports. **Clear files** closes the local results.

To make the same three files in a clean folder inside a checkout or the [receiver kit](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip), run these commands from the project root. Each exits 1 because the trial fails on QNX. For a passing run, use `guard` and new output names.

```sh
node tools/check_fix.mjs --example trial --capture validation.json
node tools/check_receiver_ipc.mjs --example trial --capture trace.json
node tools/check_receiver_ipc.mjs --example trial --repeat --capture trace-repeat.json
node tools/check_fix.mjs --input validation.json --trace trace.json --repeat-trace trace-repeat.json --html review.html
```

#### Check an inclusive reply limit

[Inspect packet #4955](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline) or choose **All tools → Reply limit**. Both runs used the same corrected receiver on the same 20,000 arrivals. They displayed the expected value every time. With an example limit of **1 ms**, the second run had one late reply.

| Packet #4955, CSV line 4956 | Run 1 | Run 2 |
| --- | ---: | ---: |
| Send to receive timestamp | 0.788 µs | 1299.017 µs |
| Between receiver timestamps | 0.033 µs | 0.121 µs |
| Reply timestamp to return | 0.983 µs | 1.811 µs |
| **Time around MsgSend** | **1.804 µs** | **1300.949 µs** |
| Displayed sequence | #4955 | #4955 |

In run 2 the elapsed time already exceeded 1 ms at the first receiver timestamp. The four user-space timestamps span scheduling and message handling. They cannot identify the cause of the delay. Input age uses the replay CSV clock, independently of the QNX monotonic clock.

The two plots use the same logarithmic scale. Select a peak, drag the slider or press the arrow keys on it. **Late** visits arrivals over the limit in either run. **Late twice** finds a repeat at the same input row. The counts next to these controls refer to arrivals. The headline counts individual replies. Matching by arrival also works when the sequence number repeats or wraps through zero.

Choose **View run 2 trace** to inspect the slow reply, then **Reply limit** to return. **Show trial fix** switches to a receiver that met the same 1 ms limit and missed 78 display updates per run. Both checks must pass. Changing the review limit leaves the recorded behavior unchanged.

**Ask about this** opens Local AI. Try *What if the limit were 2 ms?* The preview scores the logs again without changing the active check. Choose **Apply 2 ms** to use it. Ask *Were late replies also wrong?* for a table of display and timing outcomes. Select any nonzero count to open the first matching trace. Include *run 1* or *run 2* for the breakdown from that recording. For the built-in examples, the public site also offers OpenAI to select topics. The browser calculates all numbers and resolves all trace links. Imported files and the offline viewer support local questions only.

```sh
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1000 --reply-csv replies.csv --report review.json --html review.html --junit review.xml
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1300.949
node tools/check_fix.mjs --example trial --require-qnx --max-reply-us 1000
```

Expect exits **1, 0, 1**. The first report includes `display_pass` and `reply_check`. Its `first_failure` points at the source CSV line. The second sets the limit exactly equal to the slowest observation. The third fails on the display check. Use your system's requirements to choose a limit. Two successful recordings cannot establish a worst-case bound.

The limit accepts 0.001 to 60000000 microseconds, up to three decimal places. The comparison uses integer nanoseconds. With no limit, the verdict covers display behavior only. With a limit, the two complete message logs must match the input, header, displays and reported executable, and have different log digests. A single trace, a prefix, an invalid limit or mismatched evidence returns exit 2. Use fresh output paths.

For your own run, choose **My results**, provide `validation.json` and both full `trace*.json` files, then select **Reply limit**. **CI results** contains HTML, Markdown, JSON, JUnit XML, instructions and `replies.csv`. The CSV contains sequence numbers, display decisions and relative intervals for every row. Keep those reports private. The export omits source files and raw process logs.

#### Instrument your own callback

Use the same capture, age limit and trusted receiver on a configured QNX guest. A failed replacement still produces evidence. Keep that output for diagnosis.

```sh
python tools/isolate_receiver.py --input packets.csv --receiver old.h --corrected new.h --qnx-ssh lab --out tested
python tools/trace_receiver.py --input packets.csv --receiver new.h --qnx-ssh lab --repeat --out traced
node tools/check_fix.mjs --input tested/validation.json --trace traced/trace.json --repeat-trace traced/trace-repeat.json --candidate new.h --packets packets.csv --html checked.html
```

With `--repeat`, Python freezes one input and compiles once, then runs the same ELF twice. Each run has a JSON log, display CSV, HTML report and Perfetto timeline. Open `traced/trace.html` and `traced/trace-repeat.html` if the runs disagree. For one run omit `--repeat` and `--repeat-trace`. Keep the full logs, Perfetto exports and packet files private.

**For a build check**, supply complete logs. The verifier checks the candidate header, age limit, input order and every displayed value against the direct QNX recording. A pair also needs the same reported executable hash and different log hashes. Changing a filename cannot turn a copy into a repeat. Distinct hashes alone cannot authenticate the target or prove two independent runs. Exit 2 means invalid or incomplete evidence. Exit 1 means the evidence is consistent but the receiver missed a display.

**For a shorter diagnostic**, open the validation alone, select **Attach QNX trace** and choose a matching prefix. The viewer labels the partial coverage and leaves it out of validation reports. The CLI equivalent is `node tools/check_receiver_ipc.mjs --input traced/trace.json --validation tested/validation.json`. It checks only the supplied prefix.

For an additional timing check on those same files, run

```sh
node tools/check_fix.mjs --input tested/validation.json --trace traced/trace.json --repeat-trace traced/trace-repeat.json --max-reply-us 1000 --junit timing.xml --reply-csv replies.csv
```

#### Recheck a timing failure after a new capture

Use [the four-run comparison](REPLY-LAB.md#6-compare-the-saved-failure-with-a-fresh-capture) when you have two pairs of recordings for the same QNX executable, inputs and display decisions. `tools/compare_replies.mjs` produces a self-contained report, a JSON summary and a CSV indexed by arrival. It retains an earlier failed check even if the rerun passes.

#### Require complete QNX traces in GitHub Actions

Use the files from the previous example in the same trusted workspace. The action does not run the uploaded program or contact the target. Both trace fields are optional. Adding `trace` requires a full recording. Adding `repeat-trace` requires both logs to match. A valid review sets `traces-matched` to 0, 1 or 2. The report includes the log and ELF hashes and timing summaries. Raw traces stay in the workspace.

```yaml
- name: Check both QNX recordings
  uses: ./lab/actions/build-check
  with:
    validation: tested/validation.json
    input: packets.csv
    original: old.h
    candidate: new.h
    trace: traced/trace.json
    repeat-trace: traced/trace-repeat.json
    require: host-qnx
```

To gate reply times as well, add `max-reply-us: "1000"` under `with`. The action then requires both complete recordings, writes `replies.csv` alongside the reports, and exposes `replies-over-limit` and `first-late-line`. A late reply fails the check even if every display matched. Leave the setting out to preserve a display-only verdict.

## Test an existing CMake library

[Download the source example](https://ecg-replay-lab.pages.dev/downloads/receiver-ctest.zip) or choose **Add tests to a CMake project** in [Compare builds](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files). The [same ZIP](../evidence/receiver-ctest.zip) is embedded in the offline viewer. Extract it and open `README.md`. To verify its contents against a full checkout, run `python tools/build_receiver_example.py` in that checkout.

The [example application](../examples/packet-timing/cmake) links its own screen library into two C tests. One replays a [browser delay](../examples/packet-timing/browser.csv). The other catches a counter that wraps from 4,294,967,295 to 0. A receiver that compares packet numbers with `<=` gets stuck. Run these commands at the extracted folder or repository root with a C11 toolchain, CMake 3.20+, Python 3.11+ and Node.js 22.12+.

```sh
cmake -S examples/packet-timing/cmake -B build/screen -DCMAKE_BUILD_TYPE=Release
cmake --build build/screen --config Release
ctest --test-dir build/screen -C Release -L ecg-replay --no-tests=error --output-on-failure
```

Both tests should pass. Reconfigure with `-DDEMO_WRAP_BUG=ON`, rebuild and run CTest again. Only `ecg_screen_rollover` fails. CTest prints `CSV line 5, packet 0, expected 0, displayed 4294967295`. Set the option back to `OFF` and rebuild to check the fix.

| QNX 8 guest output | Expected behavior | Mismatches |
| --- | --- | --- |
| [Delayed #16](../evidence/qnx-ctest/browser.csv) · [receipt](../evidence/qnx-ctest/browser.json) | Keep #20 on screen | 0 of 20 |
| [Counter bug enabled](../evidence/qnx-ctest/rollover-bug.csv) · [receipt](../evidence/qnx-ctest/rollover-bug.json) | Accept #0 after #4294967295 | 4 of 7 |
| [Corrected counter](../evidence/qnx-ctest/rollover-fixed.csv) · [receipt](../evidence/qnx-ctest/rollover-fixed.json) | Show #0 and later #1 | 0 of 7 |

Use [Counter wrap](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=check) to inspect the recorded correction. To compare CSVs directly, open [Compare builds](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files) and drop the two rollover CSVs into Before and After. Select **4 fixed**. These are recorded QNX runs of an example application on synthetic inputs. The development team decides whether this reference policy suits its product.

### Connect your code once

In your top-level CMake project, enable C and CTest. Include the module from a trusted checkout. Replace `my_screen` with your existing library target.

```cmake
include(CTest)
include("${CMAKE_CURRENT_SOURCE_DIR}/vendor/ECG-Replay-Lab/cmake/ECGReceiver.cmake")
ecg_add_receiver_tests(
  SUITE display TARGET my_screen ADAPTER tests/adapter.h LIMIT_US 100000
  CAPTURES tests/delay.csv tests/rollover.csv)
```

1. Adapt [these two calls](../examples/packet-timing/cmake/adapter.h) to deliver one message and read the resulting screen state. Return 1 and set `*shown` for a visible packet, 0 for a blank screen or -1 on an error. Packet 0 is a valid reading. A C++ library can expose a C interface.
2. Add a file to `CAPTURES` per scenario. Paths are relative to the calling source directory. Use distinct filenames, a single stream per file and the [CSV format](#capture-your-own-stream). Test expectations come from packet numbers, timing and the limit. The optional fourth column describes the old display.
3. Build and run CTest. Every case starts in its own process. Changing a CSV triggers regeneration at build time. Testing a changed sequence against an outdated fixture fails with a rebuild message. `BUILD_TESTING=OFF` omits the receiver targets. For a different limit, add a second suite with a different name.

The latest scored CSV and JSON receipt appear under `<build>/ecg-replay/<suite>/<case>/results/[configuration]/`. The receipt includes hashes of the input, test source, executable and log. A mismatch produces a valid log. A setup or transport error leaves the last completed result in place. Check the current CTest exit code before using a log. Keep captures, generated code, binaries and reports within the data owner's environment.

### Run CTest on QNX

Activate QNX SDP 8 and configure a separate build directory with Ninja. Replace `lab-guest` with an [existing trusted alias](#run-on-a-qnx-guest). Use `-DECG_REPLAY_SSH_CONFIG=/path/to/config` for a separate SSH config. The example uses the [QNX cross-compilation settings in CMake](https://cmake.org/cmake/help/latest/manual/cmake-toolchains.7.html#cross-compiling-for-qnx) for x86-64. When adding this to a product, select its own QNX toolchain or pass the absolute path to [our example toolchain](../cmake/qnx8-x86_64.cmake) as `CMAKE_TOOLCHAIN_FILE`.

```sh
cmake -G Ninja -S examples/packet-timing/cmake -B build/screen-qnx -DCMAKE_BUILD_TYPE=Release -DEXAMPLE_QNX8=ON -DECG_REPLAY_QNX_SSH=lab-guest
cmake --build build/screen-qnx
ctest --test-dir build/screen-qnx -L ecg-replay --no-tests=error -V
```

The host builds the linked tests. CTest sends each executable with its embedded numeric arrivals to the selected QNX 8.0.0 x86-64 guest. The guest checks the transferred binary's SHA-256 and returns the display log. The host checks every row and scores it independently. Shared libraries used by the application must already be available on that guest. Omit the SSH alias to cross-compile only. Only run trusted code on a test system.

## Compare two builds

Choose **All tools → Compare builds** or open the [QNX comparison](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=compare). One mismatch on both builds can hide a new failure. Select a CSV line to follow an arrival, or select **1 new** and **1 fixed** to jump between the two changes.

| CSV line | Packet | Before | After the first fix | Corrected |
| --- | --- | --- | --- | --- |
| 2 | 70 | 70 | 70 | 70 |
| 3 | 72 | 72 | 72 | 72 |
| 4 | 71, late | **71** | 72 | 72 |
| 5 | 73 | 73 | **72** | 73 |

The first receiver displays every arrival. The second freezes on its first hold. **Try corrected build** keeps 72 just for the late packet and accepts 73. **Inspect packet → View IPC** opens the recorded QNX request for that row. The display is a simulated receiver decision. The monitor receives only the sequence and the two timestamps.

### Run the input through your code

**No logs yet?** Open [Use my files](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files) and choose **Get starter kit**. Extract the ZIP. Compare `sample-before.csv` with `sample-first-fix.csv`. Replace the second file with `sample-corrected.csv` to see the fix. The recorded samples are synthetic.

**Have one log?** Drop it on Before and select **Receiver kit**. The kit replays the same arrivals and excludes the old display observations. With two logs the kit uses their common input. Set your limit before exporting. For a three-column CSV use **Open file → Export test**.

Inside the extracted kit, the fastest local check needs Node.js 22.12+ and no installed packages. It works in Windows PowerShell without redirecting output. Replace `receive` in `replay.mjs` to test your callback. `--save` writes a new file on both pass and mismatch. It refuses to overwrite an existing file.

```sh
node test-receiver.mjs
node test-receiver.mjs --save my-build.csv
```

For C, replace `receive_packet` in `receiver.h`. The check compiles as a single C11 file. For a QNX test guest, use `qcc -Vgcc_ntox86_64 -std=c11 -O2 test_receiver.c -o check` and run the executable there.

```sh
cc -std=c11 -O2 test_receiver.c -o check
./check
```

The included CMake project builds the same check. To reuse it from a C project that has enabled CTest, call `add_subdirectory(receiver-kit)` on the extracted directory. The generated test is called `ecg_receiver_display`. Cross-builds require a configured emulator to run automatically under CTest.

```sh
cmake -S . -B build
cmake --build build --config Release
ctest --test-dir build -C Release --output-on-failure
```

Both checks freeze the expected display at export and report the first mismatch and total number of errors. A failing input can pass the new receiver test when your code handles it correctly. Exit 0 means pass, 1 means mismatch and 2 means the test could not complete. To generate the two deliberate faults, use the following commands in a fresh folder. For C use a shell with byte-preserving redirection.

```sh
cc -std=c11 -O2 replay.c -o replay
./replay --unfiltered > before.csv
./replay --stuck > regressed.csv
./replay > after.csv
```

For an x86-64 QNX 8.0 guest use `qcc -Vgcc_ntox86_64 -std=c11 -O2 replay.c -o replay` on the SDP host and run the binary in your test guest. The [recorded output](../evidence/qnx-delivery.json) under `receiver` contains a single QNX executable digest, the source hashes and all three runs. The same evidence file contains separate monitor exchanges for each output. The [tests](../tests/test_delivery.py) compile the exported C code and compare each screen value with the guest and Node.js.

The Node.js commands below return 1 on each faulty sample and 0 for the corrected receiver.

```sh
node test-receiver.mjs --unfiltered --save before.csv
node test-receiver.mjs --stuck --save regressed.csv
node test-receiver.mjs --save after.csv
```

1. Replace `receive_packet` in `receiver.h` or `receive` in `replay.mjs` with the receiver logic under test. Each call gets the sequence, send and arrival times, and the limit in microseconds. Return what the application displays after handling the packet. See the callback for blank and error handling.
2. Build and run **without example flags** once for each version, with separate output filenames. Start each replay from an empty receiver. The fixture passes the same arrival metadata to both versions. It never passes the old screen values or the answers to the callback.
3. Open [Use my files](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files). Select or drop one CSV on each side and check the time limit. Four-column native logs are also accepted. The viewer scores both displays locally at the selected limit. **Changes CSV** includes every row where either display differed from the guard. **Offline comparison** on the hosted site keeps both traces and the selected packet in one HTML file.
4. Select **Inspect packet** to open the candidate at that line and export or recheck it. Use **Back to comparison** to return. A display test only passes when every candidate row matches. A fixed row never cancels a new mismatch.

The first three columns must match exactly in receive order. Two independent live runs usually have different timestamps. Replay one capture through both versions for this comparison. Export a new kit to change the input. The arrivals are embedded in `replay.c` and `replay.mjs`. There are no sleeps or network calls. This tests deterministic receiver decisions. Use the separate native timing test for IPC measurements.

### Compare in a build

From the repository, the first check should exit 1 and flag line 5. The second should exit 0. The optional `--html` output requires a fresh portable viewer as shown [below](#add-a-regression-check).

```sh
node tools/check_delivery.mjs --before examples/packet-timing/bug.csv --input examples/packet-timing/regressed.csv --changes changes.csv --json comparison.json
node tools/check_delivery.mjs --before examples/packet-timing/bug.csv --input examples/packet-timing/safe.csv --junit corrected.xml
```

`--before` selects the display check. Both inputs must include the observed display. The same limit applies to both. A mismatched input exits 2 before writing reports. Add `--platform` to a paired `--changes` or `--html` export when the first file is a host run and the second is from QNX. The flag changes the labels and distinguishes shared errors from different display values. The JSON `comparison` section counts new, fixed and remaining mismatches, with the first CSV line of each kind. JUnit, the optional reproduction ZIP and the exit code still describe the candidate. Keep reports within your team.

## Capture your own stream

Choose **Open file → Get C & JS recorders**. The ZIP includes the standalone C11 test, a C recorder example, a JavaScript module, a Node example and a failing trace. No account, npm package or API key is needed. Keep application measurements and personal identifiers out of these files.

Log one row per arrival in receive order. Use one sequence space, one clock and one reset epoch. The optional fourth column is the number the application left on the screen after processing this arrival. Use `-` for a blank. An asynchronously painted display needs an application-level observation point that associates the displayed number with that arrival.

```csv
sequence,sent_us,received_us,displayed_sequence
70,0,2000,70
72,24000,39000,72
71,12000,172000,71
73,180000,185000,73
```

[Bug CSV](../examples/packet-timing/bug.csv) · [Fixed CSV](../examples/packet-timing/safe.csv) · [Browser capture](../examples/packet-timing/browser.csv) · [Matching QNX result](../examples/packet-timing/qnx-result.txt)

- Three columns are enough to check delivery. Add `displayed_sequence` to check the receiver. The browser selects **Display** for four columns. Use `--check display` explicitly on the command line. The default CLI check for CSV is **Transport**.
- Timestamps are unsigned integer microseconds up to `9007199254740991`. Use a common monotonic clock. Never subtract unsynchronized device and host timestamps. Receipt must be at or after send. Ties keep file order.
- Sequence and displayed numbers are unsigned 32-bit integers. Plain ASCII decimal with no leading zeroes, padding or extra columns. Use LF or CRLF. Each file holds 1 to 20,000 arrivals, up to 3 MiB.
- The public viewer parses files in the tab. The local native buttons send numeric metadata to the configured host or guest only when clicked. A downloaded kit, log or offline replay contains those numbers and times. Keep it in an appropriate location.

### JavaScript

Run `node record.mjs > observed.csv` in the extracted kit to write the four-row example. For a fresh measurement, pass a stamp along with a message in your own application. Keep both calls to the clock in the same time domain.

```js
import {createPacketRecorder} from "./packet-recorder.mjs";

const trace = createPacketRecorder({display: true});
const stamp = trace.mark(71);                // Record at send
// Deliver the message and its stamp through the system under test.
const arrived = trace.now();                 // Capture immediately on arrival
const shown = receiver.handle(stamp.seq);    // Application returns the displayed ID or null
trace.add(stamp.seq, stamp.sent, arrived, shown);
// After the run, save trace.csv() as observed.csv.
```

Use `createPacketRecorder()` and omit the fourth argument to measure transport alone. `trace.size` reports how many arrivals are saved. The recorder rejects overflow. Create a new recorder when the stream resets.

### C11

Build the recorder example with `cc -std=c11 -O2 record.c -o record`. Run `./record > observed.csv`. For an instrumented test build, define `ECG_DELIVERY_LIBRARY` before including `delivery.c`. Collect structs in a bounded buffer and flush it outside the timing-critical path.

```c
#define ECG_DELIVERY_LIBRARY
#include "delivery.c"

static struct delivery_record rows[1024];
static size_t used;

int observe(uint32_t id, uint64_t sent_us, uint64_t received_us,
            int visible, uint32_t on_screen) {
    if (used == sizeof rows / sizeof rows[0]) return -1;
    rows[used++] = (struct delivery_record){id, sent_us, received_us, visible, on_screen};
    return 0;
}

int save(FILE *out) {
    return delivery_write_csv(out, rows, used, 1);
}
```

Use one owner for the buffer. Set `visible` to 0 for a blank screen. The final `1` includes the observation column. Change it to 0 for delivery alone. To reuse the policy in a software test, zero a `struct delivery_state` per stream and call `delivery_step(&state, id, sent_us, received_us, budget_us)` after validating timestamps. Its return value is a bit mask. Keep the observed UI value independent of this reference check.

## Replay locally

In the extracted kit, run the commands separately. A deliberately faulty test exits 1 and still produces a complete result. The ZIP's **START HERE.txt** contains the command for the exact settings you selected.

```sh
cc -std=c11 -O2 delivery.c -o delivery
./delivery --budget-us 100000 --check display < observed.csv > result.txt
echo $?
```

Open the CSV in the viewer and choose **Export test → Check result.txt**. The viewer compares every input, decision and summary with the selected run. **Open file** also accepts a native log by itself. It verifies consistency, but an imported log is not proof of who ran the executable. The bundled QNX recordings and C source have pinned SHA-256 hashes.

To use the local workbench from a source checkout, run `python native/build.py host`, then `python app.py`. Open [the local timing view](http://127.0.0.1:8765/anatomy?view=simulation&panel=delivery). Select **Inject delay → Run on host C**. The Windows desktop package includes that executable. For fresh native timestamps, choose **QNX example → IPC timing → New host timing**.

## Run on a QNX guest

Use an isolated QNX 8.0.0 x86-64 test guest with a trusted SSH configuration, a pinned host key, noninteractive authentication and the utilities used by [the transfer helper](../tools/guest_probe.py). The target needs a writable, executable temporary directory and OpenSSL. The host needs a C11 compiler and QNX SDP 8.0 to cross-build. Set up the SDP environment first. Replace `lab-guest` with a known SSH alias.

```sh
python native/build.py host
python native/build.py delivery-qnx
python app.py --delivery-ssh lab-guest
```

Use `--ssh-config path/to/config` for a separate config. The existing `--qnx-ssh` workbench also uses its guest when the delivery executable is built. With `--delivery-ssh` only the packet test uses the guest. No permanent installation of the monitor on the guest is needed for this mode.

In [the local timing view](http://127.0.0.1:8765/anatomy?view=simulation&panel=delivery), select **Inject delay → Run on QNX**. Compare the returned result with the selected point. **View IPC** shows the native reply for that arrival. To measure a new delay inside the guest itself, select **QNX example → IPC timing → New QNX timing**. The SSH destination and executable are chosen on the host. The browser supplies only the check, limit and numeric rows. No remote test endpoint is offered by the public site.

[![Local browser test on a QNX guest showing matching decisions, one late packet and the native request time.](../evidence/qnx-delivery-live.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge)

With Node.js 22.12+ on the host, the following commands reproduce a run without opening a browser. The first example deliberately fails, the second passes. Use a new output filename on each run.

```sh
python tools/capture_delivery.py --qnx-ssh lab-guest --out timing.txt
python tools/capture_delivery.py --qnx-ssh lab-guest --input examples/packet-timing/safe.csv --check display --out receipt.txt
node tools/check_delivery.mjs --input examples/packet-timing/safe.csv --result receipt.txt
```

For manual deployment, compile `delivery.c` from the kit with `qcc -Vgcc_ntox86_64 -std=c11 -O2 delivery.c -o delivery`. Copy the executable and CSV to the guest. Run the command in the kit. `./delivery --demo` makes eight fresh arrivals with intentional delays, a repeated packet and a reversed pair.

## Isolate the first failure

Open [the 20-packet browser run](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge) and select **Reduce to 2 packets**. For any failing check, **Export test → Reduce case** also opens the reduced input. The label shows the packet count when the case can be shortened. The local workbench can run just these rows on the host or on the configured guest.

The guard remembers only its last accepted packet. In this case, original CSV line 20 accepted #20. Line 21 brought #16 back after it. Replaying those two arrivals from an empty receiver reproduces both reasons, the age and the expected display. One row would have no earlier number to compare against. A first arrival that already fails by itself needs just one row. For a wrong screen value on an accepted packet, that arrival alone also suffices.

The minimizer rebuilds the state and checks that the first failure agrees before exporting. This minimum applies to the supplied guard with the selected settings. It does not reproduce a device scheduler, the latency distribution, or application state outside the guard. Use the full log to investigate those.

```sh
node tools/check_delivery.mjs --example bridge --minimal small.csv --repro repro.zip
```

The command exits 1 because the input contains an intentional late arrival. Extract `repro.zip`, then run these commands separately from that folder.

```sh
cc -std=c11 -O2 delivery.c -o delivery
./delivery --budget-us 100000 --check transport < packets.csv > result.txt
cc -std=c11 -O2 test_guard.c -o test_guard
./test_guard
```

**The arrival check fails and the guard test passes.** The former identifies the bad input. The latter checks that the C code held #16 and kept #20. The generated `test_guard.c` embeds the expected decisions independently of `delivery_step`. Change `delivery.c` and recompile the test to check a new implementation. The C test runs in-process. The standalone QNX executable built from `delivery.c` still uses two processes.

**Save small test** includes only the selected rows, C code, line mapping, instructions, license, JSON and JUnit. Packet numbers and original microsecond timestamps are preserved. The original log and unrelated arrivals are omitted. Passing inputs produce no reduced files.

## Interpret the result

The monitor receives only the sequence and two times. It compares with the last accepted arrival. A rejected packet leaves the reference state unchanged. The first rejected arrival leaves the display blank. A sample exactly at the time limit passes the age check. The limit is adjustable from 0.001 to 60,000 ms. It is a software-test setting.

| Bit | Meaning |
| --- | --- |
| 1 | The packet age exceeds the inclusive limit. |
| 2 | The packet repeats the last accepted number. |
| 4 | The sequence moved backwards, including an ambiguous jump of exactly half the 32-bit range. |
| 8 | The sequence moved forward but send time went backwards. |

Age can combine with another reason. A packet with two reasons counts as one hold. Forward gaps are allowed, including a valid wrap from `4294967295` to `0`. This check cannot infer lost packets, missing final samples, a frozen display between arrivals, correct sensor values or timing guarantees from a single run. The p95 is the nearest-rank age across all arrivals. The plot shows a moving window, and the result covers the entire CSV.

The [QNX implementation](../native/delivery.c) uses a sender and a separate monitor. The sender calls [MsgSend](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html). The monitor calls [MsgReceive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html), checks the packet and replies. The sender measures the call with `CLOCK_MONOTONIC`. Every event line ends with that round trip in nanoseconds. A host-only build uses an in-process call and records zero for IPC.

In the [browser-to-QNX run](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge), #16 reached the browser **281.5 ms** after send. By then #20 had arrived. QNX replayed those timestamps and replied in **1.288 µs** for that row. The two intervals measure different operations. The reply time excludes transport to the guest and the injected browser delay. The measurement belongs to one test VM.

[![The selected QNX event with separate arrival and round-trip measurements.](../evidence/qnx-delivery-ipc.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=bridge)

## Add a regression check

Use Node.js 22.12 or later in the repository. No package installation is needed. Build the viewer once for HTML exports. The optional browser report opens on the first failing arrival and works offline.

```sh
python tools/build_organ_offline.py
node tools/check_delivery.mjs --input examples/packet-timing/bug.csv --check display --junit bug.xml --html bug.html --kit bug.zip
node tools/check_delivery.mjs --input examples/packet-timing/safe.csv --check display --json safe.json
node tools/check_delivery.mjs --input examples/packet-timing/browser.csv --result examples/packet-timing/qnx-result.txt
```

Use `--input -` to read stdin, `--input result.txt` for a native result, or `--example bug|safe|demo|bridge|regressed` for a bundled run. `--result` checks a separate native receipt against the full CSV and the effective settings. Selecting a different budget when replaying a standalone log computes a new host result. Existing output files are preserved.

| Exit | Meaning |
| --- | --- |
| 0 | The selected check passed. |
| 1 | Valid test, failed check. Transport fails on any held packet. Display fails only when an observed number differs from the expected number. |
| 2 | Bad data or settings, mismatched receipt, unavailable target or output error. |

### GitHub Actions

After checkout and Node setup, run the [composite action](../action.yml) in your own workflow. Use an audited full commit SHA when referencing this tool from another repository, as recommended in [GitHub’s secure use guide](https://docs.github.com/en/actions/reference/security/secure-use).

```yaml
- name: Verify the screen after each arrival
  id: packets
  uses: jeerun/ECG-Replay-Lab@36dd4a69007e158b80200e25b42b4d67c1671e19
  with:
    trace: tests/receiver.csv
    check: display
    budget-ms: '100'
- name: Read the result
  if: always() && steps.packets.outputs.reports != ''
  env:
    REPORTS: ${{ steps.packets.outputs.reports }}
  run: cat "$REPORTS/result.json"
```

The example pins a tested release of the check. Replace `tests/receiver.csv` with the relative path to the file generated by your application test.

To compare builds, add `before: tests/previous.csv` next to `trace` and keep `check: display`. Write both CSVs by replaying the same input. The optional outputs `introduced`, `fixed` and `first-new-line` expose changes. The summary and annotations identify a new mismatch even if an older mismatch remains. With `kit: 'true'`, a comparison also writes `changes.csv`.

The [project workflow](../.github/workflows/replay-examples.yml) uses `uses: ./` to test this checkout. Paths are relative to the consuming workspace. The optional `result` accepts a log from `delivery.c`. The action returns `verdict`, `line` and `reports`, writes `junit.xml` and `result.json` in a temporary folder, and annotates the first failure. Invalid input exits 2. Only `kit: 'true'` writes `test.zip` with the full trace. A failed run with that option also produces `repro.zip` with the minimized input and C regression test. Reports and workflow logs can still contain packet metadata. The action has no upload step and requires no API key.

These experiments test software behavior with synthetic inputs. They do not validate a medical device or make clinical decisions.
