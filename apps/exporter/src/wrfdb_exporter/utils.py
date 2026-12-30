from dotenv import load_dotenv

import platform
import subprocess
from loguru import logger
from typing import Union, List, Optional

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


def run_process(
    options: Union[List[str], str],
    name: str = "",
    timeout: int = 60 * 60,
    background: bool = False,
    env: Optional[dict] = None,
) -> Optional[subprocess.Popen]:  # times out after 1hr
    """Runs a subprocess with the given options and logs its output line by line

    Args:
        options (list[str] | str): The command and arguments to execute
        name (str, optional): An optional name to identify the process in logs. Defaults to ''
        timeout (int, optional): Maximum time to wait for process completion in seconds. Defaults to 3600 (1 hour)
        background (bool, optional): If True, starts the process in background and returns the process object. Defaults to False.
        env (dict, optional): Environment variables for the subprocess. If None, inherits the current environment.

    Returns:
        subprocess.Popen: If background=True, returns the process object for later management
        None: If background=False (default), waits for completion and returns None
    """
    import select
    import time

    process = None
    try:
        process = subprocess.Popen(  # noqa: F821
            options, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env
        )

        # If background mode, return the process object immediately
        if background:
            logger.info(f"Started background process {name} with PID {process.pid}")
            return process

        start_time = time.time()

        # Read output line by line with timeout protection
        stdout = process.stdout
        assert stdout is not None  # it is a PIPE
        with stdout:
            while True:
                # Check if process has finished
                if process.poll() is not None:
                    # Process finished, read any remaining output
                    remaining_output = stdout.read()
                    if remaining_output:
                        for line in remaining_output.splitlines():
                            logger.debug(f"[process: {name}] {line.strip()}")
                    break

                # Check timeout
                if time.time() - start_time > timeout:
                    process.terminate()
                    try:
                        process.wait(timeout=5)  # Give it 5 seconds to terminate gracefully
                    except subprocess.TimeoutExpired:
                        process.kill()  # Force kill if it doesn't terminate
                    raise Exception(f"Process {name} timed out after {timeout} seconds")

                # Wait for output, but not for long, so the timeout is checked
                ready, _, _ = select.select([stdout], [], [], 0.1)
                if ready:
                    line = stdout.readline()
                    if line:
                        logger.debug(f"[process: {name}] {line.strip()}")
                    elif process.poll() is not None:
                        # Process finished and no more output
                        break

    except Exception as e:
        # Clean up process if it's still running
        if process and process.poll() is None:
            try:
                process.terminate()
                process.wait(timeout=5)
            except Exception:
                try:
                    process.kill()
                except Exception:
                    pass
        raise Exception(f"Failed to run {name} process", e) from e

    # Wait for process to complete and get exit code
    exit_code = process.wait()
    if exit_code != 0:
        raise ProcessExitError(name, exit_code)
