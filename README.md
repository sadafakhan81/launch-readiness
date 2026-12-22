# Launch readiness from past incidents

Given a launch or change plan, find similar past incidents and produce a cited readiness brief: the risks the plan repeats, the checks to run, and "no relevant precedent found" when that is the truth. A person makes the go/no-go call.

**Status: collecting data.** Search and briefs are not built yet, and there are no results to report.

## Setup

Needs [Bun](https://bun.sh).

```bash
bun install
```

## Workflow

| Step | Command | Then you |
| --- | --- | --- |
| Download articles | `bun run import` | Paste any that failed into `data/text/<id>.txt` and rerun |
| Draft the records | `bun run draft` | Read each article, correct `data/incidents/<id>.json`, set `"reviewed": true` |
| Create label files | `bun run templates` | Fill in `data/plans/` and give `data/second-labels/` to a second person |
| Find gaps and leaks | `bun run check` | Fix what it lists until it says "Ready for step 5" |
| Build the database | `bun run db` | |

`draft` needs an OpenAI key and a model name: copy `.env.example` to `.env`. You can skip it and fill in the records by hand.

Add incidents by adding `id`, `company` and `url` to `data/sources.json`.

## Writing a launch plan

Each file in `data/plans/` is one test case.

- `modeledOn`: a **later** incident the plan is based on. Write the plan as its team might have before launch, without hinting at what went wrong.
- `cutoffDate`: on or before the date of that incident. Search will only see incidents before the cutoff.
- `relevantIncidents`: ids of earlier incidents a good reviewer would bring up. Pick them by reading, not by using a search tool, or you will only label what search already finds.
- `expectedRisks`: the risks that reviewer would raise.
- `hasPrecedent`: `false` for the three plans where nothing relevant exists. Leave `relevantIncidents` empty for those.
- `split`: do not look at results for `locked` plans until the final evaluation.

The second person fills in their sheets without seeing yours. If they find no relevant incident, they should still list the risks they would raise.

## Data

`data/sources.json` is a hand-picked subset of [danluu/post-mortems](https://github.com/danluu/post-mortems). Article text belongs to its publishers, so it stays on your machine and out of git.

## Tests

```bash
bun test
bun run typecheck
```
