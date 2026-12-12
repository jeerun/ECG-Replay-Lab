# Install the QNX 8 x86_64 target kit

Install the thirteen guest programs on an x86_64 QNX 8 target with the QNX runtime, an SSH login, SCP and the `openssl` utility. Run the Windows app or the Python web service on the laptop. These instructions use the OpenSSH alias `ecg-bench` for your guest and a login with permission to create the program paths under `/tmp`. Keep using the same account when connecting the app.

The **ECG monitor** receives synthetic sample packets and independently checks arrival silence using a monotonic QNX timer and pulses. The **section worker** receives each posed surface in a separate QNX process and returns its triangle-plane measurements through synchronous kernel messages. The **caliper worker** independently remeasures a chosen line against the original posed triangles and reports monotonic timestamps for both poses. The **pump worker** receives the selected resistance over QNX message passing, integrates the pressure and volume model, and replies with a complete beat and valve-event times. The **Doppler worker** samples the modeled aortic outflow into a complex pulse train and returns the measured phase and acquisition timing. The **load-step worker** advances the same compartment model through 13 consecutive beats in one QNX request. Ventricular and arterial state carry across the resistance switch and through recovery. The **cerebral worker** computes a passive vascular bed driven by the aortic root in one further native experiment. Its receiver returns 13 beats of aortic pressure, storage pressure, inflow and distal runoff, plus per-beat means and pulse amplitudes. The **breakpoint worker** solves both cerebral responses, fingerprints the 2,743 published pressure pairs and scans each beat for a user-defined pressure difference and hold. A single native message returns every qualifying window and its original four QNX clock readings. The **EEG classifier** receives a masked two-channel dataset over QNX IPC, fits four spectral features on 30 calibration epochs, and returns signed decisions on 15 held-out cues. The **display-clock probe** delivers 64 tagged timer pulses to a private QNX channel and records receive times before and after a controlled pause. The **queue probe** passes those recorded timings over a QNX channel to a separate worker process. One native request per selected paint cost returns the modeled queue decisions. The client also records the real IPC timing. Each fingerprinted worker filename includes the first 16 hex digits of the ELF fingerprint in the app's archived results. The live app checks the full guest fingerprint before requesting a live computation.

## Install from PowerShell

Extract the target ZIP and enter its inner folder containing `bin`, `SHA256SUMS` and this guide. Verify the local contents first.

```powershell
foreach ($line in Get-Content SHA256SUMS) {
    $hash, $file = $line -split '  ', 2
    if ((Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash -ne $hash) {
        throw "Local SHA-256 mismatch for $file"
    }
}
```

Connect to your QNX target. If your alias uses a separate SSH config, add `-F <path-to-config>` to the SSH and SCP commands below. The distribution binaries are x86_64. On the tested QNX 8 guest, `uname -p` reports `x86_64`.

```powershell
ssh ecg-bench 'uname -srm && uname -p'
```

Copy the thirteen binaries into a new staging directory under `/tmp`. Verify their bytes on the guest before installing them. The final move updates the programs at the paths used by ECG Replay Lab. The kit leaves execution of each program to the app.

```powershell
$programs = @((Get-Item -LiteralPath 'bin/ecg-qnx'))
foreach ($kind in @('section', 'caliper', 'pump', 'doppler', 'loadstep', 'cerebral', 'bci', 'breakpoint', 'display-clock', 'queue-probe', 'recovery', 'priority')) {
    $matchesForKind = @(Get-ChildItem -Path "bin/ecg-$kind-*" -File)
    if ($matchesForKind.Count -ne 1 -or $matchesForKind[0].Name -cnotmatch "^ecg-${kind}-[0-9a-f]{16}$") {
        throw "Expected one fingerprinted $kind program"
    }
    $programs += $matchesForKind[0]
}
$stage = '/tmp/ecg-kit-' + [guid]::NewGuid().ToString('N')
ssh ecg-bench "umask 077 && mkdir '$stage'"
if ($LASTEXITCODE -ne 0) { throw "Guest staging directory could not be created" }
$paths = $programs.FullName
scp -O @paths "ecg-bench:$stage/"
if ($LASTEXITCODE -ne 0) { throw "Copy failed" }

foreach ($program in $programs) {
    $expected = (Get-FileHash -Algorithm SHA256 -LiteralPath $program.FullName).Hash
    $remoteFile = "$stage/$($program.Name)"
    $observed = ssh ecg-bench "openssl dgst -sha256 '$remoteFile'"
    if ($LASTEXITCODE -ne 0 -or ($observed -split '\s+')[-1] -ne $expected) {
        throw "Guest SHA-256 mismatch for $($program.Name)"
    }
}
foreach ($program in $programs) {
    $name = $program.Name
    ssh ecg-bench "chmod 700 '$stage/$name' && mv '$stage/$name' '/tmp/$name'"
    if ($LASTEXITCODE -ne 0) { throw "Guest installation failed for $name" }
}
ssh ecg-bench "rmdir '$stage'"
if ($LASTEXITCODE -ne 0) { throw "Could not remove the empty staging directory" }
```

On a target where `/tmp` is volatile, repeat the install after reboot.

## Use the guest

From the extracted Windows app folder, open PowerShell and run the launcher with the guest alias. With a separate SSH configuration, append `--ssh-config 'C:\lab\ssh_config'` to the launch command.

```powershell
& '.\ECG Replay Lab.exe' --qnx-ssh ecg-bench
```

From a source checkout the corresponding command is `py app.py --qnx-ssh ecg-bench`. Check that the dashboard identifies **QNX** as its receiver. Open **Physiology → Inside heart**, choose a section and press **Compute on QNX**. The result identifies a live guest, two process IDs, the intersected surfaces and the measured message timing. For a paired independent triangle measurement, open **Slice stack → Measure → Verify line on QNX**. In **Cardiac pump**, choose a resistance and run it on QNX. The application shows the client and native solver process IDs along with the send-to-reply time. **Repeat on QNX** checks the returned waveform against a second execution. **Pressure replay → Run on QNX** starts an independent instance of the same native ECG receiver to test pump pressure packet freshness through a full replay, interruption and recovery. The application compares its executable fingerprint with the saved recording. Open **Afterload step** and run the 75% or 145% protocol to obtain 2,743 samples and all 52 valve events from a single worker. In **Virtual Doppler**, choose a beam angle and pulse rate, then press **Acquire on QNX** to collect a fresh 840 ms modeled beat. The acquisition record identifies both guest processes. On the dashboard, pressing **Replay last 3 s** after a live window fills exercises the separate native ECG monitor.

## Inspect the native cerebral experiment

The worker runs the cardiac model with a 0.25 ms step and 40 warmup cycles. Its aortic root pressure is sampled every 4 ms at the same six-decimal precision published by the afterload worker. The passive bed has a fixed proximal resistance of 2.0 and distal resistance of 6.0 mmHg·s/mL, with outlet pressure at 8 mmHg. Compliance is 0.08 or 0.32 mL/mmHg. QNX solves the capacitor equation exactly for each linearly interpolated 4 ms source interval. It initializes storage pressure on the periodic baseline and carries that state across all 13 beats. Reported means use trapezoidal integration over the 211 published nodes per beat. Pulse amplitudes are sampled maxima minus minima. The computed signals represent one lumped vascular bed with fixed parameters. They do not estimate regional perfusion, cerebral autoregulation or a patient's condition.

The CLI takes the load percentage and compliance in thousandths of a mL/mmHg as one argument. From the extracted kit, the following command runs the 145% challenge with compliance 0.08. The header reports the guest caller and worker PIDs and the four monotonic transaction timestamps. Each beat contains the native summary and 211 rows with time, aortic pressure, bed pressure, inflow and runoff.

~~~powershell
$cerebralName = (Get-ChildItem -Path 'bin/ecg-cerebral-*' -File).Name
ssh ecg-bench "/tmp/$cerebralName 145:80"
~~~

From a source checkout, run `py tools/cerebral_audit.py` to reproduce all four numeric cases from the original QNX and host transcripts and compare their inputs with the audited cardiac records. For an individual native case, use `py tools/cerebral_audit.py <run.json>`. For a **Save study** file exported by the workstation, use `py tools/paired_study_audit.py <study.json>` to verify both native receipts and the cursor.

## Check a pressure breakpoint on QNX

With the kit installed, run this command from the extracted Windows folder. It asks a QNX child process to recompute both native cerebral beds and find runs of samples with an absolute difference of at least 6 mmHg lasting at least 20 ms.

```powershell
$worker = (Get-ChildItem -Path 'bin/ecg-breakpoint-*' -File).Name
ssh ecg-bench "/tmp/$worker 145:absolute:6:20"
```

The four settings are load (75 or 145), direction (`absolute`, `above` or `below`), threshold in mmHg and minimum hold in whole milliseconds. The signed difference is the pressure at compliance 0.32 minus the pressure at 0.08 mL/mmHg. Each beat starts a new hold. Each `H` row gives the one-based beat, first qualifying sample time, confirmation time, last qualifying time, largest-magnitude difference time, difference at confirmation and difference at peak. The two signed differences use units of 10⁻⁸ mmHg.

In the supplied 145% case the guest returns 20 windows. Its beat 8 row reads `H 8 460 480 492 476 -614715104 -616142015`. The `BREAKPOINT1` header records caller and worker PIDs, guest send/receive/done/reply times, settings, paired sample count, numerical fingerprint and window count. The numerical fingerprint uses FNV-1a-64 over the little-endian signed 64-bit pressures for each low/high sample pair. The host checks the installed executable separately with SHA-256.

## Replay the blinded EEG study

From the source checkout, obtain the three fingerprinted EEG Motor Movement/Imagery recordings using `py tools/prepare_bci.py --download`. Run `py tools/bci_audit.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config` to cross-build and check the classifier, send the 30 labeled calibration epochs and 15 blinded test epochs to the installed guest worker, and capture its replies in `build/bci-capture`. The experiment uses 160 Hz EEG from channels C3 and C4. Labels for the held-out run are evaluated by the host after the native predictions. The bundled single-participant result was 7 of 15 correct. Run `py tools/bci_audit.py verify` to check the archived source fingerprints, exact blinded input, model, predictions and transaction clocks offline. Add `--edf-dir build/bci-source` to check the cues and samples against the original recordings too.

## Rebuild the kit

From the BMEG source checkout with an installed QNX SDP 8.0, run `py tools/build_qnx_kit.py`. The builder cross-compiles all thirteen programs with the x86_64 target, checks their ELF format and loader, and checks the section, caliper, pump, Doppler, load-step, cerebral, EEG, breakpoint, display-clock, queue-probe, recovery and priority workers against the SHA-256 fingerprints in their archived QNX receipts. It writes `build/ECG-Replay-Lab-QNX8-x86_64.zip`. If your toolchain produces a different section ELF, pass `--verified-section` with a local copy of the fingerprint-matched worker from the recorded target. Use `--verified-caliper` for a caliper ELF matching `evidence/qnx-caliper-checks.json`. Use `--verified-pump` for a pump ELF matching `evidence/qnx-pump.json`. Use `--verified-doppler` for a Doppler ELF matching `evidence/qnx-doppler.json`. Use `--verified-loadstep` for the ELF matching `evidence/qnx-loadstep.json`. Use `--verified-cerebral` for the ELF matching `evidence/qnx-cerebral.json`. Use `--verified-bci` for the ELF matching `evidence/qnx-bci-study.json`. Use `--verified-breakpoint` for the ELF matching `evidence/qnx-breakpoint-worker.json`. Use `--verified-display-clock` for the probe matching `evidence/display-clock.json`. Use `--verified-queue-probe` for the ELF matching `evidence/queue-probe-target.json`. Use `--verified-recovery` for the ELF matching `evidence/qnx-recovery.json`. Use `--verified-priority` for the ELF matching `evidence/qnx-priority.json`. The kit includes the project's MIT license and a SHA-256 inventory.


## Replay a missed heart sample

The recovery probe runs a synthetic heart model in its own child processes. It deliberately exits one worker before replying and holds a separate reply until a 40 ms QNX timeout. The caller records eight sends, including two retries. Only successful replies carry sample values. Run this experiment on a development guest.

From a source checkout with QNX SDP 8 installed, use a trusted SSH alias and new output paths. The capture script builds the probe, checks the on-guest SHA-256, runs it in a fresh temporary directory and removes that copy. The probe takes no arguments. It needs no running monitor or background service.

```sh
python tools/capture_qnx_recovery.py --qnx-ssh ecg-bench --runs 30 --out fresh.json
node tools/check_recovery.mjs --verify fresh.json --policy guard --trace run.trace.json --junit guard.xml
```

Open `fresh.json` in **Organ replay → QNX recovery → Open capture**. Choose **Hold last value** to see where a failed call would leave a plausible number on the display. **Mark missing** withholds the number until a verified reply arrives. Both are host simulations on recorded IPC.

## Test message priority inheritance

Use an isolated QNX 8.0.0 x86pc development guest. The probe sets CPU 0 affinity and FIFO priorities 7, 12, 16 and 20 on its own threads. Two calls include a competing thread with an 8 ms CPU-time target. Use an account permitted to set these priorities. After installing this kit, one invocation on the target prints four measured calls.

```sh
/tmp/ecg-priority-8c001251d2794b5d 0
```

For a complete capture, use the host checkout and QNX SDP 8. The collector compiles its own copy, verifies the transferred ELF and removes the temporary guest program. Each group of four invocations rotates the order of the four conditions.

```sh
python tools/capture_qnx_priority.py --qnx-ssh ecg-bench --runs 32 --out trial.json
node tools/check_priority.mjs --verify trial.json --policy inherit --budget-us 4000 --junit trial.xml
```

In **Organ replay → Priority lab → Open capture**, choose `trial.json`. Compare Fixed and Inherit, then choose No load. The results describe a synthetic workload on this guest. All timing markers are in user space.
