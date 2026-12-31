import asyncio

import httpx
import pytest
from helpers import no_sleep

from idea_council.gemini import GeminiClient
from idea_council.llm import OpenRouterClient, _parse_response

REQ = httpx.Request("POST", "https://openrouter.ai/api/v1/chat/completions")


def test_bad_bodies_become_errors_not_exceptions():
    assert _parse_response("m", httpx.Response(200, text="<html>gateway</html>", request=REQ)).error
    assert _parse_response("m", httpx.Response(200, json={"error": {"message": "upstream"}}, request=REQ)).error
    choice_error = {"choices": [{"error": {"message": "x"}, "message": {"content": ""}}]}
    assert _parse_response("m", httpx.Response(200, json=choice_error, request=REQ)).error


def test_good_body_is_parsed():
    body = {"choices": [{"message": {"content": [{"type": "text", "text": "안녕"}]}}]}
    c = _parse_response("m", httpx.Response(200, json=body, request=REQ))
    assert c.ok and c.text == "안녕"


_REAL_ASYNC_CLIENT = httpx.AsyncClient
OPENROUTER_OK = {"choices": [{"message": {"content": "ok"}}]}
GEMINI_OK = {"candidates": [{"content": {"parts": [{"text": "ok"}]}}]}


def _script(monkeypatch, replies):
    """Answer each request with the next reply; return the requests seen and the waits in between."""
    seen = []

    def handler(request):
        seen.append(request)
        reply = replies[len(seen) - 1]
        if isinstance(reply, Exception):
            raise reply
        return httpx.Response(reply[0], json=reply[1])

    monkeypatch.setattr(
        httpx, "AsyncClient", lambda **kw: _REAL_ASYNC_CLIENT(transport=httpx.MockTransport(handler), **kw))
    return seen, no_sleep(monkeypatch)


@pytest.mark.parametrize(("client", "good"), [(OpenRouterClient, OPENROUTER_OK), (GeminiClient, GEMINI_OK)])
def test_api_clients_retry_only_what_can_get_better(monkeypatch, client, good):
    ask = [{"role": "user", "content": "q"}]
    seen, waits = _script(monkeypatch, [(503, {}), httpx.ConnectError("down"), (200, good)])
    assert asyncio.run(client("k").complete("m", ask)).text == "ok"
    assert len(seen) == 3 and waits == [2.0, 4.0]
    seen, waits = _script(monkeypatch, [(200, {"error": "upstream"}), (429, {}), (500, {})])
    assert asyncio.run(client("k").complete("m", ask)).error.startswith("HTTP 500")  # the last error is reported
    assert len(seen) == 3 and waits == [2.0, 4.0]  # no wait after the last try
    seen, waits = _script(monkeypatch, [(400, {})])
    assert asyncio.run(client("k").complete("m", ask)).error.startswith("HTTP 400")
    assert len(seen) == 1 and waits == []


def test_a_blocked_gemini_prompt_is_not_sent_again(monkeypatch):
    seen, _ = _script(monkeypatch, [(200, {"promptFeedback": {"blockReason": "SAFETY"}})])
    c = asyncio.run(GeminiClient("k").complete("gemini-x", [{"role": "user", "content": "q"}]))
    assert c.error == "prompt blocked: SAFETY" and len(seen) == 1
