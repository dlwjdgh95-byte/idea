import asyncio
import json
import os
import random
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest
from helpers import fake_binary, no_sleep

from idea_council import cli
from idea_council.claude_code import ClaudeCodeClient, parse_cli_output, render_messages
from idea_council.cli import previous_roles
from idea_council.config import CLAUDE_MEMBERS, OPENROUTER_MEMBERS, CouncilConfig
from idea_council.council import Council, roles_from_run
from idea_council.llm import Completion
from idea_council.verify import Verifier


ROOT = Path(__file__).resolve().parent.parent


def test_render_messages_splits_system_and_passes_single_user_turn():
    system, prompt = render_messages([{"role": "system", "content": "S"}, {"role": "user", "content": "U"}])
    assert (system, prompt) == ("S", "U")
    _, transcript = render_messages(
        [{"role": "user", "content": "a"}, {"role": "assistant", "content": "b"}, {"role": "user", "content": "c"}]
    )
    assert "### 사용자\na" in transcript and "### 어시스턴트\nb" in transcript


def test_parse_cli_output_errors_never_raise():
    assert parse_cli_output("m", "not json").error
    assert parse_cli_output("m", "[1]").error
    assert parse_cli_output("m", json.dumps({"is_error": True, "result": "boom"})).error
    assert parse_cli_output("m", json.dumps({"subtype": "error_max_turns"})).error
    assert parse_cli_output("m", json.dumps({"subtype": "success", "result": None})).error
    ok = parse_cli_output("m", json.dumps({"subtype": "success", "is_error": False, "result": "안녕"}))
    assert ok.ok and ok.text == "안녕"


def test_command_has_no_tools_unless_web_search(tmp_path):
    client = ClaudeCodeClient(binary="/bin/true", workdir=str(tmp_path))
    plain = client.command("haiku", "S", web_search=False)
    assert plain[plain.index("--tools") + 1] == ""
    assert "--allowedTools" not in plain
    assert plain[plain.index("--system-prompt") + 1] == "S"
    assert {"--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence"} <= set(plain)
    web = client.command("sonnet", "S", web_search=True)
    assert web[web.index("--tools") + 1] == "WebSearch,WebFetch"
    assert web[web.index("--allowedTools") + 1] == "WebSearch,WebFetch"


def test_complete_runs_the_binary_with_prompt_on_stdin(tmp_path):
    binary = fake_binary(tmp_path, "claude", """
        import json, sys
        args = sys.argv[1:]
        prompt = sys.stdin.read()
        print(json.dumps({"subtype": "success", "is_error": False,
                          "result": args[args.index("--model") + 1] + "|" + prompt}))
    """)
    client = ClaudeCodeClient(binary=binary, workdir=str(tmp_path))
    c = asyncio.run(client.complete("haiku", [{"role": "system", "content": "S"}, {"role": "user", "content": "질문"}]))
    assert c.ok and c.text == "haiku|질문"


def test_complete_reports_cli_failure_and_timeout(tmp_path):
    failing = fake_binary(tmp_path, "claude", """
        import json, sys
        print(json.dumps({"is_error": True, "result": "rate limited"}))
        sys.exit(1)
    """)
    c = asyncio.run(ClaudeCodeClient(binary=failing, workdir=str(tmp_path), max_retries=1).complete("m", []))
    assert not c.ok and "rate limited" in c.error

    slow = fake_binary(tmp_path, "claude", """
        import time
        time.sleep(5)
    """)
    c = asyncio.run(ClaudeCodeClient(binary=slow, workdir=str(tmp_path), max_retries=1, timeout_s=0.5).complete("m", []))
    assert not c.ok and "timed out" in c.error


def _running(pid: int) -> bool:
    try:
        return Path(f"/proc/{pid}/stat").read_text(encoding="utf-8").rsplit(")", 1)[1].split()[0] != "Z"
    except OSError:
        return False


needs_proc = pytest.mark.skipif(not Path("/proc/self/stat").exists(), reason="reads /proc")


def _slow_cli(tmp_path) -> tuple[str, Path]:
    """A claude that starts a child process, notes its id in the returned folder and then hangs.
    One file per call: the council starts several at once."""
    children = tmp_path / "children"
    children.mkdir()
    return fake_binary(tmp_path, "claude", f"""
        import os, subprocess, time
        child = subprocess.Popen(["sleep", "30"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        open(os.path.join({str(children)!r}, str(child.pid)), "w").close()
        time.sleep(30)
    """), children


def _all_gone(children: Path) -> bool:
    pids = [int(p.name) for p in children.iterdir()]
    return bool(pids) and _wait_until(lambda: not any(_running(pid) for pid in pids))


def _wait_until(true) -> bool:
    deadline = time.monotonic() + 10
    while not true() and time.monotonic() < deadline:
        time.sleep(0.02)
    return true()


@needs_proc
def test_a_timed_out_call_takes_its_child_processes_down_too(tmp_path):
    binary, children = _slow_cli(tmp_path)
    client = ClaudeCodeClient(binary=binary, workdir=str(tmp_path), max_retries=1, timeout_s=1.5)
    c = asyncio.run(client.complete("m", []))
    assert "timed out" in c.error
    assert _all_gone(children)


@needs_proc
def test_a_cancelled_call_takes_its_child_processes_down_too(tmp_path):
    binary, children = _slow_cli(tmp_path)

    async def go():
        call = asyncio.ensure_future(ClaudeCodeClient(binary=binary, workdir=str(tmp_path)).complete("m", []))
        while not any(children.iterdir()):
            await asyncio.sleep(0.02)
        call.cancel()
        with pytest.raises(asyncio.CancelledError):
            await call

    asyncio.run(asyncio.wait_for(go(), 15))
    assert _all_gone(children)


@needs_proc
def test_a_call_cancelled_while_it_starts_leaves_nothing_behind(tmp_path, monkeypatch):
    binary, children = _slow_cli(tmp_path)
    real = asyncio.create_subprocess_exec

    async def slow_start(*args, **kw):
        proc = await real(*args, **kw)
        while not any(children.iterdir()):
            await asyncio.sleep(0.02)
        started.set()
        await asyncio.sleep(0.1)  # the command already runs, but its pipes are not connected yet
        return proc

    async def go():
        call = asyncio.ensure_future(ClaudeCodeClient(binary=binary, workdir=str(tmp_path)).complete("m", []))
        await started.wait()
        call.cancel()
        with pytest.raises(asyncio.CancelledError):
            await call

    started = asyncio.Event()
    monkeypatch.setattr(asyncio, "create_subprocess_exec", slow_start)
    asyncio.run(asyncio.wait_for(go(), 15))
    assert _all_gone(children)


def test_a_stop_is_not_lost_when_the_command_fails_to_start(tmp_path, monkeypatch):
    async def failing_start(*args, **kw):
        started.set()
        await asyncio.sleep(0.05)
        raise OSError("cannot start")

    async def go():
        call = asyncio.ensure_future(ClaudeCodeClient(binary="claude", workdir=str(tmp_path)).complete("m", []))
        await started.wait()
        call.cancel()
        with pytest.raises(asyncio.CancelledError):
            await call

    started = asyncio.Event()
    monkeypatch.setattr(asyncio, "create_subprocess_exec", failing_start)
    asyncio.run(asyncio.wait_for(go(), 15))


@needs_proc
@pytest.mark.parametrize(("stop", "code"), [
    (signal.SIGTERM, 143), (signal.SIGHUP, 143), (signal.SIGQUIT, 143), (signal.SIGINT, 130)])
def test_stopping_the_council_from_outside_stops_the_model_calls(tmp_path, stop, code):
    if signal.getsignal(stop) is signal.SIG_IGN:
        pytest.skip("this signal is ignored here (nohup), and the council respects that")
    binary, children = _slow_cli(tmp_path)
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), "CLAUDE_BIN": binary, "PYTHONPATH": str(ROOT)}
    run = subprocess.Popen(
        [sys.executable, "-m", "idea_council", "q", "--backend", "claude-code", "--out", str(tmp_path / "runs")],
        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True, encoding="utf-8")
    try:
        assert _wait_until(lambda: len(list(children.iterdir())) == len(CLAUDE_MEMBERS))
        run.send_signal(stop)
        _, err = run.communicate(timeout=15)
    finally:
        run.kill()
    assert run.returncode == code and "Traceback" not in err and "중단했습니다" in err and _all_gone(children)
    assert not (tmp_path / "runs").exists()


def test_a_failed_call_is_tried_again_and_an_exit_code_counts_as_failure(tmp_path, monkeypatch):
    waits = no_sleep(monkeypatch)
    binary = fake_binary(tmp_path, "claude", """
        import json, pathlib, sys
        seen = pathlib.Path("seen")
        first = not seen.exists()
        seen.touch()
        print(json.dumps({"subtype": "success", "result": "half" if first else "whole"}))
        sys.exit(7 if first else 0)
    """)
    c = asyncio.run(ClaudeCodeClient(binary=binary, workdir=str(tmp_path)).complete("m", []))
    assert c.text == "whole" and waits == [2.0]
    (tmp_path / "seen").unlink()
    c = asyncio.run(ClaudeCodeClient(binary=binary, workdir=str(tmp_path), max_retries=1).complete("m", []))
    assert not c.ok and c.error.startswith("exit 7")


def test_cli_runs_the_council_and_saves_all_three_files(tmp_path, monkeypatch, capsys):
    for var in ("COUNCIL_MODELS", "CHAIRMAN_MODEL", "VERIFIER_MODEL", "COUNCIL_ROLES", "COUNCIL_SEED"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(cli, "ClaudeCodeClient", lambda **kw: EchoLLM())
    out = tmp_path / "runs"
    assert cli.main(["질문", "--backend", "claude-code", "--no-verify", "--out", str(out)]) == 0
    assert "### 결론" in capsys.readouterr().out
    saved = {p.name.split(".", 1)[1]: p.read_text(encoding="utf-8") for p in out.iterdir()}
    assert set(saved) == {"md", "json", "notion.json"} and saved["md"].startswith("# 카운슬: 질문")
    assert set(previous_roles(out)) == set(CLAUDE_MEMBERS) and set(json.loads(saved["notion.json"])) == {"claims", "links"}


def test_missing_binary_is_an_error_not_a_crash(tmp_path):
    c = asyncio.run(ClaudeCodeClient(binary=str(tmp_path / "nope"), workdir=str(tmp_path)).complete("m", []))
    assert not c.ok


def test_claude_code_defaults_mix_model_sizes(monkeypatch):
    for var in ("COUNCIL_MODELS", "CHAIRMAN_MODEL", "VERIFIER_MODEL"):
        monkeypatch.delenv(var, raising=False)
    config = CouncilConfig.from_env("claude-code")
    assert config.members == CLAUDE_MEMBERS
    assert {"opus", "sonnet", "haiku"} <= set(config.members)


def test_the_council_runs_inside_claude_by_default(monkeypatch):
    for var in ("COUNCIL_MODELS", "CHAIRMAN_MODEL", "VERIFIER_MODEL"):
        monkeypatch.delenv(var, raising=False)
    assert CouncilConfig().members == CLAUDE_MEMBERS
    assert CouncilConfig.from_env().members == CLAUDE_MEMBERS
    assert CouncilConfig.from_env("openrouter").members == OPENROUTER_MEMBERS


def test_roles_rotate_one_step_from_the_previous_run():
    members = ("opus", "sonnet", "haiku", "fable")
    config = CouncilConfig(members=members, chairman="opus", verifier="sonnet")
    seen = {m: [] for m in members}
    previous: dict[str, str] = {}
    for _ in range(len(config.roles)):
        council = Council(object(), config, verifier=object(), rng=random.Random(1), previous_roles=previous)
        previous = dict(council.assign_roles())
        assert sorted(previous.values()) == sorted(config.roles)
        for m, r in previous.items():
            seen[m].append(r)
    assert all(sorted(rs) == sorted(config.roles) for rs in seen.values())  # every model played every role


def test_previous_roles_reads_the_newest_run(tmp_path):
    (tmp_path / "20260101-000000Z.json").write_text(
        json.dumps({"answers": [{"member": "opus", "role": "critic"}]}), encoding="utf-8")
    (tmp_path / "20260102-000000Z.json").write_text(
        json.dumps({"answers": [{"member": "opus", "role": "builder"}]}), encoding="utf-8")
    (tmp_path / "20260103-000000Z.notion.json").write_text("{}", encoding="utf-8")
    assert previous_roles(tmp_path) == {"opus": "builder"}
    assert previous_roles(tmp_path / "missing") == {}
    assert roles_from_run(["bad"]) == {}


class EchoLLM:
    def __init__(self) -> None:
        self.chairman_prompt = ""

    async def complete(self, model, messages, *, web_search=False):
        system = messages[0]["content"]
        if "의장" in system:
            self.chairman_prompt = messages[1]["content"]
            return Completion(model, "### 결론\nok")
        if "검토자" in system:
            body = messages[1]["content"]
            labels = [line.split()[-1] for line in body.splitlines() if line.startswith("### 응답 ")]
            data = {"reviews": [{"label": lab, "critique": "평", "accuracy": 3} for lab in labels], "ranking": labels}
            return Completion(model, "```json\n" + json.dumps(data, ensure_ascii=False) + "\n```")
        return Completion(model, f"답 {model}")


def test_chairman_never_sees_model_names():
    members = ("opus", "sonnet", "haiku", "fable")
    llm = EchoLLM()
    config = CouncilConfig(members=members, chairman="opus", verifier="sonnet", check_source_urls=False)
    council = Council(llm, config, verifier=Verifier(llm, "sonnet", check_urls=False), rng=random.Random(3))
    asyncio.run(council.run("질문", verify=False))
    sections = llm.chairman_prompt.split("## 위원 답변")[1].split("## 사실 검증 결과")[0]
    for m in members:
        assert f"({m})" not in sections and f"- {m}" not in sections and f"{m} →" not in sections
    assert "### 확장자" in sections and "평균 순위" in sections and "→" in sections
