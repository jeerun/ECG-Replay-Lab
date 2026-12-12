# Heart–brain circulation

Open **Heart–brain simulation** on the Dashboard. The left ventricle and cerebral arteries share a three-dimensional view and a single study clock. The camera can follow either organ while the waveforms and numerical readouts stay on the selected sample. [Watch the recorded workstation](circulation.mp4) · [Open the three-run QNX study](../evidence/qnx-circulation-live.json)

![Both organs and their native waveforms during the combined experiment](../evidence/circulation.png)

## Show one pulse

1. Select **145% afterload** and **beat 8**. Use the valve-opening control. The native valve event occurs **254.25 ms** into the beat. The published pressure and flow traces are sampled every **4 ms**.
2. Select the aortic pressure peak. The sampled aortic pressure reaches **130.51 mmHg at 404 ms**. Both cerebral comparisons use this exact cardiac input.
3. Select the cerebral bed pressure peak. With compliance **0.08 mL/mmHg** it occurs at **496 ms**, **92 ms** after the sampled aortic peak. Switch to **0.32 mL/mmHg** and select the bed peak again. It now occurs at **636 ms**, an interval of **232 ms**. These intervals compare pressure maxima within the same modeled beat.
4. At 636 ms the aortic valve has closed and ventricular ejection is **0 mL/s**. The downstream bed is still delivering **13.51 mL/s**. Use replay to see the sequence and scrub to inspect the same instant from either camera view. [Native cardiac output](../evidence/qnx-loadstep.json) · [Native cerebral output](../evidence/qnx-cerebral.json)

## Cut into the brain

Choose **Brain section**, select coronal, axial or sagittal, and move the plane up to 30 mm either side of the atlas origin. The 3D cut and the 2D cross-section share the same triangle intersections. The legend lists structures at the current plane, including the thalamus, hippocampus and ventricles wherever those meshes intersect. Select a legend entry to highlight its profile. **Close section** restores the original view and playhead. [Recorded section image](../evidence/circulation-section.png)

**Check plane on QNX** sends the 17 deep structures to the existing QNX geometry worker. The workstation compares its contour segment counts with the target for each structure. Center planes have bundled QNX receipts for offline review. The +11 mm coronal cut in the film produced 1,928 segments across the deep meshes. [Filmed geometry receipt](../evidence/qnx-brain-section-filmed.json) · [Native intersection code](../native/section_core.c)

For a software regression demonstration, open the **Regression inspector** beneath the simulation to reproduce one stale sample and jump to it. [Run the host comparison](HOST-DIFF.md)

## What QNX contributes

A live acquisition issues three sequential requests on the connected QNX guest. The first acquires 13 cardiac cycles. The other two run the same cardiac input through the passive cerebral bed with two compliances. Each caller sends its setting via QNX message passing and receives a complete result from a separate solver process. The application compares the cardiac-source digest, beat schedule, native times and aortic pressures across all three records before displaying the new study. Each receipt includes process IDs, target monotonic timestamps, a waveform fingerprint and the guest executable fingerprint.

The four-millisecond rows include both endpoints of each beat. The valve events also retain their finer, 0.25 ms native timestamps. Sampled peak timing is limited by the four-millisecond grid. The interval between pressure peaks describes the response of this resistance–compliance model. It cannot identify the transit time of an individual blood cell. The simulation uses a single passive vascular bed and synthetic pressures and flows.

**Save study** preserves all three runs and the cursor. **Open study** loads them for review, including on a machine without a connected guest. The Windows distribution includes the filmed case in `examples/qnx-circulation-live.json`.

```powershell
py tools/circulation_audit.py evidence/qnx-circulation-live.json
```

The anatomy combines the Human Reference Atlas heart and BodyParts3D brain. The placement of the heart against the arterial and skeletal context is illustrative across atlases. The numerical solver does not infer organ positions, separate left/right flows or local tissue perfusion from those meshes. [Heart attribution](../web/HEART-CREDITS.txt) · [Brain and arterial attribution](../web/BRAIN-CREDITS.txt) · [Cerebral model details](CEREBRAL.md) · [QNX target kit](QNX-TARGET.md)

## Inspect the host waveforms

Open **Regression inspector** from the Dashboard and choose **Test one stale sample**, then **Inspect sample**. Compare the aortic source and both cerebral responses at the shared model time. For the filmed fault, the host consumed a sample 4 ms old. Save the report to replay the comparison in the CLI. [Scope walkthrough](waveform-debug.mp4) · [Independent regression checker](HOST-DIFF.md) · [CI figure](../evidence/circulation-stale-figure.svg)
