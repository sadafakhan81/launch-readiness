# Test results

[Back to the front page](../README.md)

## Practice plans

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

Run once on December 24, 2026, on the 5 locked plans, with the code frozen beforehand. Four plans have relevant incidents (12 in total) and one has none.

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

## Rollback drill and first measurements

See [releasing and watching it](running.md).
