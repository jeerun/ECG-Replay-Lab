"""Reproduce the synthetic projection on a host or capture it on a QNX 8 target.

The only inputs are native/projection.c and the pinned intermediate from
prepare_projection.py. A capture writes to build/ by default and never publishes.
"""
import argparse
import gzip
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
if __package__ in ("", None):
    sys.path.insert(0, str(ROOT))

from native.build import host_compiler
from tools.capture_renderers import SYSTEM, compile_qnx, digest
from tools.guest_probe import ssh_command

SOURCE = Path("native/projection.c")
MESH = ROOT / "build/projection-mesh.bin"
MESH_SHA = "1b5351d007c8055ddcbc7e8dd038937925df137fbb6d6cc9f3ba9874ae30ab21"
GROUPS = ("surface", "skeleton", "muscle", "mediastinum", "ribs",
          "diaphragm", "heart", "lung", "airways", "vessels")
STEPS = (1, 1, 1, 1, 9, 9, 9, 13, 13, 13)
SIZE = 512*512
GUEST = """set -eu
export LC_ALL=C
umask 077
d=$(mktemp -d /tmp/ecg-plane.XXXXXXXX)
trap 'rm -f "$d/pack" "$d/test" "$d/mesh" "$d/layers" "$d/out"; rmdir "$d"' EXIT
cat > "$d/pack"
dd if="$d/pack" of="$d/test" bs=ELF_SIZE count=1 2>/dev/null
dd if="$d/pack" of="$d/mesh" bs=ELF_SIZE skip=1 2>/dev/null
rm -f "$d/pack"
elf=$(openssl dgst -sha256 "$d/test" | awk '{print $NF}')
mesh=$(openssl dgst -sha256 "$d/mesh" | awk '{print $NF}')
[ "$elf" = "ELF_DIGEST" ]
[ "$mesh" = "MESH_DIGEST" ]
chmod 700 "$d/test"
echo SYSTEM $(uname -srm)
echo ELF "$elf"
echo MESH "$mesh"
"$d/test" < "$d/mesh" > "$d/out" 2>"$d/layers"
cat "$d/layers"
echo PLANES $(openssl dgst -sha256 "$d/out" | awk '{print $NF}')
cat "$d/out"
"""


def host_run(folder, mesh):
    exe = folder / ("host.exe" if os.name == "nt" else "host")
    flags = ["-static"] if os.name == "nt" else []
    subprocess.run([host_compiler(), "-std=c11", "-O2", "-Wall", "-Wextra", "-Werror",
                    *flags, SOURCE, "-o", exe], cwd=ROOT, check=True, timeout=60)
    raw = subprocess.run([ROOT / exe], input=mesh, capture_output=True,
                         cwd=ROOT, check=True, timeout=90).stdout
    if len(raw) != SIZE*sum(STEPS):
        raise ValueError("Wrong plane count.")
    return raw


def pack(planes):
    """Store a starting plane and per-pixel signed deltas modulo 256 per group."""
    i = 0
    encoded = bytearray(planes)
    for steps in STEPS:
        end = i + steps*SIZE
        encoded[i+SIZE:end] = bytes((b-a) & 255 for a, b in
                                    zip(planes[i:end-SIZE], planes[i+SIZE:end]))
        i = end
    return gzip.compress(encoded, compresslevel=6, mtime=0)


def validate(raw, program, mesh, host):
    lines = raw.split(b"\n", 4+len(GROUPS))
    if (len(lines) != len(GROUPS)+5 or lines[0] != f"SYSTEM {SYSTEM}".encode() or
            lines[1] != f"ELF {digest(program)}".encode() or
            lines[2] != f"MESH {MESH_SHA}".encode() or digest(mesh) != MESH_SHA or
            lines[-2] != f"PLANES {digest(host)}".encode() or lines[-1] != host or
            len(host) != SIZE*sum(STEPS)):
        raise ValueError("The QNX transcript or output differs from the host reference.")
    index, layers = 8, []
    for i, (name, phases) in enumerate(zip(GROUPS, STEPS)):
        v, f, n, mode, scale = struct.unpack_from("<5I", mesh, index)
        index += 20 + 12*(v+f)
        prefix = f"LAYER {i} {v} {f} {phases} ".encode()
        elapsed = lines[3+i][len(prefix):]
        if (not lines[3+i].startswith(prefix) or n != phases or not elapsed.isdigit()
                or not 0 < int(elapsed) < 90_000_000_000):
            raise ValueError(f"Invalid layer record for {name}.")
        layers.append(dict(name=name, vertices=v, triangles=f, phases=n, elapsed_ns=int(elapsed)))
    if index != len(mesh):
        raise ValueError("Trailing mesh data.")
    return layers, lines[-1]


def capture(ssh, folder, mesh, host):
    program = compile_qnx(folder, SOURCE, folder / "project")
    script = (GUEST.replace("ELF_SIZE", str(len(program))).replace("ELF_DIGEST", digest(program))
              .replace("MESH_DIGEST", MESH_SHA))
    def run():
        result = subprocess.run([*ssh, script], input=program+mesh, capture_output=True,
                                cwd=ROOT, check=True, timeout=120)
        return validate(result.stdout, program, mesh, host)

    layers, planes = run()
    repeat, again = run()
    for a, b in zip(layers, repeat):
        a["repeat_ns"] = b["elapsed_ns"]
    data = pack(planes)
    manifest = {
        "schema": "ecg-qnx-projection/v1", "system": SYSTEM, "clock": "CLOCK_MONOTONIC",
        "source_sha256": digest((ROOT / SOURCE).read_bytes().replace(b"\r\n", b"\n")),
        "elf_sha256": digest(program), "mesh_sha256": digest(mesh), "mesh_bytes": len(mesh),
        "width": 512, "height": 512, "model_pitch_mm": .72, "layers": layers,
        "planes_sha256": digest(planes), "repeat_sha256": digest(again), "host_sha256": digest(host),
        "pack_sha256": digest(data), "pack_bytes": len(data),
    }
    (ROOT / "build/projection.bin").write_bytes(data)
    (ROOT / "build/qnx-projection.json").write_bytes((json.dumps(manifest, indent=2)+"\n").encode())
    print(SYSTEM, len(planes), "bytes identical to host.", flush=True)
    for layer in layers:
        print(layer["name"], layer["phases"], "planes", layer["elapsed_ns"], layer["repeat_ns"], "ns")


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--qnx-ssh", metavar="ALIAS", help="known QNX 8.0 x86_64 target")
    p.add_argument("--ssh-config", type=Path)
    args = p.parse_args()
    mesh = MESH.read_bytes() if MESH.is_file() else b""
    if digest(mesh) != MESH_SHA:
        raise SystemExit("Run python tools/prepare_projection.py with the pinned geometry first.")
    with tempfile.TemporaryDirectory(dir=ROOT / "build", prefix="projection-") as tmp:
        folder = Path(tmp).relative_to(ROOT)
        host = host_run(folder, mesh)
        print("Host SHA-256", digest(host), flush=True)
        if args.qnx_ssh:
            capture(ssh_command(args.qnx_ssh, args.ssh_config), folder, mesh, host)
        elif digest(host) != json.loads((ROOT / "evidence/qnx-projection.json").read_bytes())["planes_sha256"]:
            raise SystemExit("Host result differs from the QNX recording.")
        else:
            print("Matches the recorded QNX plane digest.")


if __name__ == "__main__":
    main()
