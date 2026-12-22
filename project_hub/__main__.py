"""``python -m project_hub --config sources.json`` prints the week's facts."""

from __future__ import annotations

import argparse
import json
import sys
from datetime import date, datetime
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from .collect import DEFAULT_TZ, ConfigError, collect, load_config, render_markdown


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="project_hub",
        description="Collect one week of facts from the repositories in a sources file.",
    )
    parser.add_argument("--config", required=True, type=Path, help="sources JSON file")
    parser.add_argument(
        "--week-end",
        help="last day of the week, YYYY-MM-DD (default: today in --tz)",
    )
    parser.add_argument("--tz", default=DEFAULT_TZ, help=f"time zone (default {DEFAULT_TZ})")
    parser.add_argument("--json", action="store_true", help="print JSON instead of a digest")
    args = parser.parse_args(argv)

    try:
        zone = ZoneInfo(args.tz)
    except (ZoneInfoNotFoundError, ValueError):
        print(f"error: unknown time zone {args.tz!r}", file=sys.stderr)
        return 2
    if args.week_end:
        try:
            week_end = date.fromisoformat(args.week_end)
        except ValueError:
            print("error: --week-end must look like 2026-12-19", file=sys.stderr)
            return 2
    else:
        week_end = datetime.now(zone).date()
    try:
        themes = load_config(args.config)
    except ConfigError as err:
        print(f"error: {err}", file=sys.stderr)
        return 2

    cards = collect(themes, week_end, args.tz)
    if args.json:
        print(json.dumps(cards, ensure_ascii=False, indent=2))
    else:
        print(render_markdown(cards))
    return 1 if all("error" in card for card in cards) else 0


if __name__ == "__main__":
    raise SystemExit(main())
