#!/usr/bin/env python3
"""Ask the council's GPT member one question, for the in-session idea-council skill.

    python3 scripts/gpt_ask.py <model> <prompt-file>     # prints the answer
    python3 scripts/gpt_ask.py --models                  # lists the model ids the key can use

Standard library only, so it runs from a fresh clone in any project session.
Default endpoint: Groq's free plan (GROQ_API_KEY), where the model is OpenAI's
open-weight openai/gpt-oss-120b. GPT_BASE_URL and GPT_API_KEY point it at any
other OpenAI-compatible endpoint; a Groq key is only ever sent to api.groq.com.

Only the prompt file and the key leave the machine. With COUNCIL_NO_GPT set (to
anything but 0) nothing is sent at all: the switch for private questions.
Exit codes: 0 answer printed, 2 not set up or switched off (no key, bad URL,
unreadable file, COUNCIL_NO_GPT), 3 the provider refused or failed.
"""

from __future__ import annotations

import http.client
import json
import math
import os
import sys
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

GROQ_BASE_URL = "https://api.groq.com/openai/v1"
MAX_RETRY_WAIT_S = 90.0
ATTEMPTS = 3


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    """Never follow a redirect: it would carry the Authorization header to another host."""

    def redirect_request(self, *args, **kwargs):  # noqa: D102
        return None


def base_url() -> str:
    return (os.environ.get("GPT_BASE_URL") or GROQ_BASE_URL).strip().rstrip("/")


def url_ok(base: str) -> bool:
    try:
        parts = urlsplit(base)
        parts.port  # noqa: B018 - raises ValueError on a port that is not a number
    except ValueError:
        return False
    if parts.username or parts.password or not parts.hostname:
        return False
    return parts.scheme == "https" or (parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost"))


def api_key(base: str) -> str:
    key = os.environ.get("GPT_API_KEY", "")
    if not key and urlsplit(base).hostname == "api.groq.com":
        key = os.environ.get("GROQ_API_KEY", "")
    return key.strip()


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
    """One request with retries. Returns (status, parsed JSON or None, error text)."""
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
            detail = exc.read().decode("utf-8", "replace")[:300]
            if status == 413:
                error = "HTTP 413: the request is larger than the per-minute token limit; shorten the prompt"
            else:
                error = f"HTTP {status}: {detail}".replace(key, "***")
            if status not in (408, 429) and status < 500:
                break  # bad key, bad model id, request too large: the same call fails again
            if status == 429:
                wait = _wait(exc.headers, delay)
                if wait is None:
                    break  # a daily cap: waiting a minute will not help
        except (urllib.error.URLError, http.client.HTTPException, TimeoutError, OSError, ValueError) as exc:
            status, error = 0, f"{type(exc).__name__}: {exc}".replace(key, "***")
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
    if len(argv) not in (1, 2) or (len(argv) == 1 and argv[0] != "--models") or (len(argv) == 2 and argv[0].startswith("--")):
        sys.stderr.write(__doc__ or "")
        return 2
    if os.environ.get("COUNCIL_NO_GPT", "0") not in ("", "0"):
        sys.stderr.write("gpt: COUNCIL_NO_GPT is set, nothing was sent\n")
        return 2
    for stream in (sys.stdout, sys.stderr):  # the answer is Korean whatever the locale says
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8", errors="replace")
    base = base_url()
    if not url_ok(base):
        sys.stderr.write("gpt: GPT_BASE_URL must be an https URL without credentials in it\n")
        return 2
    key = api_key(base)
    if not key:
        sys.stderr.write("gpt: no API key (set GROQ_API_KEY; GPT_API_KEY for another endpoint)\n")
        return 2
    if not key_ok(key):
        sys.stderr.write("gpt: the API key has spaces or characters a key cannot have; paste it again\n")
        return 2
    try:
        timeout = float(os.environ.get("GPT_TIMEOUT") or 180)
    except ValueError:
        timeout = 180.0
    if not (math.isfinite(timeout) and timeout > 0):
        timeout = 180.0
    host = urlsplit(base).hostname

    if argv[0] == "--models":
        status, data, error = call(f"{base}/models", key, None, timeout)
        if data is None:
            sys.stderr.write(f"gpt: {host}: {error}\n")
            return 3
        rows = data.get("data")
        ids = [r["id"] for r in rows if isinstance(r, dict) and isinstance(r.get("id"), str)] if isinstance(rows, list) else []
        if not ids:
            sys.stderr.write(f"gpt: {host}: no models in the reply: {str(data.get('error') or data)[:300]}\n")
            return 3
        print("\n".join(ids))
        return 0

    model, prompt_file = argv
    try:
        with open(prompt_file, encoding="utf-8") as fh:
            prompt = fh.read()
    except (OSError, UnicodeDecodeError) as exc:
        sys.stderr.write(f"gpt: cannot read the prompt file: {exc}\n")
        return 2
    if not prompt.strip():
        sys.stderr.write("gpt: the prompt file is empty\n")
        return 2
    body = {"model": model, "messages": [{"role": "user", "content": prompt}]}
    status, data, error = call(f"{base}/chat/completions", key, body, timeout)
    if data is None:
        sys.stderr.write(f"gpt: {host}: {error}\n")
        return 3
    text, error = answer_text(data)
    if error:
        sys.stderr.write(f"gpt: {host}: {error}\n")
        return 3
    print(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
