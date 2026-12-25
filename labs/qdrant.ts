/** Lab: the same search by meaning, run by Qdrant (a vector database) and by this project's own code.
 * docker run --rm -p 127.0.0.1:6333:6333 qdrant/qdrant:v1.21.0      in one window
 * bun labs/qdrant.ts      in another */
import { embed } from "../src/embed.ts";
import { readJsonDir, type Incident, type Plan } from "../src/files.ts";
import { candidates, searchByMeaning } from "../src/search.ts";

const URL = process.env.QDRANT_URL ?? "http://localhost:6333";
const NAME = "launch-readiness-lab";
const TOP = 5;

async function qdrant<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${URL}${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error(`Qdrant is not running at ${URL}. Start it with the docker command at the top of this file.`); });
  if (!res.ok) throw new Error(`Qdrant said ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return ((await res.json()) as { result: T }).result;
}

const incidents = candidates(await readJsonDir<Incident>("incidents"));
const plans = (await readJsonDir<Plan>("plans")).filter((p) => p.split === "dev" && p.plan.trim());
const vectors = await embed(incidents.map((i) => `${i.trigger}\n${i.rootCause}\n${i.missingSafeguard}`));

// 1. Make a collection: like a table, but every row has a list of numbers for its meaning.
await qdrant("DELETE", `/collections/${NAME}`);
await qdrant("PUT", `/collections/${NAME}`, { vectors: { size: vectors[0]!.length, distance: "Cosine" } });
// 2. Say which field we filter on, so Qdrant can do it quickly.
await qdrant("PUT", `/collections/${NAME}/index?wait=true`, { field_name: "date", field_schema: "datetime" });
// 3. Store each outage: its numbers, plus the facts we want back.
await qdrant("PUT", `/collections/${NAME}/points?wait=true`, {
  points: incidents.map((i, n) => ({ id: n, vector: vectors[n], payload: { incident: i.id, company: i.company, date: i.date } })),
});
console.log(`Stored ${incidents.length} outages in Qdrant.\n`);

// 4. Search: the closest outages from before the plan's cutoff date.
let [same, foundOurs, foundTheirs, wanted] = [0, 0, 0, 0];
for (const p of plans) {
  const text = `${p.title}. ${p.plan}`;
  const [query] = await embed([text]);
  const { points } = await qdrant<{ points: { payload: { incident: string } }[] }>("POST", `/collections/${NAME}/points/query`, {
    query, limit: TOP, with_payload: true, filter: { must: [{ key: "date", range: { lt: p.cutoffDate } }] },
  });
  const theirs = points.map((x) => x.payload.incident);
  const ours = (await searchByMeaning(incidents, text, { before: p.cutoffDate, limit: TOP })).map((h) => h.incident.id);
  const equal = theirs.join() === ours.join();
  const right = (ids: string[]) => ids.filter((id) => p.relevantIncidents.includes(id)).length;
  if (equal) same++;
  foundOurs += right(ours); foundTheirs += right(theirs); wanted += p.relevantIncidents.length;
  console.log(`${p.id}  ${equal ? "same five, same order" : `different\n  ours:   ${ours.join(", ")}\n  qdrant: ${theirs.join(", ")}`}`);
}
console.log(`\nSame answer for ${same} of ${plans.length} plans.`);
console.log(`Relevant outages in the top ${TOP}: our code ${foundOurs} of ${wanted}, Qdrant ${foundTheirs} of ${wanted}.`);

// 5. Does size matter? Time both on made-up numbers: 33 outages, then many more.
const random = () => { const v = Array.from({ length: 384 }, () => Math.random() - 0.5); const l = Math.hypot(...v); return v.map((x) => x / l); };
const middle = (t: number[]) => t.sort((a, b) => a - b)[Math.floor(t.length / 2)]!;
console.log("\nTypical time for one search, on made-up data:");
for (const size of [33, 20_000]) {
  const rows = Array.from({ length: size }, random);
  await qdrant("DELETE", `/collections/${NAME}-speed`);
  await qdrant("PUT", `/collections/${NAME}-speed`, { vectors: { size: 384, distance: "Cosine" } });
  for (let at = 0; at < size; at += 500)
    await qdrant("PUT", `/collections/${NAME}-speed/points?wait=true`, { points: rows.slice(at, at + 500).map((vector, n) => ({ id: at + n, vector })) });
  for (let n = 0; n < 60 && (await qdrant<{ status: string }>("GET", `/collections/${NAME}-speed`)).status !== "green"; n++) await Bun.sleep(500); // still building its index
  const [mine, theirs]: [number[], number[]] = [[], []];
  for (let n = 0; n < 30; n++) {
    const q = random();
    let t = performance.now();
    rows.map((r, id) => { let s = 0; for (let k = 0; k < 384; k++) s += r[k]! * q[k]!; return { id, s }; }).sort((a, b) => b.s - a.s).slice(0, TOP);
    mine.push(performance.now() - t);
    t = performance.now();
    await qdrant("POST", `/collections/${NAME}-speed/points/query`, { query: q, limit: TOP });
    theirs.push(performance.now() - t);
  }
  console.log(`  ${String(size).padStart(6)} outages: comparing every one in code ${middle(mine).toFixed(1)} ms, Qdrant ${middle(theirs).toFixed(1)} ms`);
}
await qdrant("DELETE", `/collections/${NAME}-speed`);
