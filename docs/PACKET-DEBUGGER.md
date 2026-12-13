# Debug a packet in your editor

[Download the workspace](https://ecg-replay-judges.ember-hosted-preview.workers.dev/downloads/packet-debugger.zip) · [Open the 3D replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors) · [Read the protocol](https://github.com/jeerun/ECG-Replay-Lab/blob/main/docs/SENSOR-LAB.md)

Extract the archive and open the **ECG-Packet-Debugger** folder. The checks run on Node.js 22 or newer, without installation of packages or extensions. You can work offline. All inputs are synthetic software tests.

## In Visual Studio Code

1. Inspect `.vscode/tasks.json` and the source. The [tasks](https://code.visualstudio.com/docs/debugtest/tasks) run only on request. Choose **Terminal → Run Task → ECG: Inspect injected trace**. Expect nine errors. Select **ECG004** for the wrist in **Problems**. At line 841, column 133, the old packet contains sequence 210. Its display of 108.6 matches sequence 280 exactly.
2. Choose **ECG: Check C guard**. This is also the default build task. The fitted rule catches every fault in the trace. The three errors in `packet.c` show what happens if someone changes just a channel, a source PID or a source row.
3. Change the three disabled `CHECK_` switches in `packet.c` from `0` to `1`. Save and run the build task again. Expect 8/8 passes. The reference implementation is in `reference.c`.
4. Run **ECG: Check control** to inspect the clean recording. For a capture from your own test producer, open its saved text file and run **ECG: Inspect active trace**. This checks the file on disk.

Checking the C guard does not repair a broken producer. The injected capture must still fail. The two SARIF files describe the original fixtures before editing.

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
