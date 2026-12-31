#!/usr/bin/env python3
"""Ask the council's guest member one question, for the in-session idea-council skill.

    python3 scripts/guest_ask.py <prompt-file>                    # the default models, in order
    python3 scripts/guest_ask.py <model[,model...]> <prompt-file> # these models, in order
    python3 scripts/guest_ask.py --models                         # the model ids the key can use

Prints the answer of the first model that gives one. The last line on stderr
says which: "guest: answered by <model>".

Standard library only, so it runs from a fresh clone in any project session.
The endpoint is the first in PROVIDERS below whose key is set: NVIDIA's API catalog
(NVIDIA_API_KEY), then Groq's free plan (GROQ_API_KEY). Why those models were
picked is written in idea_council/config.py.
GUEST_BASE_URL, GUEST_API_KEY and GUEST_MODELS point it at any other
OpenAI-compatible endpoint. An NVIDIA or Groq key is only ever sent to its own host.

Only the prompt file and the key leave the machine. With COUNCIL_NO_GUEST set (to
anything but 0) nothing is sent at all: the switch for private questions.
Exit codes: 0 answer printed, 2 not set up or switched off (no key, bad URL,
unreadable file, COUNCIL_NO_GUEST), 3 every model was refused or failed.
"""

from __future__ import annotations

import http.client
import json
import math
import os
import signal
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

# This file repeats the endpoint, key and waiting rules of idea_council (config.py, guest.py) on purpose:
# it has to run without an install. Change both; a test compares them.
PROVIDERS = (
    (
        "https://integrate.api.nvidia.com/v1",
        "NVIDIA_API_KEY",
        ("moonshotai/kimi-k3.1-pro", "minimaxai/minimax-m3.1-flash", "mistralai/mistral-large-4-1t-a52b"),
    ),
    ("https://api.groq.com/openai/v1", "GROQ_API_KEY", ("openai/gpt-oss-120b",)),
)
MAX_RETRY_WAIT_S = 90.0
ATTEMPTS = 2  # per model; the next model is the better retry


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: it would carry the Authorization header to another host."""

    def redirect_request(self, *args, **kwargs):  # noqa: D102
        return None


def _split(value: str | None) -> tuple[str, ...]:
    return tuple(dict.fromkeys(part.strip() for part in (value or "").split(",") if part.strip()))


def base_url() -> str:
    custom = (os.environ.get("GUEST_BASE_URL") or "").strip().rstrip("/")
    if custom:
        return custom
    for base, key_var, _ in PROVIDERS:
        if (os.environ.get(key_var) or "").strip():
            return base
    return PROVIDERS[0][0]


def default_models(base: str) -> tuple[str, ...]:
    picked = _split(os.environ.get("GUEST_MODELS"))
    return picked or next((models for url, _, models in PROVIDERS if url == base), ())


def url_ok(base: str) -> bool:
    try:
        parts = urlsplit(base)
        parts.port  # noqa: B018 - raises ValueError on a port that is not a number
    except ValueError:
        return False
    if parts.username or parts.password or not parts.hostname:
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost"))


def provider_key_var(base: str) -> str | None:
    parts = urlsplit(base)
    for url, key_var, _ in PROVIDERS:
        known = urlsplit(url)
        if parts.scheme == known.scheme and parts.hostname == known.hostname:
            return key_var
    return None


def api_key(base: str) -> str:
    """A known endpoint gets its own key. GUEST_API_KEY belongs to the endpoint named in
    GUEST_BASE_URL: without that variable it is not sent to NVIDIA or Groq."""
    custom = (os.environ.get("GUEST_API_KEY") or "").strip()
    key_var = provider_key_var(base)
    if key_var:
        own = (os.environ.get(key_var) or "").strip()
        return own or (custom if (os.environ.get("GUEST_BASE_URL") or "").strip() else "")
    return custom


def key_ok(key: str) -> bool:
    return key.isascii() and key.isprintable() and " " not in key


def _wait(headers, fallback: float) -> float | None:
    """Seconds before the next try; None when the limit clears too late to wait for (a daily cap)."""
    try:
        wait = float(headers.get("retry-after", ""))
    except (TypeError, ValueError):
        return fallback
    if not math.isfinite(wait):
        return fallback
    return None if wait > MAX_RETRY_WAIT_S else max(wait, 1.0)


def call(url: str, key: str, body: dict | None, timeout: float) -> tuple[int, dict | None, str]:
    """One request with retries. Returns (last status, parsed JSON or None, error text)."""
    data = json.dumps(body).encode("utf-8") if body is not None else None
    headers = {"Authorization": f"Bearer {key}", "User-Agent": "idea-council"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    opener = urllib.request.build_opener(_NoRedirect)
    delay, status, error = 2.0, 0, "unknown error"
    for attempt in range(ATTEMPTS):
        wait: float | None = delay
        try:
            with opener.open(urllib.request.Request(url, data=data, headers=headers), timeout=timeout) as resp:
                raw = resp.read().decode("utf-8", "replace")
            try:
                parsed = json.loads(raw)
            except ValueError:
                status, error = 200, f"non-JSON response: {raw[:300]}"
            else:
                if isinstance(parsed, dict):
                    return 200, parsed, ""
                status, error = 200, "unexpected response shape"
        except urllib.error.HTTPError as exc:
            status = exc.code
            try:
                detail = exc.read().decode("utf-8", "replace").replace(key, "***")[:300]  # mask first, then cut
            except (http.client.HTTPException, OSError):
                detail = "(error body could not be read)"
            if status == 413:
                error = "HTTP 413: the request is larger than the per-minute token limit; shorten the prompt"
            else:
                error = f"HTTP {status}: {detail}"
            if status not in (408, 429) and status < 500:
                break  # bad key, bad model id, request too large: the same call fails again
            if status == 429:
                wait = _wait(exc.headers, delay)
                if wait is None:
                    break  # a daily cap: waiting a minute will not help
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError, ValueError) as exc:
            status, error = 0, f"{type(exc).__name__}: {exc}".replace(key, "***")
            if isinstance(exc, TimeoutError) or isinstance(getattr(exc, "reason", None), TimeoutError):
                break  # the next model is a better use of the time than the same slow one
        if attempt + 1 < ATTEMPTS:
            time.sleep(wait)
            delay *= 2
    return status, None, error


def answer_text(data: dict) -> tuple[str, str]:
    """(answer, error) from a chat-completions body."""
    if data.get("error"):
        return "", f"provider error: {str(data['error'])[:300]}"
    choices = data.get("choices")
    choice = choices[0] if isinstance(choices, list) and choices and isinstance(choices[0], dict) else {}
    message = choice.get("message") if isinstance(choice.get("message"), dict) else {}
    content = message.get("content")
    if isinstance(content, list):
        content = "".join(p["text"] for p in content if isinstance(p, dict) and isinstance(p.get("text"), str))
    if not isinstance(content, str) or not content.strip():
        return "", f"empty answer (finish_reason: {choice.get('finish_reason')})"
    return content.strip(), ""


def main(argv: list[str]) -> int:
    listing = argv == ["--models"]
    if not listing and (len(argv) not in (1, 2) or any(a.startswith("--") for a in argv)):
        sys.stderr.write(__doc__ or "")
        return 2
    if os.environ.get("COUNCIL_NO_GUEST", "0") not in ("", "0"):
        sys.stderr.write("guest: COUNCIL_NO_GUEST is set, nothing was sent\n")
        return 2
    for stream in (sys.stdout, sys.stderr):  # the answer is Korean whatever the locale says
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    base = base_url()
    if not url_ok(base):
        sys.stderr.write("guest: GUEST_BASE_URL must be an https URL without credentials in it\n")
        return 2
    key = api_key(base)
    if not key:
        sys.stderr.write("guest: no API key (set NVIDIA_API_KEY; GUEST_API_KEY for another endpoint)\n")
        return 2
    if not key_ok(key):
        sys.stderr.write("guest: the API key has spaces or characters a key cannot have; paste it again\n")
        return 2
    try:
        timeout = float(os.environ.get("GUEST_TIMEOUT") or 180)
    except ValueError:
        timeout = 180.0
    if not (math.isfinite(timeout) and timeout > 0):
        timeout = 180.0
    host = urlsplit(base).hostname
    if hasattr(signal, "SIGALRM"):  # the socket timeout only bounds each read; this bounds the whole run
        def out_of_time(signum, frame):
            sys.stderr.write(f"guest: {host}: out of time ({3 * timeout:.0f}s for the call)\n")
            os._exit(3)

        signal.signal(signal.SIGALRM, out_of_time)
        signal.setitimer(signal.ITIMER_REAL, 3 * timeout)

    if listing:
        status, data, error = call(f"{base}/models", key, None, timeout)
        if data is None:
            sys.stderr.write(f"guest: {host}: {error}\n")
            return 3
        rows = data.get("data")
        ids = [r["id"] for r in rows if isinstance(r, dict) and isinstance(r.get("id"), str)] if isinstance(rows, list) else []
        if not ids:
            sys.stderr.write(f"guest: {host}: no models in the reply: {str(data.get('error') or data)[:300]}\n")
            return 3
        print("\n".join(ids))
        return 0

    models = _split(argv[0]) if len(argv) == 2 else default_models(base)
    prompt_file = argv[-1]
    if not models:
        sys.stderr.write("guest: no model (set GUEST_MODELS, or name one before the prompt file)\n")
        return 2
    try:
        with open(prompt_file, encoding="utf-8") as fh:
            prompt = fh.read()
    except (OSError, UnicodeDecodeError) as exc:
        sys.stderr.write(f"guest: cannot read the prompt file: {exc}\n")
        return 2
    if not prompt.strip():
        sys.stderr.write("guest: the prompt file is empty\n")
        return 2
    for model in models:
        body = {"model": model, "messages": [{"role": "user", "content": prompt}]}
        status, data, error = call(f"{base}/chat/completions", key, body, timeout)
        text = ""
        if data is not None:
            text, error = answer_text(data)
        if text:
            print(text)
            sys.stderr.write(f"guest: answered by {model}\n")
            return 0
        sys.stderr.write(f"guest: {host}: {model}: {error}\n")
        if status in (401, 403):
            break  # the key was refused: no other model will do better
    return 3


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
