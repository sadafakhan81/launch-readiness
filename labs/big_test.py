"""Lab: does this project's way of searching hold up on 11,309 documents instead of 33?

Data: the runbooks (Confluence) and support tickets (Jira) from EnterpriseRAG-Bench, a made-up company.
https://github.com/onyx-dot-app/EnterpriseRAG-Bench (MIT license, release v1.0.0). Download all_documents.zip (1.3 GB) and
questions.jsonl from the release into data/bench, then:

pip install onnxruntime tokenizers numpy
python labs/big_test.py prepare      read and number every document, once (several minutes)
python labs/big_test.py score        compare the ways of searching
python labs/big_test.py openai       number every piece with OpenAI too (needs OPENAI_API_KEY, costs about $0.55), then score again
python labs/big_test.py cohere       ask Cohere to re-sort (needs COHERE_API_KEY, 13 minutes on a trial key), then score again

It tests only whether the right document is found, not whether an AI answers well.
"""
import json
import os
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.request
import zipfile
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
BENCH = ROOT / "data" / "bench"
KINDS = ("confluence/", "jira/")
PIECE, OVERLAP = 900, 150  # characters. The free model reads about 1,000 and ignores the rest
MODEL = "rerank-v5.0-pro"
OPENAI_MODEL, OPENAI_SIZE = "text-embedding-3-small", 1536


def documents() -> tuple[list[str], list[str]]:
    ids, texts = [], []
    with zipfile.ZipFile(BENCH / "all_documents.zip") as z:
        for name in sorted(z.namelist()):
            if name.startswith(KINDS) and name.endswith(".txt"):
                ids.append(Path(name).name.split("__")[0])
                texts.append(z.read(name).decode("utf-8"))
    return ids, texts


def questions() -> list[dict]:
    """Questions whose right answers are all in the documents we use."""
    rows = [json.loads(line) for line in (BENCH / "questions.jsonl").open(encoding="utf-8")]
    return [q for q in rows if q["expected_doc_ids"] and set(q["source_types"]) <= {k[:-1] for k in KINDS}]


def pieces(text: str) -> list[str]:
    """Overlapping pieces, each starting with the title so it makes sense alone."""
    title, _, body = text.partition("\n")
    return [f"{title}\n{body[at:at + PIECE]}" for at in range(0, max(1, len(body) - OVERLAP), PIECE - OVERLAP)]


def embed_all(texts: list[str]) -> np.ndarray:
    sys.path.insert(0, str(ROOT / "tools"))
    from embed import session, tokenizer
    encoded = tokenizer.encode_batch(texts)
    order = sorted(range(len(texts)), key=lambda n: len(encoded[n].ids))  # similar lengths together, so little is wasted
    out, start = np.zeros((len(texts), 384), np.float32), time.time()
    for at in range(0, len(order), 64):
        batch = order[at:at + 64]
        longest = max(len(encoded[n].ids) for n in batch)
        ids, mask = np.zeros((len(batch), longest), np.int64), np.zeros((len(batch), longest), np.int64)
        for row, n in enumerate(batch):
            ids[row, :len(encoded[n].ids)], mask[row, :len(encoded[n].ids)] = encoded[n].ids, 1
        words = session.run(None, {"input_ids": ids, "attention_mask": mask, "token_type_ids": np.zeros_like(ids)})[0]
        v = (words * mask[:, :, None]).sum(1) / mask.sum(1, keepdims=True)
        out[batch] = v / np.linalg.norm(v, axis=1, keepdims=True)
        if at % 12_800 == 0:
            print(f"  {at + len(batch):,} of {len(texts):,}, {time.time() - start:.0f} seconds", flush=True)
    return out


def prepare() -> None:
    ids, texts = documents()
    cut = [pieces(t) for t in texts]
    owner = np.array([n for n, p in enumerate(cut) for _ in p])
    print(f"{len(ids):,} documents, {len(owner):,} pieces")
    vectors = embed_all([p for ps in cut for p in ps])
    np.savez(BENCH / "vectors.npz", owner=owner, vectors=vectors.astype(np.float16), whole=embed_all(texts).astype(np.float16), asked=embed_all([q["question"] for q in questions()]))


def ask_openai(texts: list[str]) -> tuple[np.ndarray, int]:
    body = json.dumps({"model": OPENAI_MODEL, "input": texts}).encode()
    call = urllib.request.Request("https://api.openai.com/v1/embeddings", body, {"content-type": "application/json", "authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"})
    for attempt in range(12):
        try:
            with urllib.request.urlopen(call, timeout=120) as res:
                reply = json.load(res)
            return np.array([d["embedding"] for d in sorted(reply["data"], key=lambda d: d["index"])], np.float32), reply["usage"]["total_tokens"]
        except urllib.error.HTTPError as e:
            problem = e.read().decode()[:300]
            if e.code not in (429, 500, 503) or "insufficient_quota" in problem or attempt == 11:
                raise SystemExit(f"OpenAI said {e.code}: {problem}")
            time.sleep(15)  # "slow down" is worth waiting for, "out of credit" is not


def openai() -> None:
    """The same pieces, numbered by OpenAI. Saved after every batch, so stopping never means paying twice."""
    _, texts = documents()
    everything = [q["question"] for q in questions()] + [p for t in texts for p in pieces(t)]
    file, progress = BENCH / "openai.npy", BENCH / "openai.json"
    done = json.loads(progress.read_text()) if progress.exists() else {"rows": 0, "tokens": 0}
    out = np.lib.format.open_memmap(file, "r+" if done["rows"] else "w+", np.float16, (len(everything), OPENAI_SIZE))
    while done["rows"] < len(everything):
        at = done["rows"]
        vectors, tokens = ask_openai(everything[at:at + 900])
        out[at:at + len(vectors)] = vectors
        out.flush()
        done = {"rows": at + len(vectors), "tokens": done["tokens"] + tokens}
        progress.write_text(json.dumps(done))
        print(f"  {done['rows']:,} of {len(everything):,}, {done['tokens'] / 1e6:.1f}M tokens, about ${done['tokens'] * 0.02 / 1e6:.2f}", flush=True)


def combine(*lists: list[int]) -> list[int]:
    """Reciprocal rank fusion, as in src/search.ts."""
    points: dict[int, float] = {}
    for ranked in lists:
        for rank, n in enumerate(ranked):
            points[n] = points.get(n, 0) + 1 / (60 + rank + 1)
    return sorted(points, key=lambda n: -points[n])


def searches(texts: list[str], asked: list[dict]) -> tuple[dict[str, list[list[int]]], dict[str, float]]:
    """For every way of searching, the best 100 documents for every question."""
    saved = np.load(BENCH / "vectors.npz")
    owner, vectors, whole, queries = saved["owner"], saved["vectors"].astype(np.float32), saved["whole"].astype(np.float32), saved["asked"]
    db = sqlite3.connect(":memory:")
    db.execute("CREATE VIRTUAL TABLE docs USING fts5(body, tokenize = 'porter')")
    db.executemany("INSERT INTO docs (rowid, body) VALUES (?, ?)", enumerate(texts))
    ways: dict[str, list[list[int]]] = {"words": [], "meaning, start only": [], "meaning, in pieces": [], "both": []}
    progress = BENCH / "openai.json"
    paid = None
    if progress.exists() and json.loads(progress.read_text())["rows"] == len(asked) + len(owner):
        paid = np.load(BENCH / "openai.npy").astype(np.float32)
        ways |= {"OpenAI, in pieces": [], "words + OpenAI": []}
    spent = dict.fromkeys(ways, 0.0)
    for n, (q, query) in enumerate(zip(asked, queries)):
        t0 = time.perf_counter()
        words = " OR ".join(f'"{w}"' for w in dict.fromkeys(re.findall(r"[a-z0-9]+", q["question"].lower())) if len(w) > 1)
        by_words = [r[0] for r in db.execute("SELECT rowid FROM docs WHERE docs MATCH ? ORDER BY bm25(docs), rowid LIMIT 100", (words,))]
        t1 = time.perf_counter()
        start_only = np.argsort(-(whole @ query), kind="stable")[:100].tolist()
        t2 = time.perf_counter()
        best = np.full(len(texts), -1.0, np.float32)
        np.maximum.at(best, owner, vectors @ query)  # a document is as good as its best piece
        in_pieces = np.argsort(-best, kind="stable")[:100].tolist()
        t3 = time.perf_counter()
        for way, ranked, took in zip(ways, (by_words, start_only, in_pieces, combine(by_words, in_pieces)[:100]), (t1 - t0, t2 - t1, t3 - t2, t1 - t0 + t3 - t2)):
            ways[way].append(ranked)
            spent[way] += took
        if paid is not None:
            t4 = time.perf_counter()
            best = np.full(len(texts), -1.0, np.float32)
            np.maximum.at(best, owner, paid[len(asked):] @ paid[n])
            by_openai = np.argsort(-best, kind="stable")[:100].tolist()
            took = time.perf_counter() - t4
            for way, ranked, t in (("OpenAI, in pieces", by_openai, took), ("words + OpenAI", combine(by_words, by_openai)[:100], took + t1 - t0)):
                ways[way].append(ranked)
                spent[way] += t
    return ways, {w: 1000 * s / len(asked) for w, s in spent.items()}


def score() -> None:
    ids, texts = documents()
    asked = questions()
    ways, spent = searches(texts, asked)
    file = BENCH / "cohere.json"
    if file.exists():
        saved = json.loads(file.read_text())
        place = {d: n for n, d in enumerate(ids)}
        if all(q["question_id"] in saved for q in asked):
            ways["both, then Cohere"] = [[place[d] for d in saved[q["question_id"]]] for q in asked]
    found = {w: [[ids[n] in q["expected_doc_ids"] for n in r] for q, r in zip(asked, ranked)] for w, ranked in ways.items()}
    print(f"{len(ids):,} documents, {len(asked)} questions. How often a right document is in the top 1, 5 and 10:")
    for w, rows in found.items():
        hit = [sum(any(r[:top]) for r in rows) for top in (1, 5, 10)]
        print(f"  {w:20} " + "   ".join(f"{h:3} ({100 * h / len(asked):.0f}%)" for h in hit) + (f"   {spent[w]:.0f} ms a search" if w in spent else ""))
    print("\nIn the top 10, by kind of question:")
    for kind in dict.fromkeys(q["question_type"] for q in asked):
        rows = [n for n, q in enumerate(asked) if q["question_type"] == kind]
        print(f"  {kind:26} of {len(rows):3}   " + "   ".join(f"{w}: {sum(any(found[w][n][:10]) for n in rows)}" for w in ways))
    print("\nTop 10, questions gained and lost between two ways:")
    for a, b in [("meaning, start only", "meaning, in pieces"), ("words", "both"), ("meaning, in pieces", "OpenAI, in pieces"), ("both", "words + OpenAI"), ("both", "both, then Cohere")]:
        if a not in found or b not in found:
            continue
        pairs = [(any(x[:10]), any(y[:10])) for x, y in zip(found[a], found[b])]
        print(f"  {a} -> {b}: gained {pairs.count((False, True))}, lost {pairs.count((True, False))}")


def cohere() -> None:
    """Send the best 50 of 'both' to be re-sorted. Slowly: a trial key allows 10 calls a minute."""
    ids, texts = documents()
    asked = questions()
    ways, _ = searches(texts, asked)
    file = BENCH / "cohere.json"
    saved = json.loads(file.read_text()) if file.exists() else {}
    for q, ranked in zip(asked, ways["both"]):
        if q["question_id"] in saved:
            continue
        body = json.dumps({"model": MODEL, "query": q["question"], "documents": [texts[n] for n in ranked[:50]]}).encode()
        call = urllib.request.Request("https://api.cohere.com/v2/rerank", body, {"content-type": "application/json", "authorization": f"Bearer {os.environ['COHERE_API_KEY']}"})
        for attempt in range(4):
            started = time.time()
            try:
                with urllib.request.urlopen(call, timeout=60) as res:
                    saved[q["question_id"]] = [ids[ranked[r["index"]]] for r in json.load(res)["results"]]
                break
            except urllib.error.HTTPError as e:
                if e.code != 429 or attempt == 3:
                    raise SystemExit(f"Cohere said {e.code}: {e.read()[:300]!r}")
                time.sleep(30)
        file.write_text(json.dumps(saved))
        print(f"  {len(saved)} of {len(asked)}", flush=True)
        time.sleep(max(0, 6.2 - (time.time() - started)))


if __name__ == "__main__":
    run = {"prepare": prepare, "score": score, "openai": openai, "cohere": cohere}.get(sys.argv[1] if len(sys.argv) > 1 else "")
    run() if run else sys.exit(__doc__)
