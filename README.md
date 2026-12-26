# Launch readiness from past outages

Many outages have happened before, to someone else. This tool reads a launch plan, finds similar past cloud outages, and drafts up to three questions to ask before going live. Every risk links to its source, and a person makes the go or no-go call.

![A launch plan on the left. On the right, a risk from Amazon's 2017 outage, a question to ask the team, and a link to the outage report.](docs/images/brief.png)

## What I found

**It can support a launch review, but not replace one.** In a single final test on 5 plans kept aside, it found 3 of the 12 relevant outages. It named at least one for 3 of the 4 risky plans, and stayed quiet on the harmless one.

**A health check is not enough.** I forced a broken version live on purpose. The health check said healthy while the briefs were wrong. Now a release must also answer a known example correctly. The rollback took 0.9 seconds on one machine.

**A smarter model was not the first thing to fix.** Of the 21 relevant outages for the practice plans, the search missed 6, the main AI review lost 1, and the final cut lost 6. The search and the cut are where to improve.

Full numbers and their limits: [test results](docs/results.md).

## How it works

1. **Search** compares the plan with 33 public outage records by meaning, and picks the 10 closest.
2. **Review:** an AI model decides which of those really apply. It must quote the words in the plan that worry it.
3. **Cut:** a smaller, stricter model keeps at most three, and writes a question for each.
4. **Brief:** code fills in the company, date, cause and link from the records, so the model cannot invent them.

If nothing matches, it says "no relevant precedent found". That does not mean the launch is safe.

## Try it

Needs [Bun](https://bun.sh). The 10 examples need no key and nothing else installed.

```bash
bun run serve
```

Then open http://localhost:3000. For your own plans, releases and tests, see [setup, releasing and monitoring](docs/running.md). Plans you type are sent to Google's Gemini, so do not enter anything confidential.

## Releases and monitoring

A new version starts beside the live one in a container, and goes live only after passing both checks. The monitoring page shows time, failures, AI use and estimated cost, and never stores a launch plan. Alerts show on the page and in the log only.

![The monitoring page: 6 of 6 plans got a brief, typical time 5.7 seconds, slowest 8.5, and where the time went.](docs/images/monitor.png)

It has run on single machines only. It is not online and has no real users.

## Tools I tested and left out

| Tool | What the test showed | When I would add it |
| --- | --- | --- |
| Qdrant | Same answers, slower with 33 records | Many thousands of records |
| LangGraph | Pauses for approval and picks up where it stopped | Several approvers |
| FastAPI | Search 80 times faster, a whole brief about 5% faster | Other tools need the search |
| Cohere | Right document in the top 10 rose from 80% to 91%, on 11,309 documents from a public dataset | After testing it on new plans here |
| Arize Phoenix | Showed which step loses the right outages | During development, with made-up plans |

Details: [tool labs](docs/labs.md).

## Limits

- The test sets are small: 10 practice plans and 5 final ones. A gap of 2 or 3 outages could be chance.
- AI chose the right answers for 12 of the 15 plans, including all 5 in the final test.
- A person checked 7 of the 33 outage records. The other 26 were checked by AI only, and the brief says which.

## Data

The outages are a hand-picked part of [danluu/post-mortems](https://github.com/danluu/post-mortems). Full articles belong to their publishers and are not included. The records hold short summaries, links, and the quoted sentences that support them.

I set the direction, made the design decisions and reviewed records. The code was written with an AI coding assistant.
