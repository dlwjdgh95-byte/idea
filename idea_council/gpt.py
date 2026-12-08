"""Call a GPT model, so the council can seat an OpenAI-lineage member without paying.

What is free (checked 2026-12-08):

* GitHub Models, the route first planned, was retired on 2026-07-30 (docs.github.com/en/github-models).
* OpenRouter lists no free OpenAI model, and OpenAI's own API has no free tier for its current models.
* Groq's free plan serves OpenAI's open-weight ``openai/gpt-oss-120b`` (30 requests and 8,000 tokens
  a minute, 1,000 requests and 200,000 tokens a day, per organization; console.groq.com/docs/rate-limits).

So the default is gpt-oss-120b on Groq with ``GROQ_API_KEY``. It is OpenAI's open model, not a current
GPT. Any OpenAI-compatible chat-completions endpoint works instead: set ``GPT_BASE_URL``,
``GPT_API_KEY`` and ``GPT_MODELS`` (for example OpenRouter with a paid ``openai/...`` id).

The question and its context leave for that provider, so the CLI has ``--no-gpt`` for private topics.
``scripts/gpt_ask.py`` is the same call without dependencies, for the in-session council skill.
"""

from __future__ import annotations

import asyncio
import math
import os
from typing import Any
from urllib.parse import urlsplit

import httpx

from .config import gpt_models
from .llm import Completion, _parse_response

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
MAX_RETRY_WAIT_S = 90.0  # Groq's per-minute windows clear within a minute; never wait much longer


def gpt_base_url() -> str:
    return (os.environ.get("GPT_BASE_URL") or GROQ_BASE_URL).strip().rstrip("/")


def _is_groq(base_url: str) -> bool:
    return urlsplit(base_url).hostname == "api.groq.com"


def _url_ok(base_url: str) -> bool:
    """https only, so the key is never sent in the clear (plain http is allowed for a local test server)."""
    try:
        parts = urlsplit(base_url)
        parts.port  # noqa: B018 - raises ValueError on a port that is not a number
    except ValueError:
        return False
    if parts.username or parts.password or not parts.hostname:
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost"))


def gpt_key(base_url: str | None = None) -> str | None:
    """``GPT_API_KEY``, or ``GROQ_API_KEY`` when the endpoint is Groq's (a Groq key never goes to another host)."""
    base = base_url or gpt_base_url()
    key = (os.environ.get("GPT_API_KEY") or "").strip()  # a pasted key often carries a space or newline
    if not key and _is_groq(base):
        key = (os.environ.get("GROQ_API_KEY") or "").strip()
    return key or None


def _key_ok(key: str) -> bool:
    """A key that can go in a header as is. Anything else would fail inside the HTTP library, whose
    error text quotes the header (and so the key) into the saved run."""
    return key.isascii() and key.isprintable() and " " not in key


def gpt_available() -> bool:
    """Whether a GPT credential is configured (cheap check, no network)."""
    return bool(gpt_key())


def is_gpt(model: str) -> bool:
    return model in gpt_models() or model.startswith(("openai/", "gpt-"))


def _retry_after(resp: httpx.Response, fallback: float) -> float | None:
    """Seconds to wait before the next try; None when the limit clears too late to wait for (a daily cap)."""
    try:
        wait = float(resp.headers.get("retry-after", ""))
    except ValueError:
        return fallback
    if not math.isfinite(wait):
        return fallback
    return None if wait > MAX_RETRY_WAIT_S else max(wait, 1.0)


def _http_error(resp: httpx.Response) -> str:
    if resp.status_code == 413:
        return "HTTP 413: the request is larger than the provider's per-minute token limit; shorten the prompt"
    return f"HTTP {resp.status_code}: {resp.text[:300]}"


async def missing_gpt_models(
    models: tuple[str, ...] | list[str],
    api_key: str | None = None,
    base_url: str | None = None,
    timeout_s: float = 30.0,
) -> list[str]:
    """GPT ids the endpoint does not list. Raises httpx.HTTPError if the list is unreachable."""
    base = base_url or gpt_base_url()
    key = api_key or gpt_key(base)
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        resp = await client.get(f"{base}/models", headers={"Authorization": f"Bearer {key or ''}"})
        resp.raise_for_status()
        try:
            data = resp.json()
        except ValueError as exc:
            raise httpx.DecodingError("model list is not JSON") from exc
    rows = data.get("data") if isinstance(data, dict) else None
    listed = {m.get("id") for m in rows or [] if isinstance(m, dict)}
    return [m for m in models if is_gpt(m) and m not in listed]


class GptClient:
    """An :class:`idea_council.llm.LLM` backed by an OpenAI-compatible chat-completions endpoint.

    ``web_search`` is ignored: GPT only sits on the council as a member, and
    the fact-check gate stays with the Claude verifier.
    """

    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        timeout_s: float = 180.0,
        max_retries: int = 3,
        max_concurrency: int = 1,
    ) -> None:
        self.base_url = (base_url or gpt_base_url()).rstrip("/")
        if not _url_ok(self.base_url):
            raise RuntimeError("GPT_BASE_URL must be an https URL without credentials in it")
        self.api_key = (api_key or "").strip() or gpt_key(self.base_url)
        if not self.api_key:
            raise RuntimeError(
                "GROQ_API_KEY is not set" if _is_groq(self.base_url)
                else "GPT_API_KEY is not set (GROQ_API_KEY is only used with Groq's endpoint)"
            )
        if not _key_ok(self.api_key):
            raise RuntimeError("the GPT API key has spaces or characters a key cannot have; paste it again")
        self.timeout_s = timeout_s
        self.max_retries = max(1, max_retries)
        # One call at a time: the free plan counts tokens per minute, and two prompts at once can pass it.
        self._semaphore = asyncio.Semaphore(max(1, max_concurrency))

    @property
    def host(self) -> str:
        return urlsplit(self.base_url).hostname or self.base_url

    def _safe(self, text: str) -> str:
        """Error text goes into the saved run, so the key must never be in it."""
        return text.replace(self.api_key, "***")

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        payload = {"model": model, "messages": messages}
        headers = {"Authorization": f"Bearer {self.api_key}"}
        delay = 2.0
        last_error = "unknown error"
        async with self._semaphore, httpx.AsyncClient(timeout=self.timeout_s) as client:
            for attempt in range(self.max_retries):
                wait: float | None = delay
                try:
                    # wait_for bounds the whole call; httpx's own timeout only bounds each read.
                    resp = await asyncio.wait_for(
                        client.post(f"{self.base_url}/chat/completions", json=payload, headers=headers),
                        self.timeout_s,
                    )
                except asyncio.TimeoutError:
                    last_error = f"timed out after {self.timeout_s:.0f}s"
                except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
                    last_error = self._safe(f"{type(exc).__name__}: {exc}")
                else:
                    if resp.status_code == 200:
                        completion = _parse_response(model, resp)
                        if completion.ok and completion.text.strip():
                            return completion
                        last_error = self._safe(completion.error or "empty answer")
                    else:
                        last_error = self._safe(_http_error(resp))
                        if resp.status_code not in (408, 429) and resp.status_code < 500:
                            break  # bad key, bad model id, request too large: the same call fails again
                        if resp.status_code == 429:
                            wait = _retry_after(resp, delay)  # the limit says when it clears
                            if wait is None:
                                break  # a daily cap: waiting a minute will not help
                if attempt + 1 < self.max_retries:
                    await asyncio.sleep(wait)
                    delay *= 2
        return Completion(model=model, text="", error=last_error)
