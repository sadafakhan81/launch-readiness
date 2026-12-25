/** Lab: send every step of the practice plans to Arize Phoenix, and mark where relevant outages get lost.
 * docker run --rm -p 127.0.0.1:6006:6006 -e PHOENIX_ENABLE_AUTH=false -e PHOENIX_TELEMETRY_ENABLED=false arizephoenix/phoenix:23.3.0
 * That turns sign-in off, which is only safe because 127.0.0.1 means nobody else can reach it. Then, in another window:
 * bun labs/phoenix.ts     and open http://localhost:6006
 * Uses the saved answers, so it needs no key. That also means the times it shows are not real.
 * This sends full plans and answers. Keep Phoenix on your own computer, and never do this with a confidential plan. */
import { risks } from "../src/brief.ts";
import { readJsonDir, type Incident, type Plan } from "../src/files.ts";
import { searchByMeaning } from "../src/search.ts";
import { accept } from "../src/review.ts";
import { lab } from "../src/trace.ts";

const URL = process.env.PHOENIX_URL ?? "http://localhost:6006";
const PROJECT = "launch-readiness";

async function phoenix(method: string, path: string, body?: unknown) {
  const res = await fetch(`${URL}/v1${path}`, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })
    .catch(() => { throw new Error(`Phoenix is not running at ${URL}. Start it with the docker command at the top of this file.`); });
  if (!res.ok && !(method === "DELETE" && res.status === 404)) throw new Error(`Phoenix said ${res.status}: ${(await res.text()).slice(0, 400)}`);
}

const id = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");
const incidents = await readJsonDir<Incident>("incidents");
const plans = (await readJsonDir<Plan>("plans")).filter((p) => p.split === "dev" && p.plan.trim());
const spans: unknown[] = [], scores: unknown[] = [];
const total = { wanted: 0, search: 0, review: 0, cut: 0 };

for (const p of plans) {
  const text = `${p.title}. ${p.plan}`;
  const answers: Parameters<NonNullable<typeof lab.onAnswer>>[0][] = [];
  lab.onAnswer = (a) => answers.push(a);
  const from = Date.now();
  const hits = await searchByMeaning(incidents, text, { before: p.cutoffDate, limit: 10 });
  const found = await risks(incidents, text, p.cutoffDate);
  const reviewed = answers.find((a) => a.name === "rulings"), cut = answers.find((a) => a.name === "picks");
  const kept = reviewed ? accept((reviewed.answer as { rulings: Parameters<typeof accept>[0] }).rulings, hits.map((h) => h.incident), text) : [];

  const trace_id = id(16), root = id(8);
  let at = from;
  /** Add one step, and score it by how many relevant outages are still there. */
  const step = (name: string, kind: string, attributes: object, ids: string[], span_id = id(8)) => {
    const isRoot = span_id === root;
    spans.push({
      name, span_kind: kind, status_code: "OK", context: { trace_id, span_id }, parent_id: isRoot ? null : root,
      start_time: new Date(isRoot ? from : at).toISOString(), end_time: new Date(isRoot ? at + 1 : ++at).toISOString(),
      attributes: { "openinference.span.kind": kind, ...attributes },
    });
    const right = p.relevantIncidents.filter((i) => ids.includes(i));
    const lost = p.relevantIncidents.filter((i) => !ids.includes(i));
    scores.push({
      span_id, name: p.hasPrecedent ? "relevant_kept" : "stayed_quiet", annotator_kind: "CODE",
      result: p.hasPrecedent
        ? { score: right.length / p.relevantIncidents.length, label: `${right.length} of ${p.relevantIncidents.length}`, explanation: lost.length ? `Not here: ${lost.join(", ")}` : "All relevant outages are here" }
        : { score: ids.length ? 0 : 1, label: ids.length ? "false alarm" : "quiet", explanation: "This plan has no relevant outage" },
    });
    return p.hasPrecedent ? right.length : 0;
  };
  const model = (a: (typeof answers)[number]) => ({
    "llm.model_name": a.model, "input.value": a.user, "output.value": JSON.stringify(a.answer, null, 1), "output.mime_type": "application/json",
    "llm.input_messages.0.message.role": "system", "llm.input_messages.0.message.content": a.system,
    "llm.input_messages.1.message.role": "user", "llm.input_messages.1.message.content": a.user,
    "llm.output_messages.0.message.role": "assistant", "llm.output_messages.0.message.content": JSON.stringify(a.answer, null, 1),
  });
  const documents = Object.fromEntries(hits.flatMap(({ incident: i, similarity }, n) => [
    [`retrieval.documents.${n}.document.id`, i.id], [`retrieval.documents.${n}.document.score`, similarity],
    [`retrieval.documents.${n}.document.content`, `${i.company}, ${i.date}. ${i.trigger} ${i.rootCause}`],
  ]));

  total.wanted += p.relevantIncidents.length;
  total.search += step("1 search", "RETRIEVER", { "input.value": text, ...documents }, hits.map((h) => h.incident.id));
  if (reviewed) total.review += step("2 review", "LLM", model(reviewed), kept.map((f) => f.incident.id));
  if (cut) total.cut += step("3 cut", "LLM", model(cut), found.map((f) => f.incident.id));
  step("brief", "CHAIN", { "input.value": text, "output.value": found.map((f, n) => `${n + 1}. ${f.risk} (${f.incident.id})`).join("\n") || "No relevant precedent found", "metadata.plan": p.id }, found.map((f) => f.incident.id), root);
}

await phoenix("DELETE", `/projects/${PROJECT}`); // start clean, so a second run does not double everything
await phoenix("POST", "/projects", { name: PROJECT });
await phoenix("POST", `/projects/${PROJECT}/spans`, { data: spans });
await Bun.sleep(3000); // Phoenix stores the steps in the background, and scores need them to be there
await phoenix("POST", "/span_annotations?sync=true", { data: scores });
console.log(`Sent ${plans.length} plans, ${spans.length} steps and ${scores.length} scores.
Relevant outages still there after each step, of ${total.wanted}: search ${total.search}, review ${total.review}, cut ${total.cut}`);
