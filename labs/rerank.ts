/** Lab: does Cohere's reranker put the relevant outages higher than our search by meaning?
 * Set COHERE_API_KEY (a free trial key works), then: bun labs/rerank.ts
 * Sends only the practice plans, which are made up, and the public outage records. One call per plan. */
import { readJsonDir, type Incident, type Plan } from "../src/files.ts";
import { candidates, searchByMeaning } from "../src/search.ts";

const URL = process.env.COHERE_BASE_URL ?? "https://api.cohere.com";
const MODEL = process.env.COHERE_RERANK_MODEL ?? "rerank-v5.0-pro";
const key = process.env.COHERE_API_KEY;
if (!key) { console.error("Set COHERE_API_KEY first."); process.exit(1); }

async function rerank(query: string, documents: string[]): Promise<number[]> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${URL}/v2/rerank`, {
      method: "POST", signal: AbortSignal.timeout(30_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify({ model: MODEL, query, documents }),
    });
    if (res.ok) return ((await res.json()) as { results: { index: number }[] }).results.map((r) => r.index); // best first
    const problem = (await res.text()).slice(0, 300);
    if (res.status !== 429 || attempt >= 3) throw new Error(`Cohere said ${res.status}: ${problem}`);
    console.error("  Trial keys allow 10 calls a minute. Waiting 20 seconds...");
    await Bun.sleep(20_000);
  }
}

const incidents = await readJsonDir<Incident>("incidents");
const plans = (await readJsonDir<Plan>("plans")).filter((p) => p.split === "dev" && p.hasPrecedent);
const total = { wanted: 0, before: { 5: 0, 10: 0 }, after: { 5: 0, 10: 0 } };
const times: number[] = [];
console.log(`${MODEL}. Relevant outages in the top 5 and top 10, search by meaning -> after Cohere:`);
for (const p of plans) {
  const text = `${p.title}. ${p.plan}`;
  const pool = candidates(incidents, p.cutoffDate); // few enough to send them all, so Cohere can rescue any of them
  const ours = (await searchByMeaning(incidents, text, { before: p.cutoffDate, limit: pool.length })).map((h) => h.incident.id);
  const from = performance.now();
  const order = await rerank(text, pool.map((i) => `${i.trigger}\n${i.rootCause}\n${i.missingSafeguard}`));
  times.push(performance.now() - from);
  const theirs = order.map((n) => pool[n]!.id);
  const right = (ids: string[], top: 5 | 10) => ids.slice(0, top).filter((id) => p.relevantIncidents.includes(id)).length;
  total.wanted += p.relevantIncidents.length;
  for (const top of [5, 10] as const) { total.before[top] += right(ours, top); total.after[top] += right(theirs, top); }
  console.log(`  ${p.id} (of ${p.relevantIncidents.length}, ${pool.length} searched)  top 5: ${right(ours, 5)} -> ${right(theirs, 5)}   top 10: ${right(ours, 10)} -> ${right(theirs, 10)}   ${p.title}`);
}
for (const top of [5, 10] as const) console.log(`Top ${top}: ${total.before[top]} -> ${total.after[top]} of ${total.wanted}`);
console.log(`Typical time for one call: ${times.sort((a, b) => a - b)[Math.floor(times.length / 2)]!.toFixed(0)} ms`);
