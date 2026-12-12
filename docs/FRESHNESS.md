# A pressure beat arrives twice

Open **Pressure replay** from the Dashboard to follow a pressure packet from acquisition to display. During an 840 ms replay the incoming waveform keeps rising and falling. The native QNX receiver has already seen every acquisition ID in that beat. An engineer can see the repeated pressure, find its original delivery and read the receiver decision at the same cursor. [Watch the demonstration](freshness-workflow.mp4) · [Open the packet case sheet](freshness-case.html)

![Source, delivered and accepted pressure traces beside a held heart frame and the QNX receiver verdict](../evidence/freshness-console.png)

## Present the incident

1. Open the recorded case. Select a replay packet on the chart. The top strip shows `STALE DATA`, the identity on the wire and the largest acquisition ID previously accepted. Set **Frame source** to **Delivered** to examine the pose represented by the old packet, then **Last accepted** to see where the protected view holds. The reference anatomy illustrates packet phase. [Atlas credits](../web/HEART-CREDITS.txt)
2. At source time **2.120 s** (slot 53), the fixture generated acquisition **54**. The wire delivered **33** while the accepted high-water mark remained **42**. Choose **Go to first delivery** to inspect acquisition 33 in slot 32. **Back to repeated delivery** returns to slot 53. The three lineage buttons show the same ten pressures under acquisition 12 (`LIVE`), acquisition 33 (`LIVE`) and acquisition 33 again (`STALE DATA`). New acquisition identity allowed the receiver to accept two identical beats. The repeated pressure block includes **121.2 mmHg** at sample offset 20 ms. The current source produced **130.8 mmHg** at that instant. On the archived guest clock these deliveries were **837.056 ms** apart. [Capture and native exchanges](../evidence/qnx-freshness.json)
3. Jump to loss and recovery. In the archived capture the native monitor declared `SIGNAL LOST` **503.124 ms** after the last packet. The next delivery carried acquisition **85** and restored `LIVE`. On a connected target choose **Run on QNX** for a fresh receiver run, then use **Save JSON** to retain its process ID, timestamps and raw exchanges. [QNX installation](QNX-TARGET.md)

## Reopen and compare a saved run

Choose **Save JSON** to keep the complete receiver record. Later, under **Compare captures**, use **Open saved JSON**. The workstation checks the file on its local service against the QNX commands, native replies and pressure stimulus. Once it passes, the source badge reads **Verified file** and the timeline opens that capture. File review works offline. The Windows distribution includes the filmed example under `examples/qnx-freshness-filmed.json`. **Open recording** returns to the bundled reference case.

The comparison shows the selected and reference receiver PIDs, first repeated acquisition, pulse counts and measured time to signal loss. **Time beyond timeout** subtracts the configured threshold in each run. For example, the filmed receiver declared loss **13.7 ms** beyond its 500 ms threshold compared with **3.1 ms** in the reference, a **+10.6 ms** difference. Equal transcript hashes identify another copy of the same capture. [Open the filmed example](../evidence/qnx-freshness-filmed.json)

Under **Native receiver record**, expand **Inspect silent interval**. The dashed line marks the 500 ms timeout. The triangle marks the instant the QNX receiver changed state. With the filmed file open, **First poll reporting loss** selects slot 75. Its reply was assembled **522.1 ms** after the last packet and reports a loss transition at **513.7 ms**. At **Final silent poll**, 63 packets have arrived, the same count as at **Last delivery**, while the timer-pulse count has increased from 221 to 298. Click a point or use the arrow keys on the chart to move the main review cursor. [Timer observations and capture comparison](../evidence/freshness-timing.png)

## What reaches the receiver

The source fixture begins by playing the recorded 100%-resistance QNX beat twice. At the start of replay it switches to a separately settled 145% resistance waveform. Both source beats have a period of 840 ms and one pressure sample every 4 ms. The fixture takes the first 210 samples of each periodic beat, groups ten into each 40 ms block and rounds modeled LV pressure to tenths of a millimetre of mercury. The source lane reveals the fixture's ground truth to the reviewer. [Pump model and native recordings](PUMP.md)

| Stage | Source fixture | Receiver input | Display |
| --- | --- | --- | --- |
| Baseline | 100% beat | New packets with advancing IDs | Current pressure available |
| Replay | 145% beat | A copy of the preceding 100% beat, with its original packet IDs | Repeated wave remains visible in the incoming trace. The accepted view holds. |
| Silence | 145% beat | Zero pressure packets | A gap opens. The receiver declares loss when a timer pulse observes the elapsed timeout. |
| Recovery | 145% beat | A new packet with an advancing ID | Current pressure resumes. |

The archived beats represent two steady conditions. Switching source fixtures establishes an exact expected value for every sample. The study uses synthetic pressures and ordered acquisition IDs. A source that assigns new IDs to old samples falls outside this detector's assumptions. [Pump evidence](../evidence/qnx-pump.json) · [Receiver policy](../native/monitor.c)

## Inside QNX

A separate instance of the existing native QNX monitor handles this test. Its bridge sends a packet with `MsgSend`. The receiver obtains it through `MsgReceive`, updates the high-water mark when the acquisition ID advances and replies using `MsgReply`. A repeated ID produces `STALE DATA` at packet processing time. The monitor time-stamps decisions on the guest monotonic clock. [Native bridge and receiver](../native/qnx.c) · [QNX synchronous message passing](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.sys_arch/topic/ipc_Sync_messaging.html)

During the interruption, a periodic `CLOCK_MONOTONIC` timer continues delivering QNX pulses to the receiver. Once the elapsed time since the last packet reaches 500 ms, a pulse generates `SIGNAL LOST`. Diagnostic queries can observe this transition and the pulse count while the packet count stays fixed. The nominal 40 ms source slots and the guest's measured processing times are separate clocks. [Timer policy](../native/monitor.c) · [QNX timer pulses](https://qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_create.html)

## Verify a case

The included recording contains 105 scheduled source slots, 84 data messages and 21 diagnostic queries during silence. QNX monitor PID 15810595 counted 414 timer pulses. From the last replay packet to the final silent query the native packet count stayed at 63 while the pulse count rose from 247 to 330. The guest reported a 1 ms clock resolution. Some captured intervals are shorter than that nominal resolution. Virtual-machine scheduling affects measured times on subsequent runs. [Recorded native exchanges and monitor fingerprint](../evidence/qnx-freshness.json)

The film starts on that recording and ends with a new QNX run. The on-camera receiver, PID 16085027, received 84 pressure packets and counted 380 timer pulses. In that run it declared loss 513.713 ms after the last packet. The screenshot comes from that second receiver. [On-camera JSON receipt](../evidence/qnx-freshness-filmed.json)

In the checkout, run the first command to verify the included capture. The second checks the filmed run. Substitute a JSON file saved from your own session to audit another trial. The verifier rebuilds the source stimulus and state history from the native exchanges and checks the guest counters and transition timestamps. To compare the receiver executable as well, append `--monitor-elf` and its path in the extracted QNX target kit. [Independent audit](../tools/challenge_audit.py)

```powershell
py tools/challenge_audit.py verify
py tools/challenge_audit.py verify evidence/qnx-freshness-filmed.json
```

