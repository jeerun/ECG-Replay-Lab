"""Build the bundled patch in a scratch directory and verify every screen."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile, BadZipFile

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from native.build import host_compiler
from tools.capture_renderers import GUEST, SYSTEM, check_run, digest, on_guest
from tools.guest_probe import COMMAND, ssh_command


def execute(args, cwd, status=0, env=None):
    result = subprocess.run(args, cwd=cwd, env=env, timeout=60, capture_output=True)
    if result.returncode != status:
        detail = result.stderr.decode("utf-8", "replace")[:300]
        raise ValueError(f"{args[0]} exited {result.returncode}, expected {status}. {detail}")
    return result.stdout.replace(b"\r\n", b"\n")


def apply_guard(folder, fixed):
    # Avoid inheriting Git's repository prefix when the scratch folder lives
    # inside a checkout. Never touch its index or apply arbitrary input.
    env = dict(os.environ, GIT_CEILING_DIRECTORIES=str(folder.parent))
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"):
        env.pop(key, None)
    for flags in (["--check"], []):
        execute(["git", "-c", "core.autocrlf=false", "apply", "--no-index", *flags, "revision.patch"], folder, env=env)
    if (folder / "renderer.c").read_bytes() != fixed:
        raise ValueError("The patch did not reproduce the verified C source.")


def compile_local(folder, source):
    exe = folder / ("check.exe" if os.name == "nt" else "check")
    execute([host_compiler(), "-std=c11", "-Wall", "-Wextra", "-Werror", "-O2",
             source.name, "-o", exe.name], folder)
    return exe


def short_checks(ssh, folder, source, args, codes):
    if ssh:
        path = folder.relative_to(ROOT)
        # Flags are constants from the two fixtures below, never file contents.
        command = COMMAND[:COMMAND.rindex('"$dir/test"')] + "".join(
            'status=0\n"$dir/test" ' + " ".join(flags) + ' || status=$?\necho EXIT "$status"\n'
            for flags in args)
        binary, raw = on_guest(ssh, path, path / source.name, path / "prefix", command)
        header = f"SYSTEM {SYSTEM}\nELF {digest(binary)}\n".encode("ascii")
        if not raw.startswith(header):
            raise ValueError("Unexpected prefix guest or executable.")
        raw = raw[len(header):]
    else:
        exe = compile_local(folder, source)
        binary = exe.read_bytes()
        raw = b"".join(execute([exe, *opts], folder, code) + f"EXIT {code}\n".encode("ascii")
                       for opts, code in zip(args, codes))
    return binary, raw


def swap_test(ssh, folder, run):
    kit = folder / "shift.zip"
    execute(["node", "tools/compare_frames.mjs", "--scenario", "shift",
             "--run", str(run), "--kit", kit], ROOT, 1)
    source = folder / "swap-repro.c"
    with ZipFile(kit) as archive:
        source.write_bytes(archive.read(source.name))
    args = (["--until", "4"], ["--before"], ["--after"], ["--reference"])
    codes = (0, 1, 1, 0)
    binary, raw = short_checks(ssh, folder, source, args, codes)
    checks = []
    for opts, code, failing in zip(args, codes, (0, 36, 34, 0)):
        limit = 4 if opts[0] == "--until" else 5
        policy = "after" if limit == 4 else opts[0][2:]
        out, sep, raw = raw.partition(f"EXIT {code}\n".encode("ascii"))
        lines = out.decode("ascii").splitlines()
        if not sep or len(lines) != 2 * limit + 1 or lines[0] != f"{policy} | replies 1..{limit}":
            raise ValueError("Unexpected adjacent-swap output.")
        for i, line in enumerate(lines[1:]):
            order, step = (36 if i < limit else 34), i % limit + 1
            match = "AAA vs AAA | match" if step < 5 else (
                "AAA vs BBB | DIFF" if order == failing else "BBB vs BBB | match")
            if not line.startswith(f"Order {order} | reply {step} | ") or not line.endswith(" | " + match):
                raise ValueError(f"Unexpected swap output at order {order}, reply {step}.")
        checks.append({"args": " ".join(opts), "exit": code, "stdout": out.decode("ascii")})
    if raw:
        raise ValueError("Unexpected data after the swap control.")
    return {"source_sha256": digest(source.read_bytes()), "executable_sha256": digest(binary), "checks": checks}


def prefix_test(ssh, folder):
    source = folder / "frame-repro.c"
    args = (["--until", "5"], [], ["--reference"])
    binary, raw = short_checks(ssh, folder, source, args, (0, 1, 0))
    checks = []
    for limit, code, policy in ((5, 0, "batch"), (6, 1, "batch"), (6, 0, "control")):
        out, sep, raw = raw.partition(f"EXIT {code}\n".encode("ascii"))
        lines = out.decode("ascii").splitlines()
        if not sep or len(lines) != limit + 1 or lines[0] != (
                f"Order 36 | {policy} vs recorded QNX versioned | {limit} replies"):
            raise ValueError("Unexpected order 36 replay output.")
        for i, line in enumerate(lines[1:], 1):
            frame = "BBB" if i >= 5 else "AAA"
            match = "AAA vs BBB | DIFF" if code and i == 6 else f"{frame} vs {frame} | match"
            if not line.startswith(f"Reply {i} | ") or not line.endswith(" | " + match):
                raise ValueError(f"Unexpected order 36 screen at reply {i}.")
        checks.append({"limit": limit, "renderer": policy, "exit": code, "stdout": out.decode("ascii")})
    if raw:
        raise ValueError("Unexpected data after the control.")
    return {"source_sha256": digest(source.read_bytes()), "executable_sha256": digest(binary), "checks": checks}


def run_renderer(ssh, folder, row, expected):
    source = folder / "renderer.c"
    if row["source_sha256"] != digest(source.read_bytes()) or row["frames_sha256"] != digest(expected):
        raise ValueError("Source or screens do not match the QNX reference.")
    if ssh:
        path = folder.relative_to(ROOT)
        binary, raw = on_guest(ssh, path, path / source.name, path / "renderer", GUEST)
        observed = check_run(raw, binary, source.read_bytes(), expected, row["policy"])
        if observed["stdout"] != row["stdout"] or observed["screens"] != row["screens"]:
            raise ValueError("Unexpected renderer output from the guest.")
    else:
        exe = compile_local(folder, source)
        binary = exe.read_bytes()
        actual = folder / (row["policy"] + ".json")
        log = execute([exe, "--save", actual.name], folder, row["exit"])
        if log != row["stdout"].encode("ascii") or actual.read_bytes() != expected:
            raise ValueError("Local rendering differs from the QNX C reference.")
    return {**{key: row[key] for key in ("policy", "source_sha256", "frames_sha256", "exit", "stdout")},
            "executable_sha256": digest(binary)}


def verify(run, ssh):
    # Compile only our own freshly generated sources. No external ZIP input.
    build = ROOT / "build"
    build.mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="patch-", dir=build) as tmp:
        folder = Path(tmp)
        artifact = folder / "kit.zip"
        execute(["node", "tools/compare_frames.mjs", "--run", str(run), "--kit", artifact], ROOT)
        with ZipFile(artifact) as archive:
            files = {name: archive.read(name) for name in archive.namelist()}
        listing = "".join(f"{digest(data)}  {key}\n" for key, data in files.items() if key != "SHA256SUMS")
        if listing.encode("ascii") != files["SHA256SUMS"]:
            raise ValueError("Unexpected checksums in the patch kit.")
        for name in ("renderer.c", "frame-repro.c", "revision.patch"):
            (folder / name).write_bytes(files[name])
        rows = json.loads(files["qnx.json"])["runs"]
        if [r["policy"] for r in rows] != ["batch", "versioned"]:
            raise ValueError("Expected a pair of QNX C renderers.")
        prefix = prefix_test(ssh, folder)
        before = run_renderer(ssh, folder, rows[0], files["before.json"])
        apply_guard(folder, files["fixed.c"])
        after = run_renderer(ssh, folder, rows[1], files["after.json"])
        swap = swap_test(ssh, folder, run)
        print(f"Run {run} | order 36 exits 0, 1, 0 | swap exits 0, 1, 1, 0 | applied revision.patch | "
              "360/720 -> 720/720 | all 8,640 screens verified", flush=True)
        return {"run": run, "capture_sha256": rows[0]["capture_sha256"], "patch_sha256": digest(files["revision.patch"]),
                "prefix": prefix, "before": before, "after": after, "swap": swap}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--qnx-ssh", metavar="ALIAS", help="Use QNX SDP 8 and a QNX 8.0.0 x86pc guest")
    parser.add_argument("--ssh-config", type=Path)
    parser.add_argument("--out", type=Path, metavar="NEW.json", help="Save the checks and executable hashes")
    args = parser.parse_args()
    if args.ssh_config and not args.qnx_ssh:
        parser.error("--ssh-config needs --qnx-ssh.")
    if args.out and (args.out.exists() or not args.out.parent.is_dir() or args.out.suffix != ".json"):
        parser.error("Choose a new JSON path in an existing directory.")
    try:
        ssh = ssh_command(args.qnx_ssh, args.ssh_config) if args.qnx_ssh else None
        result = {"schema": "ecg-patch-verify/v1", "system": SYSTEM if ssh else "local host",
                  "runs": [verify(n, ssh) for n in (1, 2)]}
        if args.out:
            with args.out.open("x", encoding="utf-8", newline="\n") as fp:
                fp.write(json.dumps(result, indent=2) + "\n")
    except (OSError, BadZipFile, ValueError, KeyError, subprocess.SubprocessError) as error:
        parser.exit(2, f"Patch verification failed. {error}\n")


if __name__ == "__main__":
    main()
