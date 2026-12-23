import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agreement, checkIncidents, checkPlans } from "../src/check.ts";
import { CHECK_VERSION, isDate, isUsable, writeJson, type Incident, type Plan } from "../src/files.ts";
import { extract } from "../src/import.ts";
import { keywords, search } from "../src/search.ts";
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
      return new Response("", { status: 404 });
    },
  });
});
afterAll(async () => { server.stop(true); await rm(dir, { recursive: true }); });

const run = async (script: string, ...args: string[]) => {
  const p = Bun.spawn([process.execPath, join(import.meta.dir, "../src", script), ...args], {
    env: { ...process.env, READINESS_DATA: dir, ARCHIVE_URL: `${server.url}archive/`, OPENAI_BASE_URL: `${server.url}v1`, OPENAI_API_KEY: "test", OPENAI_MODEL: "test", NO_PROXY: "localhost,127.0.0.1", no_proxy: "localhost,127.0.0.1" },
    stdout: "pipe", stderr: "pipe",
  });
  const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text());
  return { code: await p.exited, out };
};
const record = (id: string): Promise<Incident> => Bun.file(join(dir, "incidents", `${id}.json`)).json();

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
