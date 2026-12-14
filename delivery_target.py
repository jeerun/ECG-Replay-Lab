"""Serve one native packet test on the local workbench. The client sends no code."""
from hashlib import sha256
import os
from pathlib import Path
import re
from secrets import token_hex
import subprocess
from threading import Lock

from tools.guest_probe import COMMAND
from tools.build_qnx_kit import require_qnx_program

ROOT = Path(__file__).resolve().parent
MAX_BYTES = 3 * 1024 * 1024
HEADER = b"sequence,sent_us,received_us"
NUMBER = re.compile(rb"(?:0|[1-9][0-9]{0,15})")
U32 = 4294967295
STAMP = (1 << 53) - 1


def number(raw, maximum):
    if not NUMBER.fullmatch(raw) or int(raw) > maximum:
        raise ValueError("Expected an unsigned integer within range.")
    return int(raw)


def check_input(data, gate):
    """Validate on the host before transferring anything to the configured guest."""
    if gate not in ("transport", "display") or len(data) > MAX_BYTES:
        raise ValueError("Invalid check or oversized input.")
    if not data:
        if gate != "transport":
            raise ValueError("The timer example checks transport only.")
        return 8
    lines = data.replace(b"\r\n", b"\n").removesuffix(b"\n").split(b"\n", 20001)
    observed = lines[0] == HEADER + b",displayed_sequence"
    if (not observed and (gate == "display" or lines[0] != HEADER)) or not 2 <= len(lines) <= 20001:
        raise ValueError("Check the CSV header, number of arrivals and display selection.")
    last = 0
    for line in lines[1:]:
        items = line.split(b",", 4)
        if len(items) != 3 + observed:
            raise ValueError("Unexpected packet metadata.")
        number(items[0], U32)
        sent, received = number(items[1], STAMP), number(items[2], STAMP)
        if received < max(last, sent):
            raise ValueError("Use one monotonic clock in receive order.")
        if observed and items[3] != b"-":
            number(items[3], U32)
        last = received
    return len(lines)-1


def native_result(program, ssh, data, budget, gate):
    if type(budget) is not int or not 1 <= budget <= 60000000:
        raise ValueError("Invalid time limit.")
    count = check_input(data, gate)
    args = ["--budget-us", str(budget), "--check", gate]
    if not data:
        args.append("--demo")
    payload = data
    if ssh:
        binary = program.read_bytes()
        require_qnx_program("ecg-delivery-qnx", binary)
        fingerprint = sha256(binary).hexdigest()
        # The program is fixed by the local operator. The separately validated
        # metadata follows it on stdin and never enters the shell command.
        cmd = COMMAND.replace("EXPECTED_DIGEST", fingerprint).rstrip()
        if data:
            cmd = cmd.replace('cat > "$dir/test"', f'dd bs=1 count={len(binary)} > "$dir/test" 2>/dev/null')
        command = [*ssh, cmd + " " + " ".join(args) + "\n"]
        payload = binary + data
        header = f"SYSTEM QNX 8.0.0 x86pc\nELF {fingerprint}\nDELIVERY 1 QNX 8.0.0 ".encode("ascii")
    else:
        command = [str(program), *args]
        header = b"DELIVERY 1 HOST - - - - - "
    result = subprocess.run(command, input=payload, capture_output=True, timeout=60 if ssh else 10,
                            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    content = result.stdout.replace(b"\r\n", b"\n")
    if (result.returncode not in (0, 1) or not content.startswith(header) or len(content) > MAX_BYTES
            or content.count(b"\nE ") != count or not content.endswith(f" {result.returncode}\n".encode("ascii"))):
        raise ValueError("The native worker did not complete this test.")
    return result.returncode, content


class DeliveryTarget:
    def __init__(self, ssh=(), directory=None):
        self.ssh = tuple(ssh or ())
        self.kind = "qnx" if ssh else "host"
        name = "ecg-delivery-qnx" if ssh else "ecg-delivery-host" + (".exe" if os.name == "nt" else "")
        self.program = (directory or ROOT / "build") / name
        self.token = token_hex(24)
        self.busy = Lock()

    def page(self, html):
        if not self.program.is_file():
            return html
        meta = f'<meta name="delivery-runner" content="{self.kind}" data-token="{self.token}">'
        return html.replace(b"</head>", meta.encode("ascii")+b"</head>", 1)

    def execute(self, body):
        if len(body) > MAX_BYTES:
            raise ValueError("Oversized packet test.")
        line, sep, data = body.partition(b"\n")
        match = re.fullmatch(rb"(RUN|DEMO) ([0-9]{1,8}) (transport|display)", line)
        if not sep or not match or bool(data) != (match[1] == b"RUN"):
            raise ValueError("Expected a complete packet test.")
        if not self.busy.acquire(blocking=False):
            raise RuntimeError("One packet test is already running.")
        try:
            _, receipt = native_result(self.program, self.ssh, data, number(match[2], 60000000), match[3].decode())
            return receipt
        except (subprocess.SubprocessError, OSError) as exc:
            raise RuntimeError("The native packet test is unavailable. Check the build and target.") from exc
        finally:
            self.busy.release()
