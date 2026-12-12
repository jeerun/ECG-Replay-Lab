# Native monitor

The recorded target was a dedicated QNX 8.0.0 guest on VirtualBox 7.2.22 with 2 vCPUs and 1024 MiB. The guest reported machine `x86pc` and processor `x86_64`. QNX SDP 8.0 `qcc -Vgcc_ntox86_64` used GCC 12.2.0 to produce the 64-bit x86 ELF. The host run used Windows and MinGW GCC 7.4.0. Each result describes one run of this software test bench.

## Follow a packet

The laptop runner writes a sequence number and ten signed samples to a bridge over a persistent pipe or SSH session. The QNX bridge forks a separate monitor process. That process creates a channel and sends its channel ID through a private startup pipe. The bridge connects to the child and sends each packet with `MsgSend()`. The monitor dequeues it with `MsgReceive()`, timestamps receipt using its own monotonic clock and calls the shared freshness policy. It records another clock reading when the state changes and returns the observations with `MsgReply()`. The bridge serializes these results. The reply's `monitor_pid` identifies the child in the guest's process list. [QNX adapter](../native/qnx.c) · [QNX message receive](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgreceive.html)

The monitor also connects to its own channel. A `timer_create(CLOCK_MONOTONIC, ...)` timer armed with `timer_settime()` delivers a `SIGEV_PULSE_INIT` pulse every 10 ms. A receive ID of zero identifies a pulse. On a timer pulse the monitor checks the elapsed time since the latest packet. Only the bridge handles terminal or SSH output. The target adapter compiled against the installed SDP declarations in `sys/neutrino.h` and `time.h`. [QNX timer creation](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/t/timer_create.html)

The host adapter uses a periodic worker and a lock around the same state machine. Windows supplies QueryPerformanceCounter, and POSIX hosts supply CLOCK_MONOTONIC. Neither adapter receives a stimulus mode or expected result. Ordered delivery and preserved acquisition identities are assumptions of the bench. [Shared policy](../native/monitor.c) · [Host adapter](../native/host.c) · [Bridge protocol](../native/protocol.c)

## Build and run

From the project directory on Windows, use Python 3 and a C11 GCC or Clang toolchain for the host build. Set `CC` to the compiler executable if necessary. Install an entitled QNX SDP 8.0 for the target build. The helper finds an activated SDP or the Windows installation at `%USERPROFILE%\qnx800`. Set `QNX_SDP` for a different Windows installation. On a POSIX host, source the SDP environment and use `python3` in place of `py`.

On Windows the helper directs `qcc` temporary files to a unique project-relative folder for each build. It removes the folder after success or failure. This also works when the checkout and the user's temporary directory both contain spaces. The parent shell keeps its usual temporary directory.

```powershell
py native/build.py host
py native/build.py test
py native/build.py qnx
```

To use an existing x86_64 QNX 8 guest, set an OpenSSH alias such as `ecg-bench` for that host. The next commands use the configuration from the tested setup. With an alias in your regular SSH configuration, omit both `-F build/target/ssh_config` and `--ssh-config build/target/ssh_config`. On the guest used here, `/tmp` is volatile. Repeat deployment after a reboot.

```powershell
scp -O -F build/target/ssh_config build/ecg-qnx ecg-bench:/tmp/ecg-qnx.new
ssh -F build/target/ssh_config ecg-bench 'chmod 700 /tmp/ecg-qnx.new && mv /tmp/ecg-qnx.new /tmp/ecg-qnx'
py app.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```

## Reproduce the dedicated Windows guest

The tested image was generated with `mkqnximage` in an empty directory under the project's ignored `build/target/`. Use a fresh image directory and guest name for a new image. These setup commands run from the project directory in PowerShell 7. The first commands create a guest login key. The build and boot commands use the short Windows path because the installed image builder needs a path without spaces.

```powershell
New-Item -ItemType Directory -Force build/target/image,build/target/identity | Out-Null
ssh-keygen -q -t ed25519 -N '' -f build/target/identity/bench
$fso = New-Object -ComObject Scripting.FileSystemObject
$imageDir = $fso.GetFolder((Resolve-Path build/target/image).Path).ShortPath
cmd /d /c "cd /d `"$imageDir`" && call `"%USERPROFILE%\qnx800\qnxsdp-env.bat`" >NUL && mkqnximage --type=vbox --arch=x86_64 --hostname=bmeg-ecg --ssh-ident=../identity/bench.pub --sshd-pregen=yes --noprompt --build"
cmd /d /c "cd /d `"$imageDir`" && call `"%USERPROFILE%\qnx800\qnxsdp-env.bat`" >NUL && mkqnximage --run=-h"
$ip = (cmd /d /c "cd /d `"$imageDir`" && call `"%USERPROFILE%\qnx800\qnxsdp-env.bat`" >NUL && mkqnximage --getip" | Select-Object -Last 1).Trim()
```

If short filenames are disabled, use a checkout path without spaces. Configure SSH with the host key from the image. This guest and the installed Windows OpenSSH client negotiated successfully with AES-128-CTR and HMAC-SHA2-256. If the host-only DHCP address changes, repeat the address lookup and configuration.

```powershell
$privateDir = (Resolve-Path build/target).Path.Replace('\','/')
$hostKey = (Get-Content -Raw build/target/image/local/misc_files/ssh_host_ed25519_key.pub).Trim()
"$ip $hostKey" | Set-Content -Encoding ascii build/target/known_hosts
@(
    'Host ecg-bench', "    HostName $ip", '    User root', '    BatchMode yes',
    '    IdentitiesOnly yes', '    StrictHostKeyChecking yes', '    HostKeyAlgorithms ssh-ed25519',
    '    Ciphers aes128-ctr', '    MACs hmac-sha2-256',
    "    IdentityFile `"$privateDir/identity/bench`"", "    UserKnownHostsFile `"$privateDir/known_hosts`""
) | Set-Content -Encoding ascii build/target/ssh_config
ssh -F build/target/ssh_config ecg-bench uname -a
```

Follow the deployment commands above once the guest is ready. To shut down the VM, run `mkqnximage --stop` from the same image directory in the SDP environment. To resume, run `mkqnximage --run=-h` there, recheck the address and deploy the executable. Keep VM disks, SDK files and private SSH identities in the local build directory. [QNX image generator](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.utilities/topic/m/mkqnximage.html)

## Verify the autonomous timer

```powershell
py native/check_transport.py
py native/check_transport.py --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```

This test sends fresh flat packets, repeats an old packet, holds the client silent for 800 ms, queries the monitor, resumes with a newer packet and resets. The loss transition must already have happened at least 20 ms before the query. In the captured QNX trial, loss occurred 507.631 ms after the last arrival and 290.958 ms before the query. On the host those intervals were 505.107 ms and 295.193 ms. Each backend contributed one trial at the 500 ms setting. The guest's installed binary matched the locally built ELF by SHA-256. [Timestamp and binary receipts](native-checks.json)

## Native QNX anatomical sections

Install the project binaries from the target kit or build them with the QNX SDP. [Target installation and digest checks](QNX-TARGET.md)

One executable runs a section caller and forks a dedicated receiver. The receiver creates a channel. After connecting, the caller submits each anatomical surface with `MsgSend`. The receiver obtains it with `MsgReceive`, intersects the posed triangles with the section plane and responds with `MsgReply`. It bounds each input and arms a receive timeout. The monitor that keeps acquiring ECG packets runs separately. [Receiver and caller](../native/section_target.c) · [QNX MsgSend reference](https://www.qnx.com/developers/docs/8.0/com.qnx.doc.neutrino.lib_ref/topic/m/msgsend.html)

The 22 recorded section cases can be checked from source offline. The first command verifies the archived geometry, timings, executable fingerprints and sources. Node 24 was used for regenerating the binary inputs and browser reference contours in the second step.

```powershell
py section_proof.py verify
node tools/heart_section_input.mjs
py section_proof.py verify --inputs build/section-input
```

To repeat native execution with the configured development guest, generate the inputs as above, then run the capture below. It cross-builds the project executable, verifies the uploaded ELF, leaves the dedicated section executable at its fingerprinted path for interactive use, and writes fresh evidence under `build/section-proof`. The app checks the target executable against its bundled receipt before each live computation. For a build with a different ELF fingerprint, generate the corresponding proof using `--output-dir evidence` and rebuild the distribution for that target. [Target capture utility](../section_proof.py) · [Pinned receipt](../evidence/qnx-heart-sections.json)

```powershell
py section_proof.py capture --qnx-ssh ecg-bench --ssh-config build/target/ssh_config
```
