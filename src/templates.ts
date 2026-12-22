/** Create 15 empty launch plans, and 5 label sheets for a second person. Never overwrites. */
import { path, writeJson, type Plan, type SecondLabels } from "./files.ts";

const LOCKED = new Set([3, 6, 9, 12, 15]); // four with precedent, one without
const NO_PRECEDENT = new Set([13, 14, 15]);
const SECOND = new Set([1, 4, 7, 10, 13]);

const create = async (file: string, value: unknown) => {
  if (await Bun.file(file).exists()) return 0;
  await writeJson(file, value);
  return 1;
};

if (import.meta.main) {
  let created = 0;
  for (let n = 1; n <= 15; n++) {
    const id = `plan-${String(n).padStart(2, "0")}`;
    created += await create(path("plans", `${id}.json`), {
      id, split: LOCKED.has(n) ? "locked" : "dev", hasPrecedent: !NO_PRECEDENT.has(n),
      modeledOn: null, cutoffDate: "", title: "", plan: "", relevantIncidents: [], expectedRisks: [],
    } satisfies Plan);
    if (SECOND.has(n))
      created += await create(path("second-labels", `${id}.json`), {
        planId: id, relevantIncidents: [], expectedRisks: [],
      } satisfies SecondLabels);
  }
  console.log(`${created} files created.`);
}
