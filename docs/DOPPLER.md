# Virtual Doppler

Open **Virtual Doppler** from the Dashboard or Cardiac pump. The pulsed-wave console samples blood leaving a modeled left ventricle. Each recorded preset contains an 840 ms complex pulse train from a QNX 8 x86_64 execution. A connected guest can acquire any integer beam angle from 0° to 75° at 2, 4 or 8 kHz. [Watch the console](doppler-workflow.mp4) · [Example exported study](doppler-study-example.html)

![Virtual Doppler workstation showing a signed velocity spectrum and sample gate](../evidence/doppler-console.png)

## A one-minute comparison

1. Select **Aligned** and **Peak flow**. The cursor marks the same instant on the signed spectrum, frame readings and anatomical view. Turn on **Lag-one trace** to compare the phase-based estimate with the spectral ridge. Use **Listen to I/Q** to hear one real-valued channel of the modeled beat.
2. Select **Oblique**. The 60° beam intersects the same gate. The axial source velocity stays fixed while the beam projection falls by half. At full beat the signed VTI falls from 21.87 to 10.94 cm. Projected volume falls from 68.72 to 34.36 mL. The angle-compensated volume is 68.72 mL in both cases.
3. Select **Low PRF** and **First folded frame**. Enable **Projected**. The modeled source still ejects forward. The sampled spectrum wraps across its velocity limits. The archive contains 411 pulse intervals above the 2 kHz sampling limit. The signed whole-beat VTI becomes −0.57 cm. The sign here is a sampling artifact.
4. Choose **Cover ejection** or set calipers A and B around a shorter interval. Their 4 ms grid matches the flow frames. The console integrates signed phase from every I/Q pair in the selected window. It withholds the angle-compensated result if the reference model marks any interval within that window as folded.
5. With the guest connected, set a custom beam angle and press **Acquire on QNX**. Read the separate caller and worker PIDs and the guest send-to-reply interval. **Export study** saves the current spectrum, calipers and receipt together with the raw acquisition. **Save raw JSON** exports the native measurements and quantized I/Q separately. [Example live acquisition](../evidence/qnx-doppler-live.json)

## Read two spectra without the settings

In **Virtual Doppler → Blind comparison**, read A and B before locking an answer. The four rounds cover beam angle, pulse repetition rate, both settings, and an independent acquisition at the same settings. Each session shuffles the rounds and the side of the reference. Both spectra cover the same 840 ms source beat. Use the linked cursor to compare the measured velocities at the same instant. Read the velocity axes on both images because each spans its acquisition's own Nyquist range. The brightness scales are normalized independently. [See the paired spectra](../evidence/doppler-blind.png) · [Watch the blind reading](doppler-blind-workflow.mp4)

After locking an answer, compare the angle, pulse rate, signed VTI, folded interval count, process IDs and elapsed guest time. The aligned reference and its separately collected control contain 6,721 identical I/Q pairs. Their guest send-to-reply times were 9.601 and 6.437 ms respectively. Each outcome measures the acquisition settings selected in this engineering simulation. [Independent aligned control](../evidence/qnx-doppler-control.json)

With a QNX target connected, **Reacquire pair** executes A and then B as two new guest transactions. Each must reproduce the corresponding reference waveform and raw samples. **Save pair JSON** becomes available when both complete. The file contains the two references and both new receipts. If a request fails, the console identifies the side that failed and lets you retry the entire pair. The recorded exercise works offline. In the filmed run the two new guest exchanges took 7.549 and 7.626 ms. [Exact pair exported in the film](../evidence/qnx-doppler-pair-live.json)

To verify the example from the checkout, run `py tools/doppler_pair_audit.py evidence/qnx-doppler-pair-live.json`. The verifier reconstructs the native waveforms and checks settings, source identity, distinct guest transactions and the A-to-B sequence. Running it without a path verifies the known aligned control. [Pair verifier](../tools/doppler_pair_audit.py)

## Inspect one pulse interval

Open **Pulse microscope** in Virtual Doppler. The two acquisitions sample the same modeled outflow at 0°. Select **Peak shift** for the interval with the highest mean 8 kHz shift. The 2 kHz recording gives two I/Q samples 500 µs apart. The 8 kHz recording has the same endpoints and three intervening samples. Select samples **0–4** to follow their signed phase steps, or expand **Raw I/Q samples** for the signed 16-bit values. [Watch the pulse inspection](doppler-pulse-workflow.mp4) · [Workstation image](../evidence/doppler-pulse.png)

| Time in beat | 8 kHz shift over 500 µs | 2 kHz apparent shift | Whole-turn difference |
| --- | ---: | ---: | ---: |
| 0.0–0.5 ms, rest | 0 Hz | 0 Hz | 0 |
| 241.5–242.0 ms, first fold | +1,002.567 Hz | −997.433 Hz | 1 |
| 299.5–300.0 ms, peak shift | +3,974.081 Hz | −25.919 Hz | 2 |

The phase change of each adjacent I/Q pair is the principal argument of the conjugate of the first sample multiplied by the second. The microscope sums four adjacent high-rate changes. It compares that sum with one low-rate change over the same half millisecond. Dividing their difference by 2π gives the number of complete turns missed at the lower sampling rate. Across 1,680 intervals, 1,269 agree, 239 differ by one turn and 172 differ by two. The 411 affected intervals match the native folded-pulse count in all 210 four-millisecond frames. [Browser analysis](../web/doppler-pulse-core.js)

This comparison uses sequential runs of a repeatable, single-component flow model, whose 8 kHz run stays inside its modeled sampling limit. All 1,681 shared time positions have exactly matching integer I/Q vectors. An isolated two-sample 2 kHz interval cannot determine the missing number of turns. The medical Doppler literature describes the underlying velocity ambiguity. [Phase wrapping and pulse repetition frequency](https://pmc.ncbi.nlm.nih.gov/articles/PMC5999343/)

**Acquire on QNX** runs the 8 kHz and 2 kHz workers in sequence. The guest computes and quantizes the samples. The browser checks their source, executable, I/Q and waveform fingerprints, then calculates the pulse comparison. **Save pulse evidence** exports both native acquisitions, their references, and the marked interval. **Open pair JSON** restores that selection and checks its numbers against the raw samples. The bundled recording works offline. In **Blind comparison**, a successful repeat of a pulse-rate-only pair enables **Inspect these pulses** to open those exact receipts in the same tab. [Example pulse evidence](../evidence/qnx-doppler-pulse-live.json)

An independent Python check starts from the stored little-endian samples and native transcripts. It checks the endpoints and the folded interval count against each native frame, and recomputes the selected raw values, signed shifts and turn count. Run it from the checkout.

```powershell
py tools/doppler_pulse_audit.py evidence/qnx-doppler-pulse-live.json
```

## What runs where

The native worker runs the existing left-heart pressure and volume solver at 100% resistance. It uses the settled beat's aortic flow, sampled at 4 ms, with linear interpolation between samples. With a fixed 2 cm circular outflow diameter, velocity equals flow divided by π cm². Projection multiplies that velocity by the cosine of the beam angle. The Doppler shift is twice the transmit frequency times projected velocity divided by sound speed, using 2 MHz and 1,540 m/s with consistent units. The sampling limit is half the pulse repetition frequency. These are configured model parameters. [Doppler principles and sampling](https://pmc.ncbi.nlm.nih.gov/articles/PMC12645071/) · [Velocity integral and outflow area](https://pmc.ncbi.nlm.nih.gov/articles/PMC5696447/)

The worker integrates phase across each modeled pulse interval, quantizes the analytic signal to a signed 16-bit I/Q pair and recovers an observed shift from consecutive quantized samples. The principal phase difference wraps at ±π. A separate source-side reference counts pulse intervals whose true shift meets or exceeds the Nyquist frequency. The returned data distinguish known forward flow from what can be inferred from its samples. [Native worker](../native/doppler_target.c)

Each guest acquisition makes one synchronous QNX message exchange between two processes. Its receipt holds the actual monotonic send, receive, completion and reply timestamps. The 840 ms beat and pulse grid are simulated time. A guest can compute them faster than wall-clock playback. The host checks the installed ELF fingerprint, independently reconstructs the numeric result and binds it to the archived source beat before rendering. [Runtime and checks](../doppler_target.py) · [Four recorded acquisitions](../evidence/qnx-doppler.json) · [Native transcripts](../evidence/qnx-doppler-transcripts.json.gz)

The browser computes a signed, 256-bin short-time Fourier transform from the returned complex samples. Each plotted column uses a complete 32 ms Hann window, with centers spaced 2 ms apart. The first and last 16 ms of the recording have no complete window and stay blank. Spectral brightness spans 52 dB relative to the largest power in the acquisition. The line overlays show the modeled projection and the observed lag-one velocity averaged in 4 ms frames. The audio control plays the in-phase channel at its acquisition rate with DC suppression and a 50 Hz high-pass filter. Positive and negative shifts of equal magnitude can sound alike in mono. [Spectrum implementation](../web/doppler-spectrum.js) · [Calipers and audio](../web/doppler-review.js)

The gate follows an anatomical reference atlas. The simulation assumes a fixed circular lumen, uniform flow and a single coherent component. The source stroke volume of 68.71 mL comes from ventricular end-diastolic minus end-systolic volume. The independently integrated sampled forward flow is 68.72 mL. The spectrum models the effect of acquisition settings for engineering education. It contains no patient echoes, acoustic propagation, tissue clutter or clinical validation. [Anatomy credit](../web/HEART-CREDITS.txt) · [Source pump model](PUMP.md)

## Reproduce the measurements

From the checkout, run the archive audit and verify the example live export independently.

```powershell
py tools/doppler_audit.py verify
py tools/doppler_audit.py verify evidence/qnx-doppler-live.json
node --test tests/test_doppler_spectrum.mjs tests/test_doppler_review.mjs
```

For new live acquisitions, install the fingerprinted Doppler executable and launch the app with the guest's SSH alias. [QNX target installation](QNX-TARGET.md)
