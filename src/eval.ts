/** Score each kind of search on the launch plans. Uses the dev plans only; --locked is for the one final test.
 * --review also scores the model that decides which incidents really apply, and --brief the final brief. */
import { readJsonDir, type Incident, type Plan } from "./files.ts";
import { MOST, risks } from "./brief.ts";
import { review, type Finding } from "./review.ts";
import { candidates, searchBy, MODES, type Mode } from "./search.ts";

const TOP = 5;
export type Score = { id: string; found: number; wanted: number; firstRank: number | null; returned: number; pool: number; closest?: number };

export async function score(plan: Plan, incidents: Incident[], mode: Mode = "words"): Promise<Score> {
  const hits = await searchBy(mode, incidents, `${plan.title}. ${plan.plan}`, { before: plan.cutoffDate, limit: TOP });
  const ids = hits.map((h) => h.incident.id);
  const first = ids.findIndex((id) => plan.relevantIncidents.includes(id));
  return {
    id: plan.id, wanted: plan.relevantIncidents.length, returned: ids.length, firstRank: first < 0 ? null : first + 1,
    found: ids.filter((id) => plan.relevantIncidents.includes(id)).length,
    pool: candidates(incidents, plan.cutoffDate).length,
    ...(mode === "meaning" && hits[0] ? { closest: hits[0].similarity } : {}),
  };
}

if (import.meta.main) {
  const split = process.argv.includes("--locked") ? "locked" : "dev";
  const [incidents, plans] = await Promise.all([readJsonDir<Incident>("incidents"), readJsonDir<Plan>("plans")]);
  const mine = plans.filter((p) => p.split === split && p.plan);
  const summary: string[] = [];
  for (const mode of MODES) {
    const scores: (Score & { plan: Plan })[] = [];
    for (const plan of mine) scores.push({ plan, ...(await score(plan, incidents, mode)) }); // one at a time: they share a saved file
    const withAnswers = scores.filter((s) => s.plan.hasPrecedent), without = scores.filter((s) => !s.plan.hasPrecedent);
    const close = (s: Score) => (s.closest === undefined ? "" : `  closest: ${s.closest.toFixed(2)}`);
    console.log(`\nSearch by ${mode}`);
    for (const s of withAnswers)
      console.log(`  ${s.id}  found ${s.found} of ${s.wanted}  first correct: ${s.firstRank ? `#${s.firstRank}` : "none"}${close(s)}  ${s.plan.title}`);
    for (const s of without) console.log(`  ${s.id}  ${s.returned ? `false alarm, showed ${s.returned}` : "correctly quiet"}${close(s)}  ${s.plan.title}`);

    const sum = (f: (s: Score) => number) => withAnswers.reduce((t, s) => t + f(s), 0);
    const wanted = sum((s) => s.wanted);
    const line = (name: string, n: number, about = "") => `  ${name.padEnd(8)} ${about}${n.toFixed(about ? 1 : 0)} of ${wanted} (${Math.round((100 * n) / wanted)}%)`;
    if (!summary.length) summary.push(line("guessing", sum((s) => s.wanted * Math.min(1, TOP / s.pool)), "about "));
    summary.push(`${line(mode, sum((s) => s.found))}, correctly quiet ${without.filter((s) => !s.returned).length} of ${without.length}`);
  }
  const steps = [
    { flag: "--review", name: "review", about: "a model decides which of the 10 closest apply", run: review },
    { flag: "--brief", name: "brief", about: `the review, cut to the ${MOST} strongest`, run: risks },
  ];
  for (const { flag, name, about, run } of steps) {
    if (!process.argv.includes(flag)) continue;
    let kept = 0, right = 0, wanted = 0, quiet = 0, none = 0;
    console.log(`\n${name}: ${about}`);
    const results: Finding[][] = [];
    const queue = [...mine.entries()];
    const worker = async () => {
      for (let next; (next = queue.shift()); ) results[next[0]] = await run(incidents, `${next[1].title}. ${next[1].plan}`, next[1].cutoffDate);
    };
    await Promise.all([worker(), worker(), worker()]); // three at a time, to stay under free limits
    for (const [n, plan] of mine.entries()) {
      const ids = results[n]!.map((f) => f.incident.id);
      const good = ids.filter((id) => plan.relevantIncidents.includes(id)).length;
      if (plan.hasPrecedent) { kept += ids.length; right += good; wanted += plan.relevantIncidents.length; }
      else { none++; if (!ids.length) quiet++; }
      console.log(`  ${plan.id}  ${plan.hasPrecedent ? `kept ${ids.length}, ${good} correct of ${plan.relevantIncidents.length}` : ids.length ? `false alarm, kept ${ids.length}` : "correctly quiet"}  ${plan.title}`);
    }
    summary.push(`  ${name.padEnd(8)} ${right} of ${wanted} (${Math.round((100 * right) / wanted)}%), correctly quiet ${quiet} of ${none}, ${right} of the ${kept} it kept were correct`);
  }
  console.log(`\nCorrect incidents found in the top ${TOP} (${split} plans):\n${summary.join("\n")}`);
}
