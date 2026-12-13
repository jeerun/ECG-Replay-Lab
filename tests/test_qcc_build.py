"""Check the Windows qcc invocation without requiring an SDP on the CI runner."""
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from native import build


class CompilerTempDirs(unittest.TestCase):
    def exercise(self, windows, fail=False, mode="recovery-qnx"):
        with tempfile.TemporaryDirectory(prefix="QNX test project ") as folder:
            root = Path(folder).resolve()
            output = root / "build outputs"
            user_temp = str(root / "system temp")
            env = {"QNX_HOST": str(root / "toolchain"), "Temp": user_temp, "TMP": user_temp,
                   "TMPDIR": user_temp, "PATH": "example", "QNX_TARGET": "target"}
            stages = []

            def compile_probe(cmd, *, cwd, env, check):
                self.assertEqual(cwd, root)
                self.assertTrue(check)
                self.assertEqual(env["QNX_TARGET"], "target")
                destination = Path(cmd[cmd.index("-o")+1])
                self.assertFalse(destination.is_absolute())
                scratch = cwd / destination.parent
                self.assertTrue(scratch.is_dir())
                self.assertNotIn(scratch, stages)
                stages.append(scratch)
                if windows:
                    self.assertEqual({k for k in env if k.upper() in ("TEMP", "TMP", "TMPDIR")},
                                     {"TEMP", "TMP", "TMPDIR"})
                    for key in ("TEMP", "TMP", "TMPDIR"):
                        self.assertEqual(env[key], destination.parent.as_posix())
                        self.assertNotIn(" ", env[key])
                else:
                    self.assertEqual(env["TMPDIR"], user_temp)
                (scratch / "qcc-intermediate.s").write_bytes(b"temporary")
                if fail:
                    raise subprocess.CalledProcessError(1, cmd)
                (cwd / destination).write_bytes(b"test executable")

            argv = ["build.py", mode, "--output-dir", str(output)]
            with patch.object(build, "WINDOWS", windows), patch.object(build, "PROJECT", root), \
                    patch.object(build, "qnx_environment", side_effect=env.copy), \
                    patch.object(build.subprocess, "run", side_effect=compile_probe), \
                    patch.object(sys, "argv", argv), redirect_stdout(StringIO()):
                if fail:
                    with self.assertRaises(subprocess.CalledProcessError):
                        build.main()
                    self.assertFalse((output / ("ecg-" + mode)).exists())
                else:
                    build.main()
                    self.assertEqual((output / ("ecg-" + mode)).read_bytes(), b"test executable")
            self.assertEqual(len(stages), 1)
            self.assertFalse(stages[0].exists())
            self.assertFalse(Path(user_temp).exists())

    def test_windows_temp_paths_with_spaces(self):
        self.exercise(True)

    def test_failed_qcc_cleans_intermediate_files(self):
        self.exercise(True, fail=True)

    def test_priority_worker_with_spaces_in_build_path(self):
        self.exercise(True, mode="priority-qnx")

    def test_cache_worker_with_spaces_in_build_path(self):
        self.exercise(True, mode="cache-qnx")

    def test_order_worker_with_spaces_in_build_path(self):
        self.exercise(True, mode="order-qnx")

    def test_keylab_worker_with_spaces_in_build_path(self):
        self.exercise(True, mode="keylab-qnx")

    def test_posix_preserves_the_configured_temp_directory(self):
        self.exercise(False)
