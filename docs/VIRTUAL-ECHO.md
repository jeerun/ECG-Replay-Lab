# Virtual echocardiography

Open **Virtual echo** from the Dashboard, heart–brain studio or lung workstation. Choose beat 4, 145% resistance and **Peak ejection**. At 300 ms the native aortic outflow is 466.13 mL/s. The host renders the same sample as a synthetic apical long-axis sector. [Watch the workstation](virtual-echo.mp4) · [Peak ejection frame](../evidence/virtual-echo.png)

- **Play cine** loops the selected beat. **Peak filling** jumps to the measured maximum of mitral inflow. The color overlay indicates modeled flow direction, with warm tones toward the probe and cool tones away. Native flow is available in mL/s on the trace.
- Click the sector or move **M-mode beam** to steer the scanline. Each column of the beam-motion strip samples the same grayscale image function at that beam angle. Click either strip or use the arrow keys to move in exact 4 ms steps.
- Pause at 484 ms on beat 4 and change the resistance protocol. At 75% the aortic valve is open with 2.554808 mL/s of outflow. At 145% the valve is closed with zero outflow.
- **Run on QNX** acquires a new cardiac execution receipt. Expand **QNX acquisition** for the guest ELF hash, waveform SHA-256, caller/worker PIDs and IPC times. Save and reopen the JSON study to reproduce the selected sample and beam. **Heart–brain studio** opens the corresponding archived waveform at the same beat and time.

## From native sample to cine

The QNX solver advances in 0.25 ms steps and returns 13 beats with 211 samples per beat, including both endpoints. The host uses LV volume and valve state to deform a tissue section through a HuBMAP heart. Procedural acoustic texture stays attached to the deforming tissue. The directional overlay uses native mitral or aortic volume flow. This is a synthetic imaging phantom for repeatable tooling experiments. Its speckle, leaflet geometry and color field are host renderings. [Anatomy credits](../web/HEART-CREDITS.txt) · [Native case archive](../evidence/qnx-loadstep.json)

**Export DICOM cine** writes 42 RGB frames at 468 × 328 in Explicit VR Little Endian. Each frame uses a native sample at a 20 ms interval from 0 through 820 ms. The 840 ms boundary starts the next loop. The export includes source waveform and ELF fingerprints, process IDs and synthetic-phantom identification. The DICOM uses the Multi-frame True Color Secondary Capture image class. [DICOM PS3.3 A.8.5](https://dicom.nema.org/medical/dicom/current/output/chtml/part03/sect_A.8.5.html)
