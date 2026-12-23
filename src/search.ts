/** Find past incidents that share words with a launch plan.
 * bun run search "We are rotating the storage credentials" [--before 2025-01-01] */
import { Database } from "bun:sqlite";
import { isDate, isUsable, readJsonDir, type Incident } from "./files.ts";

// Words too common in any plan to say something about risk.
const IGNORED = new Set(
  `a about after again all also an and any are as at be because been before being but by can could did do does doing during each
  for from get going had has have how i if in into is it its just like make may more most new no not now of on once one only or
  other our out over plan planning so some such than that the their them then there these they this those through to too under
  until up use used using very was we week were what when where which while who will with would you your`.split(/\s+/));

export type Hit = { incident: Incident; matched: string[] };

// The porter stemmer turns "deploying" and "deployment" into different stems, so make them the same word first.
const unify = (s: string) => s.replace(/\bdeployments?\b/gi, "deploy");

/** The words of a plan that are worth searching for, each once. */
export const keywords = (plan: string) =>
  [...new Set(unify(plan).toLowerCase().match(/[a-z0-9]+/g) ?? [])].filter((w) => w.length > 1 && !IGNORED.has(w));

export function search(incidents: Incident[], plan: string, { before, limit = 5 }: { before?: string; limit?: number } = {}): Hit[] {
  const pool = incidents.filter((i) => isUsable(i) && (!before || (i.date ?? "9999") < before));
  const words = keywords(plan);
  if (!pool.length || !words.length) return [];

  const db = new Database(":memory:");
  // porter makes "deploying" match "deployed". Company and impact are left out: they say who was hurt, not what went wrong.
  db.run("CREATE VIRTUAL TABLE docs USING fts5(trigger_event, root_cause, missing_safeguard, tokenize = 'porter')");
  const add = db.prepare("INSERT INTO docs (rowid, trigger_event, root_cause, missing_safeguard) VALUES (?, ?, ?, ?)");
  pool.forEach((i, n) => add.run(n, unify(i.trigger), unify(i.rootCause), unify(i.missingSafeguard)));

  // bm25 ranks rare shared words above common ones. Lower is better.
  const ranked = db.query<{ rowid: number }, [string, number]>("SELECT rowid FROM docs WHERE docs MATCH ? ORDER BY bm25(docs), rowid LIMIT ?")
    .all(words.map((w) => `"${w}"`).join(" OR "), limit);
  const has = db.query("SELECT 1 FROM docs WHERE docs MATCH ? AND rowid = ?");
  const hits = ranked.map(({ rowid }) => ({ incident: pool[rowid]!, matched: words.filter((w) => has.get(`"${w}"`, rowid)) }));
  db.close();
  return hits;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const at = args.indexOf("--before");
  const before = at < 0 ? undefined : args.splice(at, 2)[1];
  const plan = args.join(" ");
  if (!plan.trim() || (at >= 0 && !isDate(before))) {
    console.error('Describe a launch, for example: bun run search "We are rotating the storage credentials" --before 2025-01-01');
    process.exit(1);
  }
  const hits = search(await readJsonDir<Incident>("incidents"), plan, { before });
  console.log(`Searching for: ${keywords(plan).join(", ")}\n`);
  if (!hits.length) console.log("No past incident shares any of these words.");
  hits.forEach(({ incident: i, matched }, n) => {
    console.log(`${n + 1}. ${i.company}, ${i.date}   (matched: ${matched.join(", ")})`);
    console.log(`   What set it off:   ${i.trigger}`);
    console.log(`   Why it broke:      ${i.rootCause}`);
    console.log(`   What was missing:  ${i.missingSafeguard}`);
    console.log(`   ${i.url}\n`);
  });
}
