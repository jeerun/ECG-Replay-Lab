"""Store explicitly saved ECG bench evidence in the current user's local data folder."""
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import threading
import uuid

from plans import validate_plan


def _default_directory():
    if os.name == "nt":
        base = Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    elif sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
    else:
        base = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local" / "share")
    return base / "ECG Replay Lab" / "runs"


def _identifier(value):
    if not isinstance(value, str) or not re.fullmatch(
        r"(?:[0-9a-fA-F]{32}|[0-9a-fA-F]{8}(?:-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12})", value
    ):
        raise ValueError("Invalid run ID.")
    return uuid.UUID(value).hex


def _check_snapshot(data):
    if not isinstance(data, dict):
        raise ValueError("A bench evidence record is required.")
    key = _identifier(data.get("run_id"))
    if data.get("running") or data.get("verdict") == "RUNNING":
        raise ValueError("Wait for the active scenario to finish before saving it.")
    if data.get("verdict") not in ("PASS", "FAIL", "MANUAL"):
        raise ValueError("The run has no final or manual verdict.")
    if not isinstance(data.get("ledger"), list) or not data["ledger"]:
        raise ValueError("Acquire at least one packet before saving a run.")
    if data.get("plan") is not None:
        validate_plan(data["plan"])
    return key


def _summary(data):
    plan = data.get("plan")
    steps = plan["steps"] if plan else []
    return {
        "run_id": data["run_id"], "saved_at": data["saved_at"],
        "backend": data.get("backend"), "origin": data.get("origin"),
        "verdict": data["verdict"], "state": data.get("state"),
        "packet_count": len(data["ledger"]), "stage_count": len(steps),
        "elapsed_ms": data.get("elapsed_ms"), "has_plan": bool(steps),
        "modes": [s["mode"] for s in steps],
    }


class RunLibrary:
    """One atomic JSON file per run. Re-saving the same UUID refreshes its evidence."""
    limit = 100

    def __init__(self, path=None):
        self.path = Path(path) if path is not None else _default_directory()
        self._lock = threading.RLock()

    def get(self, run_id):
        key = _identifier(run_id)
        file = self.path / (key + ".json")
        if file.is_symlink():
            raise FileNotFoundError("Saved run is unavailable.")
        try:
            with self._lock, file.open(encoding="utf-8") as stream:
                data = json.load(stream)
            if _check_snapshot(data) != key:
                raise ValueError("Mismatched record ID")
            when = datetime.fromisoformat(data["saved_at"])
            if when.tzinfo is None:
                raise ValueError("Missing time zone")
        except (FileNotFoundError, KeyError, TypeError, ValueError):
            raise FileNotFoundError("Saved run is missing or unreadable.") from None
        return data

    def _summaries(self):
        rows = []
        for file in self.path.glob("*.json"):
            if not re.fullmatch(r"[0-9a-f]{32}", file.stem):
                continue
            try:
                rows.append(_summary(self.get(file.stem)))
            except FileNotFoundError:
                continue
        return sorted(rows, key=lambda row: (row["saved_at"], row["run_id"]), reverse=True)

    def list(self):
        with self._lock:
            return self._summaries()[:self.limit]

    def save(self, snapshot):
        key = _check_snapshot(snapshot)
        record = dict(snapshot)
        record["run_id"] = key
        with self._lock:
            record["saved_at"] = datetime.now(timezone.utc).isoformat(timespec="microseconds")
            payload = json.dumps(record, separators=(",", ":"), ensure_ascii=False, allow_nan=False)
            self.path.mkdir(parents=True, exist_ok=True)
            temp = None
            try:
                with tempfile.NamedTemporaryFile(mode="w", dir=self.path, suffix=".tmp",
                                                 encoding="utf-8", delete=False) as stream:
                    temp = Path(stream.name)
                    stream.write(payload + "\n")
                    stream.flush()
                    os.fsync(stream.fileno())
                os.replace(temp, self.path / (key + ".json"))
            finally:
                if temp is not None:
                    temp.unlink(missing_ok=True)
            return _summary(record)
