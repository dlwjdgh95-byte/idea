"""Command line entry point: ``idea-council "질문" --context-file card.md``."""

from __future__ import annotations

import argparse
import asyncio
import dataclasses
import datetime as dt
import json
import os
import pathlib
import sys

import httpx

from .claude_code import ClaudeCodeClient
from .config import BACKENDS, DEFAULT_BACKEND, CouncilConfig
from .council import Council, roles_from_run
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


def main(argv: list[str] | None = None) -> int:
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
    args = parser.parse_args(argv)
    use_gemini = gemini_available()
    use_guest = guest_available() and not args.no_guest
    half_set = [v for v in ("GUEST_BASE_URL", "GUEST_API_KEY", "GUEST_MODELS") if (os.environ.get(v) or "").strip()]
    if half_set and not guest_available() and not args.no_guest:
        sys.stderr.write(
            f"경고: {', '.join(half_set)}가 있지만 초청 위원 설정이 덜 됐습니다"
            f"({'키 없음' if not guest_key() else '모델 없음(GUEST_MODELS)'}). 초청 위원 없이 진행합니다.\n"
        )
    asked_by_name = args.backend is not None
    if not asked_by_name:
        args.backend = "mixed" if use_gemini or use_guest else DEFAULT_BACKEND
    if args.backend == "mixed" and not use_gemini:
        # An agy that is already signed in counts without the token variable. When mixed was asked for by
        # name and there is no guest credential either, go for Gemini anyway so the error below says which
        # credential is missing. (When --no-guest removed the only outside member, Claude runs alone.)
        use_gemini = find_agy(setup=False) is not None or (asked_by_name and not guest_available())

    try:
        context = _read(args.context_file)
        ideas_text = _read(args.ideas_file)
    except OSError as exc:
        sys.stderr.write(f"파일을 읽지 못했습니다: {exc}\n")
        return 2
    try:
        config = CouncilConfig.from_env(args.backend, gemini=use_gemini, guest=use_guest)
        if args.no_guest:
            # Whatever COUNCIL_MODELS says, the guest's endpoint may not get the question.
            if is_guest(config.chairman) or is_guest(config.verifier):
                raise ValueError("--no-guest인데 의장이나 검증자가 초청 위원 모델입니다. CHAIRMAN_MODEL·VERIFIER_MODEL을 바꾸십시오")
            kept = tuple(m for m in config.members if not is_guest(m))
            if kept != config.members:
                sys.stderr.write(
                    "--no-guest: 초청 위원을 뺐습니다: " + ", ".join(m for m in config.members if is_guest(m)) + "\n"
                )
                config = dataclasses.replace(config, members=kept)
    except ValueError as exc:
        sys.stderr.write(f"설정 오류: {exc}\n")
        return 2
    # No guest call will be made unless a guest model is actually seated (COUNCIL_MODELS can drop it).
    use_guest = use_guest and args.backend == "mixed" and any(is_guest(m) for m in config.all_models())
    if args.backend == "openrouter" and not args.skip_model_check:
        try:
            missing = asyncio.run(missing_models(config.all_models()))
        except httpx.HTTPError as exc:
            sys.stderr.write(f"경고: OpenRouter 모델 목록을 확인하지 못했습니다({exc}). 그대로 진행합니다.\n")
        else:
            if missing:
                sys.stderr.write(
                    "OpenRouter에 없는 모델입니다: " + ", ".join(missing)
                    + "\nCOUNCIL_MODELS, CHAIRMAN_MODEL, VERIFIER_MODEL 환경 변수로 바꾸십시오.\n"
                )
                return 2
    gemini = guest = None
    if args.backend == "mixed":
        try:
            if use_gemini:
                gemini = gemini_client(timeout_s=max(config.timeout_s, 300.0))
            if use_guest:
                guest = GuestClient(timeout_s=config.timeout_s)
        except RuntimeError as exc:
            sys.stderr.write(f"{exc}\n")
            return 2
        if gemini is None and guest is None:
            sys.stderr.write("외부 위원이 없어 Claude 위원만으로 돌립니다.\n")
    if gemini is not None and not args.skip_model_check:
        where = "agy" if isinstance(gemini, AgyClient) else "Gemini API"
        try:
            if isinstance(gemini, AgyClient):
                missing = missing_agy_models(gemini.binary, config.all_models())
            else:
                missing = asyncio.run(missing_gemini_models(config.all_models()))
        except (httpx.HTTPError, RuntimeError) as exc:
            sys.stderr.write(f"경고: {where} 모델 목록을 확인하지 못했습니다({exc}). 그대로 진행합니다.\n")
        else:
            if missing:
                sys.stderr.write(
                    f"{where}에 없는 모델입니다: " + ", ".join(missing)
                    + "\nGEMINI_MODELS 환경 변수로 바꾸십시오.\n"
                )
                return 2
    # What is checked and announced follows the ids that are really seated: the member brings its
    # stand-ins, a stand-in seated by name (COUNCIL_MODELS) goes alone.
    seated = [m for m in config.all_models() if is_guest(m)] if guest is not None else []
    if guest is not None and not args.skip_model_check:
        asked = tuple(dict.fromkeys(m for s in seated for m in guest.chain(s)))
        try:
            missing = asyncio.run(missing_guest_models(asked, guest.api_key, guest.base_url))
        except (httpx.HTTPError, httpx.InvalidURL) as exc:
            detail = str(exc).replace(guest.api_key, "***")
            sys.stderr.write(f"경고: 초청 위원 모델 목록({guest.host})을 확인하지 못했습니다({detail}). 그대로 진행합니다.\n")
        else:
            dead = [s for s in seated if all(m in missing for m in guest.chain(s))]
            if dead:
                sys.stderr.write(
                    f"{guest.host}에 없는 모델입니다: " + ", ".join(missing)
                    + "\nGUEST_MODELS 환경 변수로 바꾸십시오.\n"
                )
                return 2
            if missing:  # the models that are listed can still answer
                sys.stderr.write(f"경고: {guest.host}에 없는 모델입니다(나머지로 진행): " + ", ".join(missing) + "\n")
    for member in seated:
        stand_ins = guest.chain(member)[1:]
        sys.stderr.write(
            f"초청 위원 {member}" + (f"(실패하면 대신: {', '.join(stand_ins)})" if stand_ins else "")
            + f"이 참여합니다. 질문과 맥락이 {guest.host}로 전송됩니다. 사적인 내용이면 --no-guest로 돌리십시오.\n"
        )
    llm: LLM
    try:
        if args.backend == "claude-code":
            llm = ClaudeCodeClient(timeout_s=max(config.timeout_s, 300.0))
        elif args.backend == "mixed":
            llm = RoutedClient(ClaudeCodeClient(timeout_s=max(config.timeout_s, 300.0)), gemini, guest)
        else:
            llm = OpenRouterClient(
                timeout_s=config.timeout_s,
                web_search_max_results=config.web_search_max_results,
                extra_headers=dict(config.extra_headers),
            )
    except RuntimeError as exc:
        sys.stderr.write(f"{exc}\n")
        return 2
    ideas = [line.strip() for line in ideas_text.splitlines() if line.strip()]
    out = pathlib.Path(args.out)
    council = Council(llm, config, previous_roles=previous_roles(out))
    result = asyncio.run(council.run(args.question, context, ideas, verify=not args.no_verify))

    out.mkdir(parents=True, exist_ok=True)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%d-%H%M%SZ")
    (out / f"{stamp}.md").write_text(to_markdown(result), encoding="utf-8")
    (out / f"{stamp}.json").write_text(to_json(result), encoding="utf-8")
    (out / f"{stamp}.notion.json").write_text(
        json.dumps(
            {"claims": notion_claim_rows(result, args.idea_url), "links": notion_link_rows(result, args.idea_url)},
            ensure_ascii=False,
            indent=2,
        ),
        encoding="utf-8",
    )
    sys.stdout.write(to_markdown(result) + "\n")
    return 1 if result.chairman_error else 0


if __name__ == "__main__":
    raise SystemExit(main())
