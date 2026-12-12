# Receiver clock

Open **Receiver clock** in the Dashboard’s QNX timing tools, below the miniature simulation. It is also available in **Event review → Run evidence**. The reference and stall runs use the same absolute timer schedule. Hold beat 4 at **487 ms** and switch runs. In the supplied trace, the source and the stalled display disagree about the 145% protocol’s aortic valve. **Anatomy ↓** opens the native and displayed samples side by side. Both cameras follow the same orientation. Switch to a coronal brain section to compare the cerebral pressure samples at those two times. [Watch the demonstration](receiver-clock.mp4)

![Pulse scope and held valve states on the recorded QNX receiver](../evidence/receiver-clock.png)

| Beat 4 at a replay cursor of 487 ms | Reference | Receiver stall |
| --- | ---: | ---: |
| Most recent pulse tag read | 30 | 28 |
| Source time on the display | 484 ms | 452 ms |
| Age of displayed source sample | 3 ms | 35 ms |
| Displayed valve at 145% resistance | Closed | Open |
| Displayed aortic pressure at 145% | 119.39 mmHg | 124.51 mmHg |
| Largest inter-receipt interval across the full capture | 20.646233 ms | 48.504069 ms |

![Same load and cursor, with the native valve closed and the displayed valve open](../evidence/receiver-clock-anatomy.png)

To compare a display that queues deadline-stamped payloads, open **Renderer queue**. **Audit saved clock on QNX** accepts a capture saved here, so both paint policies can replay that exact receiver incident. [Renderer queue guide](RENDERER-QUEUE.md)

## Follow a pulse

The probe arms 64 individually tagged one-shot timers on a private QNX channel. Each timer delivers its slot number in a pulse. Deadlines use `CLOCK_MONOTONIC` and `TIMER_ABSTIME` at offsets of 4, 20, 36, …, 1012 ms. The receiver timestamps the return of `MsgReceivePulse()`. Deadlines describe the programmed schedule. Receive timestamps include any time the worker spent waiting to run or to read its channel. [Native probe](../native/display_clock.c) · [QNX timer_settime](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_settime.html) · [QNX MsgReceivePulse](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceivepulse.html)

The second run requests a 48 ms receiver sleep after slot 28. Its measured sleep lasted 48.500474 ms. The program subsequently read slots 29, 30 and 31 at 501.227947, 501.228430 and 501.228703 ms. All three reads selected the 500 ms sample during host replay. Both runs received all 64 tags. Multiple receipts can select the same source row, and the display can skip a source row even when every tag arrives. [Recorded guest stdout, decoded frames and fingerprints](../evidence/display-clock.json)

The host maps elapsed guest time onto an independently recorded 840 ms synthetic beat. At each read it picks the newest 4 ms source sample available at that instant and holds it until another receipt. The display starts empty. The first deadline maps to beat time 4 ms. At cursor 487 ms, the latest native sample is the one at 484 ms. Aortic closing in the 145% protocol was recorded at 481.75 ms and in the 75% protocol at 484.50 ms. The 484 ms source sample therefore separates their valve states. The 3D panel compares the source and held frame within a single selected protocol. The accompanying cerebral pressure comes from the modeled high-compliance bed. [Cardiac phase audit](DISPLAY-REFRESH.md) · [Cerebral model](CEREBRAL.md)

## Repeat or gate a capture

**Capture on QNX** starts two fresh processes on the configured QNX 8 x86_64 target. Measured times vary between acquisitions. **Save clock capture** retains the full pair and original stdout. **Open capture** verifies it before replacing the active recording. A configured target needs the display-clock binary from the current target kit. [Target installation](QNX-TARGET.md)

The CLI accepts the same capture. The following two gates on the shipped trace exit 0 and 1 respectively. The 32 ms limit is a chosen test budget for the maximum gap between consecutive reads across all 64 receipts in each run. The scope reports the largest interval within the 840 ms beat. In this reference capture that interval was 19.438 ms. The largest interval of the full run occurred after the end of the beat. Invalid inputs exit 2.

```powershell
node tools/receiver_clock.mjs --beat 4 --time 487 --run reference --max-gap-ms 32
node tools/receiver_clock.mjs --beat 4 --time 487 --run stall --max-gap-ms 32
node tools/receiver_clock.mjs --capture receiver-clock.json --run stall --beat 4 --csv
node tools/receiver_clock.mjs --trace | Set-Content -Encoding ascii receiver-clock.trace.json
```

**Export beat CSV** contains the in-beat deliveries, their native timestamps and selected pressure samples. **Export trace** writes both complete guest runs for Perfetto, including the programmed deadlines, timed receives and deliberate sleep. The trace retains the separation between the two runs on the guest monotonic clock. Perfetto Trace Processor v59.1 read all 128 deadlines, 128 receipts and the single 48,500,474 ns sleep from the archived pair. Source verification and the timing gate run offline. [Open the example trace in your trace viewer](../evidence/receiver-clock.trace.json) · [Host CLI](../tools/receiver_clock.mjs)

A source checkout can acquire or verify the evidence with Python. Use a new filename for each acquisition.

```powershell
py tools/display_clock.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config --out build/receiver-clock-new.json
py tools/display_clock.py build/receiver-clock-new.json
```

The capture records guest process IDs, the probe source and executable hashes, the original stdout and its SHA-256. The checker validates the decoded timestamps, all slot IDs and the requested pause against that output. These are unsigned observations of a software receiver in a QNX guest. The heart and brain values come from separate recorded simulations. The experiment measures when the worker reads a pulse. Physical screen presentation latency requires separate instrumentation. [Capture and offline verifier](../tools/display_clock.py)
