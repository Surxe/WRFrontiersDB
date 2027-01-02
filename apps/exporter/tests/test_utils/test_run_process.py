"""run_process with real processes: what it logs, raises and returns."""

import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from wrfdb_exporter import utils
from wrfdb_exporter.utils import ProcessExitError, run_process


def python(code: str) -> list[str]:
    return [sys.executable, "-c", code]


class TestRunProcess(unittest.TestCase):
    def setUp(self):
        patcher = patch.object(utils, "logger")
        self.logger = patcher.start()
        self.addCleanup(patcher.stop)

    def logged(self) -> list[str]:
        return [call.args[0] for call in self.logger.debug.call_args_list]

    def test_logs_each_line_stripped_with_the_name(self):
        run_process(["sh", "-c", "echo one; echo '  two  '; echo three"], name="demo")
        self.assertEqual(self.logged(), [f"[process: demo] {line}" for line in ("one", "two", "three")])

    def test_logs_stderr_too(self):
        run_process(["sh", "-c", "echo oops >&2"], name="demo")
        self.assertEqual(self.logged(), ["[process: demo] oops"])

    def test_name_is_optional(self):
        run_process(["echo", "hello"])
        self.assertEqual(self.logged(), ["[process: ] hello"])

    def test_no_output(self):
        self.assertIsNone(run_process(["true"]))
        self.assertEqual(self.logged(), [])

    def test_output_that_arrives_while_it_runs(self):
        run_process(python("import time\nfor i in range(3): print(i, flush=True); time.sleep(0.15)"), name="slow")
        self.assertEqual(self.logged(), [f"[process: slow] {i}" for i in range(3)])

    def test_a_lot_of_output_is_not_lost(self):
        run_process(python("for i in range(20000): print(i)"), name="big")
        self.assertEqual(self.logged(), [f"[process: big] {i}" for i in range(20000)])

    def test_a_string_is_one_program(self):
        """No shell: the string is the program's path, and a script needs its own #! line."""
        with tempfile.TemporaryDirectory() as tmp:
            script = Path(tmp) / "hello.sh"
            script.write_text("#!/bin/sh\necho from the script\n")
            script.chmod(0o755)
            run_process(str(script), name="script")
        self.assertEqual(self.logged(), ["[process: script] from the script"])

    def test_env_replaces_the_environment(self):
        run_process(["/bin/sh", "-c", 'echo "$GREETING"'], name="env", env={"GREETING": "hi"})
        self.assertEqual(self.logged(), ["[process: env] hi"])

    def test_non_zero_exit_raises_with_the_code(self):
        for code in (1, 3, 137):
            with self.subTest(code=code), self.assertRaises(ProcessExitError) as caught:
                run_process(["sh", "-c", f"exit {code}"], name="bad")
            self.assertEqual(caught.exception.exit_code, code)
            self.assertEqual(str(caught.exception), f"Process bad exited with code {code}")

    def test_killed_by_a_signal_is_a_negative_code(self):
        with self.assertRaises(ProcessExitError) as caught:
            run_process(["sh", "-c", "kill -9 $$"])
        self.assertEqual(caught.exception.exit_code, -9)

    def test_a_program_that_does_not_exist(self):
        with self.assertRaises(Exception) as caught:
            run_process(["/no/such/program"], name="missing")
        self.assertEqual(caught.exception.args[0], "Failed to run missing process")
        self.assertIsInstance(caught.exception.args[1], FileNotFoundError)

    def test_empty_command(self):
        for command in ([], ""):
            with self.subTest(command=command), self.assertRaises(Exception):  # noqa: B017 (the code raises plain Exception)
                run_process(command)

    def test_timeout_stops_the_process(self):
        with tempfile.TemporaryDirectory() as tmp:
            late = Path(tmp) / "late"
            started = time.monotonic()
            with self.assertRaises(Exception) as caught:
                run_process(python(f"import time; time.sleep(2); open({str(late)!r}, 'w')"), name="stuck", timeout=0.3)
            self.assertLess(time.monotonic() - started, 1.5)
            self.assertIn("timed out after 0.3 seconds", str(caught.exception.args[1]))
            time.sleep(2)
            self.assertFalse(late.exists(), "the process went on after the timeout")

    def test_timeout_during_a_prompt_without_a_line_end(self):
        code = "import time; print('Code: ', end='', flush=True); time.sleep(30)"
        started = time.monotonic()
        with self.assertRaises(Exception) as caught:
            run_process(python(code), name="prompt", timeout=0.5)
        self.assertLess(time.monotonic() - started, 5)
        self.assertIn("timed out after 0.5 seconds", str(caught.exception.args[1]))

    def test_stdin_line_is_written_then_closed_and_not_logged(self):
        code = "import sys; print(len(sys.stdin.readline())); print(repr(sys.stdin.readline()))"
        run_process(python(code), name="in", stdin_line="s3cret")
        self.assertEqual(self.logged(), ["[process: in] 7", "[process: in] ''"])

    def test_empty_stdin_line_only_closes_the_input(self):
        run_process(python("import sys; print(repr(sys.stdin.read()))"), name="in", stdin_line="")
        self.assertEqual(self.logged(), ["[process: in] ''"])

    def test_stdin_line_that_is_not_read(self):
        with self.assertRaises(ProcessExitError) as caught:
            run_process(["sh", "-c", "exec <&-; exit 3"], name="deaf", stdin_line="s3cret")
        self.assertEqual(caught.exception.exit_code, 3)

    def test_stop_on_stops_the_process(self):
        code = "import time\nfor word in ('one', 'two', 'three'): print(word, flush=True)\ntime.sleep(30)"
        started = time.monotonic()
        with self.assertRaises(ProcessExitError):
            run_process(python(code), name="stop", stop_on=lambda line: "two" in line)
        self.assertLess(time.monotonic() - started, 5)
        self.assertEqual(self.logged(), ["[process: stop] one", "[process: stop] two"])

    def test_background_returns_the_running_process(self):
        process = run_process(["sleep", "30"], name="bg", background=True)
        try:
            self.assertIsNone(process.poll())
            self.assertEqual(
                self.logger.info.call_args.args[0], f"Started background process bg with PID {process.pid}"
            )
        finally:
            process.kill()
            process.wait()
            process.stdout.close()


if __name__ == "__main__":
    unittest.main()
