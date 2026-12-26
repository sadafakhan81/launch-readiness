# Tool labs

[Back to the front page](../README.md)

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
