"""Minimal async chat client for OpenRouter, plus the protocol the council uses.

Web search uses OpenRouter's ``openrouter:web_search`` server tool, which the
OpenRouter docs list as the recommended replacement for the deprecated
``:online`` suffix and ``web`` plugin.
"""

from __future__ import annotations

import asyncio
import os
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import Any, Protocol

import httpx

OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions"
OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models"


@dataclass
class Completion:
    model: str
    text: str
    error: str | None = None

    @property
    def ok(self) -> bool:
        return self.error is None


class LLM(Protocol):
    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion: ...


def _content_text(content: Any) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):  # some providers return content parts
        return "".join(
            part["text"] for part in content if isinstance(part, dict) and isinstance(part.get("text"), str)
        )
    return ""


def _parse_response(model: str, resp: httpx.Response) -> Completion:
    """Turn a 200 response into a Completion; bad bodies become errors, never exceptions."""
    try:
        data = resp.json()
    except ValueError:
        return Completion(model=model, text="", error=f"non-JSON response: {resp.text[:300]}")
    if not isinstance(data, dict):
        return Completion(model=model, text="", error="unexpected response shape")
    if data.get("error"):  # OpenRouter can report upstream failures inside a 200
        return Completion(model=model, text="", error=f"provider error: {str(data['error'])[:300]}")
    choices = data.get("choices")
    choice = choices[0] if isinstance(choices, list) and choices else {}
    if not isinstance(choice, dict):
        return Completion(model=model, text="", error="unexpected choice shape")
    if choice.get("error"):
        return Completion(model=model, text="", error=f"provider error: {str(choice['error'])[:300]}")
    message = choice.get("message")
    if not isinstance(message, dict):
        return Completion(model=model, text="", error="unexpected message shape")
    return Completion(model=model, text=_content_text(message.get("content")))


async def with_retries(ask: Callable[[], Awaitable[tuple[Completion, bool]]], max_retries: int) -> Completion:
    """Call ``ask`` until it gives an answer, waiting 2 s, 4 s, ... in between.

    ``ask`` returns (completion, whether a failure is worth another try). The guest member has its own
    loop (:mod:`idea_council.guest`): it also follows ``retry-after`` and a time budget.
    """
    delay = 2.0
    completion, again = await ask()
    for _ in range(max_retries - 1):
        if completion.ok or not again:
            break
        await asyncio.sleep(delay)
        delay *= 2
        completion, again = await ask()
    return completion


def retryable_status(status: int) -> bool:
    """Time-outs, rate limits and server trouble; a bad key, model id or request fails the same way again."""
    return status in (408, 429) or status >= 500


async def post_once(
    client: httpx.AsyncClient,
    url: str,
    payload: dict[str, Any],
    headers: dict[str, str],
    model: str,
    parse: Callable[[str, httpx.Response], Completion],
) -> tuple[Completion, bool]:
    """One chat request, in the shape :func:`with_retries` expects. ``parse`` reads a 200 response."""
    try:
        resp = await client.post(url, json=payload, headers=headers)
    except httpx.HTTPError as exc:
        return Completion(model=model, text="", error=f"{type(exc).__name__}: {exc}"), True
    if resp.status_code == 200:
        return parse(model, resp), True  # an error inside a 200 is often a transient upstream one
    error = f"HTTP {resp.status_code}: {resp.text[:300]}"
    return Completion(model=model, text="", error=error), retryable_status(resp.status_code)


def model_list_json(resp: httpx.Response) -> Any:
    """The body of a model-list response. Raises httpx.HTTPError when it is refused or not JSON."""
    resp.raise_for_status()
    try:
        return resp.json()
    except ValueError as exc:
        raise httpx.DecodingError("model list is not JSON") from exc


async def missing_models(models: tuple[str, ...] | list[str], timeout_s: float = 30.0) -> list[str]:
    """Return the model ids OpenRouter does not list. Raises httpx.HTTPError if the list is unreachable."""
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        data = model_list_json(await client.get(OPENROUTER_MODELS_URL))
        listed = {m.get("id") for m in (data.get("data") if isinstance(data, dict) else None) or [] if isinstance(m, dict)}
    return [m for m in models if m not in listed]


class OpenRouterClient:
    def __init__(
        self,
        api_key: str | None = None,
        *,
        timeout_s: float = 180.0,
        max_retries: int = 3,
        web_search_max_results: int = 5,
    ) -> None:
        self.api_key = api_key or os.environ.get("OPENROUTER_API_KEY")
        if not self.api_key:
            raise RuntimeError("OPENROUTER_API_KEY is not set")
        self.timeout_s = timeout_s
        self.max_retries = max_retries
        self.web_search_max_results = web_search_max_results

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        payload: dict[str, Any] = {"model": model, "messages": messages}
        if web_search:
            payload["tools"] = [
                {
                    "type": "openrouter:web_search",
                    "parameters": {"max_results": self.web_search_max_results},
                }
            ]
        headers = {"Authorization": f"Bearer {self.api_key}"}
        async with httpx.AsyncClient(timeout=self.timeout_s) as client:
            return await with_retries(
                lambda: post_once(client, OPENROUTER_URL, payload, headers, model, _parse_response), self.max_retries
            )
