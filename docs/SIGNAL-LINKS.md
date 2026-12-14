# Signal alignment

## Start with the simulation

[Open the replay](https://ecg-replay-judges.ember-hosted-preview.workers.dev/) and choose **Take a tour** or press **?**. **Next** steps through the chest, vessel, brain section, wrist and QNX evidence. **Auto-play** demonstrates the controls and stops on the final evidence. Interacting with the model stops the automatic steps. **Escape** closes a dialog or ends the tour and restores the original view. The [automatic walkthrough](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?tour=play) starts in manual mode when reduced motion is enabled.

On the local dashboard, choose **3D replay**. Use **All tools → Dashboard** to go back. On the hosted site, **All tools → Save offline replay** verifies the viewer and saves the selected camera, signal, model time, section and trace panel in one HTML file. The saved file runs without a server. A copied link opens the same selection online.

Drag to orbit the model. The two step buttons move the cursor by 4 ms. Select a waveform to focus its source. **Heart close-up → Aortic valve** follows the state of the valve on the reference beat. **Blood flow → Side view** opens an illustrative vessel. The host integrates the recorded aortic flow curve and adds a small drift to position the cells. Cell size, speed and the vessel geometry are illustrative. They do not estimate oxygen, measure blood velocity or predict a clinical event. If WebGL is unavailable, the viewer labels its simplified rendering. Timing checks remain available.

## Follow a wrist ID

[Inspect a simulated 98% reading](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=sync&display=pairs) · [Compare the clean run](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=sync&mode=clean&display=pairs) · [Follow the frozen aorta](https://ecg-replay-judges.ember-hosted-preview.workers.dev/organ-lab?view=sensors&replay=sync&ms=1244&channel=heart)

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

[Pause on the wrong wrist ID](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&mode=faults&ms=6720&panel=trace). Choose **Replay IPC**. **Both** shows eight selected events in kernel order. Select **Sensors** or **Optical** to zoom to one exchange. In this optical exchange, 48.463 µs elapsed from send to receive and 0.337 µs from receive to reply. The monitor rejected the wrist ID. Those timings are observations from that run.

[![Optical exchange with receive line, cycle timing and the two measured intervals.](../evidence/qnx-simulation-ipc.png)](https://ecg-replay-judges.ember-hosted-preview.workers.dev/?view=simulation&mode=faults&ms=6720&panel=trace)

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
