# Lung mechanics

Open **Lung mechanics** on the Dashboard, or open `/lungs?preset=obstructed&ms=540` on the lab server. The two-compartment pressure-controlled phantom drives a frontal HuBMAP lung atlas, regional volume traces and flow–volume loops. The patient’s right lung appears on the viewer’s left. Volume is the change above each side’s equilibrium at positive end-expiratory pressure (PEEP). [Watch the experiment](lung-mechanics.mp4) · [Workstation image](../evidence/lung-mechanics.png)

1. Select **Largest volume gap** with the left bronchial resistance at ×4. At 540 ms the right compartment has filled by 299.13 mL and the left by 143.93 mL. Switch to **Symmetric resistance**. The cursor stays at 540 ms and the two traces coincide.
2. Toggle **Bronchial cutaway** to see the internal airway tree through the lobar surface. The airflow overlay and tissue view can be changed independently at the same sample. Return to the obstructed case and select **Pressure release**. Airway pressure steps down at 1.80 s and expiratory flow becomes negative. At 2.50 s the left compartment retains 151.53 mL above equilibrium while the right retains 28.68 mL. The selected markers on both loops move with the scan.
3. Select **Run on QNX** with a target connected. Open **QNX execution & model** and export the recording. The JSON includes the exact guest stdout, process ID, interpreter fingerprint, waveform and host elapsed time.

Select **Follow tracer to brain** to open the corresponding airway waveform and time in the downstream tracer experiment. [Cerebral tracer transit](TRACER-TRANSIT.md)

## Reproduce an exported breath

From the source checkout run `python ventilation_target.py --verify recording.json`. From the extracted Windows package run `.\backend\ecg-backend.exe --verify-ventilation recording.json`. Verification parses the guest transcript, compares the source and interpreter fingerprints to the archived run and recomputes the regional volumes and flows. Invalid inputs exit with code 2.

The guest executes the fixed [AWK model](../native/ventilation.awk) on QNX 8.0. It solves two parallel linear resistance–compliance compartments with an exact exponential update at constant pressure. Both receive 5 cmH₂O PEEP and a 10 cmH₂O inspiratory pressure step for 1.8 s of a 5 s cycle. Compliance is 0.035 L/cmH₂O per branch. Increasing left resistance from 8 to 32 cmH₂O·s/L changes its time constant from 0.28 to 1.12 s. The initial state is periodically warmed. The 251st sample at 5.00 s also describes the start of the following inspiration. These settings define a software test case.

The host verifies the original rows against an independent periodic solution. Host elapsed time includes SSH and process startup. The animation uses the sampled compartment volumes and signed flows. The atlas deformation and tracer direction illustrate those values. Individual lobes share their side’s compartment state. The phantom models airway mechanics. Cardiac echo and cerebral replay use separate experiments and clocks. [Recorded QNX runs](../evidence/qnx-ventilation.json) · [Anatomy and license](../web/LUNG-CREDITS.txt) · [Virtual echo](VIRTUAL-ECHO.md)
