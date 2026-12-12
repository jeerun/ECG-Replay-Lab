# Left-heart pump study

Open **Cardiac pump** on the Dashboard to see how a modeled ventricle responds when systemic resistance changes. The cutaway, pressure traces and pressure–volume loop follow one beat calculated on a QNX 8 guest. Start with the three bundled recordings or connect a target to run your own setting. [Watch the workflow](pump-workflow.mp4) · [Open an exported study](pump-study-example.html)

![Left-heart cutaway, ventricular and aortic pressure traces, and pressure–volume loop at the same instant](../evidence/pump-workstation.png)

## Walk through one beat

1. Select **Reference 100%**, then **Aortic opens**. The cursor lands at 233.75 ms. At this event the solver first detects forward aortic flow. The pressure traces show the ventricular upstroke, and the loop starts moving toward a smaller ventricular volume.
2. Select **Higher 145%**. The cursor stays aligned to the selected valve event, which now occurs at 254.50 ms. The timeline shows aortic opening 20.75 ms later than at reference resistance. Choose **Release event** to keep the current time when switching cases. The reference loop uses the same axes. Its greater width shows how much more volume the ventricle ejects at the reference setting.
3. Choose **Play beat** at quarter speed to follow the leaflets and ejection path. Use **Aortic closes** to inspect the fall in ventricular pressure with both valves closed, then **Mitral opens** to follow ventricular filling. Click **Sound off** to enable synthesized S1 and S2 cues during playback at the modeled mitral and aortic closures.
4. Drag the time slider, click a pressure trace or choose a point on the loop to move the shared cursor. The step buttons advance one 4 ms output interval. Use the arrow keys on either graph or press Home or End to inspect the edges. Drag the cutaway to orbit, choose **Surface** for the exterior and use the reset arrow to restore the camera. **Dashboard** returns to the ongoing ECG run.

| Resistance | End-diastolic volume (mL) | End-systolic volume (mL) | Stroke volume (mL) | Output (L/min) | Aortic peak / minimum (mmHg) |
| --- | ---: | ---: | ---: | ---: | ---: |
| 75% | 136.56 | 56.31 | 80.26 | 5.73 | 115.64 / 67.64 |
| 100% | 128.39 | 59.68 | 68.71 | 4.91 | 122.08 / 80.05 |
| 145% | 118.45 | 63.77 | 54.68 | 3.91 | 130.53 / 95.68 |

All three recordings use an 840 ms cycle, about 71.43 beats/min. Stroke volume is end-diastolic volume minus end-systolic volume. Cardiac output is stroke volume times beats per minute, converted to L/min. The pressure traces show the left ventricle (LV), aortic root and left atrium (LA) in mmHg. The two valve flow readings use mL/s. [Recorded values and native receipts](../evidence/qnx-pump.json)

The browser estimates external LV stroke work from the signed area enclosed by the pressure–volume loop in the QNX samples. At 75%, 100% and 145% resistance this gives 1.204, 1.091 and 0.929 J/beat, respectively. [Stroke work from the pressure–volume loop](https://pmc.ncbi.nlm.nih.gov/articles/PMC8285573/)

## Run a custom resistance on QNX

Install the version-matched pump executable from the target kit and launch the application with the configured SSH target. Set **Target setting** to an integer from 70% to 160% and choose **Run on QNX**. The badge identifies the currently displayed run, with its applied resistance. The workstation keeps that beat visible while it waits for the guest. A successful request displays **Live QNX result**. The three preset buttons open records marked **Recorded on QNX 8**. [Target installation and launch](QNX-TARGET.md)

In **QNX execution**, read the caller and solver process IDs and the measured solver duration. The caller sends one bounded request with `MsgSend`. A separate receiver process accepts it with `MsgReceive`, integrates the full circulation model and returns the beat with `MsgReply`. The receipt includes four monotonic timestamps covering send, receive, completion of the solve and return to the caller. Subtracting send from return gives the guest IPC round trip, including the computation. SSH transit, browser drawing and playback have their own timing. [Native implementation](../native/pump_target.c) · [QNX 8 message-passing reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html)

Choose **Repeat on QNX** after a live result. The app requests an independent execution of the same parameter on the same fingerprinted executable, compares all 211 sample rows, valve events, summary values and the waveform SHA-256, and displays both measured IPC intervals. **Save both receipts** preserves both runs and the comparison. **Save receipt** exports the displayed case alone. **Export study** produces a printable HTML file containing the linked pressure and volume figures, values, valve timings, flow-balance check, execution details and embedded CSV for both beats. The figure markers use the displayed cursor time and interpolate between the two surrounding samples. When a valve event is selected, the study records its native time in each beat and the difference in milliseconds. [Paired execution evidence](../evidence/qnx-pump-repeat.json) · [Example study](pump-study-example.html)

To follow adaptation across consecutive beats, open **Afterload challenge** in the pump study navigation. A separate native worker changes systemic resistance for five beats and continues from the preceding chamber state. [Afterload experiment](AFTERLOAD.md)

## What the solver represents

The model uses time-varying ventricular elastance. At each instant the LV pressure equals elastance times chamber volume above a 10 mL reference volume. Mitral and aortic valves conduct forward flow according to the pressure gradient. A compliant atrial reservoir, an arterial compliance of 1.40 mL/mmHg and proximal and systemic resistances complete the circulation. The reference systemic resistance is 1.08 mmHg·s/mL. The solver reuses the same flow at each connected compartment to conserve its 357 mL stressed volume pool. [Circulation equations and parameter choices](../native/pump_model.c) · [Lankhaar and colleagues on ventricular pressure–volume models](https://pubmed.ncbi.nlm.nih.gov/19554450/)

The native solver uses 0.25 ms midpoint integration steps. It runs 40 settling beats and then records one complete cycle, for 137,760 steps per request. It detects valve events at the integration resolution and exports 211 waveform samples spaced 4 ms apart, including both ends. The browser interpolates the samples for playback and uses the native event times to switch the valves. Arrows illustrate the direction of modeled bulk flow. Chamber motion and leaflet geometry illustrate a typical beat on credited reference anatomy. This fixed-rate left-heart teaching model omits spatial fluid dynamics, patient-specific calibration, the right ventricle and pulmonary circulation. [Reference anatomy and license](PHYSIOLOGY.md#anatomy-credit)

## Verify the supplied recordings

From the checkout, run the following command with Python 3. It reconstructs all three cases from the paired QNX and host transcripts, checks 633 corresponding sample rows and 12 valve events, and compares the reconstructed archive with the supplied JSON. [Compressed native transcripts](../evidence/qnx-pump-transcripts.json.gz) · [Audit implementation](../tools/pump_audit.py)

```powershell
py tools/pump_audit.py verify
```

To check a **Save both receipts** export, run the command below with Python 3 and a C11 compiler. The bundled example contains two live executions at 132% resistance. The audit checks the ordered process receipts, times and executable fingerprint, reconstructs each waveform fingerprint, and rebuilds the model locally to compare the published samples, events and summaries. This is a consistency and numerical reproducibility check. The process IDs and timestamps are unsigned observations from the guest. Substitute your own exported JSON path to check another study. [Bundled paired receipts](../evidence/qnx-pump-repeat.json)

```powershell
py tools/pump_audit.py verify-repeat evidence/qnx-pump-repeat.json
```

Open **Virtual Doppler** to sample the 100% resistance model at different beam angles and pulse rates. [Run the outflow measurement](DOPPLER.md)
