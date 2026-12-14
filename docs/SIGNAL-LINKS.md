# Signal alignment

## Start with the simulation

[Open the replay](https://ecg-replay-lab.pages.dev/) and choose **Take a tour** or press **?**. **Next** steps through the chest, vessel, brain section, wrist and QNX evidence. **Auto-play** demonstrates the controls and stops on the final evidence. Interacting with the model stops the automatic steps. **Escape** closes a dialog or ends the tour and restores the original view. The [automatic walkthrough](https://ecg-replay-lab.pages.dev/?tour=play) starts in manual mode when reduced motion is enabled.

On the local dashboard, choose **3D replay**. Use **All tools → Dashboard** to go back. On the hosted site, **All tools → Save offline replay** verifies the viewer and saves the selected camera, signal, model time, section and trace panel in one HTML file. The saved file runs without a server. A copied link opens the same selection online.

Drag to orbit the model. The two step buttons move the cursor by 4 ms. Select a waveform to focus its source. **Heart close-up → Aortic valve** follows the state of the valve on the reference beat. **Blood flow → Side view** opens an illustrative vessel. The host integrates the recorded aortic flow curve and adds a small drift to position the cells. Cell size, speed and the vessel geometry are illustrative. They do not estimate oxygen, measure blood velocity or predict a clinical event. If WebGL is unavailable, the viewer labels its simplified rendering. Timing checks remain available.

## Follow a wrist ID

[Inspect a simulated 98% reading](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=sync&display=pairs) · [Compare the clean run](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=sync&mode=clean&display=pairs) · [Follow the frozen aorta](https://ecg-replay-lab.pages.dev/organ-lab?view=sensors&replay=sync&ms=1244&channel=heart)

At 6.720 s the host sees **seven valid packets and only four valid pairs**. The percentage is right. Its foreign key identifies the wrong wrist sample.

1. Select **#490** to jump to the wrist at 5.880 s. **Back to sample** returns to the failure. Select **#560** to check the required sample at 6.720 s.
2. Open **QNX trace**. The monitor received both messages. **7 inputs** shows which packet contains the wrong tag.
3. Open **Compare checks**. An algorithm that validates packets independently releases 294 bad pairs in this recording. Select a failure interval to inspect its first tick.
4. Use **Pairs** and **Why two delays?** to find out why exact value matching cannot always identify the right beat.
5. In **Timeline**, choose a raw value to change cameras. Clicking a waveform also seeks to that time. Left and right step in 4 ms increments. Up and down change the selected signal on a focused trace.

![Recorded wrist sample on the 3D band with all five relationships at the selected time](../evidence/qnx-signal-links.png)

## What the signals mean

The experiment tests software joins. All signals are synthetic. There is no connected wearable, patient input or clinical alarm. The 3D anatomy follows the reference model. The virtual band shows the **wrist packet ID**. A percentage in the raw timeline can be withheld from the joined result.

| Signal | Publication | Rule at a display tick |
| --- | ---: | --- |
| Aortic pressure | 4 ms | Check sequence, recording PID, row and fixed-point value. |
| Cerebral pressure | 4 ms | Require the same phase of the model beat as the accepted aortic sample. Pressure magnitudes can differ. |
| Left and right lung volume change | 20 ms each | Sum only when both channels came from their correct sides and the same respiratory sample. |
| Wrist pressure loopback | 12 ms | Compare against the accepted aortic publication 48 ms before the wrist publication. |
| Ankle pressure loopback | 28 ms | Compare against the accepted aortic publication 112 ms before the ankle publication. |
| Wrist SpO₂ | 84 ms | Check the synthetic percentage and quality flag. Require the correct ID of the valid wrist publication at the optical timestamp. |

The aortic and cerebral models repeat every 840 ms. The volume model repeats every 5 s. The displayed 71.4 beats/min and 12 breaths/min describe those model periods. The wrist and ankle repeat aortic data with programmed delays. The SpO₂ generator uses independent constant levels. The experiment makes no inference about oxygen from pressure, breathing, heart rate or the brain model.

Logical time runs from 0 through 8,396 ms in 4 ms steps. Source lookup uses `floor(display_ms / cadence) × cadence` before subtracting the programmed delay. A wrist publication can update six times between consecutive optical packets. Repainting a held packet does not move its source. The first 61 link checks with insufficient history are marked **Waiting**.

### What happens when one update freezes?

Each stop under **Follow a frozen sample** replays the same recording. The aortic publisher repeats its 1,240 ms sample through 1,320 ms. A new local sequence on a downstream channel is insufficient to establish that its parent is valid.

| Replay time | First effect |
| ---: | --- |
| 1,244 ms | The aortic update stalls. The beat pair fails. |
| 1,296 ms | The wrist requests the invalid aortic sample at 1,248 ms. |
| 1,344 ms | The next optical publication refers to a wrist packet whose aortic source failed. |
| 1,372 ms | The ankle reaches the frozen window at a different cadence. |
| 1,456 ms | All five links are valid again. |

The original seven [sensor cases](SENSOR-LAB.md) still run. The added optical faults exercise two different paths. From 6,720 to 6,804 ms the ID is one beat old. From 7,560 to 7,812 ms the contact flag is off for three optical publications. The UI hides the percentage and reports the age of the last accepted sample, at 7,476 ms. Each end boundary is exclusive.

### Why two delays?

The host scores every candidate delay from 0 to 1,676 ms in 4 ms steps. All candidates use the same observed publications after 1,680 ms. It counts **exact** matches of the fixed-point aortic value, without packet IDs, reference rows or acceptance masks.

| Clean loopback | Exact matches | Equally good delays |
| --- | ---: | --- |
| Wrist | 560 of 560 | 48 ms and 888 ms |
| Ankle | 240 of 240 | 112 ms and 952 ms |

Both ties are one full beat apart. A frozen aortic update changes this result in the fault run. The replayed wrist cycle at 3,360 ms still demonstrates why the sequence matters. The delay search is a diagnostic for these deterministic copies only.

## QNX evidence and host checks

[signal_links.c](../native/signal_links.c) uses the six-packet producer and checker from [sensor_guard.c](../native/sensor_guard.c). The host generates the C table from the two pinned input recordings. The single-file export includes the table and both code paths.

Each profile ran in an isolated, single-vCPU QNX 8.0 x86-64 guest. A monitor creates two channels. Separate processes use `ConnectAttach` and synchronous `MsgSend`. The monitor checks the actual sender PID and message size on `MsgReceive`, verifies the publications, then sends the decisions with `MsgReply`. There are 2,100 sensor bundles and 100 optical submissions per profile, **4,400 transactions** across fault and control.

At 6.720 s in the [fault recording](../evidence/qnx-signal-links.json), stdout line 1,684 includes `80:490:98:1`. The expected tag is 560. All seven packet masks are zero. The last of the five link results is 2. The corresponding clean row reads `80:560:98:1`.

| Stream | Sender PID | Monitor PID | Channel | Send / wait / receive / reply in traceprinter | Kernel interval |
| --- | ---: | ---: | ---: | --- | ---: |
| Sensor bundle | 2154522 | 2150425 | 1 | 16508 / 16509 / 16511 / 16516 | 1.909 µs |
| Optical #80 | 2154523 | 2150425 | 2 | 16345 / 16346 / 16513 / 16514 | 48.800 µs |

The kernel evidence identifies message delivery and reply order. The C guard makes the acceptance decision. The recorded sender IDs differ from the historical source PIDs inside the waveform packets. The host reconstructs all packets and results separately and binds every receive ID to a send, sender blocking state, receive and reply. It checks line order, cycle counters, trace buffers, elapsed times and the pinned recording digest.

The guest runs the logical test as quickly as possible. Kernel intervals use trace cycles from that run. They are independent of model time and browser playback speed. The values describe this capture only. No deadline guarantee is implied.

## Inspect the kernel timing

[Pause on the wrong wrist ID](https://ecg-replay-lab.pages.dev/?view=simulation&mode=faults&ms=6720&panel=trace). Choose **Replay IPC**. **Both** shows eight selected events in kernel order. Select **Sensors** or **Optical** to zoom to one exchange. In this optical exchange, 48.463 µs elapsed from send to receive and 0.337 µs from receive to reply. The monitor rejected the wrist ID. Those timings are observations from that run.

[![Optical exchange with receive line, cycle timing and the two measured intervals.](../evidence/qnx-simulation-ipc.png)](https://ecg-replay-lab.pages.dev/?view=simulation&mode=faults&ms=6720&panel=trace)

The time axis starts at the first selected send. Each zoom starts at that stream’s own send. The event buttons advance in recorded order at a readable pace. The omitted count covers unselected events in that interval. Where the two streams update at different times, the optical row keeps the timestamp of its own publication.

Choose **Perfetto JSON** to export the entire displayed run. The host writes the same JSON from the command line with Node.js 22 or newer.

```sh
node tools/check_signal_links.mjs --mode faults --trace faults.trace.json
node tools/check_signal_links.mjs --mode clean --trace clean.trace.json
```

Each file includes 8,800 recorded events and 2,200 derived send-to-reply spans. Use **Inspect trace** in the lab to inspect the packet fields and original log lines. Open the [Chrome JSON trace in Perfetto](https://perfetto.dev/docs/getting-started/other-formats#chrome-json-format) and run this query against the fault file.

```sql
SELECT name, round(dur / 1e3, 3) AS duration_us,
       extract_arg(arg_set_id, 'args.wrist_id') AS wrist_id,
       extract_arg(arg_set_id, 'args.expected_wrist_id') AS expected_id,
       extract_arg(arg_set_id, 'args.checks.oxygen') AS verdict
FROM slice
WHERE category = 'QNX.IPC'
  AND extract_arg(arg_set_id, 'args.model_ms') = 6720
ORDER BY ts
```

The optical row reports `490`, `560` and `Wrong ID`. The clean file reports `560`, `560` and `Match`. Both rows carry the link decision for this tick. Only the optical row carries the wrist identifiers.

## Regression test

Use Node.js 22 or newer from the checkout. The verifier needs no package installation, guest or network connection. Each export requires a new path.

```sh
node tools/check_signal_links.mjs --policy numbers
node tools/check_signal_links.mjs --policy fields --junit fields.xml --csv ticks.csv
node tools/check_signal_links.mjs --policy linked --junit linked.xml --json linked.json
node tools/check_signal_links.mjs --mode clean --policy fields
node --test tests/test_signal_links.mjs
```

| Display policy | Invalid pairs released | Exit |
| --- | ---: | ---: |
| Rounded numbers and presence | 591 | 1 |
| Individual packet checks | 294 | 1 |
| Linked guard | 0 | 0 |
| Clean run with individual checks | 0 | 0 |

The fault run has 10,500 link checks, 777 rejected pairs and 61 waiting for history. Each count refers to **one link on one 4 ms tick**. The linked policy still rejects all 777 bad pairs. Its pass means none of them was released. Invalid input, invalid output or a failed evidence check returns exit 2.

Build and pin an offline investigation. The middle command below intentionally exits 1 and still writes the failing report. The last command opens the downstream effect at 1,344 ms when the report is viewed.

```sh
python tools/build_organ_offline.py
node tools/check_signal_links.mjs --policy fields --display pairs --html Signal-links.html
node tools/check_signal_links.mjs --channel oxygen --ms 1344 --html Follow-source.html
```

The [browser test](../tools/check_trace_browser.py) runs with network access disabled. It checks both XML files byte for byte, changes the wrist ID selection, exercises the quality failure and follows recovery. The CI artifact contains `trace/continuity/Signal-links.html`. The [portable C test](../tests/test_signal_links.py) compares every input and decision with the guest transcript while excluding QNX receive IDs and completion times.

### Capture another run

Use a disposable one-CPU guest that you control with no other workload or active trace. The QNX 8 SDP, `traceprinter`, working SSH configuration and guest `tracelogger` are needed for capture. The logger is system-wide. The tool retains clock and buffer metadata plus filtered message events for the lab processes. Temporary raw traces stay out of the export.

```sh
python tools/capture_signal_links.py --qnx-ssh isolated-guest --out New-run.json
node tools/check_signal_links.mjs --input New-run.json --display pairs --html New-run.html
```

An imported transcript is checked for internal consistency against the same trusted source and fixed inputs. It is labeled separately and cannot authenticate the machine that produced it. The host never executes a program from an imported JSON file.

## Test a wrist fix

[Try the four rules](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial) · [Watch a valid reading disappear](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=latest) · [Compare the C builds](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=linked&compare=code)

Start with **Replay fault → Test a fix**. On the fault run, the 98% reading at 6.720 s points to wrist #490, one beat behind #560. Checking only the oxygen packet lets that reading through. What should replace that check?

1. **Try latest ID** switches to a clean run. Press **Play 84 ms** or choose wrist #560 and then #561. At 6.732 s the wrist ID has advanced. The oxygen reading still belongs to #560. The latest-ID rule hides it for 18 of the 21 display ticks in this window.
2. **Use ID at capture** remembers the correct ID. At 1.344 s both IDs are #112, yet the wrist depends on an aortic sample that failed validation at 1.296 s. Checking the ID alone displays one whole bad window.
3. **Check the source** also remembers whether the wrist input passed when the oxygen packet arrived. All 21 ticks now agree with the monitor. **Open trace** takes the selected tick into the 3D replay. **Test a fix** returns to the same tick and rule.
4. Select **See C change**. The two native programs ran on QNX with the same `linked` argument. One line differs. The first build exits 1. The restored guard exits 0. **Reproduce** also provides the selected rule's report, source, recorded logs and, on the hosted site, an offline test at the chosen tick.

[![Two QNX builds of the wrist check showing the single source change and exit codes.](../evidence/qnx-wrist-patch.png)](https://ecg-replay-lab.pages.dev/?view=simulation&panel=trial&rule=linked&compare=code)

Each run has 100 optical samples. One lasts 84 ms, covering seven wrist updates and 21 display ticks. The first window in each run waits for history. That leaves **4,158 scored ticks** across two runs, with 42 warm-up ticks excluded. A count below is a number of display ticks, and several can belong to one packet.

| Rule | Fault run, invalid shown | Fault run, valid hidden | Clean run, invalid shown | Clean run, valid hidden | Exit |
| --- | ---: | ---: | ---: | ---: | ---: |
| `packet` | 252 | 0 | 0 | 0 | 1 |
| `latest` | 0 | 1,512 | 0 | 1,782 | 1 |
| `sample` | 21 | 0 | 0 | 0 | 1 |
| `linked` | 0 | 0 | 0 | 0 | 0 |

This test scores only the oxygen-to-wrist decision. The `fields` result of 294 in the [signal alignment test](#regression-test) counts all five links on the fault run.

### Run the display regression

In a fresh output directory, use the paths to the tools in this checkout, or run the following from the repository root with unused output names. The first command intentionally exits 1. Both commands verify the recordings. Invalid evidence, unsupported arguments and existing output paths return 2.

```sh
node tools/check_wrist_trial.mjs --rule latest --junit latest.xml --json latest.json
node tools/check_wrist_trial.mjs --rule linked --c wrist.c --before-c before.c --junit linked.xml
```

To keep a failure for review, run `python tools/build_organ_offline.py` and then `node tools/check_wrist_trial.mjs --rule latest --html Wrist-test.html`. The report opens on the first disagreement at 96 ms. The passing report opens at the original bad ID. The workflow artifact includes `wrist-test/Wrist-test.html`, both C files, raw QNX results and separate JUnit and JSON reports for each rule.

Both C programs are self-contained. Compile each with a C11 compiler on the host, or use `qcc -Vgcc_ntox86_64 -std=c11 -O2` for a QNX 8 x86-64 guest and run the binaries there. Execute each command separately so that the expected first failure does not stop the comparison.

```sh
cc -std=c11 -O2 before.c -o before
cc -std=c11 -O2 wrist.c -o wrist
./before linked
./wrist linked
```

### Check your own build

In **Reproduce**, download `wrist.c`. Change the `LINKED` branch of `wrist_tick` and compile. Run without a rule argument to emit the complete log. The verifier treats the source and machine of an imported file as unverified. Three reference rules and the original signal inputs must stay unchanged.

```sh
cc -std=c11 -O2 wrist.c -o wrist
./wrist > run.txt
node tools/check_wrist_trial.mjs --candidate run.txt --junit review.xml --json review.json
```

Or select **Reproduce → Open run.txt** and inspect **My build** at the first disagreement. Use `--html review.html` after building the offline viewer to open the same result without a network. The output stays local. A personal log has no public share link. Removing it restores the four recorded rules. The unmodified `before.c` gives 21 invalid displayed ticks. The supplied `wrist.c` gives zero. A failing display rule exits 1 in the checker. A malformed or incomplete log exits 2.

For different input streams, use the [packet timing tool](PACKET-TIMING.md) to import your own sequence numbers and timestamps.

### How the native wrist test works

The C function `wrist_tick` receives a publication flag, the packet check, two IDs and upstream status. It has no access to the reference verdict. In the QNX build, the two publishers and monitor repeat the message exchanges. The host build uses the same input generation in-process. A separate table of expected decisions comes from the [original monitor run](../evidence/qnx-signal-links.json). The [four-rule run](../evidence/qnx-wrist-trial.json) retains one bit per rule on every tick. The [two-build run](../evidence/qnx-wrist-patch.json) includes source and binary hashes, process details, output and exit codes.

The browser replays just the C decision function in a small, import-free WebAssembly module. It checks the result against a separate JavaScript lookup and the recorded QNX decisions. Without WebAssembly the viewer labels the JavaScript path. Neither path executes binaries from imported files. The browser does not run QNX IPC. Use `python tools/build_wrist_wasm.py --zig /path/to/zig` with [Zig 0.14.1](https://ziglang.org/download/#release-0.14.1) to compare the embedded bytes with a fresh build of [wrist_trial.c](../native/wrist_trial.c).

### Repeat the native wrist checks

Use the QNX 8 SDP and a test guest you control with an SSH alias. These commands compile trusted local source and run temporary executables on that guest. They do not start the kernel logger. Inspect a new capture with `--receipt` or `--patch` before comparing any results. The hash and consistency checks cannot authenticate a machine.

```sh
python tools/capture_wrist_trial.py --qnx-ssh isolated-guest --out Trial.json
node tools/check_wrist_trial.mjs --receipt Trial.json
python tools/capture_wrist_trial.py --qnx-ssh isolated-guest --patch --out Patch.json
node tools/check_wrist_trial.mjs --patch Patch.json
```
