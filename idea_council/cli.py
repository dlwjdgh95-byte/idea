"""Command line entry point: ``idea-council "질문" --context-file card.md``."""

from __future__ import annotations

import argparse
import asyncio
import dataclasses
import datetime as dt
import json
import os
import pathlib
import signal
import sys
from collections.abc import Callable, Coroutine
from typing import Any

import httpx

from .claude_code import ClaudeCodeClient
from .config import BACKENDS, DEFAULT_BACKEND, CouncilConfig
from .council import Council, CouncilResult, roles_from_run
from .export import notion_claim_rows, notion_link_rows, to_json, to_markdown
from .gemini import (
    AgyClient,
    RoutedClient,
    find_agy,
    gemini_available,
    gemini_client,
    missing_agy_models,
    missing_gemini_models,
)
from .guest import GuestClient, guest_available, guest_key, is_guest, missing_guest_models
from .llm import LLM, OpenRouterClient, missing_models


def _read(path: str | None) -> str:
    return pathlib.Path(path).read_text(encoding="utf-8") if path else ""


def previous_roles(out: pathlib.Path) -> dict[str, str]:
    """Roles from the newest saved run in ``out``, so the next run can rotate them one step."""
    runs = sorted(p for p in out.glob("*.json") if not p.name.endswith(".notion.json")) if out.is_dir() else []
    for path in reversed(runs):
        try:
            roles = roles_from_run(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError):
            continue
        if roles:
            return roles
    return {}


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="idea-council", description="LLM 카운슬로 아이디어를 전개합니다.")
    parser.add_argument("question", help="카운슬에 던질 질문")
    parser.add_argument("--context-file", help="아이디어 스레드의 맥락 카드(markdown)")
    parser.add_argument("--ideas-file", help="다른 아이디어 목록, 한 줄에 하나")
    parser.add_argument("--idea-url", help="Notion 아이디어 페이지 URL(행 payload에 넣음)")
    parser.add_argument("--out", default="runs", help="결과 저장 폴더")
    parser.add_argument("--no-verify", action="store_true", help="사실 검증 게이트를 건너뜀")
    parser.add_argument("--skip-model-check", action="store_true", help="OpenRouter·Gemini·초청 위원 모델 목록 확인을 건너뜀")
    parser.add_argument(
        "--no-guest",
        action="store_true",
        default=os.environ.get("COUNCIL_NO_GUEST", "0") not in ("", "0"),
        help=(
            "초청 위원(NVIDIA 등 외부 무료 API의 모델)을 빼고 돌림. 질문·맥락이 그 제공자에게 가지 않으므로 "
            "사적인 내용일 때 씁니다. COUNCIL_NO_GUEST=1과 같음"
        ),
    )
    parser.add_argument(
        "--backend",
        choices=BACKENDS,
        default=os.environ.get("COUNCIL_BACKEND") or None,
        help=(
            "claude-code(로컬 claude CLI, 키 불필요), mixed(Claude 4명 + Gemini 2명 + 초청 위원 1명 중 자격이 있는 위원. "
            "AGY_OAUTH_TOKEN_B64·GEMINI_API_KEY·NVIDIA_API_KEY(또는 GROQ_API_KEY·GUEST_API_KEY) 중 하나가 있으면 기본), "
            "openrouter(여러 회사 모델, 키 필요)"
        ),
    )
    return parser


class SetupError(Exception):
    """The run cannot start; the message says what to fix."""


def _warn(text: str) -> None:
    sys.stderr.write(text + "\n")


def pick_backend(args: argparse.Namespace) -> tuple[str, bool, bool]:
    """(backend, seat Gemini, seat the guest), from ``--backend`` and the credentials that are set."""
    use_gemini = gemini_available()
    use_guest = guest_available() and not args.no_guest
    half_set = [v for v in ("GUEST_BASE_URL", "GUEST_API_KEY", "GUEST_MODELS") if (os.environ.get(v) or "").strip()]
    if half_set and not guest_available() and not args.no_guest:
        _warn(
            f"경고: {', '.join(half_set)}가 있지만 초청 위원 설정이 덜 됐습니다"
            f"({'키 없음' if not guest_key() else '모델 없음(GUEST_MODELS)'}). 초청 위원 없이 진행합니다."
        )
    asked_by_name = args.backend is not None
    backend = args.backend or ("mixed" if use_gemini or use_guest else DEFAULT_BACKEND)
    if backend == "mixed" and not use_gemini:
        # An agy that is already signed in counts without the token variable. When mixed was asked for by
        # name and there is no guest credential either, go for Gemini anyway so the error below says which
        # credential is missing. (When --no-guest removed the only outside member, Claude runs alone.)
        use_gemini = find_agy(setup=False) is not None or (asked_by_name and not guest_available())
    return backend, use_gemini, use_guest


def build_config(backend: str, use_gemini: bool, use_guest: bool, no_guest: bool) -> CouncilConfig:
    """The line-up from the environment. Raises ValueError when it cannot be used."""
    config = CouncilConfig.from_env(backend, gemini=use_gemini, guest=use_guest)
    if not no_guest:
        return config
    # Whatever COUNCIL_MODELS says, the guest's endpoint may not get the question.
    if is_guest(config.chairman) or is_guest(config.verifier):
        raise ValueError("--no-guest인데 의장이나 검증자가 초청 위원 모델입니다. CHAIRMAN_MODEL·VERIFIER_MODEL을 바꾸십시오")
    dropped = [m for m in config.members if is_guest(m)]
    if not dropped:
        return config
    _warn("--no-guest: 초청 위원을 뺐습니다: " + ", ".join(dropped))
    return dataclasses.replace(config, members=tuple(m for m in config.members if m not in dropped))


def _missing(label: str, read_list: Callable[[], list[str]], secret: str = "") -> list[str]:
    """The model ids a provider does not list. A list that cannot be read is a warning, not a stop."""
    try:
        return read_list()
    except (httpx.HTTPError, httpx.InvalidURL, RuntimeError) as exc:
        detail = str(exc).replace(secret, "***") if secret else str(exc)
        _warn(f"경고: {label} 확인하지 못했습니다({detail}). 그대로 진행합니다.")
        return []


def _stop_on(missing: list[str], where: str, variables: str) -> None:
    if missing:
        raise SetupError(f"{where}에 없는 모델입니다: " + ", ".join(missing) + f"\n{variables} 환경 변수로 바꾸십시오.")


def check_openrouter_models(config: CouncilConfig) -> None:
    missing = _missing("OpenRouter 모델 목록을", lambda: asyncio.run(missing_models(config.all_models())))
    _stop_on(missing, "OpenRouter", "COUNCIL_MODELS, CHAIRMAN_MODEL, VERIFIER_MODEL")


def check_gemini_models(gemini: Any, config: CouncilConfig) -> None:
    if isinstance(gemini, AgyClient):
        where = "agy"
        missing = _missing("agy 모델 목록을", lambda: missing_agy_models(gemini.binary, config.all_models()))
    else:
        where = "Gemini API"
        missing = _missing("Gemini API 모델 목록을", lambda: asyncio.run(missing_gemini_models(config.all_models())))
    _stop_on(missing, where, "GEMINI_MODELS")


def check_guest_models(guest: GuestClient, seated: list[str]) -> None:
    """Stop only when a seated guest has no listed model left; the models that are listed can still answer."""
    asked = tuple(dict.fromkeys(m for s in seated for m in guest.chain(s)))
    missing = _missing(
        f"초청 위원 모델 목록({guest.host})을",
        lambda: asyncio.run(missing_guest_models(asked, guest.api_key, guest.base_url)),
        secret=guest.api_key,
    )
    if any(all(m in missing for m in guest.chain(s)) for s in seated):
        _stop_on(missing, guest.host, "GUEST_MODELS")
    if missing:
        _warn(f"경고: {guest.host}에 없는 모델입니다(나머지로 진행): " + ", ".join(missing))


def announce_guest(guest: GuestClient, seated: list[str]) -> None:
    for member in seated:
        stand_ins = guest.chain(member)[1:]
        _warn(
            f"초청 위원 {member}" + (f"(실패하면 대신: {', '.join(stand_ins)})" if stand_ins else "")
            + f"이 참여합니다. 질문과 맥락이 {guest.host}로 전송됩니다. 사적인 내용이면 --no-guest로 돌리십시오."
        )


def build_llm(backend: str, config: CouncilConfig, use_gemini: bool, use_guest: bool, check_models: bool) -> LLM:
    """The client for this backend, after checking that its model ids exist.

    Raises SetupError, or RuntimeError when a credential or command is missing.
    """
    if backend == "openrouter":
        if check_models:
            check_openrouter_models(config)
        return OpenRouterClient(timeout_s=config.timeout_s, web_search_max_results=config.web_search_max_results)
    cli_timeout_s = max(config.timeout_s, 300.0)
    if backend == "claude-code":
        return ClaudeCodeClient(timeout_s=cli_timeout_s)
    gemini = gemini_client(timeout_s=cli_timeout_s) if use_gemini else None
    # No guest call will be made unless a guest model is actually seated (COUNCIL_MODELS can drop it).
    # What is checked and announced follows the ids that are really seated: the member brings its
    # stand-ins, a stand-in seated by name (COUNCIL_MODELS) goes alone.
    seated = [m for m in config.all_models() if is_guest(m)] if use_guest else []
    guest = GuestClient(timeout_s=config.timeout_s) if seated else None
    if gemini is None and guest is None:
        _warn("외부 위원이 없어 Claude 위원만으로 돌립니다.")
    if gemini is not None and check_models:
        check_gemini_models(gemini, config)
    if guest is not None:
        if check_models:
            check_guest_models(guest, seated)
        announce_guest(guest, seated)
    return RoutedClient(ClaudeCodeClient(timeout_s=cli_timeout_s), gemini, guest)


def save_run(out: pathlib.Path, result: CouncilResult, idea_url: str | None) -> None:
    out.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%SZ")
    (out / f"{stamp}.md").write_text(to_markdown(result), encoding="utf-8")
    (out / f"{stamp}.json").write_text(to_json(result), encoding="utf-8")
    rows = {"claims": notion_claim_rows(result, idea_url), "links": notion_link_rows(result, idea_url)}
    (out / f"{stamp}.notion.json").write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")


async def _stoppable(work: Coroutine[Any, Any, CouncilResult]) -> CouncilResult:
    """Run the council so that a stop from outside (kill, a closed terminal, Ctrl-\\) cancels it. The model CLIs
    run in process groups of their own, so the signal does not reach them: cancelling kills them."""
    task = asyncio.ensure_future(work)
    for name in ("SIGTERM", "SIGHUP", "SIGQUIT"):
        number = getattr(signal, name, None)
        if number is None or signal.getsignal(number) is not signal.SIG_DFL:  # nohup ignores SIGHUP: keep that
            continue
        try:
            asyncio.get_running_loop().add_signal_handler(number, task.cancel)
        except (NotImplementedError, RuntimeError, ValueError):  # Windows, or not the main thread
            pass
    return await task


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    backend, use_gemini, use_guest = pick_backend(args)
    try:
        context = _read(args.context_file)
        ideas_text = _read(args.ideas_file)
    except OSError as exc:
        _warn(f"파일을 읽지 못했습니다: {exc}")
        return 2
    try:
        config = build_config(backend, use_gemini, use_guest, args.no_guest)
    except ValueError as exc:
        _warn(f"설정 오류: {exc}")
        return 2
    try:
        llm = build_llm(backend, config, use_gemini, use_guest, not args.skip_model_check)
    except (SetupError, RuntimeError) as exc:
        _warn(str(exc))
        return 2
    ideas = [line.strip() for line in ideas_text.splitlines() if line.strip()]
    out = pathlib.Path(args.out)
    council = Council(llm, config, previous_roles=previous_roles(out))
    try:
        result = asyncio.run(_stoppable(council.run(args.question, context, ideas, verify=not args.no_verify)))
    except (asyncio.CancelledError, KeyboardInterrupt) as exc:
        _warn("중단했습니다. 결과를 저장하지 않았습니다.")
        return 130 if isinstance(exc, KeyboardInterrupt) else 143
    save_run(out, result, args.idea_url)
    sys.stdout.write(to_markdown(result) + "\n")
    return 1 if result.chairman_error else 0
