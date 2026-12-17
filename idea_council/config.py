"""Council configuration.

The council runs inside Claude by default (the ``claude-code`` backend, see
:mod:`idea_council.claude_code`): one Claude model of each size. The members
are Claude Code's model aliases, which follow each family's newest release
(checked 2026-11-21: fable = claude-fable-5-2, opus = claude-opus-5-5,
sonnet = claude-sonnet-5-5, haiku = claude-haiku-5-5), so a new Claude release
needs no change here.

The optional ``openrouter`` backend keeps karpathy/llm-council's line-up (one
model each from OpenAI, Google, Anthropic and xAI, Gemini as chairman) with
ids taken from OpenRouter's model list (checked 2026-11-21). Those ids go stale, so the CLI
checks them against OpenRouter's model list before a run. Override any
model with environment variables.

The ``mixed`` backend seats two Gemini models (large and small) next to the
four Claude members, so the council mixes vendors as well as sizes. Gemini is reached through the Antigravity
CLI (``AGY_OAUTH_TOKEN_B64``, as in the Miner repo) or the Gemini API
(``GEMINI_API_KEY``). It also seats one guest member from a third vendor when
a key for a free endpoint is set: Kimi K3.1 Pro on NVIDIA's API catalog
(``NVIDIA_API_KEY``, see :mod:`idea_council.guest`), unless ``--no-guest``
keeps a private question away from it. The chairman and verifier stay Claude.
The CLI picks this backend by default when a Gemini or guest credential is set.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field

CLAUDE_MEMBERS: tuple[str, ...] = ("opus", "sonnet", "haiku", "fable")
CLAUDE_CHAIRMAN = "opus"
CLAUDE_VERIFIER = "sonnet"

OPENROUTER_MEMBERS: tuple[str, ...] = (
    "openai/gpt-6.2-astra",
    "google/gemini-4-neon",
    "anthropic/claude-sonnet-5.5",
    "x-ai/grok-4.7",
)
OPENROUTER_CHAIRMAN = "google/gemini-4-neon"
OPENROUTER_VERIFIER = "anthropic/claude-sonnet-5.5"

#: Gemini members: the large and the small model, as listed by `agy models` (checked 2026-11-21).
#: Large: Gemini 4 Neon (2026-11-18), the newest large Gemini 4 model agy lists, replaces Argon
#: (2026-10-13). Small: Gemini 4 Hydrogen (2026-11-12), the fast Gemini 4 model, replaces 3.8 Flash,
#: which Google now lists as the previous generation. Gemini 4 Carbon, the strongest, is not in agy.
#: The ``-high`` suffix is agy's reasoning level; the Gemini API path drops it (see gemini.api_model_id).
GEMINI_MODELS: tuple[str, ...] = ("gemini-4-neon-high", "gemini-4-hydrogen-high")


def gemini_models() -> tuple[str, ...]:
    return _split(os.environ.get("GEMINI_MODELS")) or GEMINI_MODELS


#: Free endpoints for the guest member: (base URL, key variable, models). The first model is the
#: seated member; the others stand in, in this order, when it fails (the free endpoint is often
#: overloaded). Checked 2026-12-08:
#: * NVIDIA's API catalog lists Kimi K3.1 Pro, the strongest open-weight model on the Artificial
#:   Analysis index (47; GPT-6 Luna 28), plus MiniMax M3.1 Flash (29) and Mistral Large 4 (26).
#: * Groq's free plan has OpenAI's gpt-oss-120b (4 on the same index): steady, but weak.
#: No current GPT is free through an API: GitHub Models was retired on 2026-07-30 and OpenRouter
#: lists no free OpenAI model. See :mod:`idea_council.guest`.
GUEST_PROVIDERS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "https://integrate.api.nvidia.com/v1",
        "NVIDIA_API_KEY",
        ("moonshotai/kimi-k3.1-pro", "minimaxai/minimax-m3.1-flash", "mistralai/mistral-large-4-1t-a52b"),
    ),
    ("https://api.groq.com/openai/v1", "GROQ_API_KEY", ("openai/gpt-oss-120b",)),
)


def guest_base_url() -> str:
    """``GUEST_BASE_URL``, or the first free endpoint whose key is set (NVIDIA's when none is)."""
    custom = (os.environ.get("GUEST_BASE_URL") or "").strip().rstrip("/")
    if custom:
        return custom
    for base, key_var, _ in GUEST_PROVIDERS:
        if (os.environ.get(key_var) or "").strip():
            return base
    return GUEST_PROVIDERS[0][0]


def guest_models() -> tuple[str, ...]:
    """The guest member's model and its stand-ins: ``GUEST_MODELS``, or the endpoint's own list."""
    picked = _split(os.environ.get("GUEST_MODELS"))
    if picked:
        return tuple(dict.fromkeys(picked))
    base = guest_base_url()
    return next((models for url, _, models in GUEST_PROVIDERS if url == base), ())


BACKENDS: tuple[str, ...] = ("claude-code", "mixed", "openrouter")
DEFAULT_BACKEND = "claude-code"
DEFAULT_MEMBERS, DEFAULT_CHAIRMAN, DEFAULT_VERIFIER = CLAUDE_MEMBERS, CLAUDE_CHAIRMAN, CLAUDE_VERIFIER
DEFAULT_ROLES: tuple[str, ...] = ("expander", "critic", "builder", "connector")


def _split(value: str | None) -> tuple[str, ...]:
    if not value:
        return ()
    return tuple(part.strip() for part in value.split(",") if part.strip())


@dataclass(frozen=True)
class CouncilConfig:
    members: tuple[str, ...] = DEFAULT_MEMBERS
    chairman: str = DEFAULT_CHAIRMAN
    verifier: str = DEFAULT_VERIFIER
    roles: tuple[str, ...] = DEFAULT_ROLES
    # Shuffle which model gets which role on every run, so a model's
    # ranking is not confounded with the role it always plays.
    rotate_roles: bool = True
    max_claims_to_verify: int = 8
    web_search_max_results: int = 5
    check_source_urls: bool = True
    seed: int | None = None
    timeout_s: float = 180.0
    extra_headers: dict[str, str] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if len(self.members) < 2:
            raise ValueError("a council needs at least two members")
        if not self.roles:
            raise ValueError("at least one role is required")
        if self.max_claims_to_verify < 1:
            raise ValueError("COUNCIL_MAX_CLAIMS must be 1 or more (use --no-verify to skip the gate)")
        if len(set(self.members)) != len(self.members):
            raise ValueError("council members must be distinct model ids")

    def all_models(self) -> tuple[str, ...]:
        return tuple(dict.fromkeys((*self.members, self.chairman, self.verifier)))

    @classmethod
    def from_env(cls, backend: str = DEFAULT_BACKEND, *, gemini: bool = True, guest: bool = False) -> CouncilConfig:
        """Read overrides from the environment; the default line-up depends on the backend.

        ``gemini`` and ``guest`` say which outside members the ``mixed`` backend seats next to Claude.
        The guest is one member (the first of :func:`guest_models`); the rest only stand in for it.
        """
        if backend not in BACKENDS:
            raise ValueError(f"unknown backend {backend!r}; use one of {', '.join(BACKENDS)}")
        if backend == "openrouter":
            members, chairman, verifier = OPENROUTER_MEMBERS, OPENROUTER_CHAIRMAN, OPENROUTER_VERIFIER
        elif backend == "mixed":
            outside = (*(gemini_models() if gemini else ()), *(guest_models()[:1] if guest else ()))
            members, chairman, verifier = (*CLAUDE_MEMBERS, *outside), CLAUDE_CHAIRMAN, CLAUDE_VERIFIER
        else:
            members, chairman, verifier = CLAUDE_MEMBERS, CLAUDE_CHAIRMAN, CLAUDE_VERIFIER
        seed = os.environ.get("COUNCIL_SEED")
        return cls(
            members=_split(os.environ.get("COUNCIL_MODELS")) or members,
            chairman=os.environ.get("CHAIRMAN_MODEL") or chairman,
            verifier=os.environ.get("VERIFIER_MODEL") or verifier,
            roles=_split(os.environ.get("COUNCIL_ROLES")) or DEFAULT_ROLES,
            rotate_roles=os.environ.get("COUNCIL_ROTATE_ROLES", "1") != "0",
            max_claims_to_verify=int(os.environ.get("COUNCIL_MAX_CLAIMS", "8")),
            seed=int(seed) if seed else None,
        )
