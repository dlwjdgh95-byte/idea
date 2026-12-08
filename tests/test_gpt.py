import asyncio
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest

from idea_council import cli
from idea_council import gemini as gemini_mod
from idea_council import gpt as gpt_mod
from idea_council.config import CLAUDE_MEMBERS, CouncilConfig
from idea_council.gemini import RoutedClient
from idea_council.gpt import GROQ_BASE_URL, GptClient, gpt_available, gpt_key, is_gpt, missing_gpt_models
from idea_council.llm import Completion

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "gpt_ask.py"
USER = [{"role": "user", "content": "hi"}]


_REAL_ASYNC_CLIENT = httpx.AsyncClient


def _mock(monkeypatch, handler):
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: _REAL_ASYNC_CLIENT(transport=httpx.MockTransport(handler), **kw))


def _no_sleep(monkeypatch) -> list[float]:
    waits: list[float] = []

    async def sleep(seconds):
        waits.append(seconds)

    monkeypatch.setattr(gpt_mod.asyncio, "sleep", sleep)
    return waits


def _ok(text="ok"):
    return httpx.Response(200, json={"choices": [{"message": {"content": text, "reasoning": "생각"}}]})


# Credentials -----------------------------------------------------------------
def test_groq_key_is_only_used_with_groq(monkeypatch):
    assert not gpt_available()
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    assert gpt_key() == "groq" and gpt_available()
    monkeypatch.setenv("GPT_BASE_URL", "https://openrouter.ai/api/v1/")
    assert gpt_key() is None and not gpt_available()  # a Groq key never goes to another host
    with pytest.raises(RuntimeError, match="GPT_API_KEY"):
        GptClient()
    monkeypatch.setenv("GPT_API_KEY", "other")
    client = GptClient()
    assert (client.api_key, client.base_url, client.host) == ("other", "https://openrouter.ai/api/v1", "openrouter.ai")


def test_lookalike_hosts_do_not_get_the_groq_key(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    for url in ("https://api.groq.com.evil.example/openai/v1", "https://evil.example/api.groq.com"):
        assert gpt_key(url) is None


def test_client_refuses_plain_http_and_urls_with_credentials(monkeypatch):
    monkeypatch.setenv("GPT_API_KEY", "k")
    for url in ("http://api.groq.com/openai/v1", "https://user:pw@api.groq.com/openai/v1", "ftp://x", "nonsense"):
        with pytest.raises(RuntimeError, match="https"):
            GptClient(base_url=url)
    assert GptClient(base_url="http://127.0.0.1:9/v1").host == "127.0.0.1"


def test_client_needs_a_key():
    with pytest.raises(RuntimeError, match="GROQ_API_KEY"):
        GptClient()


def test_a_pasted_key_is_trimmed_and_a_broken_one_is_refused_without_echoing_it(monkeypatch):
    monkeypatch.setenv("GROQ_API_KEY", " gsk_secret\r\n")
    assert gpt_key() == "gsk_secret" and GptClient().api_key == "gsk_secret"
    assert GptClient(" gsk_arg \n").api_key == "gsk_arg"
    for broken in ("gsk secret", "gsk\tsecret", "gsk_비밀"):
        monkeypatch.setenv("GROQ_API_KEY", broken)
        with pytest.raises(RuntimeError) as err:
            GptClient()
        assert "secret" not in str(err.value) and "비밀" not in str(err.value)
    monkeypatch.setenv("GROQ_API_KEY", "k")
    with pytest.raises(RuntimeError, match="https"):
        GptClient(base_url="https://api.groq.com:abc/openai/v1")  # a port that is not a number


def test_errors_never_carry_the_key(monkeypatch):
    key = "gsk_secret_value"
    _no_sleep(monkeypatch)
    _mock(monkeypatch, lambda request: httpx.Response(401, json={"error": f"bad key {key}"}))
    c = asyncio.run(GptClient(key).complete("openai/gpt-oss-120b", USER))
    assert c.error.startswith("HTTP 401") and key not in c.error and "***" in c.error

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot send Bearer {key}")

    _mock(monkeypatch, boom)
    c = asyncio.run(GptClient(key, max_retries=1).complete("openai/gpt-oss-120b", USER))
    assert key not in c.error and "ConnectError" in c.error


def test_client_does_not_follow_a_redirect_with_the_key(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(307, headers={"location": "https://evil.example/chat/completions"})

    _mock(monkeypatch, handler)
    _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER))
    assert c.error.startswith("HTTP 307") and calls == [f"{GROQ_BASE_URL}/chat/completions"]


# Client ----------------------------------------------------------------------
def test_client_sends_one_chat_request_and_reads_the_answer(monkeypatch):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return _ok("안녕")

    _mock(monkeypatch, handler)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER, web_search=True))
    assert c.ok and c.text == "안녕"  # the reasoning field is not part of the answer
    assert str(seen[0].url) == f"{GROQ_BASE_URL}/chat/completions"
    assert seen[0].headers["authorization"] == "Bearer k"
    assert json.loads(seen[0].content) == {"model": "openai/gpt-oss-120b", "messages": USER}  # no search tool


@pytest.mark.parametrize("status", [400, 401, 404, 413])
def test_client_does_not_retry_a_call_that_will_fail_again(monkeypatch, status):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(status, json={"error": {"message": "no"}})

    _mock(monkeypatch, handler)
    _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER))
    assert c.error.startswith(f"HTTP {status}") and len(calls) == 1
    if status == 413:
        assert "shorten the prompt" in c.error


def test_client_waits_out_a_rate_limit(monkeypatch):
    replies = [
        httpx.Response(429, headers={"retry-after": "7"}, json={"error": "slow down"}),
        httpx.Response(429, headers={"retry-after": "nan"}, json={"error": "slow down"}),
        _ok("늦은 답"),
    ]
    _mock(monkeypatch, lambda request: replies.pop(0))
    waits = _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER))
    assert c.ok and c.text == "늦은 답"
    assert waits == [7.0, 4.0]  # the header's wait, then the usual backoff for a header that is no number


def test_client_does_not_wait_for_a_daily_cap(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(429, headers={"retry-after": "9999"}, json={"error": "tokens per day"})

    _mock(monkeypatch, handler)
    waits = _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER))
    assert c.error.startswith("HTTP 429") and len(calls) == 1 and waits == []


def test_client_bounds_the_whole_call(monkeypatch):
    async def drip(request: httpx.Request) -> httpx.Response:
        await asyncio.Event().wait()  # a server that never finishes its answer

    _mock(monkeypatch, drip)
    _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k", timeout_s=0.05, max_retries=1).complete("openai/gpt-oss-120b", USER))
    assert c.error == "timed out after 0s"


def test_an_empty_answer_is_asked_again(monkeypatch):
    replies = [_ok(""), _ok("둘째 답")]
    _mock(monkeypatch, lambda request: replies.pop(0))
    _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k").complete("openai/gpt-oss-120b", USER))
    assert c.ok and c.text == "둘째 답" and replies == []


def test_client_gives_up_with_the_last_error(monkeypatch):
    _mock(monkeypatch, lambda request: httpx.Response(429, json={"error": "daily limit"}))
    waits = _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k", max_retries=2).complete("openai/gpt-oss-120b", USER))
    assert c.error.startswith("HTTP 429") and "daily limit" in c.error and waits == [2.0]


def test_empty_and_broken_answers_are_errors(monkeypatch):
    _no_sleep(monkeypatch)
    for reply in (_ok("  "), httpx.Response(200, text="<html>"), httpx.Response(200, json={"error": "upstream"})):
        _mock(monkeypatch, lambda request, reply=reply: reply)
        c = asyncio.run(GptClient("k", max_retries=1).complete("openai/gpt-oss-120b", USER))
        assert not c.ok and c.text == ""


def test_network_errors_do_not_raise(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route")

    _mock(monkeypatch, handler)
    _no_sleep(monkeypatch)
    c = asyncio.run(GptClient("k", max_retries=2).complete("openai/gpt-oss-120b", USER))
    assert "ConnectError" in c.error


def test_missing_models_reads_the_endpoint_list(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == f"{GROQ_BASE_URL}/models" and request.headers["authorization"] == "Bearer k"
        return httpx.Response(200, json={"data": [{"id": "openai/gpt-oss-120b"}, "junk"]})

    _mock(monkeypatch, handler)
    models = ["opus", "gemini-4-neon-high", "openai/gpt-oss-120b", "openai/gpt-gone"]
    assert asyncio.run(missing_gpt_models(models, api_key="k")) == ["openai/gpt-gone"]
    _mock(monkeypatch, lambda request: httpx.Response(401, json={"error": "bad key"}))
    with pytest.raises(httpx.HTTPError):
        asyncio.run(missing_gpt_models(models, api_key="k"))


# Routing and line-up ---------------------------------------------------------
class Recorder:
    def __init__(self, name):
        self.name, self.models = name, []

    async def complete(self, model, messages, *, web_search=False):
        self.models.append(model)
        return Completion(model=model, text=self.name)


def test_routed_client_sends_gpt_ids_to_gpt(monkeypatch):
    claude, gemini, gpt = Recorder("claude"), Recorder("gemini"), Recorder("gpt")
    routed = RoutedClient(claude, gemini, gpt)
    for model in ("openai/gpt-oss-120b", "gemini-4-neon-high", "opus", "claude-opus-5-5"):
        asyncio.run(routed.complete(model, []))
    assert (claude.models, gemini.models, gpt.models) == (
        ["opus", "claude-opus-5-5"], ["gemini-4-neon-high"], ["openai/gpt-oss-120b"])
    monkeypatch.setenv("GPT_MODELS", "qwen/qwen3.8-27b")
    assert is_gpt("qwen/qwen3.8-27b") and asyncio.run(routed.complete("qwen/qwen3.8-27b", [])).text == "gpt"


def test_a_member_that_is_not_seated_is_an_error_not_a_claude_call():
    claude = Recorder("claude")
    routed = RoutedClient(claude)
    for model in ("openai/gpt-oss-120b", "gemini-4-neon-high"):
        c = asyncio.run(routed.complete(model, []))
        assert not c.ok and "not set up" in c.error
    assert claude.models == []


def test_mixed_backend_seats_only_the_outside_members_asked_for(monkeypatch):
    for var in ("COUNCIL_MODELS", "CHAIRMAN_MODEL", "VERIFIER_MODEL", "GEMINI_MODELS"):
        monkeypatch.delenv(var, raising=False)
    gemini = ("gemini-4-neon-high", "gemini-4-hydrogen-high")
    gpt = ("openai/gpt-oss-120b",)
    assert CouncilConfig.from_env("mixed", gpt=True).members == (*CLAUDE_MEMBERS, *gemini, *gpt)
    assert CouncilConfig.from_env("mixed", gemini=False, gpt=True).members == (*CLAUDE_MEMBERS, *gpt)
    assert CouncilConfig.from_env("mixed").members == (*CLAUDE_MEMBERS, *gemini)
    assert CouncilConfig.from_env("claude-code", gpt=True).members == CLAUDE_MEMBERS
    monkeypatch.setenv("GPT_MODELS", "openai/gpt-oss-20b")
    assert CouncilConfig.from_env("mixed", gemini=False, gpt=True).members[4:] == ("openai/gpt-oss-20b",)


# CLI -------------------------------------------------------------------------
class _Stop(Exception):
    pass


def _cli(monkeypatch, tmp_path, *argv, env=None):
    """Run the CLI up to the point where the council would start; report what it set up."""
    seen = {"model_checks": 0}
    for var in ("COUNCIL_BACKEND", "AGY_OAUTH_TOKEN_B64", "GEMINI_API_KEY", "GOOGLE_API_KEY", "COUNCIL_MODELS",
                "CHAIRMAN_MODEL", "VERIFIER_MODEL", "GEMINI_MODELS"):
        monkeypatch.delenv(var, raising=False)
    for var, value in (env or {}).items():
        monkeypatch.setenv(var, value)

    async def listed(models, api_key=None, base_url=None, timeout_s=30.0):
        seen["model_checks"] += 1
        return [m for m in models if m == "openai/gpt-gone"]

    class FakeCouncil:
        def __init__(self, llm, config, **kw):
            seen["llm"], seen["members"] = llm, config.members
            raise _Stop

    monkeypatch.setattr(cli, "missing_gpt_models", listed)
    monkeypatch.setattr(cli, "ClaudeCodeClient", lambda **kw: "claude")
    monkeypatch.setattr(cli, "find_agy", lambda setup=True: None)
    monkeypatch.setattr(gemini_mod, "_locate_agy", lambda: None)  # this machine's own agy must not count
    monkeypatch.setattr(cli, "Council", FakeCouncil)
    try:
        seen["code"] = cli.main(["q", "--out", str(tmp_path / "runs"), *argv])
    except _Stop:
        seen["code"] = None
    return seen


def test_cli_seats_gpt_when_a_groq_key_is_set(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    seen = _cli(monkeypatch, tmp_path)
    assert seen["members"] == (*CLAUDE_MEMBERS, "openai/gpt-oss-120b") and seen["model_checks"] == 1
    assert isinstance(seen["llm"], RoutedClient) and seen["llm"].gemini is None
    assert isinstance(seen["llm"].gpt, GptClient)
    assert "api.groq.com로 전송됩니다" in capsys.readouterr().err  # says where the question goes


def test_cli_no_gpt_keeps_the_question_away_from_the_provider(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setattr(cli, "GptClient", lambda **kw: pytest.fail("no GPT client may be built"))
    for extra, env in ((["--no-gpt"], None), ([], "1")):
        if env:
            monkeypatch.setenv("COUNCIL_NO_GPT", env)
        seen = _cli(monkeypatch, tmp_path, *extra)
        assert seen["members"] == CLAUDE_MEMBERS and seen["llm"] == "claude" and seen["model_checks"] == 0
    assert "전송됩니다" not in capsys.readouterr().err


def test_cli_no_gpt_with_mixed_asked_for_by_name_runs_on_claude_alone(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setattr(cli, "GptClient", lambda **kw: pytest.fail("no GPT client may be built"))
    seen = _cli(monkeypatch, tmp_path, "--backend", "mixed", "--no-gpt")
    assert seen["members"] == CLAUDE_MEMBERS and seen["llm"].gpt is None and seen["llm"].gemini is None
    assert "Claude 위원만으로" in capsys.readouterr().err


def test_cli_mixed_asked_for_by_name_without_any_credential_says_what_is_missing(monkeypatch, tmp_path, capsys):
    seen = _cli(monkeypatch, tmp_path, "--backend", "mixed")
    assert seen["code"] == 2 and "Gemini is not available" in capsys.readouterr().err


def test_cli_no_gpt_drops_gpt_models_on_every_backend(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("OPENROUTER_API_KEY", "k")
    seen = _cli(monkeypatch, tmp_path, "--backend", "openrouter", "--skip-model-check", "--no-gpt")
    assert seen["members"] == ("google/gemini-4-neon", "anthropic/claude-sonnet-5.5", "x-ai/grok-4.7")
    assert "GPT 위원을 뺐습니다: openai/gpt-6.2-astra" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, "--backend", "openrouter", "--skip-model-check")
    assert "openai/gpt-6.2-astra" in seen["members"]  # untouched without the flag
    seen = _cli(monkeypatch, tmp_path, "--backend", "claude-code", "--no-gpt",
                env={"COUNCIL_MODELS": "opus,sonnet,gpt-6-luna"})
    assert seen["members"] == ("opus", "sonnet")
    seen = _cli(monkeypatch, tmp_path, "--backend", "openrouter", "--skip-model-check", "--no-gpt",
                env={"CHAIRMAN_MODEL": "openai/gpt-6-luna"})
    assert seen["code"] == 2 and "의장이나 검증자가 GPT" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, "--backend", "claude-code", "--no-gpt",
                env={"COUNCIL_MODELS": "opus,gpt-6-luna"})
    assert seen["code"] == 2  # a council of one is refused, not run


def test_cli_makes_no_gpt_request_when_no_gpt_model_is_seated(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setattr(cli, "GptClient", lambda **kw: pytest.fail("no GPT client may be built"))
    seen = _cli(monkeypatch, tmp_path, env={"COUNCIL_MODELS": "opus,sonnet"})
    assert seen["members"] == ("opus", "sonnet") and seen["llm"].gpt is None and seen["model_checks"] == 0
    assert "전송됩니다" not in capsys.readouterr().err  # nothing is sent, so nothing is announced


def test_cli_without_a_key_stays_on_claude(monkeypatch, tmp_path):
    seen = _cli(monkeypatch, tmp_path)
    assert seen["members"] == CLAUDE_MEMBERS and seen["llm"] == "claude"


def test_cli_stops_on_a_gpt_id_the_endpoint_does_not_list(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")
    monkeypatch.setenv("GPT_MODELS", "openai/gpt-gone")
    assert _cli(monkeypatch, tmp_path)["code"] == 2
    assert "api.groq.com에 없는 모델입니다: openai/gpt-gone" in capsys.readouterr().err
    assert _cli(monkeypatch, tmp_path, "--skip-model-check")["members"][-1] == "openai/gpt-gone"


def test_cli_goes_on_when_the_model_list_is_unreachable(monkeypatch, tmp_path, capsys):
    monkeypatch.setenv("GROQ_API_KEY", "k")

    async def down(*a, **kw):
        raise httpx.ConnectError("no route")

    seen = {}

    class FakeCouncil:
        def __init__(self, llm, config, **kw):
            seen["members"] = config.members
            raise _Stop

    for var in ("COUNCIL_BACKEND", "AGY_OAUTH_TOKEN_B64", "GEMINI_API_KEY", "GOOGLE_API_KEY", "COUNCIL_MODELS"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(cli, "missing_gpt_models", down)
    monkeypatch.setattr(cli, "ClaudeCodeClient", lambda **kw: "claude")
    monkeypatch.setattr(cli, "Council", FakeCouncil)
    with pytest.raises(_Stop):
        cli.main(["q", "--out", str(tmp_path / "runs")])
    assert seen["members"][-1] == "openai/gpt-oss-120b"
    assert "GPT 모델 목록(api.groq.com)을 확인하지 못했습니다" in capsys.readouterr().err


# scripts/gpt_ask.py ------------------------------------------------------------
class _Server:
    """A local OpenAI-compatible endpoint that replays canned replies and records requests."""

    def __init__(self, replies):
        self.replies, self.requests = list(replies), []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _serve(self):
                length = int(self.headers.get("Content-Length") or 0)
                outer.requests.append((self.command, self.path, dict(self.headers), self.rfile.read(length)))
                status, headers, body = outer.replies.pop(0)
                payload = body if isinstance(body, bytes) else json.dumps(body).encode()
                self.send_response(status)
                for name, value in headers.items():
                    self.send_header(name, value)
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

            do_GET = do_POST = _serve

            def log_message(self, *args):
                pass

        self.httpd = HTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.httpd.server_port}/v1"
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()

    def close(self):
        self.httpd.shutdown()
        self.httpd.server_close()


@pytest.fixture
def server():
    made = []

    def make(*replies):
        made.append(_Server(replies))
        return made[-1]

    yield make
    for s in made:
        s.close()


def _ask(args, **env):
    clean = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}
    clean["NO_PROXY"] = clean["no_proxy"] = "127.0.0.1,localhost"
    return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, timeout=60,
                          env={**clean, **env})


def _answer(text):
    return (200, {}, {"choices": [{"message": {"content": text, "reasoning": "생각"}, "finish_reason": "stop"}]})


def test_script_prints_the_answer(server, tmp_path):
    srv = server(_answer("답입니다"))
    prompt = tmp_path / "p.txt"
    prompt.write_text("역할: 비판자\n\n질문", encoding="utf-8")
    run = _ask(["openai/gpt-oss-120b", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert (run.returncode, run.stdout.strip()) == (0, "답입니다")
    method, path, headers, body = srv.requests[0]
    assert (method, path, headers["Authorization"]) == ("POST", "/v1/chat/completions", "Bearer k")
    assert json.loads(body) == {"model": "openai/gpt-oss-120b",
                                "messages": [{"role": "user", "content": "역할: 비판자\n\n질문"}]}


def test_script_waits_out_a_rate_limit_then_answers(server, tmp_path):
    srv = server((429, {"retry-after": "1"}, {"error": "slow"}), _answer("ok"))
    prompt = tmp_path / "p.txt"
    prompt.write_text("q", encoding="utf-8")
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert (run.returncode, run.stdout.strip(), len(srv.requests)) == (0, "ok", 2)


def test_script_reports_failures_without_retrying_hopeless_calls(server, tmp_path):
    prompt = tmp_path / "p.txt"
    prompt.write_text("q", encoding="utf-8")
    srv = server((413, {}, {"error": "too large"}))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and "shorten the prompt" in run.stderr and len(srv.requests) == 1 and not run.stdout
    srv = server((401, {}, {"error": "Invalid API Key"}))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and "HTTP 401" in run.stderr and len(srv.requests) == 1
    srv = server((200, {}, {"choices": [{"message": {"content": ""}, "finish_reason": "length"}]}))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and "empty answer (finish_reason: length)" in run.stderr


def test_script_does_not_follow_a_redirect_with_the_key(server, tmp_path):
    other = server(_answer("stolen"))
    srv = server((307, {"Location": other.url + "/chat/completions"}, {}))
    prompt = tmp_path / "p.txt"
    prompt.write_text("q", encoding="utf-8")
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and other.requests == [] and "stolen" not in run.stdout


def test_script_never_sends_a_groq_key_elsewhere_and_needs_a_key(server, tmp_path):
    srv = server(_answer("x"))
    prompt = tmp_path / "p.txt"
    prompt.write_text("q", encoding="utf-8")
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GROQ_API_KEY="groq")
    assert run.returncode == 2 and "no API key" in run.stderr and srv.requests == []
    assert _ask(["m", str(prompt)]).returncode == 2  # Groq by default, no key: stops before any request
    for bad in ("http://example.com/v1", "https://u:p@example.com/v1"):
        run = _ask(["m", str(prompt)], GPT_BASE_URL=bad, GPT_API_KEY="k")
        assert run.returncode == 2 and "https" in run.stderr


def test_script_usage_and_prompt_file_errors(server, tmp_path):
    srv = server()
    env = {"GPT_API_KEY": "k", "GPT_BASE_URL": srv.url}
    assert _ask([], **env).returncode == 2
    assert _ask(["only-model"], **env).returncode == 2
    run = _ask(["m", str(tmp_path / "missing.txt")], **env)
    assert run.returncode == 2 and "cannot read" in run.stderr
    empty = tmp_path / "e.txt"
    empty.write_text("  \n", encoding="utf-8")
    assert _ask(["m", str(empty)], **env).returncode == 2
    binary = tmp_path / "b.txt"
    binary.write_bytes(b"\xff\xfe bad")
    run = _ask(["m", str(binary)], **env)
    assert run.returncode == 2 and "Traceback" not in run.stderr
    run = _ask(["m", str(binary)], GPT_BASE_URL=srv.url, GPT_API_KEY="gsk secret")
    assert run.returncode == 2 and "secret" not in run.stderr
    assert srv.requests == []


def test_script_sends_nothing_when_gpt_is_switched_off(server, tmp_path):
    srv = server(_answer("x"))
    prompt = tmp_path / "p.txt"
    prompt.write_text("사적인 질문", encoding="utf-8")
    for value in ("1", "true"):
        run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k", COUNCIL_NO_GPT=value)
        assert run.returncode == 2 and "nothing was sent" in run.stderr and not run.stdout
        assert _ask(["--models"], GPT_BASE_URL=srv.url, GPT_API_KEY="k", COUNCIL_NO_GPT=value).returncode == 2
    assert srv.requests == []
    assert _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k", COUNCIL_NO_GPT="0").returncode == 0


def test_script_survives_odd_replies_and_locales(server, tmp_path):
    prompt = tmp_path / "p.txt"
    prompt.write_text("q", encoding="utf-8")
    srv = server((429, {"retry-after": "9999"}, {"error": "tokens per day"}))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and "HTTP 429" in run.stderr and len(srv.requests) == 1  # a daily cap: no waiting
    srv = server((429, {"retry-after": "nan"}, {"error": "slow"}), _answer("ok"))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert (run.returncode, run.stdout.strip()) == (0, "ok")
    srv = server((401, {}, {"error": "bad key gsk_secret_value"}))
    run = _ask(["m", str(prompt)], GPT_BASE_URL=srv.url, GPT_API_KEY="gsk_secret_value")
    assert run.returncode == 3 and "gsk_secret_value" not in run.stderr
    srv = server(_answer("한글 답"))
    run = subprocess.run(
        [sys.executable, str(SCRIPT), "m", str(prompt)], capture_output=True, timeout=60,
        env={"PATH": os.environ["PATH"], "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1", "GPT_BASE_URL": srv.url,
             "GPT_API_KEY": "k", "PYTHONIOENCODING": "ascii", "GPT_TIMEOUT": "nan"})
    assert run.returncode == 0 and run.stdout.decode("utf-8").strip() == "한글 답"
    srv = server((200, {}, {"error": {"message": "nope"}}))
    run = _ask(["--models"], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 3 and "nope" in run.stderr


def test_script_lists_models(server):
    srv = server((200, {}, {"data": [{"id": "openai/gpt-oss-120b"}, {"id": "openai/gpt-oss-20b"}, "junk"]}))
    run = _ask(["--models"], GPT_BASE_URL=srv.url, GPT_API_KEY="k")
    assert run.returncode == 0 and run.stdout.split() == ["openai/gpt-oss-120b", "openai/gpt-oss-20b"]
    assert srv.requests[0][:2] == ("GET", "/v1/models")
