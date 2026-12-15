# Test a screen library with CTest

Connect a C library once. Feed it a CSV for each failure you want to prevent. The example checks two cases from [ECG Replay Lab](https://github.com/jeerun/ECG-Replay-Lab). Packet 16 arrives after packet 20. A 32-bit counter also rolls from 4,294,967,295 to 0. The second case starts with a late packet and a blank display. Packet 0 must be distinguishable from blank.

## Isolate a failure in one command

Use a C11 compiler, Python 3.11+ and Node.js 22.12+ from the extracted folder. No additional Python or Node packages are required. Use a new output folder on each run.

```sh
python tools/isolate_receiver.py --example --out isolated
```

Open `isolated/isolation.html`. This **host example** deliberately pauses a C receiver after an out-of-order arrival. The tool compiles a fresh test for each candidate and reduces 20,000 arrivals to three. The reference receiver passes. **Save C test and results** gives you a standalone CMake project with the reduced input and a clean receiver.

For a new QNX test add `--qnx-ssh lab` with a configured QNX 8 x86-64 guest and qcc toolchain. That version uses the target-only application bug. It requires the host to pass. To verify all 28 saved Windows and QNX results without compiling, run `node tools/check_isolation.mjs`.

To reduce your own failure, replace `--example` with `--input packets.csv --receiver receiver.h --compare-guard`. Use only trusted self-contained C headers. Read the [full instructions](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/PACKET-TIMING.md#isolate-a-receiver-failure).

## Test a fix against the whole capture

A three-packet reproducer catches the original stall. A proposed patch can still break another part of the stream. Compare both tests in [Test a fix](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate) or recheck the recorded Windows and QNX outputs offline.

```sh
node tools/check_fix.mjs --example trial --require-qnx --html trial.html --zip first-256.zip
node tools/check_fix.mjs --example guard --require-qnx --html verified.html
```

The trial **exits 1 intentionally**. Its QNX application branch skips every 256th update when an 8-bit counter wraps. All three reduced packets pass, but 78 of the 20,000 displays are wrong on QNX. The corrected receiver exits 0. The ZIP holds an independently compiled 256-packet test. Use `--prefix 255` or `--prefix 257` with `--zip` to select its neighbors.

For fresh builds, run one of these commands per new output directory. The example activates the same trial defect locally. Add `--qnx-ssh lab` to test the QNX-only branch on your configured guest.

```sh
python tools/isolate_receiver.py --example --trial-fix --out demo
python tools/isolate_receiver.py --input packets.csv --receiver old.h --corrected new.h --out review
node tools/check_fix.mjs --input review/validation.json --original old.h --candidate new.h --packets packets.csv --junit check.xml
```

Open `review/validation.html` or choose `review/validation.json` in **Build check → My results**. **Check headers** compares your source files with both tested versions locally. A mismatch pauses export. Keep the full receipt private because it includes every packet number, timestamp and display. The reduced `regression.zip` has a clean reference header and may still contain sensitive packet metadata. Review it before sharing.

## Can the right display arrive too late?

[Open the 1 ms check](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=deadline) or run the two recordings locally. Use new output paths each time.

```sh
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 1000 --junit limit.xml --reply-csv replies.csv --html limit.html
node tools/check_fix.mjs --example guard --require-qnx --max-reply-us 2000
```

The first command exits 1. Both displays match at packet #4955, yet the second reply took 1300.949 µs. The second command exits 0. The limit includes equality and accepts up to three decimal places in microseconds. An invalid check exits 2.

For your own receiver, add `--max-reply-us 1000` to the two-log `check_fix.mjs` command below. Use the limit your application requires. This checks recorded time around MsgSend, including scheduling. It cannot establish worst-case latency. The CSV packet age has a separate clock.

## Trace a QNX reply

[Follow #256 between two processes](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=validate&trace=1). The sender submits #256. The receiver reads it and the trial app replies with #255. Compare **Run 2**, then **Show corrected build**. Both full recordings have 20,000 exchanges per build.

```sh
node tools/check_receiver_ipc.mjs --example trial --html missed.html --zip qnx-source.zip
node tools/check_receiver_ipc.mjs --example guard --repeat --perfetto corrected.perfetto.json
```

The first command exits 1 for the deliberate display error. The second exits 0. Use `--short` to replay a separate 257-message recording. The trace includes recorded PIDs, user-space time intervals, packet metadata and display decisions. Its timestamps come from the guest's monotonic clock. They are independent of the replayed packet ages.

To try both runs without a guest, open [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results), choose **Get sample files**, unzip the archive and select all three JSON files together. **Run 2** keeps the selected packet. Both runs reproduce the same 78 errors.

For your own trusted header, use a configured guest. First create `review/validation.json` with `--qnx-ssh lab` in the receiver test above. Use the same input and age limit.

```sh
python tools/trace_receiver.py --input packets.csv --receiver new.h --qnx-ssh lab --repeat --out run
node tools/check_fix.mjs --input review/validation.json --trace run/trace.json --repeat-trace run/trace-repeat.json --candidate new.h --packets packets.csv --html checked.html
```

Python builds one program and runs it twice. The check requires complete coverage, matching displayed values, the same reported program hash and two distinct logs. Exit 0 means a passing replacement, 1 means a failed replacement and 2 means invalid evidence or setup. For a single trace omit `--repeat` and `--repeat-trace`.

Open `run/trace.html` and `run/trace-repeat.html` for individual reports. For a partial trace, open the validation alone and choose **Attach QNX trace**. The browser labels matching prefixes and excludes them from the full report. Keep your recordings private.

## First run

Use a C11 compiler, CMake 3.20+, Python 3.11+ and Node.js 22.12+. The host example runs offline without a QNX installation or any extra Python or Node.js packages. Run from the extracted folder or repository root.

```sh
cmake -S examples/packet-timing/cmake -B build/screen -DCMAKE_BUILD_TYPE=Release
cmake --build build/screen --config Release
ctest --test-dir build/screen -C Release -L ecg-replay --no-tests=error --output-on-failure
```

Expect two passes. Enable the sample application's counter bug and repeat the check.

```sh
cmake -S examples/packet-timing/cmake -B build/screen -DDEMO_WRAP_BUG=ON
cmake --build build/screen --config Release
ctest --test-dir build/screen -C Release -L ecg-replay --no-tests=error --output-on-failure
```

The browser capture still passes. The counter test reports `CSV line 5, packet 0, expected 0, displayed 4294967295`. Set `-DDEMO_WRAP_BUG=OFF`, rebuild and rerun CTest.

## Connect your own code

Copy the extracted directory to `vendor/ECG-Replay-Lab` in your project. Include CTest from the top-level CMake file. Add the following lines after creating your product's library target.

```cmake
include(CTest)
include("${CMAKE_CURRENT_SOURCE_DIR}/vendor/ECG-Replay-Lab/cmake/ECGReceiver.cmake")
ecg_add_receiver_tests(
  SUITE display TARGET my_screen ADAPTER tests/adapter.h
  LIMIT_US 100000 CAPTURES tests/delay.csv tests/rollover.csv)
```

Replace `my_screen` with your target. Copy `examples/packet-timing/cmake/adapter.h` to `tests/adapter.h` and change the two calls to deliver one packet and read the display. Return 1 with the visible packet in `*shown`, 0 for a blank screen or -1 on an error. Every capture starts a new process.

Use your own files or copy the example CSVs into the test directory. Name each case separately. Keep rows in receive order and timestamps on a single microsecond clock. No sensor values or identifiers are needed.

```csv
sequence,sent_us,received_us
70,0,2000
72,24000,39000
71,12000,172000
73,180000,185000
```

Expect 70, 72, 72, 73 at the 100 ms limit. Each file accepts up to 20,000 arrivals and 3 MiB. Edit the CSV and build again. CMake regenerates the test. An optional `displayed_sequence` column contains a previous observation. The generated expectations come from the arrival data alone.

## Inspect the result

Look under `build/screen/ecg-replay/screen/rollover/results/Release/` for `host.csv` and `host.json`. The JSON receipt includes the verdict and input, fixture, program and output hashes. The latest completed run replaces the pair, including on a display failure. A build or connection error can leave the previous files in place. Check the CTest status before using the files.

Open [Build check → My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results) and select the matching CSV and JSON together. The browser checks the output digest, generated C test and display decisions locally. To compare versions, first load one pair and then choose **Add second build**.

For an offline report, run these commands in the extracted folder. The first uses the output from **First run**. The second compares the two recorded QNX builds.

```sh
node tools/review_build.mjs --ctest build/screen/ecg-replay/screen/rollover/results/Release/host.json --input examples/packet-timing/rollover.csv --html screen.html
node tools/review_build.mjs --ctest evidence/qnx-ctest/rollover-bug.json --after evidence/qnx-ctest/rollover-fixed.json --input examples/packet-timing/rollover.csv --markdown review.md --html review.html
```

Choose new report filenames for each invocation. If the demo bug is still enabled, the first command reports a display failure. The second succeeds because the corrected version passes. For a host and QNX pair, both must pass. Exit 1 signals a display failure and exit 2 an input or output error. Use `node tools/review_build.mjs --help` for the other outputs.

### Match the test executable

If the build directory was reused, make sure the saved result belongs to the current test program. In [My results](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=results), open the JSON and CSV. Choose **Check program**, then the compiled test executable. A mismatched file pauses report export. Choose the correct program or remove the optional check.

With a single-configuration Linux build, try the following command from the extracted example.

```sh
node tools/review_build.mjs --ctest build/screen/ecg-replay/screen/rollover/results/Release/host.json --program build/screen/ecg_screen_rollover --input examples/packet-timing/rollover.csv
```

Use the actual executable path on other platforms, for example `build/screen/Release/ecg_screen_rollover.exe` in a Visual Studio Release build. Try `ecg_screen_browser` instead. It belongs to a different test, so the reviewer exits 2. Select the linked test program, not the static library. The check hashes the bytes without running them. A matching digest checks file consistency. It cannot establish the origin of a result.

For two CTest runs, `--program` selects After or QNX. Use `--other-program` for Before or Host. Both arguments are optional. Use `--require qnx` to reject host-only results or `--require host-qnx` to require one of each. See [GitHub Actions for build results](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/PACKET-TIMING.md#check-builds-in-github-actions) for a reusable CI step.

To run the reviewer tests without a compiler or guest, use `node --test tests/test_delivery_review.mjs`. With plain CSVs, [compare the two logs in the browser](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files) or run `node tools/check_delivery.mjs --before evidence/qnx-ctest/rollover-bug.csv --input evidence/qnx-ctest/rollover-fixed.csv`.

The recorded QNX builds have four fixes and no new mismatches. To verify the example, run `python -m unittest discover -s tests -p test_receiver_ctest.py -v`.

## Optional QNX 8 guest

Activate the QNX SDP 8 environment. Use Ninja and an existing test guest running QNX 8.0.0 x86-64. Replace `lab-guest` with a trusted SSH alias configured for noninteractive operation. [Guest setup and full guide](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/PACKET-TIMING.md#run-ctest-on-qnx).

```sh
cmake -G Ninja -S examples/packet-timing/cmake -B build/screen-qnx -DCMAKE_BUILD_TYPE=Release -DEXAMPLE_QNX8=ON -DECG_REPLAY_QNX_SSH=lab-guest
cmake --build build/screen-qnx
ctest --test-dir build/screen-qnx -L ecg-replay --no-tests=error -V
```

The host checks the executable digest returned by the guest and independently scores the observed decisions. Omit the SSH alias for a build-only check. Only use trusted code and systems. Keep numeric captures, generated tests, executables and reports within your team's environment.

This example checks software behavior with synthetic data. It does not measure a physical screen or validate a medical device.
