# Launch readiness from past incidents

Given a launch or change plan, find similar past incidents and produce a cited readiness brief: the risks the plan repeats, the checks to run, and "no relevant precedent found" when that is the truth. A person makes the go/no-go call.

**Status: records done, search being tested.** 33 past incidents are checked and keyword search works. Briefs are not built yet, and there are no results to report.

## Plan

1. **Records** (done): at least 30 past incidents, each checked against its article.
2. **Test cases:** 15 launch plans with known answers, 3 of them with no relevant precedent.
3. **Search:** keyword search first. Search by meaning is added only if it scores better.
4. **Risk brief:** cites the incidents it relies on, or says "no relevant precedent found".
5. **Final test:** run once on the 5 locked plans.
6. **Deployment:** a small online version in a container, with a health check and a way to roll back.
7. **Observability:** time, errors and AI cost recorded for every request, reported as P95 and P99 response times against a written target, with an alert when the target is missed.
8. **Industry tools:** rebuild the search on a slice of the public [EnterpriseRAG-Bench](https://github.com/onyx-dot-app/EnterpriseRAG-Bench) dataset with OpenAI embeddings, Qdrant, Cohere reranking, LangGraph, FastAPI, Docker with Cloud Run, and Arize. Compare its scores with a simple keyword search on the same slice, and always state how many documents were used.

## Setup

Needs [Bun](https://bun.sh).

```bash
bun install
```

## Workflow

| Step | Command | Then you |
| --- | --- | --- |
| Download articles | `bun run import` | Paste any that failed into `data/text/<id>.txt` and rerun |
| Draft the records | `bun run draft 3` for a trial, then `bun run draft` | |
| Check them | `bun run verify` | Nothing, or read the article yourself, correct `data/incidents/<id>.json` and set `"reviewed": true` |
| Create label files | `bun run templates` | Fill in `data/plans/` and give `data/second-labels/` to a second person |
| Find gaps and leaks | `bun run check` | Fix what it lists until it says "Ready for step 5" |
| Search | `bun run search "We are rotating the storage credentials"` | Add `--before 2025-01-01` to see only incidents before a date |
| Build the database | `bun run db` | |

`verify` numbers every sentence in the article, asks a model to correct each field and name the sentences that prove it, then has a second call split each claim into facts and rule on every one, using only those sentences. Failed fields get up to two more tries with the judge's reason. Records that still fail stay out of the database. Passing sets `aiChecked`, never `reviewed`, which means a person checked it against the article. This lowers the chance of an error but does not rule it out.

How the current 33 were checked:

- 7 by a person against the article (`reviewed`).
- 26 by `verify`, then again by a second AI review of each claim against its quoted sentences. `verify` had passed 28. The review corrected 15 (7 had a wrong or conflicting number, time or date) and dropped 2, which have `"aiChecked": 0`. The review did not reread the full articles.

`draft` and `verify` need an OpenAI key and a model name: copy `.env.example` to `.env`. You can skip it and fill in the records by hand.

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
