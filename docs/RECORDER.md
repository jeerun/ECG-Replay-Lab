# Inspect a recorded run

Open **Flight recorder** in the app to examine packet deliveries after a test. The recorder opens a captured QNX run even when the current monitor is **Host simulation**. Its backend label and verdict belong to the recording. Moving the playback cursor leaves the live acquisition running.

1. Open the passing example and choose **First replay**. The monitor reports **STALE DATA** at +4.984 s. **Go to original** takes you to the same acquisition at +1.994 s, while the receiver was **LIVE**. Choose **First replay** again to compare the matching source sequence and payload digest with the later arrival time.
2. Press **Play** or drag the time cursor. Select the **SIGNAL LOST** transition. The passing example has a 2,031.884 ms delivery gap. The monitor reported loss 505.533 ms after the last arrival, then returned to **LIVE** on the next fresh packet. Focus the timeline and use the arrow keys to step between packets, or Home and End to move to the bounds.
3. Open **QNX · failed run** and inspect **Run verdict** and **Recorded checks**. The failing check is “Stage 1 received data at the planned cadence.” The monitor still reported the expected sequence of freshness states.
4. Choose **Import JSON** to inspect an evidence export. A scenario JSON contains instructions for generating traffic. The recorder needs the resulting packet ledger and transitions. Use **Event review → Inspect snapshot** for the current session, or **Open in flight recorder** from a saved run.

In the provided passing recording, 375 deliveries reference 103 distinct blocks. Each block contains all ten original source samples. The original delivery of sequence 51 and its first replay both reference block 42. Its first three samples are 584, 327 and 102. Compare those samples with the different arrival timestamps in the inspection table. [Passing QNX evidence](../evidence/qnx-flight-recorder.json)

Expand **Receiver diagnostics** for the native counters from that run. The QNX monitor received 375 packet messages and 1,694 timer pulses. Its configured timer period was 10 ms and its longest observed timer interval was 15.571 ms.

Legacy exports may retain only packet digests and illustrative examples. They support identity and timing comparisons, while a continuous sample trace requires the recorded blocks. [Failing QNX evidence](../evidence/qnx-instrumented-cadence-fail.json)

The time axis follows receiver monotonic time relative to the recording start. The source sequence identifies acquisition order. Compare arrival times within a recording to measure a silence interval or the elapsed time between duplicate deliveries.

![First repeat in the passing QNX recording, with the state timeline, samples and two packet receipts](../evidence/flight-recorder.png)

Select **Compare runs** to compare the interval before each delivery across two recordings and inspect the longest gap in either one. [Compare QNX stage timing](COMPARE.md)
