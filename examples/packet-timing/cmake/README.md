# Test a screen library with CTest

Connect a C library once. Feed it a CSV for each failure you want to prevent. The example checks two cases from [ECG Replay Lab](https://github.com/jeerun/ECG-Replay-Lab). Packet 16 arrives after packet 20. A 32-bit counter also rolls from 4,294,967,295 to 0. The second case starts with a late packet and a blank display. Packet 0 must be distinguishable from blank.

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

[Compare two logs in the browser](https://ecg-replay-lab.pages.dev/?view=simulation&panel=delivery&case=files) or check the included recordings offline.

```sh
node tools/check_delivery.mjs --before evidence/qnx-ctest/rollover-bug.csv --input evidence/qnx-ctest/rollover-fixed.csv
```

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
