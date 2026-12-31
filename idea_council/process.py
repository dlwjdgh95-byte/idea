"""Run one command-line model call: feed the prompt, bound the time, leave nothing running behind."""

from __future__ import annotations

import asyncio
import os
import signal


async def run_cli(
    cmd: list[str],
    *,
    timeout_s: float,
    cwd: str,
    stdin: str | None = None,
    env: dict[str, str] | None = None,
) -> tuple[int | None, str, str]:
    """Run ``cmd`` and return (exit code, stdout, stderr).

    Raises OSError when it cannot start and asyncio.TimeoutError when it runs too long. The command
    gets its own process group, and when the call ends early (time out, or the run is cancelled) the
    whole group is killed: the CLIs start child processes that would otherwise go on alone.
    """
    start = asyncio.ensure_future(
        asyncio.create_subprocess_exec(
            *cmd,
            stdin=asyncio.subprocess.DEVNULL if stdin is None else asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
            cwd=cwd,
            env=env,
            start_new_session=True,
        )
    )
    try:
        proc = await asyncio.shield(start)
    except asyncio.CancelledError:  # asyncio itself would only kill the command, not what it started
        try:
            await _kill_group(await start)
        except OSError:  # it never started: the stop still counts, not the failed start
            pass
        raise
    try:
        data = None if stdin is None else stdin.encode("utf-8")
        out, err = await asyncio.wait_for(proc.communicate(data), timeout_s)
    except BaseException:  # a cancelled run (Ctrl-C) must not leave the command going either
        await _kill_group(proc)
        raise
    return proc.returncode, out.decode("utf-8", "replace"), err.decode("utf-8", "replace")


async def _kill_group(proc: asyncio.subprocess.Process) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except OSError:
        pass
    await proc.wait()
