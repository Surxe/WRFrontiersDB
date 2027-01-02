from dotenv import load_dotenv

import platform
import queue
import subprocess
import threading
import time
from loguru import logger
from typing import Callable, Union, List, Optional

load_dotenv()

###############################
#           PLATFORM          #
###############################


def get_platform_key() -> str:
    """The release-asset name of this machine, e.g. "linux-x64" or "linux-arm64" (DepotDownloader's
    and WRFrontiersDB-CUE4Parse's releases are named this way). The Exporter runs on Linux only."""
    machine = platform.machine().lower()
    if machine in ("arm64", "aarch64"):
        return "linux-arm64"
    if machine.startswith("arm"):
        return "linux-arm"
    return "linux-x64"


###############################
#           Process           #
###############################


class ProcessExitError(Exception):
    """A process run by run_process exited non-zero. Carries the exit code (negative: killed by that signal)."""

    def __init__(self, name: str, exit_code: int):
        super().__init__(f"Process {name} exited with code {exit_code}")
        self.exit_code = exit_code


def _stop(process: subprocess.Popen) -> None:
    """Terminates the process, and kills it if it is still there after 5 seconds."""
    process.terminate()
    try:
        process.wait(timeout=5)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait()


def run_process(
    options: Union[List[str], str],
    name: str = "",
    timeout: float = 60 * 60,
    background: bool = False,
    env: Optional[dict] = None,
    stdin_line: Optional[str] = None,
    stop_on: Optional[Callable[[str], bool]] = None,
) -> Optional[subprocess.Popen]:  # times out after 1hr
    """Runs a subprocess with the given options and logs its output line by line

    Args:
        options (list[str] | str): The command and arguments to execute
        name (str, optional): An optional name to identify the process in logs. Defaults to ''
        timeout (float, optional): Maximum time to wait for process completion in seconds. Defaults to 3600 (1 hour)
        background (bool, optional): If True, starts the process in background and returns the process object. Defaults to False.
        env (dict, optional): Environment variables for the subprocess. If None, inherits the current environment.
        stdin_line (str, optional): Written to the process's standard input, which is then closed. Never logged, so it
            may be a secret. An empty string only closes the input. If None, inherits this process's input.
        stop_on (callable, optional): Called with each line of output. When it returns True the process is stopped,
            and ProcessExitError raised. Like stdin_line, not for background processes.

    Returns:
        subprocess.Popen: If background=True, returns the process object for later management
        None: If background=False (default), waits for completion and returns None
    """
    process = None
    try:
        process = subprocess.Popen(
            options,
            stdin=None if stdin_line is None else subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            env=env,
        )

        # If background mode, return the process object immediately
        if background:
            logger.info(f"Started background process {name} with PID {process.pid}")
            return process

        deadline = time.monotonic() + timeout

        if process.stdin is not None:
            try:
                with process.stdin as stdin:
                    if stdin_line:
                        stdin.write(stdin_line + "\n")
            except BrokenPipeError:
                pass  # it ended without reading its input; its exit code tells the rest

        # A thread reads the output: a prompt without a line end would block a read here,
        # and the timeout with it
        stdout = process.stdout
        assert stdout is not None  # it is a PIPE
        lines: queue.Queue[Optional[str]] = queue.Queue()

        def read_output() -> None:
            try:
                with stdout:
                    for line in stdout:
                        lines.put(line)
            finally:
                lines.put(None)

        threading.Thread(target=read_output, name=f"output of {name}", daemon=True).start()

        while True:
            try:
                line = lines.get(timeout=max(0, deadline - time.monotonic()))
            except queue.Empty:
                raise Exception(f"Process {name} timed out after {timeout} seconds") from None
            if line is None:
                break
            logger.debug(f"[process: {name}] {line.strip()}")
            if stop_on is not None and stop_on(line):
                _stop(process)
                raise ProcessExitError(name, process.returncode)

        try:
            exit_code = process.wait(timeout=max(0, deadline - time.monotonic()))
        except subprocess.TimeoutExpired:
            raise Exception(f"Process {name} timed out after {timeout} seconds") from None

    except ProcessExitError:
        raise
    except BaseException as e:
        # Clean up process if it's still running
        if process and process.poll() is None:
            _stop(process)
        if not isinstance(e, Exception):
            raise
        raise Exception(f"Failed to run {name} process", e) from e

    if exit_code != 0:
        raise ProcessExitError(name, exit_code)
