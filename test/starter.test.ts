import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agreement, checkIncidents, checkPlans } from "../src/check.ts";
import { CHECK_VERSION, isDate, isUsable, writeJson, type Incident, type Plan } from "../src/files.ts";
import { extract } from "../src/import.ts";
import { combine, keywords, search } from "../src/search.ts";
import { choose, render } from "../src/brief.ts";
import { Monitor, percentile } from "../src/monitor.ts";
import { accept } from "../src/review.ts";
import { score } from "../src/eval.ts";
import { sentences } from "../src/verify.ts";

const incident = (id: string, date: string, company = "Acme"): Incident => ({
  id, company, url: "https://example.com", date, dateHint: null,
  trigger: "t", rootCause: "r", impact: "i", missingSafeguard: "m", reviewed: true,
});
const plan = (over: Partial<Plan> = {}): Plan => ({
  id: "plan-01", split: "dev", hasPrecedent: true, modeledOn: "new", cutoffDate: "2024-01-01",
  title: "Move auth", plan: "Move auth to a new region.", relevantIncidents: ["old"], expectedRisks: ["x"], ...over,
});
const incidents = [incident("old", "2020-01-01"), incident("new", "2025-01-01")];
const problems = (over: Partial<Plan>) => checkPlans([plan(over)], incidents).filter((p) => p.startsWith("plan-01")).join("\n");

test("a good plan passes", () => expect(problems({})).toBe(""));
test("leaks are caught", () => {
  expect(problems({ cutoffDate: "2025-06-01" })).toContain("leak: new is before the cutoff");
  expect(problems({ plan: "Do what ACME did." })).toContain("leak: the plan names Acme");
  expect(problems({ relevantIncidents: ["new"] })).toContain("not before the cutoff");
});
test("no-precedent plans need no origin and no incidents", () => {
  expect(problems({ hasPrecedent: false, modeledOn: null, relevantIncidents: [], expectedRisks: [] })).toBe("");
  expect(problems({ hasPrecedent: false })).toContain("hasPrecedent is false");
});
test("reviewed incidents must be complete", () =>
  expect(checkIncidents([{ ...incidents[0]!, impact: " " }]).join()).toContain("impact is empty"));
test("articles split into sentences", () =>
  expect(sentences("It broke at 11:48 PM. We fixed v1.2 fast.\n\nNext part")).toEqual(["It broke at 11:48 PM.", "We fixed v1.2 fast.", "Next part"]));
test("records from an older checker must be checked again", () => {
  const old = { ...incidents[0]!, reviewed: false, aiChecked: true as unknown as number };
  expect(isUsable(old)).toBe(false);
  expect(isUsable({ ...old, aiChecked: CHECK_VERSION })).toBe(true);
});
test("search ranks by shared words, stems them and respects the cutoff", () => {
  const all = [
    { ...incident("keys", "2025-03-21"), trigger: "Credentials were rotated", rootCause: "Old credentials deleted" },
    { ...incident("dns", "2021-10-04"), trigger: "A deployment", rootCause: "DNS servers unreachable" },
    { ...incident("draft", "2020-01-01"), trigger: "Credentials rotated", reviewed: false },
  ];
  const ids = (plan: string, before?: string) => search(all, plan, { before }).map((h) => h.incident.id);
  expect(keywords("We are rotating the \"API\" keys OR keys")).toEqual(["rotating", "api", "keys"]);
  expect(ids("We are rotating credentials and deploying")).toEqual(["keys", "dns"]);
  expect(search(all, "rotating credentials")[0]!.matched).toEqual(["rotating", "credentials"]);
  expect(ids("rotating credentials", "2025-03-21")).toEqual([]);
  expect(ids("the and of")).toEqual([]);
});
test("scores count correct incidents and ignore ones after the cutoff", async () => {
  const all = [{ ...incident("old", "2020-01-01"), trigger: "Region move" }, { ...incident("other", "2020-02-01"), trigger: "Disk" }, { ...incident("late", "2025-01-01"), trigger: "Region move" }];
  expect(await score(plan(), all)).toEqual({ id: "plan-01", found: 1, wanted: 1, firstRank: 1, returned: 1, pool: 2 });
  expect(await score(plan({ relevantIncidents: ["other"] }), all)).toMatchObject({ found: 0, firstRank: null });
});
test("combining rewards incidents that rank high in both lists", () => {
  const [a, b, c] = ["a", "b", "c"].map((id) => ({ incident: incident(id, "2020-01-01"), matched: [] }));
  expect(combine([[a!, b!], [c!, b!]], 3).map((h) => h.incident.id)).toEqual(["b", "a", "c"]);
});
test("a finding must quote the plan and name a real candidate once", () => {
  const r = { incident: 1, reason: "", planWords: "delete the old ones", risk: "Old keys go too early", applies: true };
  const kept = (...rulings: (typeof r)[]) => accept(rulings, [incidents[0]!], "We create keys, then  Delete the old ones.").length;
  expect(kept(r)).toBe(1);
  expect(kept(r, r)).toBe(1);
  expect(kept({ ...r, planWords: "skip all the tests" }, { ...r, planWords: "" }, { ...r, incident: 7 }, { ...r, applies: false })).toBe(0);
});
test("a brief keeps three strong risks and takes its facts from the records", () => {
  const findings = ["a", "b", "c", "d"].map((id) => ({ incident: incident(id, "2020-01-01", `Co ${id}`), risk: `risk ${id}`, planWords: "words", reason: "" }));
  const pick = (finding: number, match: "strong" | "weak" = "strong", question = "Can you undo it?") => ({ finding, reason: "", match, question });
  expect(choose([pick(3), pick(3), pick(9), pick(1, "weak"), pick(2, "strong", " "), pick(4)], findings).map((r) => r.incident.id)).toEqual(["c", "d"]);
  expect(choose([1, 2, 3, 4].map((n) => pick(n)), findings)).toHaveLength(3);
  const page = render("T", "p", choose([pick(1)], findings), 9);
  for (const s of ["risk a", "Co a, 2020-01-01", findings[0]!.incident.url, "Can you undo it?", "Searched 9"]) expect(page).toContain(s);
  expect(render("T", "p", [], 9)).toContain("No relevant precedent found");
});
test("agreement", () => {
  expect(agreement(["a", "b"], ["b", "c"])).toBeCloseTo(1 / 3);
  expect(agreement([], [])).toBe(1);
});
test("dates", () => {
  expect(isDate("2024-02-29")).toBe(true);
  expect(isDate("2024-02-31")).toBe(false);
  expect(isDate("2024-1-1")).toBe(false);
});
test("article text is extracted without page chrome", async () => {
  const { text, dateHint } = await extract(
    `<head><title>T</title><meta property="article:published_time" content="2025-03-04T10:00Z"></head><body><nav>Menu</nav><script>x()</script><p>A &amp; B&#8217;s   <b>bold</b></p><p>Next</p><footer>F</footer></body>`);
  expect(text).toBe("A & B’s bold\nNext");
  expect(dateHint).toBe("2025-03-04");
});

test("the article wins over menus, unless it is too short to be the article", async () => {
  const body = "Real content. ".repeat(80).trim();
  expect((await extract(`<body><div>Menu</div><main><p>${body}</p></main></body>`)).text).toBe(body);
  expect((await extract("<body><div>Everything</div><main><p>Teaser</p></main></body>")).text).toBe("Everything\nTeaser");
});

// Whole pipeline, with a local server standing in for the web and the LLM.
let dir: string;
let embedCalls = 0, reviews = 0;
let cited = 1, rejections = 0, judged = 0;
let server: ReturnType<typeof Bun.serve>;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "readiness-"));
  const page = `<body><p>${"The deploy broke things. ".repeat(60)}</p></body>`;
  const html = { headers: { "content-type": "text/html" } };
  server = Bun.serve({
    port: 0,
    async fetch(req) {
      const { pathname } = new URL(req.url);
      if (pathname === "/good" || pathname.startsWith("/archive/")) return pathname.endsWith("/gone") ? new Response("", { status: 404 }) : new Response(page, html);
      if (pathname === "/v1/responses") {
        const body = (await req.json()) as { text: { format: { strict: boolean; name: string } } };
        expect(body.text.format.strict).toBe(true);
        const each = (v: (f: string) => unknown) => Object.fromEntries(["date", "trigger", "rootCause", "impact", "missingSafeguard"].map((f) => [f, v(f)]));
        const answer = {
          incident: each((f) => (f === "date" ? "2024-05-06" : f === "impact" ? null : "drafted")),
          proof: each((f) => ({ value: f === "date" ? "2024-05-07" : "proven", sentences: [cited] })),
          verdict: each((f) => ({ facts: [{ fact: "a", reason: "ok", holds: true }, { fact: "b", reason: "wrong service", holds: f !== "impact" || judged >= rejections }] })),
        }[body.text.format.name];
        if (body.text.format.name === "verdict") judged++;
        return Response.json({ output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(answer) }] }] });
      }
      if (pathname === "/gemini/chat/completions") {
        reviews++;
        expect(req.headers.get("authorization")).toBe("Bearer free");
        const { model, messages, response_format } = (await req.json()) as { model: string; messages: { content: string }[]; response_format: { type: string } };
        expect([model, response_format.type]).toEqual(["test", "json_schema"]);
        if (messages[1]!.content.includes("<findings>"))
          return Response.json({ choices: [{ message: { content: JSON.stringify({ picks: [{ finding: 1, reason: "r", match: "strong", question: "Do both keys work?" }] }) } }] });
        const applies = messages[1]!.content.includes("API keys");
        const content = JSON.stringify({ rulings: [{ incident: 1, reason: "r", planWords: applies ? "swapping API keys" : "", risk: applies ? "Keys break" : "", applies }] });
        return Response.json({ choices: [{ message: { content } }] });
      }
      if (pathname === "/v1/embeddings") {
        embedCalls++;
        const { input } = (await req.json()) as { input: string[] };
        // Returned out of order on purpose: "keys" and "credentials" point the same way.
        return Response.json({ data: input.map((t, index) => ({ index, embedding: /keys|credentials/i.test(t) ? [1, 0] : [0, 1] })).reverse() });
      }
      return new Response("", { status: 404 });
    },
  });
});
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true }); });

let extra: Record<string, string> = {};
const run = async (script: string, ...args: string[]) => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../src", script), ...args], {
    env: { ...process.env, READINESS_DATA: dir, ARCHIVE_URL: `${server.url}archive/`, OPENAI_BASE_URL: `${server.url}v1`, OPENAI_API_KEY: "test", OPENAI_MODEL: "test", OPENAI_EMBEDDING_MODEL: "test", NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1", GEMINI_API_KEY: "", ...extra },
    stdout: "pipe", stderr: "pipe",
  });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
};
const record = (id: string): Promise<Incident> => Bun.file(join(dir, "incidents", `${id}.json`)).json();

test("search by meaning finds different words and saves what it paid for", async () => {
  const wanted = { ...incident("wanted", "2020-01-01", "Right"), trigger: "Credentials rotated" };
  await writeJson(join(dir, "incidents/other.json"), { ...incident("other", "2020-01-01", "Wrong"), trigger: "Disk full" });
  await writeJson(join(dir, "incidents/wanted.json"), wanted);
  for (let i = 0; i < 2; i++) expect((await run("search.ts", "swapping API keys", "--by", "meaning")).out).toContain("1. Right, 2020-01-01   (similarity: 1.00)");
  expect(embedCalls).toBe(1);
  expect((await run("search.ts", "swapping API keys", "--by", "nonsense")).code).toBe(1);
  extra = { GEMINI_API_KEY: "free", GEMINI_MODEL: "test", GEMINI_SMALL_MODEL: "test", GEMINI_BASE_URL: `${server.url}gemini` };
  for (let i = 0; i < 2; i++) expect((await run("review.ts", "We are swapping API keys")).out).toContain('Your plan says:    "swapping API keys"');
  expect(reviews).toBe(1);
  const brief = (await run("brief.ts", "We are swapping API keys")).out;
  for (const s of ["## 1. Keys break", "Right, 2020-01-01", "Do both keys work?"]) expect(brief).toContain(s);
  expect((await run("review.ts", "New button color")).out).toContain("No relevant precedent found");
  extra = {};
  for (const f of ["other", "wanted"]) await rm(join(dir, `incidents/${f}.json`));
});

test("import, draft, check and db work end to end", async () => {
  await writeJson(join(dir, "sources.json"), [
    { id: "good", company: "A", url: `${server.url}good` },
    { id: "archived", company: "B", url: `${server.url}missing` },
    { id: "gone", company: "C", url: `${server.url}gone` },
  ]);
  const first = await run("import.ts");
  expect(first.out).toContain("2 added, 0 already there, 1 failed");
  expect(first.out).toContain("gone: HTTP 404; archive: HTTP 404");

  await writeJson(join(dir, "incidents/good.json"), { ...(await record("good")), trigger: "my words" });
  expect((await run("import.ts")).out).toContain("0 added, 2 already there");
  expect((await run("draft.ts", "zero")).code).toBe(1);
  expect((await run("draft.ts", "1")).out).toContain("1 drafted, 0 failed");
  expect((await run("draft.ts")).code).toBe(0);
  const good = await record("good");
  expect([good.trigger, good.rootCause, good.impact, good.date, good.reviewed]).toEqual(["my words", "drafted", "", "2024-05-06", false]);

  cited = 999;
  expect((await run("verify.ts", "1")).out).toContain("no sentence in the article proves this");
  expect(judged).toBe(0);
  cited = 1; rejections = 3;
  expect((await run("verify.ts", "1")).out).toContain('impact: "b" is not proven: wrong service');
  expect(judged).toBe(3);
  expect((await record("archived")).trigger).toBe("drafted");
  judged = 0; rejections = 1;
  expect((await run("verify.ts", "1")).out).toContain("1 passed, 0 left out");
  expect(judged).toBe(2);
  const archived = await record("archived");
  expect([archived.trigger, archived.date, archived.aiChecked, archived.reviewed, archived.evidence?.impact]).toEqual(["proven", "2024-05-07", CHECK_VERSION, false, ["The deploy broke things."]]);

  await writeJson(join(dir, "incidents/good.json"), { ...good, reviewed: true });
  expect((await run("db.ts")).out).toContain("impact is empty");
  await writeJson(join(dir, "incidents/good.json"), { ...good, impact: "x", reviewed: true });
  expect((await run("db.ts")).out).toContain("2 checked incidents");
  const db = new Database(join(dir, "readiness.db"), { readonly: true });
  expect(db.query("SELECT id, checked_by FROM incidents ORDER BY id").all()).toEqual([{ id: "archived", checked_by: "ai" }, { id: "good", checked_by: "person" }]);
  db.close();

  expect((await run("templates.ts")).out).toContain("20 files created");
  expect((await run("templates.ts")).out).toContain("0 files created");
  const check = await run("check.ts");
  expect(check.code).toBe(1);
  expect(check.out).toContain("2 of 30 incidents checked");
});

test("the server answers examples without a key, and says it is not healthy", async () => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../src/server.ts")], {
    env: { PATH: process.env.PATH, PORT: "0", KEEP_NOTHING: "1", METRICS_DB: ":memory:", PYTHON: "false" }, stdout: "pipe", stderr: "ignore",
  });
  try {
    let url = "";
    for await (const chunk of p.stdout) if ((url = new TextDecoder().decode(chunk).match(/http:\S+/)?.[0] ?? "")) break;
    const post = (body: object) => fetch(`${url}/api/brief`, { method: "POST", body: JSON.stringify(body) });
    expect((await (await post({ example: "plan-01" })).json()).risks[0].id).toBe("amazon-41926");
    expect((await (await post({ example: "plan-13" })).json()).risks).toEqual([]);
    expect((await post({ plan: "We are changing how our servers start up." })).status).toBe(503);
    expect((await post({ plan: "short" })).status).toBe(400);
    expect((await post({ example: "plan-03" })).status).toBe(404);
    expect((await fetch(`${url}/health`)).status).toBe(503);
    expect(await (await fetch(url)).text()).toContain("<title>Launch readiness</title>");
    expect((await fetch(`${url}/server.ts`)).status).toBe(404);
  } finally { p.kill(); }
});

test("alerts start once, end once, and leave out examples", () => {
  const said: string[] = [];
  const m = new Monitor(":memory:", (line) => said.push(line));
  const call = { model: "big", input: 10, output: 10, ok: true };
  const add = (kind: "new" | "example", outcome: "ok" | "model", ms: number, calls = 1) => m.add(kind, outcome, ms, { from: 0, spans: [], calls: Array(calls).fill(call) });
  add("example", "ok", 90_000, 0); add("example", "ok", 90_000, 0);
  add("new", "ok", 25_000);
  expect(said).toEqual([]); // one slow plan is not a pattern
  add("new", "ok", 25_000); add("new", "ok", 1_000);
  expect(said).toEqual(["ALERT 2 of the last 2 new plans took longer than 20 seconds."]);
  for (let i = 0; i < 3; i++) add("new", "ok", 1_000);
  expect(said.at(-1)).toBe("RESOLVED slow");
  add("new", "model", 1_000); add("new", "model", 1_000);
  expect(m.alerts().map((a) => a.name)).toEqual(["failing"]);
  add("new", "ok", 1_000, 8);
  expect(m.callsToday()).toEqual({ big: 16 });
  expect(m.alerts().map((a) => a.name)).toEqual(["failing", "limit"]);
  m.addKnownExample(false, "it cited nothing");
  expect(m.alerts()[0]!.name).toBe("wrong");
  expect([m.report().plans.new, m.report().plans.ok, m.newToday()]).toEqual([9, 7, 9]);
});
test("percentiles", () => {
  const to100 = Array.from({ length: 100 }, (_, i) => i + 1);
  expect([50, 95, 99].map((p) => percentile(to100, p))).toEqual([50, 95, 99]);
  expect([percentile([7], 99), percentile([], 50)]).toEqual([7, null]);
});
