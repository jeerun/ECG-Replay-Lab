"""Build the test bench's small C11 executables without a package manager."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

PROJECT = Path(__file__).resolve().parents[1]
BUILD = PROJECT / "build"
WINDOWS = os.name == "nt"


def host_compiler():
    if os.environ.get("CC"):
        return os.environ["CC"]
    for name in ("cc", "gcc", "clang"):
        if shutil.which(name):
            return name
    if WINDOWS:
        # A Quartus/Questa installation can supply a complete MinGW toolchain.
        for compiler in Path("C:/intelFPGA_lite").glob("*/questa_fse/gcc-*-mingw*/bin/gcc.exe"):
            return str(compiler)
    raise SystemExit("Install a C11 GCC or Clang toolchain or set CC to its executable.")


def qnx_environment():
    if shutil.which("qcc") and os.environ.get("QNX_TARGET"):
        return os.environ.copy()
    if WINDOWS:
        sdp = Path(os.environ.get("QNX_SDP", Path.home() / "qnx800"))
        batch = sdp / "qnxsdp-env.bat"
        if batch.is_file():
            result = subprocess.check_output(
                f'call "{batch}" >nul && set', shell=True, text=True, errors="replace")
            return dict(line.split("=", 1) for line in result.splitlines() if "=" in line
                        and not line.startswith("="))
    raise SystemExit("Activate your QNX SDP 8 environment; on Windows QNX_SDP can name the SDK.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=["host", "test", "qnx", "qnx-trace", "policy-replay", "qnx-policy-replay",
                                        "section-host", "section-qnx", "caliper-host", "caliper-qnx", "pump-host", "pump-qnx",
                                        "doppler-host", "doppler-qnx", "loadstep-host", "loadstep-qnx", "cerebral-host", "cerebral-qnx", "bci-host", "bci-qnx",
                                        "breakpoint-host", "breakpoint-qnx", "display-clock-qnx", "queue-probe-qnx", "recovery-qnx", "priority-qnx", "cache-qnx", "keylab-qnx", "order-qnx", "delivery-qnx"])
    parser.add_argument("--variant", default="gcc_ntox86_64", choices=["gcc_ntox86_64", "gcc_ntoaarch64le"])
    parser.add_argument("--output-dir", type=Path, default=BUILD, help="Directory for compiled executables")
    args = parser.parse_args()
    output_dir = args.output_dir.resolve()
    output_dir.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    suffix = ".exe" if WINDOWS else ""
    policy = ["native/monitor.c", "native/landmarks.c"]
    adapter = [*policy, "native/protocol.c"]
    section = ["native/section_core.c", "native/section_target.c"]
    if args.mode in ("qnx", "qnx-trace", "qnx-policy-replay", "section-qnx", "caliper-qnx", "pump-qnx", "doppler-qnx", "loadstep-qnx", "cerebral-qnx", "bci-qnx", "breakpoint-qnx", "display-clock-qnx", "queue-probe-qnx", "recovery-qnx", "priority-qnx", "cache-qnx", "keylab-qnx", "order-qnx", "delivery-qnx"):
        env = qnx_environment()
        qcc = Path(env["QNX_HOST"]) / "usr/bin" / ("qcc.exe" if WINDOWS else "qcc")
        command = [str(qcc), "-V" + args.variant, "-D_QNX_SOURCE"]
        if args.mode == "qnx-trace":
            command.append("-DECG_POLICY_TRACE=1")
        if args.mode == "delivery-qnx":
            builds = [(["native/delivery.c"], "ecg-delivery-qnx")]
        elif args.mode == "order-qnx":
            builds = [(["native/order_target.c"], "ecg-order-qnx")]
        elif args.mode == "keylab-qnx":
            builds = [(["native/keylab_target.c"], "ecg-keylab-qnx")]
        elif args.mode == "cache-qnx":
            builds = [(["native/cache_target.c"], "ecg-cache-qnx")]
        elif args.mode == "priority-qnx":
            builds = [(["native/loadstep_model.c", "native/priority_target.c"], "ecg-priority-qnx")]
        elif args.mode == "recovery-qnx":
            builds = [(["native/loadstep_model.c", "native/recovery_target.c"], "ecg-recovery-qnx")]
        elif args.mode == "queue-probe-qnx":
            builds = [(["native/queue_probe.c"], "ecg-queue-probe-qnx")]
        elif args.mode == "display-clock-qnx":
            builds = [(["native/display_clock.c"], "ecg-display-clock-qnx")]
        elif args.mode == "breakpoint-qnx":
            builds = [(["native/loadstep_model.c", "native/cerebral_model.c", "native/breakpoint_target.c"], "ecg-breakpoint-qnx")]
        elif args.mode == "bci-qnx":
            builds = [(["native/bci_model.c", "native/bci_target.c"], "ecg-bci-qnx")]
        elif args.mode == "cerebral-qnx":
            builds = [(["native/loadstep_model.c", "native/cerebral_model.c", "native/cerebral_target.c"], "ecg-cerebral-qnx")]
        elif args.mode == "loadstep-qnx":
            builds = [(["native/loadstep_model.c", "native/loadstep_target.c"], "ecg-loadstep-qnx")]
        elif args.mode == "doppler-qnx":
            builds = [(["native/pump_model.c", "native/doppler_target.c"], "ecg-doppler-qnx")]
        elif args.mode == "pump-qnx":
            builds = [(["native/pump_model.c", "native/pump_target.c"], "ecg-pump-qnx")]
        elif args.mode == "caliper-qnx":
            builds = [(["native/caliper.c"], "ecg-caliper-qnx")]
        elif args.mode == "section-qnx":
            builds = [(section, "ecg-section-qnx")]
        elif args.mode == "qnx-policy-replay":
            builds = [([*policy, "native/policy_replay.c"], "ecg-policy-replay-qnx")]
        else:
            builds = [([*adapter, "native/qnx.c"], "ecg-" + args.mode)]
    else:
        command = [host_compiler()]
        if WINDOWS:
            command.append("-D__USE_MINGW_ANSI_STDIO=1")
        if args.mode == "breakpoint-host":
            builds = [(["native/loadstep_model.c", "native/cerebral_model.c", "native/breakpoint_target.c"], "ecg-breakpoint-host" + suffix)]
        elif args.mode == "bci-host":
            builds = [(["native/bci_model.c", "native/bci_target.c"], "ecg-bci-host" + suffix)]
        elif args.mode == "cerebral-host":
            builds = [(["native/loadstep_model.c", "native/cerebral_model.c", "native/cerebral_target.c"], "ecg-cerebral-host" + suffix)]
        elif args.mode == "loadstep-host":
            builds = [(["native/loadstep_model.c", "native/loadstep_target.c"], "ecg-loadstep-host" + suffix)]
        elif args.mode == "doppler-host":
            builds = [(["native/pump_model.c", "native/doppler_target.c"], "ecg-doppler-host" + suffix)]
        elif args.mode == "pump-host":
            builds = [(["native/pump_model.c", "native/pump_target.c"], "ecg-pump-host" + suffix)]
        elif args.mode == "caliper-host":
            builds = [(["native/caliper.c"], "ecg-caliper-host" + suffix)]
        elif args.mode == "section-host":
            builds = [(section, "ecg-section-host" + suffix)]
        elif args.mode == "policy-replay":
            builds = [([*policy, "native/policy_replay.c"], "ecg-policy-replay" + suffix)]
        elif args.mode == "test":
            builds = [([*policy, "native/test_monitor.c"], "ecg-test" + suffix),
                      (["native/landmarks.c", "native/test_landmarks.c"], "ecg-test-landmarks" + suffix),
                      (["native/section_core.c", "native/test_section.c"], "ecg-test-section" + suffix)]
        else:
            if not WINDOWS:
                command.append("-pthread")
            builds = [([*adapter, "native/host.c"], "ecg-host" + suffix),
                      (["native/delivery.c"], "ecg-delivery-host" + suffix)]
    compiler = Path(command[0])
    if compiler.is_absolute():
        env["PATH"] = str(compiler.parent) + os.pathsep + env.get("PATH", "")
    for sources, name in builds:
        output = output_dir / name
        flags = ["-std=c11", "-Wall", "-Wextra", "-Werror", "-O2"]
        # The Windows qcc driver passes embedded quotes to ld for output names
        # with spaces. Give it a short project-relative name on every platform.
        with tempfile.TemporaryDirectory(dir=PROJECT, prefix=".ecg-build-") as scratch:
            temporary = (Path(scratch) / name).relative_to(PROJECT)
            libraries = ["-lm"] if ("native/section_core.c" in sources or "native/caliper.c" in sources or "native/pump_model.c" in sources or "native/loadstep_model.c" in sources or "native/bci_model.c" in sources) else []
            child_env = env
            if WINDOWS and compiler.name.lower() == "qcc.exe":
                # qcc can pass literal quotes to cc1 when the Windows temp path
                # contains spaces. Keep its intermediates in this build only.
                temp_keys = ("TMP", "TEMP", "TMPDIR")
                child_env = {k: v for k, v in env.items() if k.upper() not in temp_keys}
                child_env.update(dict.fromkeys(temp_keys, temporary.parent.as_posix()))
            subprocess.run([*command, *flags, *sources, *libraries, "-o", temporary.as_posix()],
                           cwd=PROJECT, env=child_env, check=True)
            shutil.move(str(PROJECT / temporary), str(output))
        print(output)
        if args.mode == "test":
            subprocess.run([str(output)], check=True)


if __name__ == "__main__":
    main()
