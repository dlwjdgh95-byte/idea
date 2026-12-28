"""Call Gemini, so the council can seat a non-Claude member.

Two ways in, tried in this order:

* :class:`AgyClient` runs the Antigravity CLI (``agy -p``) signed in with the
  OAuth token in ``AGY_OAUTH_TOKEN_B64``, the same way the Miner repo's
  ``final_polish.py`` does. No API key needed. ``scripts/agy_setup.sh``
  installs ``agy`` and restores the token.
* :class:`GeminiClient` calls the REST ``generateContent`` endpoint with an
  API key from ``GEMINI_API_KEY`` (or ``GOOGLE_API_KEY``). Web search uses
  Gemini's ``google_search`` grounding tool.
"""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Any

import httpx

from .claude_code import render_messages
from .guest import is_guest
from .llm import Completion, model_list_json, post_once, with_retries
from .process import run_cli

GEMINI_API = "https://generativelanguage.googleapis.com/v1beta"
KEY_VARS: tuple[str, ...] = ("GEMINI_API_KEY", "GOOGLE_API_KEY")


def gemini_key() -> str | None:
    for var in KEY_VARS:
        if os.environ.get(var):
            return os.environ[var]
    return None


def is_gemini(model: str) -> bool:
    return model.startswith("gemini")


_EFFORT_SUFFIX = re.compile(r"-(?:low|medium|high|xhigh)$")


def api_model_id(model: str) -> str:
    """The Gemini API id for an agy id: agy appends a reasoning level (``gemini-4-neon-high``), the API does not."""
    return _EFFORT_SUFFIX.sub("", model)


def to_gemini_request(messages: list[dict[str, Any]], *, web_search: bool) -> dict[str, Any]:
    """Chat messages -> a generateContent body (system turns become ``systemInstruction``)."""
    system = "\n\n".join(str(m.get("content", "")) for m in messages if m.get("role") == "system")
    contents = [
        {"role": "model" if m.get("role") == "assistant" else "user", "parts": [{"text": str(m.get("content", ""))}]}
        for m in messages
        if m.get("role") != "system"
    ]
    body: dict[str, Any] = {"contents": contents}
    if system:
        body["systemInstruction"] = {"parts": [{"text": system}]}
    if web_search:
        body["tools"] = [{"google_search": {}}]
    return body


def parse_gemini_response(model: str, data: Any) -> Completion:
    """Turn a generateContent body into a Completion; anything unexpected becomes an error, never an exception."""
    if not isinstance(data, dict):
        return Completion(model=model, text="", error="unexpected response shape")
    if data.get("error"):
        return Completion(model=model, text="", error=f"provider error: {str(data['error'])[:300]}")
    feedback = data.get("promptFeedback")
    if isinstance(feedback, dict) and feedback.get("blockReason"):
        return Completion(model=model, text="", error=f"prompt blocked: {feedback['blockReason']}")
    candidates = data.get("candidates")
    cand = candidates[0] if isinstance(candidates, list) and candidates else None
    if not isinstance(cand, dict):
        return Completion(model=model, text="", error="no candidates in response")
    content = cand.get("content") if isinstance(cand.get("content"), dict) else {}
    parts = content.get("parts") if isinstance(content.get("parts"), list) else []
    text = "".join(
        p["text"] for p in parts if isinstance(p, dict) and isinstance(p.get("text"), str) and not p.get("thought")
    )
    if not text:
        reason = cand.get("finishReason") or "empty"
        return Completion(model=model, text="", error=f"no text in response (finishReason: {reason})")
    return Completion(model=model, text=text)


def _read_response(model: str, resp: httpx.Response) -> Completion:
    try:
        return parse_gemini_response(model, resp.json())
    except ValueError:
        return Completion(model=model, text="", error=f"non-JSON response: {resp.text[:300]}")


async def missing_gemini_models(
    models: tuple[str, ...] | list[str], api_key: str | None = None, timeout_s: float = 30.0
) -> list[str]:
    """Gemini ids the API does not list for this key. Raises httpx.HTTPError if the list is unreachable."""
    key = api_key or gemini_key()
    listed: set[str] = set()
    page: str | None = None
    async with httpx.AsyncClient(timeout=timeout_s) as client:
        while True:
            params = {"pageSize": "1000", **({"pageToken": page} if page else {})}
            resp = await client.get(f"{GEMINI_API}/models", params=params, headers={"x-goog-api-key": key or ""})
            data = model_list_json(resp)
            for m in data.get("models") or []:
                if isinstance(m, dict) and isinstance(m.get("name"), str):
                    listed.add(m["name"].removeprefix("models/"))
            page = data.get("nextPageToken")
            if not page:
                break
    return [m for m in models if is_gemini(m) and api_model_id(m) not in listed]


class GeminiClient:
    """An :class:`idea_council.llm.LLM` backed by the Gemini API."""

    def __init__(self, api_key: str | None = None, *, timeout_s: float = 180.0, max_retries: int = 3) -> None:
        self.api_key = api_key or gemini_key()
        if not self.api_key:
            raise RuntimeError("GEMINI_API_KEY (or GOOGLE_API_KEY) is not set")
        self.timeout_s = timeout_s
        self.max_retries = max(1, max_retries)

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        url = f"{GEMINI_API}/models/{api_model_id(model)}:generateContent"
        body = to_gemini_request(messages, web_search=web_search)
        headers = {"x-goog-api-key": self.api_key}

        async def ask() -> tuple[Completion, bool]:
            completion, again = await post_once(client, url, body, headers, model, _read_response)
            blocked = (completion.error or "").startswith("prompt blocked")  # and would be blocked again
            return completion, again and not blocked

        async with httpx.AsyncClient(timeout=self.timeout_s) as client:
            return await with_retries(ask, self.max_retries)


class RoutedClient:
    """Send ``gemini*`` ids to Gemini, the guest's ids to its endpoint and everything else to the Claude backend.

    ``gemini`` or ``guest`` may be None when that member is not seated; a call for it then comes back as
    an error instead of going to Claude under the wrong name.
    """

    def __init__(self, claude: Any, gemini: Any = None, guest: Any = None) -> None:
        self.claude = claude
        self.gemini = gemini
        self.guest = guest

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        if is_gemini(model):
            backend, name = self.gemini, "Gemini"
        elif is_guest(model) or model in getattr(self.guest, "models", ()):  # the client's own list counts too
            backend, name = self.guest, "The guest member"
        else:
            backend, name = self.claude, "Claude"
        if backend is None:
            return Completion(model=model, text="", error=f"{name} is not set up for this run")
        return await backend.complete(model, messages, web_search=web_search)


AGY_CANDIDATES: tuple[str, ...] = ("~/.agy-bin/agy", "~/.local/bin/agy")
AGY_TOKEN_FILE = Path("~/.gemini/antigravity-cli/antigravity-oauth-token")
AGY_SETUP = Path(__file__).resolve().parent.parent / "scripts" / "agy_setup.sh"
MAX_AGY_PROMPT_BYTES = 120_000  # the prompt goes in one argument; Linux caps one at 128 KiB
#: Only these reach agy: no other secrets from the environment, just what it needs to run behind the proxy.
_ENV_KEEP = ("HOME", "PATH", "LANG", "LC_ALL", "TMPDIR", "USER")
_ENV_KEEP_RE = re.compile(r"PROXY|CERT|CA_BUNDLE|CACERTS", re.I)


def agy_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if k in _ENV_KEEP or _ENV_KEEP_RE.search(k)}


def _token_ok() -> bool:
    try:
        return AGY_TOKEN_FILE.expanduser().stat().st_size > 0
    except OSError:
        return False


def _locate_agy() -> str | None:
    for cand in (os.environ.get("AGY_BIN", ""), shutil.which("agy") or "", *AGY_CANDIDATES):
        if cand:
            path = Path(cand).expanduser()
            if path.is_file() and os.access(path, os.X_OK):
                return str(path)
    return None


def find_agy(*, setup: bool = True) -> str | None:
    """Path to a signed-in ``agy``; runs ``scripts/agy_setup.sh`` once if it or its token is missing."""
    found = _locate_agy()
    if (not found or not _token_ok()) and setup and os.environ.get("AGY_OAUTH_TOKEN_B64") and AGY_SETUP.is_file():
        env = {**agy_env(), "AGY_OAUTH_TOKEN_B64": os.environ["AGY_OAUTH_TOKEN_B64"]}
        try:
            subprocess.run(["bash", str(AGY_SETUP)], stdin=subprocess.DEVNULL, capture_output=True,
                           timeout=180, env=env, check=False)
        except (subprocess.TimeoutExpired, OSError):
            pass
        found = _locate_agy()
    return found if found and _token_ok() else None


def agy_prompt(messages: list[dict[str, Any]]) -> str:
    """agy has no system-prompt flag, so the stage instructions go first in the one prompt."""
    system, prompt = render_messages(messages)
    return f"{system}\n\n---\n\n{prompt}" if system else prompt


async def _run_agy(cmd: list[str], timeout_s: float) -> tuple[int | None, str, str]:
    """Every agy call: an empty temporary directory and none of our secrets in the environment."""
    with tempfile.TemporaryDirectory(prefix="idea-council-agy-") as cwd:
        return await run_cli(cmd, timeout_s=timeout_s, cwd=cwd, env=agy_env())


def _last_line(out: str, err: str) -> str:
    return ((err or out).strip().splitlines()[-1:] or ["empty output"])[0][:300]


class AgyClient:
    """An :class:`idea_council.llm.LLM` backed by ``agy -p`` (Gemini through the Antigravity CLI).

    Each call runs in an empty temporary directory with ``--sandbox`` and a
    minimal environment. ``web_search`` is ignored: Gemini only sits on the
    council as a member, and the fact-check gate stays with the Claude verifier.
    """

    def __init__(self, binary: str | None = None, *, timeout_s: float = 300.0, max_concurrency: int = 2,
                 max_retries: int = 2) -> None:
        found = binary or find_agy()
        if not found:
            raise RuntimeError("agy is not available (set AGY_OAUTH_TOKEN_B64 and run scripts/agy_setup.sh)")
        self.binary = found
        self.timeout_s = timeout_s
        self.max_retries = max(1, max_retries)
        self._semaphore = asyncio.Semaphore(max(1, max_concurrency))

    def command(self, model: str, prompt: str) -> list[str]:
        return [self.binary, "-p", prompt, "--model", model, "--sandbox", "--disable-slash-commands"]

    async def _ask(self, model: str, cmd: list[str]) -> tuple[Completion, bool]:
        async with self._semaphore:
            try:
                code, out, err = await _run_agy(cmd, self.timeout_s)
            except asyncio.TimeoutError:
                return Completion(model=model, text="", error=f"timed out after {self.timeout_s:.0f}s"), True
            except OSError as exc:
                return Completion(model=model, text="", error=f"{type(exc).__name__}: {exc}"), False
        text = out.strip()
        if code == 0 and text:
            return Completion(model=model, text=text), False
        return Completion(model=model, text="", error=f"agy exit {code}: {_last_line(out, err)}"), True

    async def complete(
        self,
        model: str,
        messages: list[dict[str, Any]],
        *,
        web_search: bool = False,
    ) -> Completion:
        prompt = agy_prompt(messages)
        if len(prompt.encode("utf-8")) > MAX_AGY_PROMPT_BYTES:
            return Completion(model=model, text="", error="prompt too long for agy")
        cmd = self.command(model, prompt)
        return await with_retries(lambda: self._ask(model, cmd), self.max_retries)


def missing_agy_models(binary: str, models: tuple[str, ...] | list[str], timeout_s: float = 60.0) -> list[str]:
    """Gemini ids that ``agy models`` does not list. Raises RuntimeError if the list cannot be read.

    Runs like a council call: empty temporary directory, minimal environment, killed as a whole on timeout.
    """
    try:
        code, out, err = asyncio.run(_run_agy([binary, "models"], timeout_s))
    except asyncio.TimeoutError as exc:
        raise RuntimeError(f"agy models timed out after {timeout_s:.0f}s") from exc
    except OSError as exc:
        raise RuntimeError(f"agy models failed: {type(exc).__name__}: {exc}") from exc
    # One model per line, its id first ("gemini-4-neon-high<TAB>Gemini 4 Neon (High)"); other lines are chatter.
    listed = {line.split()[0] for line in (out + "\n" + err).splitlines() if line.split()}
    if code != 0 or not any(is_gemini(m) for m in listed):
        raise RuntimeError(f"agy models exit {code}, no Gemini ids listed: {_last_line(out, err)}")
    return [m for m in models if is_gemini(m) and m not in listed]


def gemini_client(timeout_s: float = 300.0) -> Any:
    """agy if it can be set up, otherwise the API key client. Raises RuntimeError when neither works."""
    if os.environ.get("AGY_OAUTH_TOKEN_B64") or _locate_agy():
        binary = find_agy()
        if binary:
            return AgyClient(binary, timeout_s=timeout_s)
    if gemini_key():
        return GeminiClient(timeout_s=timeout_s)
    raise RuntimeError(
        "Gemini is not available: set AGY_OAUTH_TOKEN_B64 (agy sign-in, see scripts/agy_setup.sh) "
        "or GEMINI_API_KEY"
    )


def gemini_available() -> bool:
    """Whether a Gemini credential is configured (cheap check, no install)."""
    return bool(os.environ.get("AGY_OAUTH_TOKEN_B64") or gemini_key())
