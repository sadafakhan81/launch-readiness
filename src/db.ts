/** Rebuild data/readiness.db from checked incidents. The JSON files stay the source of truth. */
import { Database } from "bun:sqlite";
import { checkIncidents } from "./check.ts";
import { path, isUsable, readJsonDir, type Incident } from "./files.ts";

export function build(db: Database, rows: (Incident & { text: string })[]) {
  db.run("DROP TABLE IF EXISTS incidents");
  db.run(`CREATE TABLE incidents (
    id TEXT PRIMARY KEY, company TEXT NOT NULL, url TEXT NOT NULL, date TEXT NOT NULL,
    trigger_event TEXT NOT NULL, root_cause TEXT NOT NULL, impact TEXT NOT NULL,
    missing_safeguard TEXT NOT NULL, text TEXT NOT NULL,
    checked_by TEXT NOT NULL
  ) STRICT`);
  db.run("CREATE INDEX incidents_date ON incidents(date)");
  const insert = db.prepare("INSERT INTO incidents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const r of rows)
    insert.run(r.id, r.company, r.url, r.date, r.trigger, r.rootCause, r.impact, r.missingSafeguard, r.text, r.reviewed ? "person" : "ai");
}

if (import.meta.main) {
  const usable = (await readJsonDir<Incident>("incidents")).filter(isUsable);
  const broken = checkIncidents(usable).filter((p) => p.includes("marked as checked"));
  if (broken.length) {
    console.error(broken.join("\n"));
    process.exit(1);
  }
  const rows = await Promise.all(
    usable.map(async (i) => ({ ...i, text: await Bun.file(path("text", `${i.id}.txt`)).text() })),
  );
  const db = new Database(path("readiness.db"));
  db.transaction(() => build(db, rows))();
  db.close();
  console.log(`${rows.length} checked incidents written to data/readiness.db`);
}
