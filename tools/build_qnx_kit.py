"""Build and verify the guest-side programs for the x86_64 QNX 8 target kit."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import stat
import struct
import subprocess
import sys
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
KIT = "ECG-Replay-Lab-QNX8-x86_64"


def digest(body):
    return hashlib.sha256(body).hexdigest()


def require_qnx_program(name, body):
    """Check ELF identification, machine, executable segment and QNX loader."""
    if len(body) < 64 or body[:7] != b"\x7fELF\x02\x01\x01":
        raise ValueError(f"{name} is not a little-endian 64-bit ELF")
    typ, machine, version, entry, offset = struct.unpack_from("<HHIQQ", body, 16)
    stride, count = struct.unpack_from("<HH", body, 54)
    if (typ not in (2, 3) or machine != 62 or version != 1 or stride < 56 or not count
            or offset + stride * count > len(body)):
        raise ValueError(f"{name} is not an x86_64 executable ELF")
    loader, executable = None, False
    for i in range(count):
        kind, flags, start, addr, _, filesz, memsz, _ = struct.unpack_from("<IIQQQQQQ", body, offset+i*stride)
        if start+filesz > len(body):
            raise ValueError(f"{name} has an invalid program segment")
        if kind == 3:
            loader = body[start:start+filesz]
        if kind == 1 and flags & 1 and addr <= entry < addr+memsz:
            executable = True
    if loader != b"/usr/lib/ldqnx-64.so.2\0" or not executable:
        raise ValueError(f"{name} does not identify the QNX x86_64 loader and executable entry point")


def pinned_worker(kind, fingerprint, explicit, build, temp):
    if not re.fullmatch(r"[a-f0-9]{64}", fingerprint):
        raise ValueError(f"Invalid archived {kind} fingerprint.")
    candidates = [Path(explicit)] if explicit else [base / f"ecg-{kind}-qnx" for base in (temp, build)]
    for candidate in candidates:
        if candidate.is_file():
            contents = candidate.read_bytes()
            if digest(contents) == fingerprint:
                return f"ecg-{kind}-{fingerprint[:16]}", contents
    raise ValueError(f"Supply --verified-{kind} with the executable matching {fingerprint}.")


def build_kit(verified_section=None, verified_caliper=None, verified_pump=None, verified_doppler=None, verified_loadstep=None, verified_cerebral=None, verified_bci=None, verified_breakpoint=None, verified_display_clock=None, verified_queue_probe=None, verified_recovery=None, verified_priority=None, verified_cache=None, verified_keylab=None, verified_order=None):
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    receipt = json.loads((ROOT / "evidence/qnx-heart-sections.json").read_bytes())
    pinned = receipt["guest_elf_sha256"]
    if not re.fullmatch(r"[0-9a-f]{64}", pinned) or receipt["cross_built_elf_sha256"] != pinned:
        raise ValueError("Inconsistent QNX section ELF fingerprints in the evidence")
    worker = "ecg-section-" + pinned[:16]
    if receipt["guest_executable"] != "/tmp/" + worker:
        raise ValueError("The recorded QNX path differs from the pinned fingerprint")
    with tempfile.TemporaryDirectory(dir=build, prefix="qnx-kit-") as directory:
        temp = Path(directory)
        for mode in ("qnx", "section-qnx", "caliper-qnx", "pump-qnx", "doppler-qnx", "loadstep-qnx", "cerebral-qnx", "bci-qnx", "breakpoint-qnx", "display-clock-qnx", "queue-probe-qnx", "recovery-qnx", "priority-qnx", "cache-qnx", "keylab-qnx", "order-qnx"):
            subprocess.run([sys.executable, "native/build.py", mode, "--variant", "gcc_ntox86_64",
                            "--output-dir", str(temp)], cwd=ROOT, check=True)
        monitor = (temp / "ecg-qnx").read_bytes()
        programs = {"ecg-qnx":monitor}
        for kind, filename, explicit in (("section","qnx-heart-sections.json",verified_section),
                                         ("caliper","qnx-caliper-checks.json",verified_caliper),
                                         ("pump","qnx-pump.json",verified_pump),
                                         ("doppler","qnx-doppler.json",verified_doppler),
                                         ("loadstep","qnx-loadstep.json",verified_loadstep),
                                         ("cerebral","qnx-cerebral.json",verified_cerebral),
                                         ("bci","qnx-bci-study.json",verified_bci),
                                         ("breakpoint","qnx-breakpoint-worker.json",verified_breakpoint),
                                         ("display-clock","display-clock.json",verified_display_clock),
                                         ("queue-probe","queue-probe-target.json",verified_queue_probe),
                                         ("recovery","qnx-recovery.json",verified_recovery),
                                         ("priority","qnx-priority.json",verified_priority),
                                         ("cache","qnx-cache.json",verified_cache),
                                         ("keylab","qnx-keylab.json",verified_keylab),
                                         ("order","qnx-order.json",verified_order)):
            archive = json.loads((ROOT / "evidence" / filename).read_bytes())
            name, body = pinned_worker(kind,archive["guest_elf_sha256"],explicit,build,temp)
            if "guest_executable" in archive and archive["guest_executable"] != "/tmp/" + name:
                raise ValueError(f"Archived {kind} executable path differs from its fingerprint.")
            if kind in ("keylab", "order"):
                repeat = json.loads((ROOT / f"evidence/qnx-{kind}-repeat.json").read_bytes())
                if any(x.get(field) != digest(body) for x in (archive, repeat)
                       for field in ("guest_elf_sha256", "cross_built_elf_sha256")):
                    raise ValueError(f"The {kind} program must match both QNX recordings.")
            if kind == "cache":
                captures = [archive] + [json.loads((ROOT / "evidence" / f"qnx-cache-{key}.json").read_bytes())
                                        for key in ("10k", "brain", "map")]
                if any(x.get(field) != digest(body) for x in captures
                       for field in ("guest_elf_sha256", "cross_built_elf_sha256")):
                    raise ValueError("The cache worker must match all QNX cache recordings.")
            programs[name] = body
        for name, body in programs.items():
            require_qnx_program(name,body)
        contents = {
            **{"bin/" + name:body for name,body in programs.items()},
            "DEPLOY.md": (ROOT / "docs/QNX-TARGET.md").read_bytes().replace(b"\r\n", b"\n"),
            "LICENSE.txt": (ROOT / "LICENSE").read_bytes().replace(b"\r\n", b"\n"),
        }
        manifest = "".join(f"{digest(body)}  {name}\n" for name, body in sorted(contents.items()))
        contents["SHA256SUMS"] = manifest.encode("ascii")
        archive = temp / (KIT + ".zip")
        with zipfile.ZipFile(archive, "w") as z:
            for name, body in sorted(contents.items()):
                info = zipfile.ZipInfo(KIT + "/" + name, (1980, 1, 1, 0, 0, 0))
                info.create_system = 3
                info.external_attr = (stat.S_IFREG | (0o755 if name.startswith("bin/") else 0o644)) << 16
                z.writestr(info, body, compress_type=zipfile.ZIP_DEFLATED, compresslevel=9)
        with zipfile.ZipFile(archive) as z:
            if z.testzip() or z.namelist() != [KIT + "/" + n for n in sorted(contents)]:
                raise ValueError("Unexpected archive contents")
            for name, original in contents.items():
                info = z.getinfo(KIT + "/" + name)
                mode = info.external_attr >> 16
                if (z.read(info) != original or not stat.S_ISREG(mode)
                        or stat.S_IMODE(mode) != (0o755 if name.startswith("bin/") else 0o644)):
                    raise ValueError(f"Archived content or Unix permissions differ for {name}")
        out = build / archive.name
        archive.replace(out)
    print(out)
    for name, body in programs.items():
        print(f"{name} SHA-256 {digest(body)}")
    print(f"Kit SHA-256 {digest(out.read_bytes())}")
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--verified-section", type=Path, help="A local copy of the exact ELF from the archived target")
    parser.add_argument("--verified-caliper", type=Path, help="Caliper ELF matching the recorded native audit")
    parser.add_argument("--verified-pump", type=Path, help="Pump ELF recorded in the native hemodynamics capture")
    parser.add_argument("--verified-doppler", type=Path, help="Doppler ELF matching the recorded I/Q captures")
    parser.add_argument("--verified-loadstep", type=Path, help="Load-step ELF matching the continuous protocol captures")
    parser.add_argument("--verified-cerebral", type=Path, help="Cerebral RCR ELF matching the four recorded native runs")
    parser.add_argument("--verified-bci", type=Path, help="EEG classifier ELF matching the blinded QNX experiment")
    parser.add_argument("--verified-breakpoint", type=Path, help="Breakpoint ELF matching the native replay capture")
    parser.add_argument("--verified-display-clock", type=Path, help="Display-clock ELF matching the recorded timer receipts")
    parser.add_argument("--verified-queue-probe", type=Path, help="Queue worker ELF matching the recorded IPC proof")
    parser.add_argument("--verified-keylab", type=Path, help="Key lab ELF matching both two-worker recordings")
    parser.add_argument("--verified-order", type=Path, help="Reply order ELF matching both six-client experiments")
    parser.add_argument("--verified-cache", type=Path, help="Cache ELF matching the QNX cache recordings")
    parser.add_argument("--verified-priority", type=Path, help="Priority ELF matching the captured guest trials")
    parser.add_argument("--verified-recovery", type=Path, help="Recovery ELF matching the captured IPC trials")
    args = parser.parse_args()
    try:
        build_kit(args.verified_section, args.verified_caliper, args.verified_pump, args.verified_doppler, args.verified_loadstep, args.verified_cerebral, args.verified_bci, args.verified_breakpoint, args.verified_display_clock, args.verified_queue_probe, args.verified_recovery, args.verified_priority, args.verified_cache, args.verified_keylab, args.verified_order)
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(1, f"QNX kit build failed: {error}\n")

