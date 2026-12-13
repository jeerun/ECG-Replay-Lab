# Find a stale packet behind a matching number

[Open Sensor lab](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors) · [Build from source](../README.md#run-it) · [Monitor source](../native/sensor_guard.c) · [QNX run records](../evidence/qnx-sensors.json)

A test that compares only displayed values can give a broken renderer a passing score. Sensor lab lets you stop a six-channel display, find which packet it used and export a test small enough to run in a build.

The web demo uses recorded, synthetic data. It needs no login or attached target. The full workflow below uses Node.js 22+ from the checkout root. Use fresh output paths for each run.

## Compare the same sample one beat apart

[Open Wrist replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=wrist). Use **Wrist replay** in Sensor lab to come back to it. All three cameras use the same replay clock. Rotate a view, change the brain section, or step by one 12 ms wrist publication. The anatomy follows the reference recordings. The band shows the sequence the display received. The four charts plot received values and the six masks below them show the recorded monitor decisions.

1. At 3,360 ms the band reads **00210**. Switch to **Clean control**. The number on the band changes to **00280**. Both versions display **108.6**.
2. Return to **Fault injection**. Use **← 2,520 ms** to find the original packet. The wrist matches there. The two lung channels still show mask **34** because they have traded places, changing both the channel (2) and payload (32).
3. Press **Play**. The cursor stops exactly at the first delayed wrist publication. Mask **8** means that only the sequence differs. The next 70 wrist publications including this one are all delayed by 840 ms. This covers 210 compositor ticks. Select **Open packet** to inspect the sequence in the six-channel trace.
4. Back in **Wrist replay**, select **Compare C tests**. The fitted guard checks sequence and payload. It rejects the observed stale packet, so that case passes. Its eight-case suite still fails. Toggle the highlighted lines in any order and follow the missed mutations, exit codes and QNX executable digest. Open **Windows and QNX output** for both transcripts.
5. **Save C tests & JUnit** includes the original and fixed C sources, the current candidate if different, a six-channel sample, target and host output, SHA-256 digests and XML results. There is no remote compiler in the web app. Every switch combination has a previously recorded C run on both platforms.

### Replay the same edit in CI

From the checkout root with Node.js 22 or later, check all recorded builds or grade one variant. The first command verifies agreement, including intentional failures. The second command exits 1 because channel and PID are enabled but row is missing. The third exits 0. Use separate new filenames.

```sh
node tools/check_wrist.mjs
node tools/check_wrist.mjs --ms 3360 --guard fitted+channel+pid --junit row.xml --kit test.zip
node tools/check_wrist.mjs --ms 3360 --guard strict --junit fixed.xml
```

Use `--mode clean` to check the control, or choose any wrist time from 2,520 to 4,188 ms in 12 ms steps. Guard names are `fitted`, `strict` or `fitted` plus any combination of `+channel`, `+pid` and `+row`. Exit 2 reports an invalid input, failed verification or output conflict.

### Rebuild a selected test or the full matrix

To verify an edited file from the fault run, extract the kit and pass its path to `python tools/verify_sensor_tests.py --unit fitted.c`. Add `--clean` for a clean-control file. The loader accepts changes only to the five CHECK switches, then rebuilds a trusted template. Add `--qnx-ssh TARGET_ALIAS` to build with qcc and run on your configured QNX 8 x86-64 guest. See [the target setup](#repeat-the-target-run) below.

Each stream has 140 publications and eight switch combinations. The two streams have byte-identical wrist code for the first 70 publications. Sharing only those exact matches gives (140 + 70) × 8 = **1,680 unique programs** per system. Each runs the selected case, eight normal cases and eight strict cases. Windows and QNX agreed on all **28,560 verdicts per platform**. This is a finite fixture set. The two-beat view uses the same IPC recording as the main lab. Its separate C tests run the packet predicate on each platform without replaying IPC.

The [paired capture](../evidence/qnx-wrist.json) stores source, executable and transcript digests and three exit codes per build. The verifier reconstructs the C sources and transcripts and checks the SHA-256 values. Rebuilding can produce different binary hashes. To generate your own comparison on Windows with a C11 host compiler and QNX SDP, run these from the checkout. The two build commands compile all 1,680 templates and can take several minutes.

```sh
python tools/verify_sensor_tests.py --wrist --out windows.json
python tools/verify_sensor_tests.py --wrist --qnx-ssh TARGET_ALIAS --out guest.json
node tools/check_wrist.mjs --windows windows.json --qnx guest.json --pair local-pair.json
```

The last command requires captures from Windows and QNX 8.0.0 x86pc. It checks both against the same templates and produces a local pair. The web app keeps using the pinned records. Other hosts can run the standalone checks and verify the checked-in results.

## Compare two monitors on QNX

Open [Wrist replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=wrist) and choose **QNX IPC**. The VM ran two builds of the [native monitor](../native/sensor_guard.c). Both use a child process to send six packets in one `MsgSend`. The receiver checks the sender PID and model time, then returns six field masks with `MsgReply`. At 3,360 ms, look at message 841. The payload PID identifies the recorded aortic source. The producer PID belongs to the separate process sending this message.

The [reference build](../evidence/qnx-sensors.json) compares the sequence against the publication expected at that channel's cadence. The [second build](../evidence/qnx-sensors-no-sequence.json) omits exactly that statement. Both ran the same eight streams and processed **210,000 messages per build**. The table shows what happened during the fault stream alone.

| Monitor decision | Reference | Without sequence |
|---|---:|---:|
| Flagged channel checks out of 157,500 | 535 | 325 |
| Wrist error mask at 3,360 ms | 8 | 0 |
| Aortic error mask at 1,244 ms | 56 | 48 |

All 210 late wrist ticks lose their only flag. Another 20 aortic masks lose the sequence bit but still identify row and value errors. That gives 230 changed replies across two channels. The clean run produces the same 157,500 decisions on both builds. In the separate sequence-only mutation sweep, omitting this check misses all 157,500 changes.

Select **Inspect 230 changes**. The six rows share one time axis. Click a colored interval or select a channel and step through its changes. At 3,360 ms the wrist reply has mask 0 on line 842, column 14 of `without-sequence.txt`. **Open reference packet** jumps to the original input at line 841, column 133 of `packets.txt`. The reply file includes a header. The packet file starts with the first sample.

**Compare rerun** also offers this view for a local file with changed masks. It uses the row format in your file. **Open reference packet** always inspects the bundled input. The reply alone cannot recover your input packets. **Save SARIF** marks the first change on every affected channel. Open the SARIF file beside its text file or use [the VS Code tasks](PACKET-DEBUGGER.md#compare-two-qnx-monitor-builds).

Open **Inspect the C calls and recorded reply** to see the actual source lines and recorded header. The line numbers refer to the exported `monitor.c` with its generated sample tables. **Save IPC kit** downloads both standalone C programs, the two reconstructed `--record` outputs for the active stream, JSON receipts, a selected sample, SARIF and a JUnit comparison. Use Node.js 22+ in the checkout for the same export. The first command exits 1 for the known difference. The second exits 0.

```sh
node tools/check_wrist.mjs --ipc-kit ipc-faults.zip --junit changed.xml
node tools/check_wrist.mjs --mode clean --ipc-kit ipc-clean.zip
```

To reproduce the comparison on a laptop, extract the faults kit and run these commands in its directory. On Windows use an equivalent C11 compiler and redirect output as UTF-8 text.

```sh
cc -std=c11 -O2 monitor.c -o monitor
cc -std=c11 -O2 without-sequence.c -o candidate
./monitor --dump > reference-run.txt
./candidate --dump > candidate-run.txt
```

To use the QNX IPC path, cross-compile with `qcc -Vgcc_ntox86_64` in place of `cc` and run the binaries on a QNX 8 x86-64 guest with `--record` in place of `--dump`. Add `--clean` on both commands for the control. **Compare rerun** accepts either output format. Files stay local. Select the matching stream before opening the file. With Node.js, from the checkout root, substitute the path to your output.

```sh
node tools/check_wrist.mjs --replies reference-run.txt
node tools/check_wrist.mjs --replies candidate-run.txt --diagnostics --sarif comparison.sarif --junit comparison.xml
```

The [Replay examples workflow](https://github.com/jeerun/ECG-Replay-Lab/actions/workflows/replay-examples.yml) compiles both C files on the host and compares their mask rows, byte for byte, with the corresponding QNX runs. Download `replay-examples` and open `monitor-replies` for the fresh dumps, JUnit, SARIF and editor locations. The job requires the known regression to fail and both clean runs to agree.

The comparison checks all 26,250 timestamps and 157,500 decisions. It permits new PIDs and timestamps in a valid run header. An exact match exits 0 even if the monitor detected injected faults. Changed decisions exit 1 and invalid inputs exit 2. A local file cannot establish where it was captured. To reproduce all eight guest streams for the alternate build, run `python tools/capture_sensors.py --omit-sequence --qnx-ssh TARGET_ALIAS --out second-monitor.json`. See [target setup](#repeat-the-target-run) for prerequisites.

## Reproduce the wrist bug

1. Open **One beat late** at **3,360 ms**. Select **View probe**. The wrist device shows the received sequence. The waveform and the rounded value are identical to the expected ones.
2. Step back 4 ms. The wrist was on schedule. Step forward. The inspector highlights the single incorrect field.
3. Choose **Clean** to replace the injected stream with the control. Return to **Fault injection** and select **Replay faults** to see all seven cases. For manual debugging, **Break on fault** stops at an incident boundary.
4. Choose **QNX evidence → Trace + SARIF** and extract the ZIP. Open `packets.txt` alongside `packets.sarif` in a viewer that supports SARIF 2.1.0. A plain-text diagnostic log and JUnit XML are included.

| Wrist at 3,360 ms | Expected | Received |
|---|---:|---:|
| Source PID | 29540387 | 29540387 |
| Sequence | **280** | **210** |
| Source row | 198 | 198 |
| Payload | 108.59856500 | 108.59856500 |
| Display | 108.6 | 108.6 |

The wrist publishes every 12 ms. The gap of 70 messages is 840 ms, exactly one cycle of its source recording. The packet at line **841**, column **133** points back to the same source row one cycle earlier. A value comparison cannot catch this case, even at full precision.

```sh
node tools/check_sensors.mjs
node tools/check_sensors.mjs --faults --packets packets.txt --diagnostics --sarif packets.sarif --junit stream.xml
node tools/check_sensors.mjs --observed packets.txt --diagnostic-kit packet-issues.zip
```

The control exits 0. The next two commands deliberately exit 1. There are nine diagnostics because the two lung incidents each affect two channels. Diagnostics point to the first incorrect field on each affected channel at the beginning of the incident. Line and column numbers start at one. Only the first 500 positions are exported for a noisy trace. JUnit still counts every check.

Select the observed sequence **210** in the packet inspector to open the same trace in the browser. **Go to 2,520 ms** navigates to the earlier reference publication. The link appears only if all five received fields match that reference. **Return to 3,360 ms** and choose **Test this packet**. You can select other fields, type a line number or use the arrow keys in the trace to step through neighboring packets.

[![Line 841 points to a wrist packet from 840 ms earlier.](../evidence/packet-trace.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors)

## Turn it into a regression test

Open **Test a guard**. A guard decides whether to accept a packet. Every rule rejects an absent packet or a different display value. Toggle the five additional field checks, or try the three presets. The host examines all 32 subsets to find a smallest set that covers this replay.

[![The fitted guard catches the replay but misses mutations to channel, source PID and row.](../evidence/sensor-guard.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors)

| Preset | Missed in the 535 faulty checks | Missed in 945,000 isolated mutations | Wrist tests passed |
|---|---:|---:|---:|
| Display only | 239 | 787,500 | 2/8 |
| Fit this replay | 0 | 472,500 | 5/8 |
| All fields | 0 | 0 | 8/8 |

The fitted guard checks sequence and payload. It misses isolated changes of channel, source PID or row. Each omission accounts for 157,500 mutation misses. This is a finite test set. Passing it makes no claim about arbitrary faults.

Select **Fit this replay → Save C test**. The following commands reproduce the export and show why a test of the selected packet alone is insufficient. The first command writes its outputs and exits 1.

```sh
node tools/check_sensors.mjs --faults --ms 3360 --channel wrist --guard replay --unit packet.c --junit fitted.xml
cc -std=c11 -O2 packet.c -o packet
./packet --case
./packet
./packet --strict
node tools/check_sensors.mjs --faults --guard strict --junit strict.xml
```

The selected packet passes. The full test exits 1 on three isolated changes. With all fields enabled, all eight cases pass. Edit the generated predicate and rerun the same tests. To cross-compile, use `qcc -Vgcc_ntox86_64 -std=c11 -O2 packet.c -o packet` and run the binary on a matching QNX 8 target.

By default, the CLI and JUnit grade the stream. With `--guard` they grade eight cases at the selected tick. This lets a correct guard pass even when the input contains deliberate faults. The replay and mutation totals remain visible in the log. Exit 2 denotes a malformed input, conflicting options or an I/O error.

## Move a test between the browser, an editor and QNX

Choose **VS Code kit** in the hosted guard dialog or [download the example](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/packet-debugger.zip). It contains the original wrist experiment. Extract it and follow the [editor guide](PACKET-DEBUGGER.md). Build the same archive from a checkout with `python tools/build_sensor_workspace.py`.

To use any selected tick, choose **Save C test**. In the exported file change only the five `CHECK_` values. **Open C test** reloads those settings and the original position in the same stream. The browser and CLI regenerate the source and compare the entire file after normalizing CRLF. They reject other changes. Compile manually when testing a different predicate.

For the supplied wrist test, from the source checkout with the path to your saved file, use the following commands.

```sh
node tools/check_sensors.mjs --faults --check-c packet.c --diagnostics --sarif switches.sarif
python tools/verify_sensor_tests.py --unit packet.c
python tools/verify_sensor_tests.py --unit packet.c --qnx-ssh TARGET_ALIAS --out wrist-run.json
```

Node grades the selected gate and marks disabled switches. The Python commands use the fault-injection stream and compile only the reconstructed template. They check **agreement** with the predicted output and exit codes, including expected failures. A fitted wrist rule yields exit codes **0, 1, 0** for the selected case, full suite and forced strict mode. Enabling all checks gives **0, 0, 0**.

## Bring a renderer trace

```sh
node tools/check_sensors.mjs --faults --c-test sensor_guard.c --kit sensors.zip
cc -std=c11 -O2 sensor_guard.c -o guard
./guard --clean --packets > control.txt
node tools/check_sensors.mjs --observed control.txt --junit control.xml
```

The first command deliberately exits 1. The exported monitor embeds the verified waveform tables. Edit `make_frame()` to connect the code under test. Capture the inputs used to render each completed tick. Use **Open trace** to inspect the resulting file locally, or run `--observed`. In older Windows PowerShell, redirect from a shell that preserves plain ASCII output. The browser excludes imported data from shared links and offline snapshots. A diagnostic ZIP you explicitly export includes your trace.

Each of **26,250** lines contains the time in milliseconds followed by six space-separated packet tokens. Use times 0 through 104996 in steps of 4, a final newline and no header. Each token is `channel:sourcePID:sequence:sourceRow:value` or `-` for a missing packet. Use unsigned decimal integers without leading zeros. The channel and source row are zero-based. Payload uses 10⁻⁸ units. Input is bounded to 7,200,000 bytes.

| Channel | Source | Publication interval | Delay |
|---|---|---:|---:|
| 0 | Cerebral pressure, higher compliance | 4 ms | 0 |
| 1 | Aortic pressure | 4 ms | 0 |
| 2 | Left volume, obstructed breath | 20 ms | 0 |
| 3 | Right volume, obstructed breath | 20 ms | 0 |
| 4 | Left wrist, aortic loopback | 12 ms | 48 ms |
| 5 | Right ankle, aortic loopback | 28 ms | 112 ms |

Holding the latest packet between publications is correct. The sequence advances on the individual publisher's cadence. The wrist and ankle are delayed software fixtures. They do not measure or estimate peripheral pressure. The anatomy is a spatial index for synthetic signals. See the [atlas credits](../web/BRAIN-CREDITS.txt).

## What ran on QNX

[The monitor](../native/sensor_guard.c) uses a child producer and a QNX channel. The producer issues one `MsgSend` per 4 ms of **logical** time. The receiver checks the sender returned by `MsgReceive`, inspects six packet slots and uses `MsgReply` to send the result back. The original waveform worker PID carried in a packet is separate from the sender PID of the replay. The host build calls the same monitor in one process.

The QNX 8.0 x86pc guest on VirtualBox ran the clean stream, the injected stream and six isolated sweeps. The sweeps remove a packet or change one field at every slot and tick. Eight runs × 26,250 requests × six channels yield **1,260,000 decisions**. The [host verifier](../web/organ-sensor-tools.js) reconstructs the native output and checks digests against the [capture](../evidence/qnx-sensors.json). The 105 s time axis describes the simulated input. It says nothing about scheduling deadlines or device latency.

| Fault at model time | Affected channel | Faulty checks |
|---|---|---:|
| 344 ms · wrong worker | Cerebral | 20 |
| 1,244 ms · frozen update | Aortic | 20 |
| 2,380 ms · crossed channels | Both lungs | 100 |
| 3,360 ms · one beat late | Wrist | 210 |
| 4,200 ms · five missing publications | Ankle | 35 |
| 5,000 ms · six-beat clock reset | Both lungs | 130 |
| 6,080 ms · one flipped bit | Right lung | 20 |

The injected stream has 535 mismatches across 420 display ticks. The control has zero. For the seven incident starts and three preset guards, [21 separate generated C tests](../evidence/qnx-sensor-tests.json) also ran on QNX. The UI verifies the source, output and exit codes for these exact examples. Other combinations show a host preview. A digest establishes file consistency. It cannot independently attest a machine or authenticate a local upload.

## Repeat the target run

Run the first command to check all 21 programs on a host with a C compiler. The other two need a configured QNX SDP 8 x86-64 toolchain and an existing SSH alias pointing to your own QNX 8 x86pc target with a verified host key. Optionally add `--ssh-config PATH`.

```sh
python tools/verify_sensor_tests.py
python tools/capture_sensors.py --qnx-ssh TARGET_ALIAS --out repeat-monitor.json
python tools/verify_sensor_tests.py --qnx-ssh TARGET_ALIAS --out repeat-tests.json
```

The capture tools compare the outputs before writing a new record. Guest PIDs, timings and binaries can vary. Keep new results separate from the pinned examples. To inspect other failure modes, follow the [independent clock example](ORGAN-REPLAY.md#two-clocks-one-display) or [test a revision counter](REPLY-ORDER.md#check-an-8-bit-rollover).
