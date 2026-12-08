"""Seat a guest member from a third vendor through a free OpenAI-compatible endpoint.

What is free (checked 2026-12-08):

* NVIDIA's API catalog (build.nvidia.com, ``NVIDIA_API_KEY``) serves Kimi K3.1 Pro, the strongest
  open-weight model on the Artificial Analysis index (47, against 28 for GPT-6 Luna and 4 for
  gpt-oss-120b). It is a trial service and is often overloaded, so MiniMax M3.1 Flash and Mistral
  Large 4, on the same key, stand in when it fails.
* Groq's free plan (``GROQ_API_KEY``) serves OpenAI's open-weight gpt-oss-120b: steady but weak.
* No current GPT is free: GitHub Models was retired on 2026-07-30, OpenRouter lists no free OpenAI
  model, and Mistral's free mode has no API.

The endpoint is the first of those whose key is set. Any other OpenAI-compatible endpoint works
with ``GUEST_BASE_URL``, ``GUEST_API_KEY`` and ``GUEST_MODELS`` (the first model is the member, the
rest stand in for it in order).

The question and its context leave for that provider, so the CLI has ``--no-guest`` for private
topics. ``scripts/guest_ask.py`` is the same call without dependencies, for the in-session skill.
"""

from __future__ import annotations

import asyncio
import math
import os
import time
from typing import Any
from urllib.parse import urlsplit

import httpx

from .config import GUEST_PROVIDERS, guest_base_url, guest_models
from .llm import Completion, _parse_response

MAX_RETRY_WAIT_S = 90.0  # per-minute limits clear within a minute; a longer wait means a daily cap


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


def _provider_key_var(base_url: str) -> str | None:
    """The key variable of a known free endpoint; matched on scheme and host, so a look-alike gets nothing."""
    try:
        parts = urlsplit(base_url)
    except ValueError:
        return None
    for url, key_var, _ in GUEST_PROVIDERS:
        known = urlsplit(url)
        if parts.scheme == known.scheme and parts.hostname == known.hostname:
            return key_var
    return None


def guest_key(base_url: str | None = None) -> str | None:
    """The key for this endpoint. A known endpoint gets its own key (an NVIDIA or Groq key never goes
    to another host). ``GUEST_API_KEY`` belongs to the endpoint named in ``GUEST_BASE_URL``: without
    that variable it is not sent to NVIDIA or Groq, where a key for some other service would only
    be refused after it had been disclosed."""
    base = base_url or guest_base_url()
    custom = (os.environ.get("GUEST_API_KEY") or "").strip()  # a pasted key often carries a space or newline
    key_var = _provider_key_var(base)
    if key_var:
        own = (os.environ.get(key_var) or "").strip()
        return own or (custom if (os.environ.get("GUEST_BASE_URL") or "").strip() else "") or None
    return custom or None


def _key_ok(key: str) -> bool:
    """A key that can go in a header as is. Anything else would fail inside the HTTP library, whose
    error text quotes the header (and so the key) into the saved run."""
    return key.isascii() and key.isprintable() and " " not in key


def guest_available() -> bool:
    """Whether a guest credential and model are configured (cheap check, no network)."""
    return bool(guest_key() and guest_models())


def is_guest(model: str) -> bool:
    return model in guest_models()


def _retry_after(resp: httpx.Response, fallback: float) -> float | None:
    """Seconds to wait before the next try; None when the limit clears too late to wait for (a daily cap)."""
    try:
        wait = float(resp.headers.get("retry-after", ""))
    except ValueError:
        return fallback
    if not math.isfinite(wait):
        return fallback
    return None if wait > MAX_RETRY_WAIT_S else max(wait, 1.0)


def _http_error(resp: httpx.Response, key: str) -> str:
    if resp.status_code == 413:
        return "HTTP 413: the request is larger than the provider's per-minute token limit; shorten the prompt"
    return f"HTTP {resp.status_code}: {resp.text.replace(key, '***')[:300]}"  # mask first, then cut


async def missing_guest_models(
    models: tuple[str, ...] | list[str],
    api_key: str | None = None,
    base_url: str | None = None,
    timeout_s: float = 30.0,
) -> list[str]:
    """The ids among ``models`` that the endpoint does not list. Raises httpx.HTTPError if the list is unreachable."""
    base = base_url or guest_base_url()
    key = api_key or guest_key(base)
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        try:
            resp = await asyncio.wait_for(
                client.get(f"{base}/models", headers={"Authorization": f"Bearer {key or ''}"}), timeout_s
            )
        except asyncio.TimeoutError as exc:
            raise httpx.ReadTimeout(f"model list timed out after {timeout_s:.0f}s") from exc
        resp.raise_for_status()
        try:
            data = resp.json()
        except ValueError as exc:
            raise httpx.DecodingError("model list is not JSON") from exc
    rows = data.get("data") if isinstance(data, dict) else None
    if not isinstance(rows, list):  # not a model list at all: say so instead of calling every model missing
        raise httpx.DecodingError("model list has an unexpected shape")
    listed = {m["id"] for m in rows if isinstance(m, dict) and isinstance(m.get("id"), str)}
    return [m for m in models if m not in listed]


class GuestClient:
    """An :class:`idea_council.llm.LLM` backed by an OpenAI-compatible chat-completions endpoint.

    A call for the seated member (``models[0]``) falls back to the other models in order when it
    fails; the returned ``Completion.model`` names the model that actually answered. ``web_search``
    is ignored: the guest only sits on the council as a member, and the fact-check gate stays with
    the Claude verifier.
    """

    def __init__(
        self,
        api_key: str | None = None,
        *,
        base_url: str | None = None,
        models: tuple[str, ...] | list[str] | None = None,
        timeout_s: float = 180.0,
        max_retries: int = 2,
        max_concurrency: int = 1,
    ) -> None:
        self.base_url = (base_url or guest_base_url()).rstrip("/")
        if not _url_ok(self.base_url):
            raise RuntimeError("GUEST_BASE_URL must be an https URL without credentials in it")
        self.api_key = (api_key or "").strip() or guest_key(self.base_url)
        if not self.api_key:
            key_var = _provider_key_var(self.base_url)
            raise RuntimeError(
                f"{key_var} is not set" if key_var
                else "GUEST_API_KEY is not set (NVIDIA_API_KEY and GROQ_API_KEY are only used with their own endpoints)"
            )
        if not _key_ok(self.api_key):
            raise RuntimeError("the guest API key has spaces or characters a key cannot have; paste it again")
        self.models = tuple(dict.fromkeys(models if models is not None else guest_models()))
        if not self.models:
            raise RuntimeError("GUEST_MODELS is not set (needed with a GUEST_BASE_URL that has no built-in list)")
        self.timeout_s = timeout_s
        self.budget_s = 3 * timeout_s  # for one call, stand-ins and waits included
        self.max_retries = max(1, max_retries)
        # One call at a time: free plans count requests and tokens per minute.
        self._semaphore = asyncio.Semaphore(max(1, max_concurrency))
        self._last_good: str | None = None

    @property
    def host(self) -> str:
        return urlsplit(self.base_url).hostname or self.base_url

    def _safe(self, text: str) -> str:
        """Error text goes into the saved run, so the key must never be in it."""
        return text.replace(self.api_key, "***")

    def chain(self, model: str) -> tuple[str, ...]:
        """The models to try for ``model``: the seated member brings its stand-ins, any other id goes alone.

        Once a stand-in has answered, later calls start from it (the review comes minutes after the
        draft, and the member that was down then is probably still down), then try the rest."""
        if model != self.models[0]:
            return (model,)
        start = self.models.index(self._last_good) if self._last_good in self.models else 0
        return self.models[start:] + self.models[:start]

    async def _ask(
        self, client: httpx.AsyncClient, model: str, messages: list[dict[str, Any]], deadline: float
    ) -> tuple[Completion, bool]:
        """One model, with retries, inside the call's time budget. Returns (completion, hopeless):
        hopeless means no other model can do better either (the key was refused, or time is up)."""
        payload = {"model": model, "messages": messages}
        headers = {"Authorization": f"Bearer {self.api_key}"}
        delay = 2.0
        last_error = "unknown error"
        for attempt in range(self.max_retries):
            wait: float | None = delay
            left = deadline - time.monotonic()
            if left <= 0:
                return Completion(model=model, text="", error=f"out of time ({self.budget_s:.0f}s for the call)"), True
            limit = min(self.timeout_s, left)
            try:
                # wait_for bounds the whole call; httpx's own timeout only bounds each read.
                resp = await asyncio.wait_for(
                    client.post(f"{self.base_url}/chat/completions", json=payload, headers=headers), limit
                )
            except asyncio.TimeoutError:
                last_error = f"timed out after {limit:.0f}s"
                break  # a stand-in is a better use of the next minutes than the same slow model
            except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
                last_error = self._safe(f"{type(exc).__name__}: {exc}")
            else:
                if resp.status_code == 200:
                    completion = _parse_response(model, resp)
                    if completion.ok and completion.text.strip():
                        return completion, False
                    last_error = self._safe(completion.error or "empty answer")
                else:
                    last_error = _http_error(resp, self.api_key)
                    if resp.status_code in (401, 403):
                        return Completion(model=model, text="", error=last_error), True
                    if resp.status_code not in (408, 429) and resp.status_code < 500:
                        break  # bad model id, request too large: the same call fails again
                    if resp.status_code == 429:
                        wait = _retry_after(resp, delay)  # the limit says when it clears
                        if wait is None:
                            break  # a daily cap: waiting a minute will not help
            if attempt + 1 < self.max_retries:
                if wait >= deadline - time.monotonic():
                    break  # no time left to wait and ask again
                await asyncio.sleep(wait)
                delay *= 2
        return Completion(model=model, text="", error=last_error), False

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        errors: list[str] = []
        async with self._semaphore, httpx.AsyncClient(timeout=self.timeout_s) as client:
            deadline = time.monotonic() + self.budget_s
            for candidate in self.chain(model):
                completion, hopeless = await self._ask(client, candidate, messages, deadline)
                if completion.ok:
                    if model == self.models[0]:
                        self._last_good = candidate
                    return completion
                errors.append(f"{candidate}: {completion.error}")
                if hopeless:
                    break
        return Completion(model=model, text="", error="; ".join(errors))
