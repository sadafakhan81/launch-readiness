# Launch readiness from past incidents

Given a launch or change plan, find similar past incidents and produce a cited readiness brief: the risks the plan repeats, the checks to run, and "no relevant precedent found" when that is the truth. A person makes the go/no-go call.

**Status: records, search, risk brief, final test and a tested container done. It has monitoring. It is not online.** 33 past incidents are checked and keyword search works. See [an example brief](examples/plan-01.md). Scores are below.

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

## Search scores so far

Correct incidents in the top 5, on the 10 practice plans (8 with relevant incidents, 21 in total). `bun run eval` reproduces this for free.

| Search | Found | Quiet when nothing is relevant |
| --- | --- | --- |
| Guessing | about 30% | |
| By words (BM25) | 6 of 21 (29%) | 0 of 2 |
| By meaning (all-MiniLM-L6-v2) | 9 of 21 (43%) | 0 of 2 |
| Both (reciprocal rank fusion) | 8 of 21 (38%) | 0 of 2 |

Then a model reads the 10 closest incidents and rules on each (`bun run eval --review`). It keeps as many as it judges relevant, so the last column matters:

| Review model | Found | Quiet when nothing is relevant | Kept incidents that were correct |
| --- | --- | --- | --- |
| gemini-3.5-flash-lite | 5 of 21 (24%) | 2 of 2 | 5 of 7 |
| gemini-3-flash-preview (default) | 14 of 21 (67%) | 1 of 2 | 14 of 36 |

Only 15 of the 21 are among the 10 closest, so 15 is the most a review could find.

The brief then cuts the review down to at most 3 risks (`bun run eval --brief`). A smaller, stricter model does the cutting:

| Step | Found | Quiet when nothing is relevant | Kept incidents that were correct |
| --- | --- | --- | --- |
| Review | 14 of 21 (67%) | 1 of 2 | 14 of 36 (39%) |
| Brief | 8 of 21 (38%) | 2 of 2 | 8 of 18 (44%) |

In a brief, the model writes the risk and the question to ask. The company, date, cause, missing safeguard and link are copied from the records.

The prompt was revised once and the models chosen using these same plans.

These are rough: the set is small, a gap of 2 or 3 incidents could be chance, and AI chose the relevant incidents for 12 of the 15 plans.

Search by meaning uses a free model. For new text it needs Python with `python -m pip install onnxruntime tokenizers numpy`, and downloads the model once. Set `OPENAI_EMBEDDING_MODEL` and `OPENAI_API_KEY` to use OpenAI instead.

## Final test

Run once on December 24, 2026, on the 5 locked plans, with the code frozen at the commit before this one. Four plans have relevant incidents (12 in total) and one has none.

| Step | Found | Quiet when nothing is relevant | Shown incidents that were correct |
| --- | --- | --- | --- |
| Guessing, top 5 | about 2.3 of 12 (19%) | | about 2.3 of 20 |
| By words, top 5 | 4 of 12 (33%) | 0 of 1 | 4 of 20 |
| By meaning, top 5 | 5 of 12 (42%) | 0 of 1 | 5 of 20 |
| Both, top 5 | 5 of 12 (42%) | 0 of 1 | 5 of 20 |
| Review | 6 of 12 (50%) | 1 of 1 | 6 of 14 |
| **Brief** | **3 of 12 (25%)** | **1 of 1** | **3 of 7** |

The brief named at least one correct incident for 3 of the 4 risky plans. For the fourth, "Upgrade the workflow database", it showed one incident and it was not on the answer list.

The brief finds a minority of the relevant incidents, so it can support a review but not replace one. Five plans are too few for a precise score, and AI wrote these plans' answers. These plans have now been used: testing a changed version needs new ones.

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

## Tool labs

Small experiments with common industry tools. The app itself does not use them.

**Qdrant, a vector database** (`labs/qdrant.ts`, December 25, 2026, version 1.21.0, on one machine). Same vectors, same date filter:

| | Own code | Qdrant |
| --- | --- | --- |
| Top 5 for the 10 practice plans | 9 of 21 relevant | 9 of 21, the same lists in the same order |
| One search, 33 outages | 0.1 ms | 1.2 ms |
| One search, 20,000 made-up outages | 25.6 ms | 3.2 ms |

**Decision: do not add it.** It gives the same answers, and with 33 outages it only adds something to run and watch. It earns its place with many thousands of records, or when records change while people search. At that size Qdrant takes shortcuts to stay fast, so its answers would need checking again.

**LangGraph, for flows with several steps** (`labs/approval.py`, December 25, 2026, version 1.3.6). It writes the brief, then stops until a person answers `go`, `no-go` or `revise` with a reason:

```
write brief  ->  ask a person  ->  record the decision
     ^                |
     +---- revise ----+
```

Every command was a separate run of the program, and the review carried on from where it stopped. It refuses a decision without a reason, and refuses to change one already made. It does not check who is deciding.

**Decision: worth it once a review has several approvers or branches.** With one pause, a small database table would do the same job. Unlike the app, this lab keeps the plan and the decision, in `data/approvals.db` on your computer.

**FastAPI, for web services in Python** (`labs/search_api.py`, December 25, 2026, version 0.168.4). The same search as its own service, with the model loaded once instead of for every plan. `labs/compare-search-api.ts` compares it with the app:

| | App, starting Python each time | FastAPI |
| --- | --- | --- |
| Top 5 for the 10 practice plans | | The same lists in the same order |
| Typical search for a new plan | 321 ms | 4 ms |

From one description of what a plan must look like, FastAPI refused bad requests with a reason and wrote its own documentation (`/docs`).

**Decision: do not add it yet.** A whole brief takes about 5.7 seconds, so saving 0.3 would cut about 5%, in exchange for a second service to run and watch. The time is in the AI models. It is worth it when other tools need this search, or when many people use it at once.

**Cohere, for re-sorting search results** (`labs/rerank.ts`, December 25, 2026, `rerank-v5.0-pro`). It reads the plan and each outage together, for the 8 practice plans that have relevant outages:

| Relevant outages found | Search by meaning | After Cohere | Alphabetical order |
| --- | --- | --- | --- |
| Top 5 | 9 of 21 | 11 of 21 | 9 of 21 |
| Top 10, which is all the review reads | 15 of 21 | 17 of 21 | 12 of 21 |

At the top 10, two plans gained one outage each and none lost any. One call took about 0.23 seconds.

**Decision: promising, not proven on this project's own data.** (It was much stronger on a bigger collection, below.) Two more outages out of 21 could be luck: alphabetical order ties with the search in the top 5. It would also send every plan to a second company. The next step is to test the whole brief on new plans that nobody has tuned on.

**Arize Phoenix, for looking inside AI steps** (`labs/phoenix.ts`, December 25, 2026, version 23.3.0). The open-source, self-hosted version. It shows what each step was asked and what it answered. The lab also scores each step by how many relevant outages are still there:

| After this step | Relevant outages left | Lost here |
| --- | --- | --- |
| Start | 21 | |
| Search | 15 | 6 |
| Review by the first model | 14 | 1 |
| Cut to 3 by the second model | 8 | 6 |

**What it showed:** the review loses almost nothing. The search and the cut lose 6 each, so they are the places to improve.

**Decision: use it while developing, with made-up plans only.** It stores full plans and answers, which this app promises not to do. `/monitor` stays for the running app.

**A much bigger collection** (`labs/big_test.py`, December 25, 2026). The runbooks and support tickets from [EnterpriseRAG-Bench](https://github.com/onyx-dot-app/EnterpriseRAG-Bench), a made-up company: 11,309 documents and the 130 questions that only those documents answer. How often a right document was found:

| Way of searching | First | Top 5 | Top 10 |
| --- | --- | --- | --- |
| Words (BM25) | 62% | 72% | 75% |
| Meaning, free model, start of each document only | 48% | 62% | 67% |
| Meaning, free model, documents cut into pieces | 55% | 65% | 71% |
| Meaning, OpenAI, same pieces | 57% | 73% | 77% |
| Words + free model | 68% | 77% | 80% |
| Words + OpenAI | 69% | 78% | 84% |
| **Words + free model, then Cohere** | **85%** | **90%** | **91%** |

- **Cohere's gain is real here:** 14 more questions answered in the top 10 and none lost.
- **OpenAI and plain words are close:** 100 and 98 of 130 in the top 10, and words were first more often. Using both beats either.
- **Cutting documents into pieces helped a little:** 6 questions gained, 1 lost.
- Questions written to avoid the document's own words stayed hardest: 28 of 38 even with Cohere.

This checks only whether the right document is found, on made-up data. It did not test the written answers. OpenAI cost about $0.49, once. Cohere used 130 free trial calls.

**What it means for this project:** at this size, add Cohere before paying for a better search model. With 33 outages, first test the whole brief on new plans.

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
