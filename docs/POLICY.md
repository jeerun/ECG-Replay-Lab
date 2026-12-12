# Timeout policy lab

Open **Policy Lab** from the dashboard. Select the short silence and move the timeout between **352 ms** and **353 ms**. The arrival gap was 358.856 ms. The last timer callback inside it arrived 352.775 ms after the preceding packet. At 352 ms that callback crosses the threshold. At 353 ms the next packet arrives before another recorded timer can report loss. In the longer 1,076.994 ms gap, the corresponding boundary is 1,068 / 1,069 ms. **Open 3D replay** transfers the chosen gap and setting to the bench display.

## What ran on the target

A dedicated QNX 8.0 C monitor received synthetic packets over native message passing. A monotonic timer sent pulses to its own channel. The trace variant placed observations into a preallocated in-memory buffer and exported them after the final checkpoint. It captured 136 packet arrivals, 678 timer callbacks and five observed state transitions. At the as-run 500 ms timeout, replay through the original C decision functions reproduced every recorded transition and guest clock reading. [QNX adapter](../native/qnx.c) · [Trace](../evidence/qnx-policy-trace.json) · [Receiver receipt](../evidence/qnx-policy-receipt.json) · [Platform and IPC](NATIVE.md)

The same tape was evaluated at each whole millisecond from 80 to 1,600. A native executable on QNX and a separate host build emitted matching counters and all 6,814 transition rows over 1,521 settings. These are alternate decisions on one captured schedule. Guest dispatch latency under a freshly executed policy can vary. [Target proof](../evidence/qnx-policy-target-proof.json) · [Target transcript](../evidence/qnx-policy-target-output.gz) · [Decision atlas](../evidence/qnx-policy-atlas.json)

## Recheck the evidence

From the checkout, run the following offline. The first command verifies capture identity and order, rebuilds the C replay and compares the complete regenerated atlas. The second checks the archived target transcript and source fingerprints.

```powershell
py policy_lab.py verify
py verify_policy_target.py
```

With a configured guest and QNX SDP, repeat the cross-build and target sweep with the following command. It writes the new proof under the build directory. The source includes the capture utility and the six-stage probe for collecting a new packet and timer recording. [Capture utility](../capture_policy.py) · [Probe](../scenarios/policy-probe.json)

```powershell
py verify_policy_target.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```
