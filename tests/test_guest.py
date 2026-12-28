import asyncio
import importlib.util
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import httpx
import pytest
from helpers import Recorder, no_sleep

from idea_council import cli
from idea_council import gemini as gemini_mod
from idea_council import guest as guest_mod
from idea_council.config import CLAUDE_MEMBERS, GUEST_PROVIDERS, CouncilConfig, guest_base_url, guest_models
from idea_council.council import Council
from idea_council.export import to_json, to_markdown
from idea_council.gemini import RoutedClient
from idea_council.guest import GuestClient, guest_available, guest_key, is_guest, missing_guest_models
from idea_council.llm import Completion

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "guest_ask.py"
USER = [{"role": "user", "content": "hi"}]
NVIDIA_URL, GROQ_URL = GUEST_PROVIDERS[0][0], GUEST_PROVIDERS[1][0]
KIMI, MINIMAX, MISTRAL = GUEST_PROVIDERS[0][2]
GPT_OSS = "openai/gpt-oss-120b"
_REAL_ASYNC_CLIENT = httpx.AsyncClient


def _mock(monkeypatch, handler):
    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: _REAL_ASYNC_CLIENT(transport=httpx.MockTransport(handler), **kw))


def _ok(text="ok"):
    return httpx.Response(200, json={"choices": [{"message": {"content": text, "reasoning_content": "생각"}}]})


def _model(request: httpx.Request) -> str:
    return json.loads(request.content)["model"]


# Endpoint, models and credentials ----------------------------------------------
def test_the_endpoint_follows_the_key_that_is_set(monkeypatch):
    assert guest_base_url() == NVIDIA_URL and guest_models() == (KIMI, MINIMAX, MISTRAL) and not guest_available()
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    assert guest_base_url() == GROQ_URL and guest_models() == (GPT_OSS,) and guest_key() == "groq"
    monkeypatch.setenv("NVIDIA_API_KEY", "nv")  # NVIDIA comes first when both are set
    assert guest_base_url() == NVIDIA_URL and guest_key() == "nv" and guest_available()
    monkeypatch.setenv("GUEST_MODELS", f"{MISTRAL}, {KIMI},{MISTRAL}")
    assert guest_models() == (MISTRAL, KIMI)


def test_a_provider_key_is_only_used_with_its_own_endpoint(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "nv")
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    assert guest_key(NVIDIA_URL) == "nv" and guest_key(GROQ_URL) == "groq"
    monkeypatch.setenv("GUEST_BASE_URL", "https://openrouter.ai/api/v1/")
    assert guest_key() is None and not guest_available()  # neither key goes to another host
    with pytest.raises(RuntimeError, match="GUEST_API_KEY"):
        GuestClient()
    monkeypatch.setenv("GUEST_API_KEY", "other")
    with pytest.raises(RuntimeError, match="GUEST_MODELS"):  # a custom endpoint has no built-in model list
        GuestClient()
    monkeypatch.setenv("GUEST_MODELS", "openai/gpt-6-luna")
    client = GuestClient()
    assert (client.api_key, client.base_url, client.host) == ("other", "https://openrouter.ai/api/v1", "openrouter.ai")
    assert client.models == ("openai/gpt-6-luna",) and guest_available()


def test_a_custom_key_is_not_sent_to_a_built_in_endpoint_by_accident(monkeypatch):
    monkeypatch.setenv("GUEST_API_KEY", "sk-or-other-service")
    assert guest_key() is None and not guest_available()  # no GUEST_BASE_URL: it is not NVIDIA's key
    with pytest.raises(RuntimeError, match="NVIDIA_API_KEY"):
        GuestClient()
    monkeypatch.setenv("NVIDIA_API_KEY", "nv")
    assert guest_key() == "nv"  # the endpoint's own key wins on its own host
    monkeypatch.setenv("GUEST_BASE_URL", GROQ_URL)  # named on purpose: the custom key may go there
    assert guest_key() == "sk-or-other-service" and guest_models() == (GPT_OSS,)
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    assert guest_key() == "groq"


def test_lookalike_hosts_do_not_get_a_provider_key(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", "nv")
    monkeypatch.setenv("GROQ_API_KEY", "groq")
    for url in ("https://integrate.api.nvidia.com.evil.example/v1", "https://evil.example/integrate.api.nvidia.com",
                "https://api.groq.com.evil.example/openai/v1", "http://integrate.api.nvidia.com/v1",
                "https://integrate.api.nvidia.com@evil.example/v1", "https://[bad/v1"):
        assert guest_key(url) is None


def test_client_refuses_plain_http_and_urls_with_credentials(monkeypatch):
    monkeypatch.setenv("GUEST_API_KEY", "k")
    monkeypatch.setenv("GUEST_MODELS", "m")
    for url in ("http://api.groq.com/openai/v1", "https://user:pw@api.groq.com/openai/v1", "ftp://x", "nonsense",
                "https://api.groq.com:abc/openai/v1"):
        with pytest.raises(RuntimeError, match="https"):
            GuestClient(base_url=url)
    assert GuestClient(base_url="http://127.0.0.1:9/v1").host == "127.0.0.1"


def test_client_needs_a_key():
    with pytest.raises(RuntimeError, match="NVIDIA_API_KEY"):
        GuestClient()
    with pytest.raises(RuntimeError, match="GROQ_API_KEY"):
        GuestClient(base_url=GROQ_URL)


def test_a_pasted_key_is_trimmed_and_a_broken_one_is_refused_without_echoing_it(monkeypatch):
    monkeypatch.setenv("NVIDIA_API_KEY", " nvapi-secret\r\n")
    assert guest_key() == "nvapi-secret" and GuestClient().api_key == "nvapi-secret"
    assert GuestClient(" nvapi-arg \n").api_key == "nvapi-arg"
    for broken in ("nvapi secret", "nvapi\tsecret", "nvapi-비밀"):
        monkeypatch.setenv("NVIDIA_API_KEY", broken)
        with pytest.raises(RuntimeError) as err:
            GuestClient()
        assert "secret" not in str(err.value) and "비밀" not in str(err.value)


# Client: one model ---------------------------------------------------------------
def test_client_sends_one_chat_request_and_reads_the_answer(monkeypatch):
    seen = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return _ok("안녕")

    _mock(monkeypatch, handler)
    c = asyncio.run(GuestClient("k").complete(KIMI, USER, web_search=True))
    assert c.ok and c.text == "안녕" and c.model == KIMI  # the reasoning field is not part of the answer
    assert str(seen[0].url) == f"{NVIDIA_URL}/chat/completions"
    assert seen[0].headers["authorization"] == "Bearer k"
    assert json.loads(seen[0].content) == {"model": KIMI, "messages": USER}  # no search tool


@pytest.mark.parametrize("status", [400, 404, 413])
def test_client_does_not_retry_a_call_that_will_fail_again(monkeypatch, status):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(status, json={"error": {"message": "no"}})

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI]).complete(KIMI, USER))
    assert f"HTTP {status}" in c.error and len(calls) == 1
    if status == 413:
        assert "shorten the prompt" in c.error


def test_client_waits_out_a_rate_limit(monkeypatch):
    replies = [
        httpx.Response(429, headers={"retry-after": "7"}, json={"error": "slow down"}),
        httpx.Response(429, headers={"retry-after": "nan"}, json={"error": "slow down"}),
        _ok("늦은 답"),
    ]
    _mock(monkeypatch, lambda request: replies.pop(0))
    waits = no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI], max_retries=3).complete(KIMI, USER))
    assert c.ok and c.text == "늦은 답"
    assert waits == [7.0, 4.0]  # the header's wait, then the usual backoff for a header that is no number


def test_client_does_not_wait_for_a_daily_cap(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return httpx.Response(429, headers={"retry-after": "9999"}, json={"error": "tokens per day"})

    _mock(monkeypatch, handler)
    waits = no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI]).complete(KIMI, USER))
    assert "HTTP 429" in c.error and len(calls) == 1 and waits == []


def test_client_bounds_the_whole_call(monkeypatch):
    async def drip(request: httpx.Request) -> httpx.Response:
        await asyncio.Event().wait()  # a server that never finishes its answer

    _mock(monkeypatch, drip)
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI], timeout_s=0.05, max_retries=1).complete(KIMI, USER))
    assert c.error == f"{KIMI}: timed out after 0s"


def test_a_slow_model_is_not_asked_twice(monkeypatch):
    asked = []

    async def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        if asked[-1] == KIMI:
            await asyncio.Event().wait()
        return _ok("빠른 답")

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", timeout_s=0.05).complete(KIMI, USER))
    assert c.ok and c.model == MINIMAX and asked == [KIMI, MINIMAX]


def test_an_empty_answer_is_asked_again(monkeypatch):
    replies = [_ok(""), _ok("둘째 답")]
    _mock(monkeypatch, lambda request: replies.pop(0))
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI]).complete(KIMI, USER))
    assert c.ok and c.text == "둘째 답" and replies == []


def test_broken_answers_and_network_errors_are_errors_not_exceptions(monkeypatch):
    no_sleep(monkeypatch)
    for reply in (_ok("  "), httpx.Response(200, text="<html>"), httpx.Response(200, json={"error": "upstream"})):
        _mock(monkeypatch, lambda request, reply=reply: reply)
        c = asyncio.run(GuestClient("k", models=[KIMI], max_retries=1).complete(KIMI, USER))
        assert not c.ok and c.text == ""

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("no route")

    _mock(monkeypatch, boom)
    c = asyncio.run(GuestClient("k", models=[KIMI]).complete(KIMI, USER))
    assert "ConnectError" in c.error


def test_errors_never_carry_the_key(monkeypatch):
    key = "nvapi-secret-value"
    no_sleep(monkeypatch)
    _mock(monkeypatch, lambda request: httpx.Response(401, json={"error": f"bad key {key}"}))
    c = asyncio.run(GuestClient(key).complete(KIMI, USER))
    assert "HTTP 401" in c.error and key not in c.error and "***" in c.error

    def boom(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError(f"cannot send Bearer {key}")

    _mock(monkeypatch, boom)
    c = asyncio.run(GuestClient(key, max_retries=1).complete(KIMI, USER))
    assert key not in c.error and "ConnectError" in c.error


def test_the_key_is_masked_before_the_error_is_cut(monkeypatch):
    key = "nvapi-ABCDEFGHIJKLMNOP"
    body = "x" * 290 + f" Bearer {key}"  # the key straddles the 300-character cut
    _mock(monkeypatch, lambda request: httpx.Response(400, text=body))
    c = asyncio.run(GuestClient(key, models=[KIMI]).complete(KIMI, USER))
    assert "nvapi" not in c.error


def test_client_does_not_follow_a_redirect_with_the_key(monkeypatch):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(str(request.url))
        return httpx.Response(307, headers={"location": "https://evil.example/chat/completions"})

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", models=[KIMI]).complete(KIMI, USER))
    assert "HTTP 307" in c.error and calls == [f"{NVIDIA_URL}/chat/completions"]


# Client: stand-ins -----------------------------------------------------------------
def test_a_stand_in_answers_when_the_member_is_overloaded(monkeypatch):
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        if asked[-1] == KIMI:
            return httpx.Response(529, text="overloaded")
        if asked[-1] == MINIMAX:
            return httpx.Response(404, json={"error": "no such model"})
        return _ok("미스트랄의 답")

    _mock(monkeypatch, handler)
    waits = no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k").complete(KIMI, USER))
    assert c.ok and c.text == "미스트랄의 답" and c.model == MISTRAL  # says who really answered
    assert asked == [KIMI, KIMI, MINIMAX, MISTRAL] and waits == [2.0]  # two tries, then on to the next


def test_later_calls_start_from_the_stand_in_that_answered(monkeypatch):
    asked = []
    down = {KIMI}

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        return httpx.Response(529, text="overloaded") if asked[-1] in down else _ok(asked[-1])

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    client = GuestClient("k", max_retries=1)
    assert asyncio.run(client.complete(KIMI, USER)).model == MINIMAX
    assert asyncio.run(client.complete(KIMI, USER)).model == MINIMAX  # the review does not wait on Kimi again
    assert asked == [KIMI, MINIMAX, MINIMAX]
    down.update({MINIMAX, MISTRAL})
    down.discard(KIMI)  # the stand-ins go down and the member comes back: the chain wraps around
    assert asyncio.run(client.complete(KIMI, USER)).model == KIMI
    assert asked[3:] == [MINIMAX, MISTRAL, KIMI]


def test_one_call_has_a_time_budget(monkeypatch):
    clock = {"now": 0.0}
    monkeypatch.setattr(guest_mod.time, "monotonic", lambda: clock["now"])
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        clock["now"] += 100.0  # every answer takes 100 seconds and fails
        return httpx.Response(500, text="down")

    async def sleep(seconds):
        clock["now"] += seconds

    _mock(monkeypatch, handler)
    monkeypatch.setattr(guest_mod.asyncio, "sleep", sleep)
    client = GuestClient("k", timeout_s=100.0)  # budget 300 seconds
    c = asyncio.run(client.complete(KIMI, USER))
    assert asked == [KIMI, KIMI, MINIMAX] and "out of time (300s for the call)" in c.error


def test_a_refused_key_stops_the_whole_chain(monkeypatch):
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        return httpx.Response(403, json={"error": "forbidden"})

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k").complete(KIMI, USER))
    assert asked == [KIMI] and c.model == KIMI and c.error.startswith(f"{KIMI}: HTTP 403")


def test_when_every_model_fails_the_error_names_each(monkeypatch):
    _mock(monkeypatch, lambda request: httpx.Response(500, text="down"))
    no_sleep(monkeypatch)
    c = asyncio.run(GuestClient("k", max_retries=1).complete(KIMI, USER))
    assert not c.ok and c.model == KIMI
    assert [part.split(": ")[0] for part in c.error.split("; ")] == [KIMI, MINIMAX, MISTRAL]


def test_a_stand_in_asked_for_by_name_goes_alone(monkeypatch):
    asked = []

    def handler(request: httpx.Request) -> httpx.Response:
        asked.append(_model(request))
        return httpx.Response(500, text="down")

    _mock(monkeypatch, handler)
    no_sleep(monkeypatch)
    asyncio.run(GuestClient("k", max_retries=1).complete(MISTRAL, USER))
    assert asked == [MISTRAL]


def test_missing_models_reads_the_endpoint_list(monkeypatch):
    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == f"{NVIDIA_URL}/models" and request.headers["authorization"] == "Bearer k"
        return httpx.Response(200, json={"data": [{"id": KIMI}, "junk"]})

    _mock(monkeypatch, handler)
    assert asyncio.run(missing_guest_models([KIMI, MISTRAL], api_key="k")) == [MISTRAL]
    _mock(monkeypatch, lambda request: httpx.Response(401, json={"error": "bad key"}))
    with pytest.raises(httpx.HTTPError):
        asyncio.run(missing_guest_models([KIMI], api_key="k"))
    for odd in ({"data": 5}, [{"id": KIMI}], {"models": []}):  # not a model list: unreadable, not "all missing"
        _mock(monkeypatch, lambda request, odd=odd: httpx.Response(200, json=odd))
        with pytest.raises(httpx.HTTPError):
            asyncio.run(missing_guest_models([KIMI], api_key="k"))
    _mock(monkeypatch, lambda request: httpx.Response(200, json={"data": [{"id": ["x"]}, {"id": KIMI}]}))
    assert asyncio.run(missing_guest_models([KIMI], api_key="k")) == []


# Routing, line-up and the saved run ------------------------------------------------
def test_routed_client_sends_guest_ids_to_the_guest(monkeypatch):
    claude, gemini, guest = Recorder("claude"), Recorder("gemini"), Recorder("guest")
    routed = RoutedClient(claude, gemini, guest)
    for model in (KIMI, MISTRAL, "gemini-4-neon-high", "opus", "claude-opus-5-5", "openai/gpt-6-luna"):
        asyncio.run(routed.complete(model, []))
    assert (claude.models, gemini.models, guest.models) == (
        ["opus", "claude-opus-5-5", "openai/gpt-6-luna"], ["gemini-4-neon-high"], [KIMI, MISTRAL])
    monkeypatch.setenv("GUEST_MODELS", "qwen/qwen3.8-27b")
    assert is_guest("qwen/qwen3.8-27b") and not is_guest(KIMI)


def test_routed_client_follows_the_guest_clients_own_models(monkeypatch):
    _mock(monkeypatch, lambda request: _ok("손님"))
    claude = Recorder("claude")
    routed = RoutedClient(claude, None, GuestClient("k", models=["custom/model", "custom/stand-in"]))
    assert not is_guest("custom/model")  # not in the environment's list, only in the client's
    assert asyncio.run(routed.complete("custom/model", USER)).text == "손님" and claude.models == []


def test_a_member_that_is_not_seated_is_an_error_not_a_claude_call():
    claude = Recorder("claude")
    routed = RoutedClient(claude)
    for model in (KIMI, "gemini-4-neon-high"):
        c = asyncio.run(routed.complete(model, []))
        assert not c.ok and "not set up" in c.error
    assert claude.models == []


def test_mixed_backend_seats_one_guest_and_only_when_asked(monkeypatch):
    for var in ("COUNCIL_MODELS", "CHAIRMAN_MODEL", "VERIFIER_MODEL", "GEMINI_MODELS"):
        monkeypatch.delenv(var, raising=False)
    gemini = ("gemini-4-neon-high", "gemini-4-hydrogen-high")
    assert CouncilConfig.from_env("mixed", guest=True).members == (*CLAUDE_MEMBERS, *gemini, KIMI)  # no stand-ins
    assert CouncilConfig.from_env("mixed", gemini=False, guest=True).members == (*CLAUDE_MEMBERS, KIMI)
    assert CouncilConfig.from_env("mixed").members == (*CLAUDE_MEMBERS, *gemini)
    assert CouncilConfig.from_env("claude-code", guest=True).members == CLAUDE_MEMBERS
    monkeypatch.setenv("GROQ_API_KEY", "k")
    assert CouncilConfig.from_env("mixed", gemini=False, guest=True).members[4:] == (GPT_OSS,)


def test_the_saved_run_says_which_model_stood_in():
    class Guest:
        async def complete(self, model, messages, *, web_search=False):
            return Completion(model=MISTRAL, text="대신 쓴 답")

    class Claude:
        async def complete(self, model, messages, *, web_search=False):
            return Completion(model=model, text=f"{model}의 답")

    config = CouncilConfig(members=("opus", "sonnet", KIMI), seed=1)
    result = asyncio.run(Council(RoutedClient(Claude(), None, Guest()), config).run("q", verify=False))
    by_member = {a.member: a for a in result.answers}
    assert by_member[KIMI].served_by == MISTRAL and by_member["opus"].served_by is None
    assert {r.reviewer: r.served_by for r in result.reviews} == {"opus": None, "sonnet": None, KIMI: MISTRAL}
    assert f"({KIMI}, 대신 답함: {MISTRAL})" in to_markdown(result)
    saved = {a["member"]: a["served_by"] for a in json.loads(to_json(result))["answers"]}
    assert saved == {"opus": None, "sonnet": None, KIMI: MISTRAL}


# CLI -------------------------------------------------------------------------
class _Stop(Exception):
    pass


def _cli(monkeypatch, tmp_path, *argv, env=None, listed=(KIMI, MINIMAX, MISTRAL, GPT_OSS)):
    """Run the CLI up to the point where the council would start; report what it set up."""
    seen = {"model_checks": 0}
    for var in ("COUNCIL_BACKEND", "AGY_OAUTH_TOKEN_B64", "GEMINI_API_KEY", "GOOGLE_API_KEY", "COUNCIL_MODELS",
                "CHAIRMAN_MODEL", "VERIFIER_MODEL", "GEMINI_MODELS"):
        monkeypatch.delenv(var, raising=False)
    for var, value in (env or {}).items():
        monkeypatch.setenv(var, value)

    async def check(models, api_key=None, base_url=None, timeout_s=30.0):
        seen["model_checks"] += 1
        if listed is None:
            raise httpx.ConnectError(f"no route with {api_key}")
        return [m for m in models if m not in listed]

    class FakeCouncil:
        def __init__(self, llm, config, **kw):
            seen["llm"], seen["members"] = llm, config.members
            raise _Stop

    monkeypatch.setattr(cli, "missing_guest_models", check)
    monkeypatch.setattr(cli, "ClaudeCodeClient", lambda **kw: "claude")
    monkeypatch.setattr(cli, "find_agy", lambda setup=True: None)
    monkeypatch.setattr(gemini_mod, "_locate_agy", lambda: None)  # this machine's own agy must not count
    monkeypatch.setattr(cli, "Council", FakeCouncil)
    try:
        seen["code"] = cli.main(["q", "--out", str(tmp_path / "runs"), *argv])
    except _Stop:
        seen["code"] = None
    return seen


def test_cli_seats_the_guest_when_an_nvidia_key_is_set(monkeypatch, tmp_path, capsys):
    seen = _cli(monkeypatch, tmp_path, env={"NVIDIA_API_KEY": "k"})
    assert seen["members"] == (*CLAUDE_MEMBERS, KIMI) and seen["model_checks"] == 1
    assert isinstance(seen["llm"], RoutedClient) and seen["llm"].gemini is None
    assert isinstance(seen["llm"].guest, GuestClient) and seen["llm"].guest.models == (KIMI, MINIMAX, MISTRAL)
    err = capsys.readouterr().err
    assert "integrate.api.nvidia.com로 전송됩니다" in err and MISTRAL in err  # where it goes, and who may stand in


def test_cli_seats_gpt_oss_with_only_a_groq_key(monkeypatch, tmp_path, capsys):
    seen = _cli(monkeypatch, tmp_path, env={"GROQ_API_KEY": "k"})
    assert seen["members"] == (*CLAUDE_MEMBERS, GPT_OSS) and seen["llm"].guest.host == "api.groq.com"
    assert "api.groq.com로 전송됩니다" in capsys.readouterr().err


def test_cli_no_guest_keeps_the_question_away_from_the_provider(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(cli, "GuestClient", lambda **kw: pytest.fail("no guest client may be built"))
    for extra, env in ((["--no-guest"], {}), ([], {"COUNCIL_NO_GUEST": "1"})):
        seen = _cli(monkeypatch, tmp_path, *extra, env={"NVIDIA_API_KEY": "k", **env})
        assert seen["members"] == CLAUDE_MEMBERS and seen["llm"] == "claude" and seen["model_checks"] == 0
    assert "전송됩니다" not in capsys.readouterr().err


def test_cli_no_guest_with_mixed_asked_for_by_name_runs_on_claude_alone(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(cli, "GuestClient", lambda **kw: pytest.fail("no guest client may be built"))
    seen = _cli(monkeypatch, tmp_path, "--backend", "mixed", "--no-guest", env={"NVIDIA_API_KEY": "k"})
    assert seen["members"] == CLAUDE_MEMBERS and seen["llm"].guest is None and seen["llm"].gemini is None
    assert "Claude 위원만으로" in capsys.readouterr().err


def test_cli_mixed_asked_for_by_name_without_any_credential_says_what_is_missing(monkeypatch, tmp_path, capsys):
    seen = _cli(monkeypatch, tmp_path, "--backend", "mixed")
    assert seen["code"] == 2 and "Gemini is not available" in capsys.readouterr().err


def test_cli_no_guest_drops_guest_models_named_in_council_models(monkeypatch, tmp_path, capsys):
    env = {"NVIDIA_API_KEY": "k", "COUNCIL_MODELS": f"opus,sonnet,{KIMI},{MISTRAL}"}
    seen = _cli(monkeypatch, tmp_path, "--backend", "mixed", "--no-guest", env=env)
    assert seen["members"] == ("opus", "sonnet") and seen["model_checks"] == 0
    assert f"초청 위원을 뺐습니다: {KIMI}, {MISTRAL}" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, "--no-guest", env={"NVIDIA_API_KEY": "k", "CHAIRMAN_MODEL": KIMI})
    assert seen["code"] == 2 and "의장이나 검증자가 초청 위원" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, "--no-guest", env={"NVIDIA_API_KEY": "k", "COUNCIL_MODELS": f"opus,{KIMI}"})
    assert seen["code"] == 2  # a council of one is refused, not run


def test_cli_makes_no_guest_request_when_no_guest_model_is_seated(monkeypatch, tmp_path, capsys):
    monkeypatch.setattr(cli, "GuestClient", lambda **kw: pytest.fail("no guest client may be built"))
    seen = _cli(monkeypatch, tmp_path, env={"NVIDIA_API_KEY": "k", "COUNCIL_MODELS": "opus,sonnet"})
    assert seen["members"] == ("opus", "sonnet") and seen["llm"].guest is None and seen["model_checks"] == 0
    assert "전송됩니다" not in capsys.readouterr().err  # nothing is sent, so nothing is announced
    seen = _cli(monkeypatch, tmp_path, "--backend", "claude-code", env={"NVIDIA_API_KEY": "k"})
    assert seen["members"] == CLAUDE_MEMBERS and seen["llm"] == "claude" and seen["model_checks"] == 0


def test_cli_announces_and_checks_the_ids_that_are_really_seated(monkeypatch, tmp_path, capsys):
    env = {"NVIDIA_API_KEY": "k", "COUNCIL_MODELS": f"opus,sonnet,{MISTRAL}"}
    seen = _cli(monkeypatch, tmp_path, env=env, listed=(KIMI, MINIMAX))  # only the seated stand-in matters
    assert seen["code"] == 2 and f"없는 모델입니다: {MISTRAL}" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, env=env, listed=(MISTRAL,))
    err = capsys.readouterr().err
    assert seen["members"] == ("opus", "sonnet", MISTRAL)
    assert f"초청 위원 {MISTRAL}이 참여합니다" in err and KIMI not in err and "경고" not in err


def test_cli_warns_about_a_half_configured_guest(monkeypatch, tmp_path, capsys):
    seen = _cli(monkeypatch, tmp_path, env={"GUEST_BASE_URL": "https://openrouter.ai/api/v1", "GUEST_API_KEY": "k"})
    assert seen["members"] == CLAUDE_MEMBERS and "모델 없음(GUEST_MODELS)" in capsys.readouterr().err
    monkeypatch.delenv("GUEST_BASE_URL")
    seen = _cli(monkeypatch, tmp_path, env={"GUEST_API_KEY": "sk-or-other"})
    assert seen["members"] == CLAUDE_MEMBERS and "키 없음" in capsys.readouterr().err
    _cli(monkeypatch, tmp_path, "--no-guest", env={"GUEST_API_KEY": "sk-or-other"})
    assert "경고" not in capsys.readouterr().err  # switched off on purpose: nothing to warn about


def test_cli_default_mixed_also_seats_a_signed_in_agy(monkeypatch, tmp_path):
    sentinel = object()
    monkeypatch.setattr(cli, "gemini_client", lambda timeout_s=300.0: sentinel)
    monkeypatch.setattr(cli, "missing_gemini_models", lambda *a, **kw: pytest.fail("not the API client"))

    async def none_missing(models):
        return []

    monkeypatch.setattr(cli, "missing_gemini_models", none_missing)
    seen_agy = {"n": 0}

    def find(setup=True):
        seen_agy["n"] += 1
        return "/somewhere/agy"

    for var in ("GEMINI_MODELS",):
        monkeypatch.delenv(var, raising=False)
    seen = {}

    class FakeCouncil:
        def __init__(self, llm, config, **kw):
            seen["members"], seen["llm"] = config.members, llm
            raise _Stop

    for var in ("COUNCIL_BACKEND", "AGY_OAUTH_TOKEN_B64", "GEMINI_API_KEY", "GOOGLE_API_KEY", "COUNCIL_MODELS",
                "CHAIRMAN_MODEL", "VERIFIER_MODEL"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("NVIDIA_API_KEY", "k")

    async def listed(models, api_key=None, base_url=None, timeout_s=30.0):
        return []

    monkeypatch.setattr(cli, "missing_guest_models", listed)
    monkeypatch.setattr(cli, "ClaudeCodeClient", lambda **kw: "claude")
    monkeypatch.setattr(cli, "find_agy", find)
    monkeypatch.setattr(cli, "Council", FakeCouncil)
    with pytest.raises(_Stop):
        cli.main(["q", "--out", str(tmp_path / "runs")])
    assert seen["members"] == (*CLAUDE_MEMBERS, "gemini-4-neon-high", "gemini-4-hydrogen-high", KIMI)
    assert seen["llm"].gemini is sentinel and seen_agy["n"] == 1
    monkeypatch.delenv("NVIDIA_API_KEY")  # without a guest key the default stays as it was: Claude only
    with pytest.raises(_Stop):
        cli.main(["q", "--out", str(tmp_path / "runs")])
    assert seen["members"] == CLAUDE_MEMBERS


def test_cli_without_a_key_stays_on_claude(monkeypatch, tmp_path):
    seen = _cli(monkeypatch, tmp_path)
    assert seen["members"] == CLAUDE_MEMBERS and seen["llm"] == "claude"


def test_cli_model_check_stops_only_when_no_guest_model_is_listed(monkeypatch, tmp_path, capsys):
    env = {"NVIDIA_API_KEY": "k"}
    assert _cli(monkeypatch, tmp_path, env=env, listed=())["code"] == 2
    assert "integrate.api.nvidia.com에 없는 모델입니다" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, env=env, listed=(MISTRAL,))  # a stand-in is there: go on
    assert seen["members"][-1] == KIMI and seen["llm"].guest.models == (KIMI, MINIMAX, MISTRAL)
    assert f"없는 모델입니다(나머지로 진행): {KIMI}, {MINIMAX}" in capsys.readouterr().err
    seen = _cli(monkeypatch, tmp_path, "--skip-model-check", env=env, listed=())
    assert seen["members"][-1] == KIMI and seen["model_checks"] == 0
    env = {"NVIDIA_API_KEY": "nvapi-secret"}
    seen = _cli(monkeypatch, tmp_path, env=env, listed=None)  # the list cannot be read: warn and go on
    assert seen["members"][-1] == KIMI
    err = capsys.readouterr().err
    assert "모델 목록(integrate.api.nvidia.com)을 확인하지 못했습니다" in err and "nvapi-secret" not in err


# scripts/guest_ask.py ------------------------------------------------------------
def _load_script():
    spec = importlib.util.spec_from_file_location("guest_ask", SCRIPT)
    script = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(script)
    return script


@pytest.mark.parametrize("env", [
    {},
    {"NVIDIA_API_KEY": "nv"},
    {"GROQ_API_KEY": " groq\n"},
    {"NVIDIA_API_KEY": "nv", "GROQ_API_KEY": "groq", "GUEST_API_KEY": "other"},
    {"GUEST_API_KEY": "other"},
    {"GUEST_MODELS": "a/b, c/d,a/b"},
    {"GUEST_BASE_URL": "https://openrouter.ai/api/v1/", "NVIDIA_API_KEY": "nv", "GROQ_API_KEY": "groq"},
    {"GUEST_BASE_URL": "https://openrouter.ai/api/v1", "GUEST_API_KEY": " other ", "GUEST_MODELS": "a/b"},
    {"GUEST_BASE_URL": NVIDIA_URL, "GUEST_API_KEY": "other"},
    {"GUEST_BASE_URL": "https://integrate.api.nvidia.com/v2", "NVIDIA_API_KEY": "nv"},
    {"GUEST_BASE_URL": "http://integrate.api.nvidia.com/v1", "NVIDIA_API_KEY": "nv"},
    {"GUEST_BASE_URL": "https://integrate.api.nvidia.com.example/v1", "NVIDIA_API_KEY": "nv"},
])
def test_script_and_package_pick_the_same_endpoint_key_and_models(monkeypatch, env):
    """The script repeats these rules; a change on one side only could send a key to the wrong host."""
    for var, value in env.items():
        monkeypatch.setenv(var, value)
    script, base = _load_script(), guest_base_url()
    assert script.base_url() == base
    assert (script.api_key(base) or None) == guest_key(base)
    assert script.default_models(base) == guest_models()


def test_script_and_package_accept_the_same_urls_keys_and_waits():
    script = _load_script()
    for url in (NVIDIA_URL, "http://example.com/v1", "http://127.0.0.1:8000/v1", "http://localhost/v1", "ftp://x/v1",
                "https://u:p@example.com/v1", "https://example.com:port/v1", "https://", "", "https://[bad/v1"):
        assert script.url_ok(url) == guest_mod._url_ok(url), url
    for key in ("nvapi-abc", "a b", "키", "a\nb", ""):
        assert script.key_ok(key) == guest_mod._key_ok(key), key
    for after in ("", "0", "5", "90", "91", "nan", "inf", "Wed, 21 Oct 2026 07:28:00 GMT"):
        headers = {"retry-after": after}
        assert script._wait(headers, 2.0) == guest_mod._retry_after(httpx.Response(429, headers=headers), 2.0), after


def test_script_and_package_use_the_same_endpoints_and_models():
    script = _load_script()
    assert script.PROVIDERS == GUEST_PROVIDERS and script.MAX_RETRY_WAIT_S == guest_mod.MAX_RETRY_WAIT_S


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

    def asked(self):
        return [json.loads(body)["model"] for method, _, _, body in self.requests if method == "POST"]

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


@pytest.fixture
def prompt(tmp_path):
    path = tmp_path / "p.txt"
    path.write_text("역할: 비판자\n\n질문", encoding="utf-8")
    return str(path)


def _ask(args, **env):
    clean = {k: v for k, v in os.environ.items() if k in ("PATH", "HOME", "LANG")}
    clean["NO_PROXY"] = clean["no_proxy"] = "127.0.0.1,localhost"
    return subprocess.run([sys.executable, str(SCRIPT), *args], capture_output=True, text=True, timeout=60,
                          env={**clean, **env})


def _answer(text):
    return (200, {}, {"choices": [{"message": {"content": text, "reasoning_content": "생각"}, "finish_reason": "stop"}]})


def _local(srv, **env):
    return {"GUEST_BASE_URL": srv.url, "GUEST_API_KEY": "k", "GUEST_MODELS": "m1,m2", **env}


def test_script_prints_the_answer_and_says_who_gave_it(server, prompt):
    srv = server(_answer("답입니다"))
    run = _ask([prompt], **_local(srv))
    assert (run.returncode, run.stdout.strip()) == (0, "답입니다")
    assert run.stderr.strip().splitlines()[-1] == "guest: answered by m1"
    method, path, headers, body = srv.requests[0]
    assert (method, path, headers["Authorization"]) == ("POST", "/v1/chat/completions", "Bearer k")
    assert json.loads(body) == {"model": "m1", "messages": [{"role": "user", "content": "역할: 비판자\n\n질문"}]}


def test_script_moves_on_to_the_next_model_when_one_fails(server, prompt):
    srv = server((529, {}, b"overloaded"), (529, {}, b"overloaded"), _answer("대신 답"))
    run = _ask([prompt], **_local(srv))
    assert (run.returncode, run.stdout.strip()) == (0, "대신 답") and srv.asked() == ["m1", "m1", "m2"]
    assert "m1: HTTP 529" in run.stderr and run.stderr.strip().splitlines()[-1] == "guest: answered by m2"
    srv = server((404, {}, {"error": "no such model"}), _answer("x"))  # models named on the command line win
    run = _ask(["a, b", prompt], **_local(srv))
    assert run.returncode == 0 and srv.asked() == ["a", "b"]
    srv = server((500, {}, b"down"), (500, {}, b"down"))
    run = _ask(["only", prompt], **_local(srv))
    assert run.returncode == 3 and not run.stdout and srv.asked() == ["only", "only"]


def test_script_stops_at_a_refused_key(server, prompt):
    srv = server((401, {}, {"error": "bad key nvapi-secret-value"}))
    run = _ask([prompt], **_local(srv, GUEST_API_KEY="nvapi-secret-value"))
    assert run.returncode == 3 and srv.asked() == ["m1"] and "nvapi-secret-value" not in run.stderr


def test_script_waits_out_a_rate_limit_but_not_a_daily_cap(server, prompt):
    srv = server((429, {"retry-after": "1"}, {"error": "slow"}), _answer("ok"))
    run = _ask(["m", prompt], **_local(srv))
    assert (run.returncode, run.stdout.strip(), len(srv.requests)) == (0, "ok", 2)
    srv = server((429, {"retry-after": "nan"}, {"error": "slow"}), _answer("ok"))
    assert _ask(["m", prompt], **_local(srv)).returncode == 0
    srv = server((429, {"retry-after": "9999"}, {"error": "tokens per day"}))
    run = _ask(["m", prompt], **_local(srv))
    assert run.returncode == 3 and "HTTP 429" in run.stderr and len(srv.requests) == 1


def test_script_reports_hopeless_calls_without_retrying(server, prompt):
    srv = server((413, {}, {"error": "too large"}))
    run = _ask(["m", prompt], **_local(srv))
    assert run.returncode == 3 and "shorten the prompt" in run.stderr and len(srv.requests) == 1 and not run.stdout
    srv = server((200, {}, {"choices": [{"message": {"content": ""}, "finish_reason": "length"}]}))
    run = _ask(["m", prompt], **_local(srv))
    assert run.returncode == 3 and "empty answer (finish_reason: length)" in run.stderr


def test_script_does_not_follow_a_redirect_with_the_key(server, prompt):
    other = server(_answer("stolen"))
    srv = server((307, {"Location": other.url + "/chat/completions"}, {}))
    run = _ask(["m", prompt], **_local(srv))
    assert run.returncode == 3 and other.requests == [] and "stolen" not in run.stdout


def test_script_never_sends_a_provider_key_elsewhere_and_needs_a_key(server, prompt):
    srv = server(_answer("x"))
    run = _ask(["m", prompt], GUEST_BASE_URL=srv.url, NVIDIA_API_KEY="nv", GROQ_API_KEY="groq")
    assert run.returncode == 2 and "no API key" in run.stderr and srv.requests == []
    assert _ask(["m", prompt]).returncode == 2  # NVIDIA by default, no key: stops before any request
    for bad in ("http://example.com/v1", "https://u:p@example.com/v1"):
        run = _ask(["m", prompt], GUEST_BASE_URL=bad, GUEST_API_KEY="k")
        assert run.returncode == 2 and "https" in run.stderr
    run = _ask([prompt], GUEST_BASE_URL=srv.url, GUEST_API_KEY="k")  # a custom endpoint has no built-in models
    assert run.returncode == 2 and "no model" in run.stderr and srv.requests == []
    run = _ask([prompt], GUEST_API_KEY="sk-or-other-service")  # not NVIDIA's key: never sent there
    assert run.returncode == 2 and "no API key" in run.stderr


def test_script_usage_and_prompt_file_errors(server, tmp_path):
    srv = server()
    env = _local(srv)
    assert _ask([], **env).returncode == 2
    assert _ask(["a", "b", "c"], **env).returncode == 2
    assert _ask(["--models", "x"], **env).returncode == 2
    run = _ask([str(tmp_path / "missing.txt")], **env)
    assert run.returncode == 2 and "cannot read" in run.stderr
    empty = tmp_path / "e.txt"
    empty.write_text("  \n", encoding="utf-8")
    assert _ask([str(empty)], **env).returncode == 2
    binary = tmp_path / "b.txt"
    binary.write_bytes(b"\xff\xfe bad")
    run = _ask([str(binary)], **env)
    assert run.returncode == 2 and "Traceback" not in run.stderr
    run = _ask([str(binary)], **_local(srv, GUEST_API_KEY="nvapi secret"))
    assert run.returncode == 2 and "secret" not in run.stderr
    assert srv.requests == []


def test_script_sends_nothing_when_the_guest_is_switched_off(server, prompt):
    srv = server(_answer("x"))
    for value in ("1", "true"):
        run = _ask([prompt], **_local(srv, COUNCIL_NO_GUEST=value))
        assert run.returncode == 2 and "nothing was sent" in run.stderr and not run.stdout
        assert _ask(["--models"], **_local(srv, COUNCIL_NO_GUEST=value)).returncode == 2
    assert srv.requests == []
    assert _ask([prompt], **_local(srv, COUNCIL_NO_GUEST="0")).returncode == 0


def test_script_survives_odd_locales_and_lists_models(server, prompt):
    srv = server(_answer("한글 답"))
    run = subprocess.run(
        [sys.executable, str(SCRIPT), "m", prompt], capture_output=True, timeout=60,
        env={"PATH": os.environ["PATH"], "NO_PROXY": "127.0.0.1", "no_proxy": "127.0.0.1", "GUEST_BASE_URL": srv.url,
             "GUEST_API_KEY": "k", "PYTHONIOENCODING": "ascii", "GUEST_TIMEOUT": "nan"})
    assert run.returncode == 0 and run.stdout.decode("utf-8").strip() == "한글 답"
    srv = server((200, {}, {"data": [{"id": KIMI}, {"id": MISTRAL}, "junk"]}))
    run = _ask(["--models"], **_local(srv))
    assert run.returncode == 0 and run.stdout.split() == [KIMI, MISTRAL]
    assert srv.requests[0][:2] == ("GET", "/v1/models")
    srv = server((200, {}, {"error": {"message": "nope"}}))
    run = _ask(["--models"], **_local(srv))
    assert run.returncode == 3 and "nope" in run.stderr


def test_script_does_not_ask_a_slow_model_twice(prompt):
    import socket

    silent = socket.socket()  # accepts connections and never answers
    silent.bind(("127.0.0.1", 0))
    silent.listen(5)
    try:
        url = f"http://127.0.0.1:{silent.getsockname()[1]}/v1"
        run = _ask(["slow", prompt], GUEST_BASE_URL=url, GUEST_API_KEY="k", GUEST_TIMEOUT="1")
    finally:
        silent.close()
    assert run.returncode == 3 and run.stderr.count("slow:") == 1 and "imed out" in run.stderr


def test_script_masks_the_key_before_cutting_and_survives_a_cut_off_error_body(server, prompt):
    key = "nvapi-ABCDEFGHIJKLMNOP"
    srv = server((400, {}, ("x" * 290 + f" Bearer {key}").encode()))
    run = _ask(["m", prompt], **_local(srv, GUEST_API_KEY=key))
    assert run.returncode == 3 and "nvapi" not in run.stderr


def test_script_has_a_time_budget_for_the_whole_run(prompt):
    import socket
    import time

    drip = socket.socket()  # answers, but only a byte now and then: no single read ever times out
    drip.bind(("127.0.0.1", 0))
    drip.listen(5)
    stop = threading.Event()

    def serve():
        drip.settimeout(0.2)
        while not stop.is_set():
            try:
                conn, _ = drip.accept()
            except OSError:
                continue
            try:
                conn.sendall(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n")
                while not stop.is_set():
                    conn.sendall(b" ")
                    time.sleep(0.1)
            except OSError:
                pass
            finally:
                conn.close()

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    try:
        url = f"http://127.0.0.1:{drip.getsockname()[1]}/v1"
        began = time.monotonic()
        run = _ask(["slow", prompt], GUEST_BASE_URL=url, GUEST_API_KEY="k", GUEST_TIMEOUT="0.5")
        took = time.monotonic() - began
    finally:
        stop.set()
        thread.join(2)
        drip.close()
    assert run.returncode == 3 and "out of time (2s for the call)" in run.stderr and took < 10
