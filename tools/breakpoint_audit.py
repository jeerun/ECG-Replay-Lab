"""Recompute the native worker portion of a paired-pressure breakpoint proof."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from breakpoint_target import (ARCHIVE, ARCHIVE_SCHEMA, BreakpointTarget, read_archive,
                               require_new_identity, verify_proof)
from pump_target import require


def recorded_settings():
    return [(145,"absolute",6,20), (75,"absolute",6,20), (145,"above",6,20),
            (145,"below",6,20), (145,"absolute",300,20)]


def audit_archive(archive):
    require(isinstance(archive,dict) and archive.keys() == {"schema","guest_system","guest_elf_sha256",
            "guest_executable","cases"} and archive["schema"] == ARCHIVE_SCHEMA and
            isinstance(archive["guest_system"],str) and archive["guest_system"].startswith("QNX "),
            "Invalid QNX breakpoint reference archive.")
    elf = archive["guest_elf_sha256"]
    require(isinstance(elf,str) and re.fullmatch(r"[0-9a-f]{64}", elf) and
            archive["guest_executable"] == "/tmp/ecg-breakpoint-"+elf[:16], "Invalid archived worker path.")
    cases = archive["cases"]
    require(isinstance(cases,list) and len(cases)==len(recorded_settings()), "Incomplete QNX breakpoint archive.")
    for index,(case,setting) in enumerate(zip(cases, recorded_settings())):
        proof = verify_proof(case, archive)
        rule = proof["rule"]
        require(proof["mode"] == "recorded" and
                (proof["step_pct"],rule["direction"],rule["thresholdMmhg"],rule["holdMs"]) == setting,
                "Unexpected archived case or acquisition mode.")
        require_new_identity(proof, cases[:index])
    return cases


def capture(elf_path, ssh):
    """Rerun the pinned worker already installed on the guest. Nothing is installed by capture."""
    binary = elf_path.read_bytes()
    require(binary.startswith(b"\x7fELF\x02\x01"), "Choose the verified x86-64 QNX worker ELF.")
    elf = sha256(binary).hexdigest()
    guest = subprocess.run([*ssh, "uname", "-a"],input=b"",capture_output=True,check=True,timeout=12)
    archive = {"schema":ARCHIVE_SCHEMA, "guest_system":guest.stdout.decode("ascii").strip(),
               "guest_elf_sha256":elf, "guest_executable":"/tmp/ecg-breakpoint-"+elf[:16], "cases":[]}
    require(archive["guest_system"].startswith("QNX "), "The configured guest did not identify itself as QNX.")
    target = BreakpointTarget(ssh)
    with tempfile.TemporaryDirectory() as directory:
        pin = Path(directory)/"worker.json"
        pin.write_text(json.dumps(archive),encoding="utf-8")
        for step, direction, threshold, hold in recorded_settings():
            rule = {"direction":direction,"thresholdMmhg":threshold,"holdMs":hold}
            archive["cases"].append(target.run_pinned(step, rule, pin, "recorded"))
    audit_archive(archive)
    return archive


def main(argv=None):
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path",type=Path,nargs="?",help="A saved native proof or a combined report with a proof field")
    parser.add_argument("--capture",metavar="ELF",type=Path,help="Capture the five reference cases from the installed worker")
    parser.add_argument("--ssh-config",type=Path)
    parser.add_argument("--qnx-ssh",metavar="USER@HOST")
    parser.add_argument("--out",type=Path,help="Output path for a newly acquired reference archive")
    args=parser.parse_args(argv)
    try:
        if args.capture:
            require(not args.path and args.out and args.qnx_ssh and
                    re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_.@:-]*",args.qnx_ssh),
                    "Capture needs --qnx-ssh and --out.")
            ssh=["ssh","-T","-o","BatchMode=yes","-o","ConnectTimeout=5"]
            if args.ssh_config: ssh.extend(["-F",str(args.ssh_config.resolve())])
            archive=capture(args.capture, [*ssh,args.qnx_ssh])
            args.out.parent.mkdir(parents=True,exist_ok=True)
            with tempfile.NamedTemporaryFile(mode="w",prefix=".breakpoint-",suffix=".json",dir=args.out.parent,
                                              encoding="utf-8",newline="\n",delete=False) as tmp:
                json.dump(archive,tmp,indent=2,allow_nan=False)
                tmp.write("\n")
            Path(tmp.name).replace(args.out)
            cases=archive["cases"]
        else:
            require(not (args.out or args.qnx_ssh or args.ssh_config),"SSH options and --out require --capture.")
            archive=read_archive()
            cases=audit_archive(archive)
            if args.path:
                require(args.path.stat().st_size <= 1024*1024,"Choose a proof file up to 1 MiB.")
                value=json.loads(args.path.read_bytes())
                proof=value.get("proof",value) if isinstance(value,dict) else value
                cases=[verify_proof(proof,archive)]
        for c in cases:
            r=c["receipt"]
            print(f"VERIFIED native QNX breakpoint receipt · {c['mode']} · {c['step_pct']}% · "
                  f"{c['sample_count']} pairs ({c['pair_fnv64']}) · {len(c['hits'])} windows · "
                  f"PID {r['caller_pid']} -> {r['worker_pid']} · {r['roundtrip_ns']/1e6:.6f} ms")
        return 0
    except (KeyError, TypeError, ValueError, OverflowError, OSError, RuntimeError, RecursionError, subprocess.SubprocessError) as error:
        print(f"Native receipt verification failed. {error}",file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
