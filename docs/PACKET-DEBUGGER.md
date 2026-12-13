# Debug a packet in your editor

[Download the workspace](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/packet-debugger.zip) · [Open the 3D replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors) · [Read the protocol](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/SENSOR-LAB.md)

Extract the archive and open the **ECG-Packet-Debugger** folder. The checks run on Node.js 22 or newer, without installation of packages or extensions. You can work offline. All inputs are synthetic software tests.

## In Visual Studio Code

1. Inspect `.vscode/tasks.json` and the source. The [tasks](https://code.visualstudio.com/docs/debugtest/tasks) run only on request. Choose **Terminal → Run Task → ECG: Inspect injected trace**. Expect nine errors. Select **ECG004** for the wrist in **Problems**. At line 841, column 133, the old packet contains sequence 210. Its display of 108.6 matches sequence 280 exactly.
2. Choose **ECG: Check C guard**. This is also the default build task. The fitted rule catches every fault in the trace. The three errors in `packet.c` show what happens if someone changes just a channel, a source PID or a source row.
3. Change the three disabled `CHECK_` switches in `packet.c` from `0` to `1`. Save and run the build task again. Expect 8/8 passes. The reference implementation is in `reference.c`.
4. Run **ECG: Check control** to inspect the clean recording. For a capture from your own test producer, open its saved text file and run **ECG: Inspect active trace**. This checks the file on disk.

Checking the C guard does not repair a broken producer. The injected capture must still fail. `packets.sarif` and `guard.sarif` describe the original fixtures before editing.

## Compare two QNX monitor builds

Run **ECG: Compare QNX monitors**. The candidate omits the sequence check in `sensor_guard.c`. It flags 325 ticks instead of 535. Open the two **ECG101** problems in `candidate.txt`. The first line of a `--record` file is the QNX run header.

| First changed reply | File location | Reference → candidate | Effect |
|---|---|---|---|
| Aorta at 1,244 ms | 313, column 8 | 56 → 48 | 20 replies still flag row and payload |
| Left wrist at 3,360 ms | 842, column 14 | 8 → 0 | 210 replies lose their only flag |

Run **ECG: Compare clean monitors**. All 157,500 decisions agree. To inspect your own fault replay, save `--record` or `--dump` output as a text file, open it, then run **ECG: Inspect active replies**. A dump has no header, so both line numbers move up by one. Use `--mode clean` for your own clean file in the terminal.

In [Wrist replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=wrist), select **QNX IPC → Inspect 230 changes**. Choose the wrist and **Open reference packet**. The input is `packets.txt` line 841, column 133. The monitor's response is `candidate.txt` line 842, column 14. The packet and the response use different formats.

```sh
node tools/check_wrist.mjs --replies candidate.txt --diagnostics
node tools/check_wrist.mjs --mode clean --replies clean-replies.txt
node tools/check_wrist.mjs --replies reference.txt
```

The first command exits 1. The last two exit 0. Add `--sarif result.sarif --junit result.xml` for a build. `monitor.sarif` and `monitor.xml` contain the original comparison. Each SARIF result pinpoints the first differing mask on that channel. The two inputs reconstruct verified recordings. A new file establishes only which decisions match.

## In a terminal

```sh
node tools/check_sensors.mjs --observed packets.txt --diagnostics
node tools/check_sensors.mjs --faults --check-c packet.c --diagnostics
node tools/check_sensors.mjs --faults --check-c reference.c --junit after.xml
node tools/check_sensors.mjs --observed control.txt
```

The first two commands deliberately exit 1 before you edit the guard. The reference and control exit 0. Invalid files and output collisions exit 2. Use new output filenames on each run. Add `--sarif path.sarif` to save new diagnostics.

The checker validates the generated C template and reads five binary switches. It never evaluates source. The same edited file works in **Test a guard → Open C test** in the browser. Compile the program directly to test changes elsewhere in the code.

```sh
cc -std=c11 -Wall -Wextra -Werror -O2 packet.c -o packet
./packet --case
./packet
./packet --strict
```

To repeat on an x86-64 QNX 8 target, compile with `qcc -Vgcc_ntox86_64 -std=c11 -O2 packet.c -o packet` on a configured QNX SDP 8 host. Run the binary on the target. The generated `sensor_guard.c` contains the complete six-channel monitor, tables and QNX IPC path. Compile it the same way and use `./guard --packets` or `./guard --clean --packets` after naming the binary `guard`. The file under `native/` is the original template used to verify the monitor's source hash.

The workstation rechecks the bundled QNX records locally. A new trace has no target attestation. `SHA256SUMS` covers the original files before editing. The code is distributed under the included MIT license.
