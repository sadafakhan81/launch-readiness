/** Lab: does the FastAPI service give the same answers as the app, and is it faster?
 * Start python labs/search_api.py first, then: bun labs/compare-search-api.ts */
import { readJsonDir, type Incident, type Plan } from "../src/files.ts";
import { searchByMeaning } from "../src/search.ts";

process.env.KEEP_NOTHING = "1"; // so every new text really runs the model
const incidents = await readJsonDir<Incident>("incidents");
const plans = (await readJsonDir<Plan>("plans")).filter((p) => p.split === "dev" && p.plan.trim());
const ask = async (plan: string, before?: string) => {
  const res = await fetch("http://localhost:8000/search", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan, before }) });
  if (!res.ok) throw new Error(await res.text());
  return ((await res.json()) as { id: string }[]).map((o) => o.id);
};

let same = 0;
for (const p of plans) {
  const text = `${p.title}. ${p.plan}`;
  const ours = (await searchByMeaning(incidents, text, { before: p.cutoffDate })).map((h) => h.incident.id);
  const theirs = await ask(text, p.cutoffDate);
  if (ours.join() === theirs.join()) same++;
  else console.log(`${p.id} differs\n  app:     ${ours.join(", ")}\n  FastAPI: ${theirs.join(", ")}`);
}
console.log(`Same five, same order for ${same} of ${plans.length} plans.`);

const middle = (t: number[]) => t.sort((a, b) => a - b)[Math.floor(t.length / 2)]!;
const time = async (run: (text: string) => Promise<unknown>) => {
  const times: number[] = [];
  for (let n = 0; n < 15; n++) {
    const from = performance.now();
    await run(`We are changing setting number ${n} on every server at once, using a script. ${from}`);
    times.push(performance.now() - from);
  }
  return `${middle(times).toFixed(0)} ms`;
};
console.log(`Typical search for a new plan: app, starting Python each time ${await time((t) => searchByMeaning(incidents, t))}, FastAPI ${await time((t) => ask(t))}`);
