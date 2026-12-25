/** The web version: serves the page in public/ and writes briefs.
 * bun run serve          then open http://localhost:3000
 * The page is built with "bun run build", and the result is saved in public/, so running it needs nothing installed. */
import { join } from "node:path";
import { risks } from "./brief.ts";
import { embed } from "./embed.ts";
import { readJsonDir, type Incident, type Plan } from "./files.ts";
import { hasKey } from "./llm.ts";
import { candidates } from "./search.ts";

const VERSION = process.env.VERSION ?? "dev";
const MOST_PER_DAY = Number(process.env.BRIEFS_PER_DAY ?? 9); // a brief needs up to 2 model calls, and the free plan allows 20 a day
const [SHORTEST, LONGEST] = [20, 3000];

const incidents = await readJsonDir<Incident>("incidents");
const examples = (await readJsonDir<Plan>("plans")).filter((p) => p.split === "dev" && p.plan.trim());
const usable = candidates(incidents).length;

// Try the search model once at startup, so a broken install shows up in the health check and not in someone's brief.
let searchModel: "starting" | "ok" | "broken" = "starting";
embed([`health check ${VERSION} ${Date.now()}`]).then(() => (searchModel = "ok"), (e) => {
  searchModel = "broken";
  console.error("Search by meaning is not available for new plans:", e.message);
});

/** Shape of one risk on the page. Facts come from the record, never from the model. */
const show = (r: Awaited<ReturnType<typeof risks>>[number]) => ({
  risk: r.risk, planWords: r.planWords, question: r.question,
  id: r.incident.id, company: r.incident.company, date: r.incident.date, url: r.incident.url,
  trigger: r.incident.trigger, rootCause: r.incident.rootCause, missingSafeguard: r.incident.missingSafeguard,
  checkedByPerson: r.incident.reviewed,
});

const day = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" }); // when the free limit resets
let used = { day: day(), count: 0 };

const problem = (status: number, message: string) => Response.json({ error: message }, { status });

async function brief(req: Request): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { plan?: unknown; example?: unknown } | null;
  const example = examples.find((p) => p.id === body?.example);
  if (body?.example !== undefined && !example) return problem(404, "There is no example with that name.");
  const plan = example ? `${example.title}. ${example.plan}` : typeof body?.plan === "string" ? body.plan.trim() : "";
  if (!example) {
    if (plan.length < SHORTEST) return problem(400, "Describe the launch in a sentence or two, so there is something to compare.");
    if (plan.length > LONGEST) return problem(400, `Keep the plan under ${LONGEST} characters.`);
    if (searchModel === "starting") return problem(503, "Still starting. Try again in a few seconds.");
    if (searchModel === "broken") return problem(503, "New plans are not available on this computer, because the search model did not start. The examples still work.");
    if (!hasKey()) return problem(503, "New plans need a model key, and this copy has none. The examples still work.");
    if (used.day !== day()) used = { day: day(), count: 0 };
    if (used.count >= MOST_PER_DAY) return problem(429, "Today's limit for new plans is used up. It resets at midnight Pacific time. The examples still work.");
    used.count++;
  }
  try {
    const before = example?.cutoffDate;
    const found = await risks(incidents, plan, before);
    return Response.json({ risks: found.map(show), searched: candidates(incidents, before).length, before: before ?? null });
  } catch (e) {
    const message = (e as Error).message;
    console.error("brief failed:", message); // never the plan itself
    if (/HTTP 429/.test(message)) return problem(429, "The AI model's limit is used up for now. Try again tomorrow. The examples still work.");
    return problem(502, "The AI model did not answer. Try again in a minute.");
  }
}

function health(): Response {
  const checks = { records: usable >= 30, searchModel: searchModel === "ok", modelKey: hasKey() };
  const ok = Object.values(checks).every(Boolean);
  return Response.json({ ok, version: VERSION, incidents: usable, checks }, { status: ok ? 200 : 503 });
}

const HEADERS = {
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};
const folder = join(import.meta.dir, "..", "public");
const files = new Map((await Array.fromAsync(new Bun.Glob("*").scan(folder))).map((f) => [`/${f}`, Bun.file(join(folder, f))]));

const server = Bun.serve({
  port: Number(process.env.PORT ?? 3000),
  idleTimeout: 240, // the model can take a while, and we wait if it asks us to slow down
  maxRequestBodySize: 32_000,
  routes: {
    "/health": { GET: health },
    "/api/examples": { GET: () => Response.json(examples.map(({ id, title, plan }) => ({ id, title, plan }))) },
    "/api/brief": { POST: brief },
  },
  fetch(req) {
    const { pathname } = new URL(req.url);
    const file = files.get(pathname === "/" ? "/index.html" : pathname);
    return file ? new Response(file, { headers: HEADERS }) : new Response("Not found", { status: 404 });
  },
});
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.on(signal, async () => { await Promise.race([server.stop(), Bun.sleep(8_000)]); process.exit(0); }); // finish open requests first
console.log(`Version ${VERSION}: open http://localhost:${server.port}`);
