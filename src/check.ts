/** Report what is missing or inconsistent. Exits 1 until the dataset is ready for step 5. */
import { isDate, isUsable, JUDGED_FIELDS, readJsonDir, type Incident, type Plan, type SecondLabels } from "./files.ts";

const TARGET_INCIDENTS = 30;

export function checkIncidents(incidents: Incident[]): string[] {
  const problems: string[] = [];
  const usable = incidents.filter(isUsable);
  if (usable.length < TARGET_INCIDENTS) problems.push(`${usable.length} of ${TARGET_INCIDENTS} incidents checked`);
  for (const i of usable) {
    if (!isDate(i.date)) problems.push(`${i.id}: marked as checked, but date is not YYYY-MM-DD`);
    for (const f of JUDGED_FIELDS) if (!i[f]?.trim()) problems.push(`${i.id}: marked as checked, but ${f} is empty`);
  }
  return problems;
}

export function checkPlans(plans: Plan[], incidents: Incident[]): string[] {
  const problems: string[] = [];
  const byId = new Map(incidents.map((i) => [i.id, i]));
  const used = new Map<string, string>();
  if (plans.length < 15) problems.push(`${plans.length} of 15 plans exist (run: bun run templates)`);
  for (const p of plans) {
    const add = (msg: string) => problems.push(`${p.id}: ${msg}`);
    if (!p.plan.trim()) { add("plan is empty"); continue; }
    if (!p.title.trim()) add("title is empty");
    if (!isDate(p.cutoffDate)) { add("cutoffDate is not YYYY-MM-DD"); continue; }

    if (p.hasPrecedent) {
      if (!p.relevantIncidents.length) add("has no relevantIncidents, but hasPrecedent is true");
      if (!p.expectedRisks.length) add("has no expectedRisks");
    } else if (p.relevantIncidents.length) add("lists relevantIncidents, but hasPrecedent is false");
    if (new Set(p.relevantIncidents).size < p.relevantIncidents.length) add("lists the same incident twice");

    for (const id of p.relevantIncidents) {
      const i = byId.get(id);
      if (!i) add(`unknown incident ${id}`);
      else if (!isUsable(i)) add(`${id} is not checked yet`);
      else if (!isDate(i.date) || i.date >= p.cutoffDate) add(`${id} is not before the cutoff, so search could never return it`);
    }

    if (!p.modeledOn) {
      if (p.hasPrecedent) add("modeledOn is empty: name the later incident it is based on");
      continue;
    }
    const origin = byId.get(p.modeledOn);
    if (!origin) { add(`modeledOn names unknown incident ${p.modeledOn}`); continue; }
    if (!isDate(origin.date)) add(`${origin.id} needs a date`);
    else if (origin.date < p.cutoffDate) add(`leak: ${origin.id} is before the cutoff, so search could return the answer`);
    if (`${p.title} ${p.plan}`.toLowerCase().includes(origin.company.toLowerCase())) add(`leak: the plan names ${origin.company}`);
    const other = used.get(origin.id);
    if (other) add(`modeled on the same incident as ${other}`);
    used.set(origin.id, p.id);
  }
  return problems;
}

/** Shared incidents divided by all incidents either person picked; 1 when both picked none. */
export function agreement(a: string[], b: string[]): number {
  const all = new Set([...a, ...b]);
  return all.size ? a.filter((x) => b.includes(x)).length / all.size : 1;
}

if (import.meta.main) {
  const [incidents, plans, second] = await Promise.all([
    readJsonDir<Incident>("incidents"), readJsonDir<Plan>("plans"), readJsonDir<SecondLabels>("second-labels"),
  ]);
  const problems = [...checkIncidents(incidents), ...checkPlans(plans, incidents)];

  const byPerson = incidents.filter((i) => i.reviewed).length;
  console.log(`Incidents checked: ${byPerson} by a person, ${incidents.filter(isUsable).length - byPerson} by AI\n`);
  console.log("Second labeler agreement on relevant incidents:");
  for (const s of second) {
    const plan = plans.find((p) => p.id === s.planId);
    // An empty sheet could mean "not done" or "nothing relevant"; expectedRisks tells them apart.
    if (!s.expectedRisks.length) problems.push(`second-labels/${s.planId}: not filled in (expectedRisks is empty)`);
    else if (plan) console.log(`  ${s.planId}: ${Math.round(100 * agreement(plan.relevantIncidents, s.relevantIncidents))}%`);
  }
  if (second.length < 5) problems.push(`${second.length} of 5 second-label sheets exist (run: bun run templates)`);

  if (problems.length) {
    console.log(`\n${problems.length} things to fix:`);
    for (const p of problems) console.log(`  - ${p}`);
    process.exit(1);
  }
  console.log("\nReady for step 5.");
}
