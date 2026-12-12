"""Local review notes and calibrated line endpoints for fingerprinted atlas sections."""
from contextlib import closing
from datetime import datetime, timezone
from functools import lru_cache
import json
from pathlib import Path
import sqlite3
import uuid

ROOT = Path(__file__).resolve().parent


@lru_cache(maxsize=1)
def capture_keys():
    archive = json.loads((ROOT / "evidence/qnx-slice-stack.json").read_bytes())
    return (frozenset(case["input_sha256"] for case in archive["cases"]),
            frozenset(part["name"] for part in archive["parts"]))


def encode_caliper(line):
    if line is None:
        return None
    if (not isinstance(line, dict) or set(line) != {"surface", "points"}
            or not isinstance(line["surface"], str) or line["surface"] not in capture_keys()[1]):
        raise ValueError("Select a surface from the current atlas for the caliper.")
    points = line["points"]
    if (not isinstance(points, list) or len(points) != 2
            or not all(isinstance(p, list) and len(p) == 2 for p in points)
            or not all(type(n) in (float, int) and -16 <= n <= 16 for p in points for n in p)):
        raise ValueError("The caliper needs two finite points in atlas plane coordinates.")
    if points[0] == points[1]:
        raise ValueError("Set the caliper endpoints at two distinct positions.")
    normalized = [[float(n) if n else 0.0 for n in p] for p in points]
    return json.dumps({"surface": line["surface"], "points": normalized}, separators=(",", ":"), allow_nan=False)


class NoteConflict(ValueError):
    pass


class SliceNotes:
    def __init__(self, directory):
        self.database = Path(directory) / "slice-review.sqlite3"

    def list(self):
        if not self.database.exists():
            return {"notes": []}
        try:
            with closing(sqlite3.connect(self.database)) as db:
                db.execute("BEGIN")
                return self._read(db)
        except sqlite3.Error as exc:
            raise RuntimeError("Could not open the local slice review.") from exc

    @staticmethod
    def _read(db):
        # A worksheet created before calipers can be viewed without any write or migration.
        tables = {name for (name,) in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if "notes" not in tables:
            return {"notes": []}
        query = "SELECT n.input_sha256,n.note,n.revision,n.updated_at,"
        if "calipers" in tables:
            query += "c.line FROM notes n LEFT JOIN calipers c USING(input_sha256)"
        else:
            query += "NULL FROM notes n"
        notes = []
        for key, note, revision, updated_at, line in db.execute(query + " ORDER BY n.updated_at"):
            if key in capture_keys()[0]:
                notes.append({"input_sha256": key, "note": note, "revision": revision,
                              "updated_at": updated_at, "caliper": json.loads(line) if line else None})
        return {"notes": notes}

    def change(self, data):
        key, action = data.get("input_sha256"), data.get("action")
        note, revision = data.get("note", ""), data.get("revision")
        if not isinstance(key, str) or key not in capture_keys()[0]:
            raise ValueError("Choose a slice from the current target capture.")
        if action not in ("save", "remove") or (revision is not None and not isinstance(revision, str)):
            raise ValueError("Invalid review update.")
        if not isinstance(note, str) or len(note) > 800 or any(ord(c) < 32 and c not in "\n\r\t" for c in note):
            raise ValueError("Enter a review note of up to 800 characters.")
        note = note.strip()
        line = encode_caliper(data.get("caliper"))
        self.database.parent.mkdir(parents=True, exist_ok=True)
        try:
            with closing(sqlite3.connect(self.database)) as db, db:
                db.execute("BEGIN IMMEDIATE")
                db.execute("CREATE TABLE IF NOT EXISTS notes (input_sha256 TEXT PRIMARY KEY, "
                           "note TEXT NOT NULL, revision TEXT NOT NULL, updated_at TEXT NOT NULL)")
                db.execute("CREATE TABLE IF NOT EXISTS calipers (input_sha256 TEXT PRIMARY KEY, line TEXT NOT NULL)")
                db.execute("CREATE TRIGGER IF NOT EXISTS remove_slice_caliper AFTER DELETE ON notes "
                           "BEGIN DELETE FROM calipers WHERE input_sha256 = OLD.input_sha256; END")
                row = db.execute("SELECT n.revision,n.note,c.line FROM notes n LEFT JOIN calipers c "
                                 "USING(input_sha256) WHERE n.input_sha256 = ?", (key,)).fetchone()
                if row and "caliper" not in data:
                    line = row[2]
                if action == "remove" and row is None:
                    return self._read(db)
                if action == "save" and row is not None and (note, line) == row[1:]:
                    return self._read(db)
                if revision != (row[0] if row else None):
                    raise NoteConflict("This slice was edited in another window. Your draft is still here. Review the saved entry before updating it.")
                if action == "remove":
                    db.execute("DELETE FROM notes WHERE input_sha256 = ?", (key,))
                else:
                    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds")
                    db.execute("INSERT INTO notes(input_sha256,note,revision,updated_at) VALUES (?, ?, ?, ?) "
                               "ON CONFLICT(input_sha256) DO UPDATE SET note=excluded.note, revision=excluded.revision, "
                               "updated_at=excluded.updated_at", (key, note, uuid.uuid4().hex, now))
                    if line is None:
                        db.execute("DELETE FROM calipers WHERE input_sha256 = ?", (key,))
                    else:
                        db.execute("INSERT OR REPLACE INTO calipers(input_sha256,line) VALUES (?,?)", (key, line))
                return self._read(db)
        except sqlite3.Error as exc:
            raise RuntimeError("Could not update the local slice review.") from exc
