"""Collect one week of plain facts from several project repositories.

The hub does not merge projects. It reads each repository as it is and
returns, per theme, what changed in the week: how many commits were real
work and how many were automated, on how many days, what they said, and a
few numbers read from files the project already keeps. A person or a model
writes the weekly card from these facts; this module only gathers them.

Nothing here writes to the repositories it reads.
"""

from __future__ import annotations

import csv
import json
import re
import subprocess
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

DEFAULT_TZ = "Asia/Seoul"
WEEK_DAYS = 7
MAX_SUBJECTS = 8
_DATE_AT_START = re.compile(r"^(\d{4}-\d{2}-\d{2})")
_SEP = "\x1f"


class ConfigError(ValueError):
    """The sources file is not usable. The message says what to fix."""


@dataclass
class Window:
    """Seven local days ending on ``end``, both ends included."""

    end: date
    tz: ZoneInfo

    @property
    def start(self) -> date:
        return self.end - timedelta(days=WEEK_DAYS - 1)

    @property
    def previous(self) -> "Window":
        return Window(self.start - timedelta(days=1), self.tz)

    def holds(self, day: date) -> bool:
        return self.start <= day <= self.end

    def starts_at(self) -> datetime:
        return datetime.combine(self.start, time.min, tzinfo=self.tz)


@dataclass
class Theme:
    name: str
    repo: Path
    paths: list[str] = field(default_factory=list)
    auto_subjects: list[re.Pattern[str]] = field(default_factory=list)
    metrics: list[dict[str, Any]] = field(default_factory=list)


def load_config(path: Path) -> list[Theme]:
    try:
        raw = json.loads(Path(path).read_text(encoding="utf-8"))
    except FileNotFoundError as err:
        raise ConfigError(f"sources file not found: {path}") from err
    except json.JSONDecodeError as err:
        raise ConfigError(f"sources file is not valid JSON: {err}") from err
    themes = raw.get("themes") if isinstance(raw, dict) else None
    if not isinstance(themes, list) or not themes:
        raise ConfigError('sources file needs a non-empty "themes" list')
    out: list[Theme] = []
    seen: set[str] = set()
    for index, item in enumerate(themes):
        if not isinstance(item, dict):
            raise ConfigError(f"theme #{index + 1} must be an object")
        name = item.get("name")
        repo = item.get("repo")
        if not isinstance(name, str) or not name.strip():
            raise ConfigError(f'theme #{index + 1} needs a "name"')
        if name in seen:
            raise ConfigError(f'theme name "{name}" is used twice')
        seen.add(name)
        if not isinstance(repo, str) or not repo.strip():
            raise ConfigError(f'theme "{name}" needs a "repo" path')
        patterns = []
        for text in _string_list(item, "auto_subjects", name):
            try:
                patterns.append(re.compile(text))
            except re.error as err:
                raise ConfigError(
                    f'theme "{name}": auto_subjects pattern {text!r} is not a valid regex: {err}'
                ) from err
        metrics = item.get("metrics", [])
        if not isinstance(metrics, list) or not all(isinstance(m, dict) for m in metrics):
            raise ConfigError(f'theme "{name}": "metrics" must be a list of objects')
        out.append(
            Theme(
                name=name,
                repo=Path(repo).expanduser(),
                paths=_string_list(item, "paths", name),
                auto_subjects=patterns,
                metrics=metrics,
            )
        )
    return out


def _string_list(item: dict[str, Any], key: str, theme: str) -> list[str]:
    value = item.get(key, [])
    if not isinstance(value, list) or not all(isinstance(v, str) for v in value):
        raise ConfigError(f'theme "{theme}": "{key}" must be a list of strings')
    return value


# ---------------------------------------------------------------- git facts


def _git(repo: Path, *args: str) -> str:
    done = subprocess.run(
        ["git", "-C", str(repo), *args],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        check=False,
    )
    if done.returncode != 0:
        raise RuntimeError(done.stderr.strip() or f"git {args[0]} failed")
    return done.stdout


def _shallow_boundary(repo: Path) -> set[str]:
    """Commits a shallow clone ends at. Their parents are hidden from us."""
    listed = _git(repo, "rev-parse", "--git-path", "shallow").strip()
    path = Path(listed) if Path(listed).is_absolute() else repo / listed
    try:
        return set(path.read_text(encoding="utf-8").split())
    except OSError:
        return set()


def _commits(theme: Theme, since: datetime) -> list[tuple[date, str, bool]]:
    """(local commit day, subject, is a merge) for commits on or after ``since``."""
    args = [
        "log",
        f"--since={since.isoformat()}",
        f"--pretty=format:%H{_SEP}%cI{_SEP}%P{_SEP}%s",
    ]
    if theme.paths:
        args += ["--", *theme.paths]
    boundary = _shallow_boundary(theme.repo)
    rows = []
    for line in _git(theme.repo, *args).splitlines():
        parts = line.split(_SEP, 3)
        if len(parts) != 4:
            continue
        sha, stamp, parents, subject = parts
        subject = subject.strip()
        merge = len(parents.split()) > 1
        if sha in boundary and subject.startswith("Merge "):
            # A boundary commit shows no parents, so a merge there looks like
            # ordinary work. Its subject is the only sign left.
            merge = True
        day = datetime.fromisoformat(stamp).astimezone(since.tzinfo).date()
        rows.append((day, subject, merge))
    return rows


def _history_cut(theme: Theme, needed_from: datetime) -> bool:
    """True when a shallow clone may not reach back to ``needed_from``.

    A shallow clone ends at its boundary commits. If the oldest commit we
    can see is newer than the start of the span we count, earlier commits of
    that span may be missing and the counts are a lower bound.
    """
    if _git(theme.repo, "rev-parse", "--is-shallow-repository").strip() != "true":
        return False
    stamps = _git(theme.repo, "log", "--pretty=format:%cI").split()
    if not stamps:
        return True
    oldest = min(datetime.fromisoformat(s) for s in stamps)
    return oldest > needed_from


def _is_auto(subject: str, theme: Theme) -> bool:
    return any(p.search(subject) for p in theme.auto_subjects)


def _count(rows: list[tuple[date, str, bool]], window: Window, theme: Theme) -> dict[str, Any]:
    work: list[tuple[date, str]] = []
    auto = 0
    for day, subject, merge in rows:
        if merge or not window.holds(day):
            continue
        if _is_auto(subject, theme):
            auto += 1
        else:
            work.append((day, subject))
    subjects: list[str] = []
    for _, subject in work:  # git log is newest first
        if subject not in subjects:
            subjects.append(subject)
        if len(subjects) == MAX_SUBJECTS:
            break
    return {
        "work": len(work),
        "auto": auto,
        "active_days": len({day for day, _ in work}),
        "last_work_day": max((day for day, _ in work), default=None),
        "subjects": subjects,
    }


# ------------------------------------------------------------------ metrics


def _inside(repo: Path, relative: str) -> Path:
    root = repo.resolve()
    target = (root / relative).resolve()
    if target != root and root not in target.parents:
        raise ValueError("path leaves the repository")
    return target


def _glob(repo: Path, pattern: str) -> list[Path]:
    if Path(pattern).is_absolute() or ".." in Path(pattern).parts:
        raise ValueError("path leaves the repository")
    root = repo.resolve()
    found = []
    for path in sorted(repo.glob(pattern)):
        resolved = path.resolve()
        if root in resolved.parents and resolved.is_file():
            found.append(resolved)
    return found


def _metric_tsv(repo: Path, spec: dict[str, Any], window: Window) -> dict[str, Any]:
    date_col = spec.get("date_col", "date")
    value_col = spec["value_col"]
    agg = spec.get("agg", "mean")
    if agg not in {"mean", "sum", "min", "max", "count"}:
        raise ValueError(f"unknown agg {agg!r}")
    values: list[float] = []
    files = _glob(repo, spec["glob"])
    if not files:
        raise FileNotFoundError(spec["glob"])
    for path in files:
        with path.open(encoding="utf-8-sig", newline="") as handle:
            reader = csv.DictReader(handle, delimiter="\t")
            for column in (date_col, value_col):
                if column not in (reader.fieldnames or []):
                    raise ValueError(f"column {column!r} is not in {path.name}")
            for row in reader:
                match = _DATE_AT_START.match((row.get(date_col) or "").strip())
                if not match:
                    continue
                try:
                    day = date.fromisoformat(match.group(1))
                    number = float((row.get(value_col) or "").strip())
                except ValueError:
                    continue
                if window.holds(day):
                    values.append(number)
    if agg == "count":
        return {"value": len(values), "n": len(values)}
    if not values:
        return {"value": None, "n": 0}
    result = {
        "mean": sum(values) / len(values),
        "sum": sum(values),
        "min": min(values),
        "max": max(values),
    }[agg]
    return {"value": round(result, 2), "n": len(values)}


def _metric_files(repo: Path, spec: dict[str, Any], window: Window) -> dict[str, Any]:
    """Count files whose name starts with a date inside the window."""
    count = 0
    for path in _glob(repo, spec["glob"]):
        match = _DATE_AT_START.match(path.name)
        if not match:
            continue
        try:
            day = date.fromisoformat(match.group(1))
        except ValueError:
            continue
        if window.holds(day):
            count += 1
    return {"value": count, "n": count}


def _metric_key(repo: Path, spec: dict[str, Any], _window: Window) -> dict[str, Any]:
    """Read ``key: value`` from a text file. A current reading, not a weekly one."""
    path = _inside(repo, spec["file"])
    wanted = re.compile(rf"^{re.escape(spec['key'])}\s*:\s*(.*)$")
    for line in path.read_text(encoding="utf-8").splitlines():
        match = wanted.match(line.strip())
        if match:
            return {"value": match.group(1).strip(), "n": 1}
    return {"value": None, "n": 0}


_METRICS = {"tsv": _metric_tsv, "files": _metric_files, "key": _metric_key}


def _metric(repo: Path, spec: dict[str, Any], window: Window) -> dict[str, Any]:
    label = str(spec.get("label") or spec.get("kind") or "metric")
    kind = spec.get("kind")
    reader = _METRICS.get(kind)
    if reader is None:
        return {"label": label, "error": f"unknown kind {kind!r}"}
    try:
        return {"label": label, **reader(repo, spec, window)}
    except KeyError as err:
        return {"label": label, "error": f"missing setting {err.args[0]!r}"}
    except FileNotFoundError:
        return {"label": label, "error": "file not found"}
    except (OSError, ValueError, UnicodeDecodeError) as err:
        return {"label": label, "error": str(err)}


# ----------------------------------------------------------------- assemble


def collect_theme(theme: Theme, window: Window) -> dict[str, Any]:
    card: dict[str, Any] = {
        "theme": theme.name,
        "week_start": window.start.isoformat(),
        "week_end": window.end.isoformat(),
    }
    if not (theme.repo / ".git").exists():
        card["error"] = "repository not found"
        return card
    try:
        span_start = window.previous.starts_at()
        rows = _commits(theme, span_start)
        this_week = _count(rows, window, theme)
        last_week = _count(rows, window.previous, theme)
        cut = _history_cut(theme, span_start)
    except (RuntimeError, OSError, ValueError) as err:
        card["error"] = f"git: {err}"
        return card
    last_day = this_week.pop("last_work_day")
    card.update(this_week)
    card["last_work_day"] = last_day.isoformat() if last_day else None
    card["work_previous_week"] = last_week["work"]
    card["history_cut"] = cut
    card["metrics"] = [_metric(theme.repo, spec, window) for spec in theme.metrics]
    return card


def collect(themes: list[Theme], week_end: date, tz: str = DEFAULT_TZ) -> list[dict[str, Any]]:
    window = Window(week_end, ZoneInfo(tz))
    return [collect_theme(theme, window) for theme in themes]


def render_markdown(cards: list[dict[str, Any]]) -> str:
    """A plain digest to write weekly cards from."""
    if not cards:
        return "No themes.\n"
    lines = [f"# Week {cards[0]['week_start']} to {cards[0]['week_end']}", ""]
    for card in cards:
        lines.append(f"## {card['theme']}")
        if "error" in card:
            lines += [f"- could not read: {card['error']}", ""]
            continue
        note = " (history is cut short; counts are a lower bound)" if card["history_cut"] else ""
        lines.append(
            f"- work commits: {card['work']} on {card['active_days']} day(s), "
            f"previous week {card['work_previous_week']}{note}"
        )
        lines.append(f"- automated commits: {card['auto']}")
        lines.append(f"- last work day: {card['last_work_day'] or 'none this week'}")
        for metric in card["metrics"]:
            if "error" in metric:
                lines.append(f"- {metric['label']}: could not read ({metric['error']})")
            elif metric["value"] is None:
                lines.append(f"- {metric['label']}: no data this week")
            else:
                lines.append(f"- {metric['label']}: {metric['value']} (n={metric['n']})")
        if card["subjects"]:
            lines.append("- recent work:")
            lines += [f"  - {subject}" for subject in card["subjects"]]
        lines.append("")
    return "\n".join(lines)
