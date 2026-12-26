# Setup, releasing and monitoring

[Back to the front page](../README.md)

## Setup

Needs [Bun](https://bun.sh).

```bash
bun install
```

## Commands

| Step | Command | Then you |
| --- | --- | --- |
| Download articles | `bun run import` | Paste any that failed into `data/text/<id>.txt` and rerun |
| Draft the records | `bun run draft 3` for a trial, then `bun run draft` | |
| Check them | `bun run verify` | Nothing, or read the article yourself, correct `data/incidents/<id>.json` and set `"reviewed": true` |
| Create label files | `bun run templates` | Fill in `data/plans/` and give `data/second-labels/` to a second person |
| Find gaps and leaks | `bun run check` | Fix what it lists until it says "Ready for step 5" |
| Search | `bun run search "We are rotating the storage credentials"` | Add `--before 2025-01-01` to see only incidents before a date, or `--by meaning` or `--by both` to use embeddings |
| Review a plan | `bun run review "We are rotating the storage credentials"` | Read the risks it raises, or "No relevant precedent found". Do not type in confidential plans: they are sent to the model provider |
| Write a risk brief | `bun run brief plan-01`, or describe a launch in quotes | Read it, check the sources, and make the go or no-go call. Add `--out brief.md` to save it |
| Open the web page | `bun run serve`, then http://localhost:3000 | The examples need no key and nothing installed. Your own plans need a Gemini key and the Python packages below |
| Score the search | `bun run eval` | Compare the kinds of search on the practice plans. Keep `--locked` for the one final test |
| Build the database | `bun run db` | |

`verify` numbers every sentence in the article, asks a model to correct each field and name the sentences that prove it, then has a second call split each claim into facts and rule on every one, using only those sentences. Failed fields get up to two more tries with the judge's reason. Records that still fail stay out of the database. Passing sets `aiChecked`, never `reviewed`, which means a person checked it against the article. This lowers the chance of an error but does not rule it out.

How the current 33 were checked:

- 7 by a person against the article (`reviewed`).
- 26 by `verify`, then again by a second AI review of each claim against its quoted sentences. `verify` had passed 28. The review corrected 15 (7 had a wrong or conflicting number, time or date) and dropped 2, which have `"aiChecked": 0`. The review did not reread the full articles.

`review`, `brief`, `draft` and `verify` need a Gemini key (free tier) or an OpenAI key and model name: copy `.env.example` to `.env`. You can skip it and fill in the records by hand.

Add incidents by adding `id`, `company` and `url` to `data/sources.json`.

## Releasing it

With Docker running and `GEMINI_API_KEY` set:

- `bun run release v1` builds a container and starts it beside the live one. It goes live only if the health check passes **and** a known example gives the right brief.
- `bun run rollback` goes back to the version before.

On a network that needs its own certificate, set `DOCKER_BUILD_ARGS="--secret id=ca,src=<certificate file>"`.

The container runs read-only, without admin rights, and never writes a launch plan to disk. New plans are capped at 9 a day (`BRIEFS_PER_DAY`), because the free model allows 20 calls a day and a brief needs up to 2. The measurements and the daily count are kept in a Docker volume, so they survive a release.

`/health` checks that the records are loaded, the search model runs and a model key is set. It does not check that the key works, because that would use up the daily limit.

**Rollback drill, December 25, 2026, on one machine:**

| Version | What was wrong | Result |
| --- | --- | --- |
| v1 | Nothing | Live |
| v2 | Outage records missing | Refused by the health check |
| v3 | Healthy, but kept the weak risks and dropped the strong ones | Refused by the known example |
| v4 | Same as v3, forced live without tests | `/health` said healthy while briefs were wrong. Rolled back in 0.9 seconds, with about half a second of no answer |

A health check shows that the app is running, not that its answers are right, so a release needs both checks.

## Watching it

Open `/monitor` on the running app. For every request it records how long each step took, how many model calls and tokens it used, and what kind of problem there was. **It never stores the launch plan or the brief.**

| Alert | When it fires | What to do |
| --- | --- | --- |
| Briefs may be wrong | A known example, checked at startup and every 5 minutes, stops citing the right outage | `bun run rollback` |
| No brief | 2 of the last 5 new plans failed | Check the model provider, and the last release |
| Slow | 2 of the last 5 new plans took longer than 20 seconds | See which step grew on `/monitor` |
| Daily limit | 16 of the 20 free calls to one model are used | Wait for midnight Pacific time, or pay for more |

Targets: 95% of new plans get a brief, within 20 seconds. I chose both; no users have asked for them yet.

**First measurements, December 25, 2026:** 6 made-up plans, all answered. Typical time 5.7 seconds, slowest 8.5. The first model took about two thirds of the time. A brief would cost about 0.4 cents at paid prices (an estimate from price trackers, not from a bill). Six plans are too few for a P95, so the page shows the slowest one until there are 20.

**Alert drill, same day, with a stand-in for the model:** making it slow raised the slow alert, breaking it raised the no-brief alert, and both cleared after recovery. Releasing the v4 bug again raised the wrong-briefs alert at startup.

What it does not do yet:

- Alerts show on the page and in the log. Nobody gets a message.
- The known example uses a saved model answer. It catches a bad release, but not a model that gets worse over time.
- The daily count covers this app only, not other uses of the same key.

## Writing a launch plan

Each file in `data/plans/` is one test case.

- `modeledOn`: a **later** incident the plan is based on. Write the plan as its team might have before launch, without hinting at what went wrong.
- `cutoffDate`: on or before the date of that incident. Search will only see incidents before the cutoff.
- `relevantIncidents`: ids of earlier incidents a good reviewer would bring up. Pick them by reading, not by using a search tool, or you will only label what search already finds.
- `expectedRisks`: the risks that reviewer would raise.
- `hasPrecedent`: `false` for the three plans where nothing relevant exists. Leave `relevantIncidents` empty for those.
- `split`: do not look at results for `locked` plans until the final evaluation.

The second person fills in their sheets without seeing yours. If they find no relevant incident, they should still list the risks they would raise.

## Tests

```bash
bun test
bun run typecheck
```
