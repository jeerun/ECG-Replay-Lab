# Bench rounds

Open **Bench rounds** on the Dashboard. The three tabs follow one modeled beat from the left ventricle, to a virtual ultrasound measurement, to the pressure receiver when old packets come back. The bundled case opens with its original QNX results. **Run on QNX** repeats the three native acquisitions on a connected guest and replaces the displayed study once the complete set passes verification.

[Watch the workstation demo](bench-rounds.mp4) · [Open the portable case sheet](bench-rounds-case.html) · [Download the filmed session](../evidence/qnx-rounds.json)

![Bench rounds workstation showing the modeled signal and the corresponding QNX evidence](../evidence/bench-rounds.png)

## Present it in one minute

| Time | Action | What to look for |
| --- | --- | --- |
| 0–15 s | Open **Cardiac pump**. Select **Peak outflow** and move the cursor. | The cutaway, valve state and pressure traces follow the same model time. A QNX worker solved the baseline beat. The stroke volume is 68.71 mL. |
| 15–30 s | Choose **Virtual Doppler**. Move the cursor across the ejection band. | The spectrum comes from complex samples acquired at 8 kHz. The 60° beam sees a projected stroke volume of 34.36 mL. Both stations reference the same baseline waveform. |
| 30–45 s | Choose **Pressure replay**. Select **Replay**, **Signal lost**, then **Recovery**. | The repeated block carries an earlier acquisition ID. The high-water mark stays in place. During silence, periodic QNX timer pulses drive the loss decision. A fresh acquisition restores LIVE. |
| 45–60 s | Expand **Guest clocks and fingerprints**, then select **Export case sheet**. | Show the two IPC caller/worker pairs, receiver PID and executed binary hashes. The case sheet prints on one A4 page and includes its full session JSON. |

**Play walkthrough** plays the pump and Doppler beats, holds at peak outflow, then advances through replay, loss and recovery. With reduced motion enabled, the first two stops open at the peak. Click a chart or use the station controls to take over. **Dashboard** returns to the shared telemetry console. Open **Bench rounds** again in the same tab to resume the verified case, station and cursor. Reopening a case checks its evidence locally. **Save session** keeps a portable copy after the tab closes. The pressure challenge uses a separate receiver so it can inject replay and silence while the main acquisition continues.

In the filmed case, the monitor had accepted acquisition **42** when **22** arrived again. It raised **SIGNAL LOST** 508.173 ms after the final delivery and returned to **LIVE** on acquisition **85**. The guest counted 84 delivered packets and 414 timer pulses. Select the three event buttons to inspect the original observations.

## Inspect a receiver decision

Open **Pressure replay**, choose **Replay** and select **Inspect decision**. The filmed session opens at the first replay transition in slot 42 when you select **Replay**. The wire carries acquisition 22 again. **Go to first delivery** takes you to slot 21, where the receiver first accepted that acquisition. Compare the ten signed pressure samples at offsets 0–36 ms and the before/after high-water mark. The same button takes you back to the replay.

Choose **Signal lost**. At slot 75 the packet count holds at 63 while the timer count advances from 295 to 299. The trace places the 500 ms deadline, the 508.173 ms loss event and the 518.269 ms diagnostic observation on the same guest-clock scale, measured from the last packet arrival. Expand **Native request and reply** to see the `Q` request and the event timestamp returned by the monitor. Each counter records activity between observations. The raw record identifies the loss event within that interval.

**Open this slot in pressure lab** carries the current receiver transcript and slot into the full incident review. Scrub there, then use **Bench rounds** to return to the same case at the new position. The app checks the full transcript SHA-256. A live or imported session can travel between views in the same tab. Use **Save session** to bring that case to another machine.

The packaged Windows app also acquired a second complete session on QNX. Choose **Open session** and select the [repeat capture](../evidence/qnx-rounds-repeat.json). The two runs reproduce the same pump waveform and replay acquisition. The receiver PID changes from 23363619 to 24641576 and the measured silence-to-loss interval changes from 508.173 to 501.695 ms. Opening the full pressure lab retains the selected run.

**Save decision sheet** exports the selected observation, both pressure traces, the preceding and current native counters, raw reply and full session JSON in one HTML file. Open it offline or print it on A4 paper. [Watch the decision trace](decision-trace.mp4) · [Read the filmed loss decision](receiver-decision.html) · [View the workstation](../evidence/receiver-decision.png)

## Read the clocks and evidence

The pump and Doppler horizontal axes use model time within a single 840 ms beat. The pressure trace uses the source schedule. Each receiver observation has a separate monotonic timestamp from the QNX guest. The case sheet reports loss latency from the last delivered packet and execution times from the native replies. Guest timings vary across runs.

The host sequences three requests. Each of the first two requests has its own native caller, worker and send/receive/completion/reply timestamps. The Doppler model reproduces the baseline pump waveform and measures its projection. In the third station, the receiver processes recorded pressure values in ten-sample blocks. The verifier compares baseline and replay deliveries with the matching acquisition positions in the pump beat. The higher-load source during replay is identified separately in the pressure station. These are synthetic measurements for engineering tests.

**Save session** writes the full native evidence. **Open session** verifies that file again and allows inspection without SSH or the guest. Each station is reconstructed against its bundled reference. The check covers executable and waveform fingerprints, pressure samples, run order on the guest clock and receiver transitions. For a separate offline check from the source checkout, run the following command.

```powershell
py tools/rounds_audit.py evidence/qnx-rounds.json
```

Replace the filename with a saved session to audit another run. [Set up a QNX guest](QNX-TARGET.md) · [Inspect the pump](PUMP.md) · [Inspect the Doppler gate](DOPPLER.md) · [Inspect the receiver](FRESHNESS.md)
