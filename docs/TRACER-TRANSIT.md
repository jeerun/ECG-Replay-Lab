# Cerebral tracer transit

Open **Lung mechanics → Follow tracer to brain**. A single tagged inspiration passes through the left and right lung compartments into an arterial pool. A fixed fraction of arterial outflow enters a cerebral vascular compartment. QNX computes the entire history. The host replays those samples on a lung, left-heart and cerebral arterial illustration. [Watch the experiment](tracer-transit.mp4) · [Workstation image](../evidence/tracer-transit.png)

## One-minute demo

1. Choose **Left bronchial resistance ×4**. Keep **Compare airways** active. The solid curves show the selected case and the dashed curves show the other case.
2. Select **Largest cerebral gap**. At **2.58 s** the cerebral compartment contains **1.66226228 U** in the obstructed case and **2.03383555 U** in the symmetric case. Switch airways at the same cursor to see the signed difference reverse.
3. Select **Cerebral peak**, then **Brain**. In the obstructed case the arterial inventory peaks at 2.28 s and the cerebral inventory peaks at 4.30 s. The corresponding peaks in the symmetric case are 2.02 s and 4.04 s. The 260 ms shift begins upstream. Both protocols use the same vascular settings.
4. Select **Run on QNX** when a target is connected. The first guest process computes ventilation. The host passes its original stdout to a second guest process for transport. Open **QNX execution & mass balance** to inspect the amounts and fingerprints. Follow **Lung mechanics** to the matching respiratory phase and upstream transaction.

Select **Trace source intervals** at any readout to see which parts of the tagged inspiration produced the selected cerebral inventory. The source map opens the paired reference cases at the current time. [Tracer source map](TRACER-SOURCE-MAP.md)

## Reproduce a sample

Export the recording from the evidence panel. For a cursor of 2580 ms, run either command below from the corresponding checkout or extracted Windows package.

```shell
python app.py --verify-transit recording.json --at-ms 2580
```

```powershell
.\backend\ecg-backend.exe --verify-transit recording.json --at-ms 2580
```

The verifier decodes the two original transcripts, checks the linked process IDs and SHA-256 values, and reconstructs all 1,001 transport samples using an independent host calculation. For the cursor it reports the seven native amount channels, cerebral difference against the opposite reference case, and mass residual in U. A modified sample or mismatched upstream receipt exits with status 2. QNX worker PIDs are guest identities. The host elapsed times include SSH. [Two guest captures](../evidence/qnx-transit.json) · [Host verifier](../transit_target.py)

## Model and readouts

The experiment repeats the verified five-second breathing waveform four times on a 20 ms grid. Only inspired volume during the first 1.80 s carries a virtual tracer tag. Both protocols use the same tag per unit inspired volume, so they admit different total amounts. At each step some mixed tracer can leave through exhalation, some transfers into the arterial pool, and 15% of arterial outflow enters the cerebral vascular pool. The two vascular compartments release tracer with fixed time constants of 1.5 and 2 seconds. Other systemic outflow and tracer leaving the cerebral compartment accumulate in the drained channel. This first-pass experiment ends the tracer path at those outlets. [QNX model](../native/transit.awk) · [Upstream ventilation model](LUNG-MECHANICS.md)

At every time point the introduced tracer equals the sum retained in the two lungs, arterial pool and cerebral pool, plus cumulative exhaled and drained tracer. The maximum absolute rounding residual across both archived runs is below 0.000000021 U. The plots report model tracer amounts in U. Anatomical color intensity uses one fixed scale per region shared by both airway cases. These readouts describe the distribution of a virtual label in a software test phantom.

The visual path follows pulmonary venous return to the left heart and arterial outflow towards the head. The left-heart inset and moving markers illustrate that route. Here the arterial pool is one mathematical compartment. The head inset shows cerebral vessels from a second projection. [Atlas sources and adaptations](../web/TRANSIT-CREDITS.txt) · [Anatomical reference from NHLBI](https://www.nhlbi.nih.gov/health/heart/blood-flow)
