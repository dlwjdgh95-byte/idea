import json
import os
import re
import subprocess
from datetime import date
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest

from project_hub import ConfigError, Theme, Window, collect, load_config, render_markdown
from project_hub.__main__ import main
from project_hub.collect import collect_theme

WEEK_END = date(2026, 12, 19)  # week is 12-13 .. 12-19 in Asia/Seoul
KST = ZoneInfo("Asia/Seoul")


def git(repo: Path, *args: str, when: str | None = None) -> None:
    env = dict(os.environ)
    env.update(
        GIT_AUTHOR_NAME="t",
        GIT_AUTHOR_EMAIL="t@example.com",
        GIT_COMMITTER_NAME="t",
        GIT_COMMITTER_EMAIL="t@example.com",
        GIT_CONFIG_GLOBAL=os.devnull,
        GIT_CONFIG_SYSTEM=os.devnull,
    )
    if when:
        env.update(GIT_AUTHOR_DATE=when, GIT_COMMITTER_DATE=when)
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, env=env)


def commit(repo: Path, subject: str, when: str, path: str = "notes.txt") -> None:
    target = repo / path
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("a", encoding="utf-8") as handle:
        handle.write(subject + "\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-m", subject, when=when)


@pytest.fixture
def repo(tmp_path: Path) -> Path:
    path = tmp_path / "repo"
    path.mkdir()
    git(path, "init", "-q", "-b", "main")
    return path


def theme(repo: Path, **kwargs) -> Theme:
    return Theme(name="t", repo=repo, **kwargs)


def card_for(theme_: Theme) -> dict:
    return collect_theme(theme_, Window(WEEK_END, KST))


def test_counts_work_and_automated_commits_inside_the_week(repo):
    commit(repo, "old work", "2026-12-01T10:00:00+09:00")
    commit(repo, "last week work", "2026-12-08T10:00:00+09:00")
    commit(repo, "feature one", "2026-12-14T10:00:00+09:00")
    commit(repo, "chore(sync): steps", "2026-12-14T11:00:00+09:00")
    commit(repo, "feature two", "2026-12-16T10:00:00+09:00")
    commit(repo, "feature three", "2026-12-16T12:00:00+09:00")

    card = card_for(theme(repo, auto_subjects=[re.compile(r"^chore\(")]))

    assert card["work"] == 3
    assert card["auto"] == 1
    assert card["active_days"] == 2
    assert card["last_work_day"] == "2026-12-16"
    assert card["work_previous_week"] == 1
    assert card["subjects"] == ["feature three", "feature two", "feature one"]
    assert card["history_cut"] is False


def test_week_edges_follow_the_local_time_zone(repo):
    # 15:30 UTC on the 12th is 00:30 on the 13th in Seoul: inside.
    commit(repo, "just inside start", "2026-12-12T15:30:00+00:00")
    # 14:30 UTC on the 12th is 23:30 on the 12th in Seoul: previous week.
    commit(repo, "just before start", "2026-12-12T14:30:00+00:00")
    # 23:59 on the 19th in Seoul: inside. 00:01 on the 20th: outside.
    commit(repo, "just inside end", "2026-12-19T23:59:00+09:00")
    commit(repo, "after end", "2026-12-20T00:01:00+09:00")

    card = card_for(theme(repo))

    assert sorted(card["subjects"]) == ["just inside end", "just inside start"]
    assert card["work_previous_week"] == 1


def test_paths_let_one_repository_serve_two_themes(repo):
    commit(repo, "wiki page", "2026-12-15T10:00:00+09:00", path="wiki/a.md")
    commit(repo, "meal log", "2026-12-15T11:00:00+09:00", path="health/log.tsv")
    commit(repo, "meal log 2", "2026-12-16T11:00:00+09:00", path="health/log.tsv")

    assert card_for(theme(repo, paths=["wiki/"]))["subjects"] == ["wiki page"]
    assert card_for(theme(repo, paths=["health/"]))["work"] == 2


def test_merge_commits_are_not_counted(repo):
    commit(repo, "base", "2026-12-13T09:00:00+09:00")
    git(repo, "checkout", "-q", "-b", "side")
    commit(repo, "side work", "2026-12-14T09:00:00+09:00", path="side.txt")
    git(repo, "checkout", "-q", "main")
    commit(repo, "main work", "2026-12-14T10:00:00+09:00", path="main.txt")
    git(repo, "merge", "-q", "--no-ff", "side", "-m", "Merge side", when="2026-12-15T09:00:00+09:00")

    card = card_for(theme(repo))

    assert card["work"] == 3
    assert "Merge side" not in card["subjects"]


def test_metrics_read_numbers_the_project_already_keeps(repo):
    (repo / "health/sleep").mkdir(parents=True)
    (repo / "health/sleep/2026-12.tsv").write_text(
        "\ufeffdate\tstart\tend\thours\tsrc\n"  # a byte order mark must not hide the column
        "2026-12-12\t01:00\t07:00\t6.0\tphone\n"  # previous week
        "2026-12-13\t01:00\t07:00\t6.5\tphone\n"
        "2026-12-16\t01:00\t07:00\t5.5\tphone\n"
        "2026-12-17\t01:00\t07:00\tn/a\tphone\n"  # unreadable value is skipped
        "2026-12-19\t01:00\t08:00\t7.5\tphone\n",
        encoding="utf-8",
    )
    sessions = repo / "health/workout"
    sessions.mkdir(parents=True)
    for name in ["2026-12-10-a.json", "2026-12-13-b.json", "2026-12-17-c.json", "notes.json"]:
        (sessions / name).write_text("{}", encoding="utf-8")
    (repo / "health/state.md").write_text("---\ntrend_kg_per_wk: -0.5\n---\n", encoding="utf-8")
    commit(repo, "data", "2026-12-19T10:00:00+09:00")

    metrics = card_for(
        theme(
            repo,
            metrics=[
                {"label": "sleep", "kind": "tsv", "glob": "health/sleep/*.tsv", "value_col": "hours"},
                {"label": "short nights", "kind": "tsv", "glob": "health/sleep/*.tsv", "value_col": "hours", "agg": "min"},
                {"label": "workouts", "kind": "files", "glob": "health/workout/*.json"},
                {"label": "trend", "kind": "key", "file": "health/state.md", "key": "trend_kg_per_wk"},
            ],
        )
    )["metrics"]

    assert metrics == [
        {"label": "sleep", "value": 6.5, "n": 3},
        {"label": "short nights", "value": 5.5, "n": 3},
        {"label": "workouts", "value": 2, "n": 2},
        {"label": "trend", "value": "-0.5", "n": 1},
    ]


def test_a_bad_metric_reports_an_error_and_the_rest_still_work(repo, tmp_path):
    (tmp_path / "secret.md").write_text("token: abc\n", encoding="utf-8")
    (repo / "state.md").write_text("ok: 1\n", encoding="utf-8")
    commit(repo, "data", "2026-12-19T10:00:00+09:00")

    metrics = card_for(
        theme(
            repo,
            metrics=[
                {"label": "missing", "kind": "tsv", "glob": "none/*.tsv", "value_col": "hours"},
                {"label": "escape", "kind": "key", "file": "../secret.md", "key": "token"},
                {"label": "escape glob", "kind": "files", "glob": "../*.md"},
                {"label": "what", "kind": "sql"},
                {"label": "no column", "kind": "tsv", "glob": "*.md"},
                {"label": "typo column", "kind": "tsv", "glob": "*.md", "value_col": "hours"},
                {"label": "absent key", "kind": "key", "file": "state.md", "key": "nope"},
                {"label": "fine", "kind": "key", "file": "state.md", "key": "ok"},
            ],
        )
    )["metrics"]

    by_label = {m["label"]: m for m in metrics}
    assert by_label["missing"]["error"] == "file not found"
    assert "leaves the repository" in by_label["escape"]["error"]
    assert "leaves the repository" in by_label["escape glob"]["error"]
    assert "unknown kind" in by_label["what"]["error"]
    assert "value_col" in by_label["no column"]["error"]
    assert "is not in state.md" in by_label["typo column"]["error"]
    assert by_label["absent key"] == {"label": "absent key", "value": None, "n": 0}
    assert by_label["fine"]["value"] == "1"
    assert "abc" not in json.dumps(metrics)


def test_shallow_clone_that_cannot_reach_two_weeks_back_is_flagged(repo, tmp_path):
    commit(repo, "old", "2026-12-01T10:00:00+09:00")
    commit(repo, "new", "2026-12-18T10:00:00+09:00")
    shallow = tmp_path / "shallow"
    subprocess.run(
        ["git", "clone", "-q", "--depth", "1", repo.as_uri(), str(shallow)],
        check=True,
        capture_output=True,
    )

    card = card_for(theme(shallow))

    assert card["work"] == 1
    assert card["history_cut"] is True


def test_merge_at_the_edge_of_a_shallow_clone_is_still_not_work(repo, tmp_path):
    commit(repo, "base", "2026-12-13T09:00:00+09:00")
    git(repo, "checkout", "-q", "-b", "side")
    commit(repo, "side work", "2026-12-14T09:00:00+09:00", path="side.txt")
    git(repo, "checkout", "-q", "main")
    git(repo, "merge", "-q", "--no-ff", "side", "-m", "Merge pull request #8", when="2026-12-15T09:00:00+09:00")
    shallow = tmp_path / "shallow"
    subprocess.run(
        ["git", "clone", "-q", "--depth", "1", repo.as_uri(), str(shallow)],
        check=True,
        capture_output=True,
    )

    card = card_for(theme(shallow))

    assert card["work"] == 0
    assert card["subjects"] == []
    assert card["history_cut"] is True


def test_missing_repository_gives_an_error_card_and_others_continue(repo, tmp_path):
    commit(repo, "work", "2026-12-15T10:00:00+09:00")
    themes = [Theme(name="gone", repo=tmp_path / "nowhere"), Theme(name="here", repo=repo)]

    cards = collect(themes, WEEK_END)

    assert cards[0] == {
        "theme": "gone",
        "week_start": "2026-12-13",
        "week_end": "2026-12-19",
        "error": "repository not found",
    }
    assert cards[1]["work"] == 1
    digest = render_markdown(cards)
    assert "## gone" in digest and "could not read" in digest
    assert "## here" in digest and "work commits: 1 on 1 day(s)" in digest


def test_empty_repository_and_quiet_week_do_not_crash(repo):
    card = card_for(theme(repo))  # no commits at all
    assert "error" in card or card["work"] == 0

    commit(repo, "long ago", "2026-01-01T10:00:00+09:00")
    card = card_for(theme(repo))
    assert card["work"] == 0
    assert card["last_work_day"] is None
    assert "none this week" in render_markdown([card])
    assert render_markdown([]) == "No themes.\n"


def write_config(tmp_path: Path, data) -> Path:
    path = tmp_path / "sources.json"
    path.write_text(data if isinstance(data, str) else json.dumps(data), encoding="utf-8")
    return path


@pytest.mark.parametrize(
    "data, needle",
    [
        ("{not json", "not valid JSON"),
        ({"themes": []}, "non-empty"),
        ([1, 2], "non-empty"),
        ({"themes": ["x"]}, "must be an object"),
        ({"themes": [{"repo": "/x"}]}, 'needs a "name"'),
        ({"themes": [{"name": "a"}]}, 'needs a "repo"'),
        ({"themes": [{"name": "a", "repo": "/x"}, {"name": "a", "repo": "/y"}]}, "used twice"),
        ({"themes": [{"name": "a", "repo": "/x", "auto_subjects": ["("]}]}, "not a valid regex"),
        ({"themes": [{"name": "a", "repo": "/x", "paths": "wiki/"}]}, "list of strings"),
        ({"themes": [{"name": "a", "repo": "/x", "metrics": ["tsv"]}]}, "list of objects"),
    ],
)
def test_config_problems_say_what_to_fix(tmp_path, data, needle):
    with pytest.raises(ConfigError, match=re.escape(needle)):
        load_config(write_config(tmp_path, data))


def test_missing_config_file_is_a_config_error(tmp_path):
    with pytest.raises(ConfigError, match="not found"):
        load_config(tmp_path / "absent.json")


def test_command_line_prints_json_and_digest(repo, tmp_path, capsys):
    commit(repo, "work", "2026-12-15T10:00:00+09:00")
    config = write_config(tmp_path, {"themes": [{"name": "here", "repo": str(repo)}]})

    assert main(["--config", str(config), "--week-end", "2026-12-19", "--json"]) == 0
    cards = json.loads(capsys.readouterr().out)
    assert cards[0]["theme"] == "here" and cards[0]["work"] == 1

    assert main(["--config", str(config), "--week-end", "2026-12-19"]) == 0
    assert "# Week 2026-12-13 to 2026-12-19" in capsys.readouterr().out


def test_command_line_rejects_bad_input(repo, tmp_path, capsys):
    config = write_config(tmp_path, {"themes": [{"name": "gone", "repo": str(tmp_path / "x")}]})

    assert main(["--config", str(config), "--week-end", "12/19"]) == 2
    assert main(["--config", str(config), "--tz", "Mars/Olympus"]) == 2
    assert main(["--config", str(tmp_path / "absent.json")]) == 2
    assert main(["--config", str(config), "--week-end", "2026-12-19"]) == 1  # every theme failed
    assert "error" in capsys.readouterr().err
