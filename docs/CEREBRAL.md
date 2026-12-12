# From the heart to the cerebral arteries

Open **Heart to brain** on the Dashboard. At beat 8 of the 145% afterload experiment, toggle **0.08** and **0.32 mL/mmHg** without moving the cursor. The aortic pressure stays fixed. Increasing the compliance changes how much blood the modeled vascular bed stores during the pulse and releases between pulses. The solid curves show the selected case. Dashed curves show its comparison. [Watch the demo](heart-brain.mp4) · [Open the filmed study](../evidence/qnx-cerebral-filmed.json)

![Cerebral arterial anatomy beside the matched pressure and flow waveforms](../evidence/heart-brain.png)

For a single 3D stage containing the heart, arteries and brain, open **Heart–brain simulation**. [Combined simulation](CIRCULATION.md)

## Read the experiment

1. Choose 75% or 145% afterload. Both protocols start at 100% resistance for beats 1–3, apply the chosen resistance for beats 4–8, and recover at 100% through beat 13.
2. Choose a beat, then click either graph or use its arrow keys to read one native sample. The pressure plot pairs aortic root pressure with cerebral vascular bed pressure. The flow plot pairs proximal inflow with distal runoff. Their difference fills or empties the modeled bed.
3. Use **Reveal arteries** to inspect the vessels inside the anatomical reference. The same global inflow drives the vessel highlight. The anatomical display gives orientation. Individual vessels and brain regions do not receive separate numerical solutions.
4. **Run pair on QNX** acquires both compliances on a connected guest. Expand the execution details to inspect the two workers and their target clocks. **Save study** exports both complete native runs and the selected cursor. **Open study** verifies the pair and restores it. The four included recordings work offline.

At beat 8 and 145% afterload, the peak-to-trough aortic pressure is **34.79 mmHg** in both cases. These are native extrema and means from one synthetic experiment. [Recorded QNX output](../evidence/qnx-cerebral.json)

| Native quantity at beat 8 | C = 0.08 mL/mmHg | C = 0.32 mL/mmHg |
| --- | ---: | ---: |
| Mean aortic pressure | 113.16 mmHg | 113.16 mmHg |
| Cerebral bed pulse pressure | 16.82 mmHg | 5.88 mmHg |
| Distal runoff, peak to trough | 2.80 mL/s | 0.98 mL/s |

## What runs on the guest

Each user-requested comparison starts two native acquisitions. In each, a caller connects to a separate solver process with `ConnectAttach` and sends the load and compliance with `MsgSend`. The solver accepts the request with `MsgReceive`, integrates the 13 cardiac cycles and their cerebral response, and returns the complete result with `MsgReply`. The two monotonic time intervals cover the worker calculation and the caller's IPC round trip. They exclude browser rendering and SSH transfer. [IPC implementation](../native/cerebral_target.c) · [Numerical solver](../native/cerebral_model.c)

The worker uses the existing 0.25 ms cardiac integrator and its 4 ms aortic pressure samples. On each linear input interval it advances a passive three-element resistance–compliance–resistance model analytically. The modeled outlet pressure is fixed at 8 mmHg. Proximal and distal resistances are 2 and 6 mmHg·s/mL respectively. The starting bed pressure is the periodic solution for the baseline beat. Each acquisition returns 2,743 rows including shared beat boundaries. The source SHA identifies the complete upstream afterload experiment.

```text
Q_in  = (P_aorta − P_bed) / R_proximal
Q_out = (P_bed − P_outlet) / R_distal
C × dP_bed/dt = Q_in − Q_out
```

The branch is passive and has one-way coupling from the cardiac model. Its storage pressure is an intravascular quantity. Cerebral autoregulation, intracranial pressure, oxygen metabolism, regional perfusion and electrical brain activity lie outside this simulation. All preset values are engineering stimuli. The images are reference anatomy and the application uses synthetic signals. [Three-element cerebral circulation model](https://journals.physiology.org/doi/full/10.1152/ajpregu.00285.2001) · [Atlas attribution](../web/BRAIN-CREDITS.txt)

## Reproduce the evidence

```powershell
py tools/cerebral_audit.py
py tools/paired_study_audit.py evidence/qnx-cerebral-filmed.json
```

The first command rebuilds the archive from raw host and guest output, checks the native source hashes and compares the two solvers sample by sample. The second checks the exported pair, acquisition sequence and saved cursor. Install the cerebral worker with the target kit to collect new studies. [Native transcripts](../evidence/qnx-cerebral-transcripts.json.gz) · [QNX target installation](QNX-TARGET.md)

## Compare valve opening

Choose **Valve timing** to examine the upstream pump. Select **Largest gap**, then **Inside gap**. At 236.50 ms on beat 8 the 75% valve has opened and the 145% valve is still closed. Their guest-recorded opening times are 219.00 and 254.25 ms. **Valve close-up** and **Replay opening gap** show the interval in both heart models. [Watch the comparison](valve-comparison.mp4) · [Saved QNX pair](../evidence/qnx-valve-pair-live.json)
