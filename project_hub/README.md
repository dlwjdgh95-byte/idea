# project_hub

Several projects, each in its own repository, read side by side once a week.

The hub does not merge the projects. A small collector reads each repository
as it is and prints the week's plain facts per theme. Weekly cards and
cross-project suggestions are written from those facts, and live outside
this repository (the cards hold personal detail; this repository is public).

```
python -m project_hub --config sources.json                # this week, digest
python -m project_hub --config sources.json --json         # the same as JSON
python -m project_hub --config sources.json --week-end 2026-12-19
```

A week is seven local days ending on `--week-end` (default today, time zone
`Asia/Seoul`, change with `--tz`). On Windows, time zones need `pip install tzdata`.

## The sources file

See `sources.example.json`. Keep the real file out of this repository.

| Key | Meaning |
|---|---|
| `name` | Theme name. One repository can serve two themes with different `paths`. |
| `repo` | Path of a local clone. |
| `paths` | Optional. Only commits that touch these paths count. |
| `auto_subjects` | Optional regexes. A commit whose subject matches is counted as automated, not as work. |
| `metrics` | Optional numbers read from files the project already keeps. |

Metric kinds:

- `tsv`: rows of tab-separated files (`glob`) whose `date_col` falls in the
  week; `value_col` aggregated by `agg` (`mean`, `sum`, `min`, `max`, `count`).
- `files`: how many files matching `glob` have a name that starts with a date
  in the week.
- `key`: the value of a `key: value` line in `file`. A current reading, not a
  weekly one.

Metric paths must stay inside the repository.

## What a card holds

`work` and `auto` commit counts (merge commits are left out), `active_days`,
`last_work_day`, up to eight recent `subjects`, `work_previous_week`, the
`metrics`, and `history_cut`.

`history_cut` is true when the clone is shallow and may not reach back two
weeks; the counts are then a lower bound. Deepen the clone first, by commit
count:

```
git -C <repo> fetch --depth=500 origin <branch>
```

For a theme with no `metrics`, a clone without file contents has the whole
history and stays small:

```
git clone --filter=blob:none --no-checkout <url> <dir>
```

`git fetch --shallow-since` returned too little history through one proxy
(2026-12-19), so the examples use a depth.

A theme whose repository cannot be read gets an `error` instead of counts and
the others are still collected. The command exits 1 only when every theme
failed, and 2 when the arguments or the sources file are wrong.
