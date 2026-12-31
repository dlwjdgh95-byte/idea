"""Stand-ins shared by several test files."""

import asyncio
import sys
import textwrap

from idea_council.llm import Completion


def fake_binary(tmp_path, name: str, body: str) -> str:
    """A stand-in for a command-line tool (claude, agy): a python script behind an executable wrapper."""
    script = tmp_path / f"fake_{name}.py"
    script.write_text(textwrap.dedent(body), encoding="utf-8")
    wrapper = tmp_path / name
    wrapper.write_text(f"#!/bin/sh\nexec {sys.executable} {script} \"$@\"\n", encoding="utf-8")
    wrapper.chmod(0o755)
    return str(wrapper)


class Recorder:
    """A model client that answers with its own name and remembers which models it was asked for."""

    def __init__(self, name):
        self.name, self.models = name, []

    async def complete(self, model, messages, *, web_search=False):
        self.models.append(model)
        return Completion(model=model, text=self.name)


def no_sleep(monkeypatch) -> list[float]:
    """Make waiting instant; returns the list the waits are written to."""
    waits: list[float] = []

    async def sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(asyncio, "sleep", sleep)
    return waits
