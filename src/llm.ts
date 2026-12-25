import { path, writeJson } from "./files.ts";
import { lab, noteCall } from "./trace.ts";

/** One structured call to a model: Gemini (has a free tier), or OpenAI if only OPENAI_API_KEY is set. */
export const MAX_CHARS = 60_000;

const gemini = () => Boolean(process.env.GEMINI_API_KEY) || !process.env.OPENAI_API_KEY;
export const hasKey = () => Boolean(process.env.GEMINI_API_KEY || (process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL));
export const modelName = () => (gemini() ? process.env.GEMINI_MODEL || "gemini-3-flash-preview" : process.env.OPENAI_MODEL || "none");

export function requireKey() {
  if (hasKey()) return;
  console.error("Set GEMINI_API_KEY, or OPENAI_API_KEY and OPENAI_MODEL (see .env.example).");
  process.exit(1);
}

/** A smaller, stricter Gemini model for cutting a list down. It has its own free daily limit. */
export const smallModel = () => (gemini() ? process.env.GEMINI_SMALL_MODEL || "gemini-3.5-flash-lite" : modelName());

/** Optional "first N only" argument. */
export function limitArg(): number {
  const limit = process.argv[2] === undefined ? Infinity : Number(process.argv[2]);
  if (limit >= 1) return limit;
  console.error('Give a number of incidents, for example "bun run draft 3".');
  process.exit(1);
}

type Call = { url: string; headers: Record<string, string>; body: unknown; read: (reply: any) => string | undefined };

function openaiCall(name: string, schema: unknown, system: string, user: string): Call {
  return {
    url: `${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"}/responses`,
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: {
      model: modelName(),
      input: [{ role: "system", content: system }, { role: "user", content: user }],
      text: { format: { type: "json_schema", name, strict: true, schema } },
    },
    read: (r) => r.output?.flatMap((o: any) => o.content ?? []).find((c: any) => c.type === "output_text")?.text,
  };
}

/** Gemini's OpenAI-style address: https://ai.google.dev/gemini-api/docs/openai */
function geminiCall(model: string, name: string, schema: unknown, system: string, user: string): Call {
  return {
    url: `${process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai"}/chat/completions`,
    headers: { authorization: `Bearer ${process.env.GEMINI_API_KEY}` },
    body: {
      model,
      reasoning_effort: "low",
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
      response_format: { type: "json_schema", json_schema: { name, strict: true, schema } },
    },
    read: (r) => r.choices?.[0]?.message?.content,
  };
}

export async function ask<T>(name: string, properties: Record<string, unknown>, system: string, user: string, model = modelName()): Promise<T> {
  const schema = { type: "object", additionalProperties: false, required: Object.keys(properties), properties };
  const call = gemini() ? geminiCall(model, name, schema, system, user) : openaiCall(name, schema, system, user);
  const used = gemini() ? model : modelName();
  const failed = () => noteCall({ model: used, input: 0, output: 0, ok: false });
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(call.url, {
      method: "POST",
      signal: AbortSignal.timeout(gemini() ? 45_000 : 120_000),
      headers: { "content-type": "application/json", ...call.headers },
      body: JSON.stringify(call.body),
    }).catch((e) => {
      failed();
      if (e.name !== "TimeoutError" || attempt >= 3) throw e;
      console.error("  The model took too long, trying again...");
    });
    if (!res) continue;
    if (!res.ok) {
      failed();
      const error = await res.text();
      // "Slow down" and "busy" are worth waiting for. "Out of credit" and "daily limit" are not.
      const wait = res.status === 503 || (res.status === 429 && !/insufficient_quota|PerDay/.test(error));
      if (wait && attempt < 6) {
        console.error("  The model is busy or asked us to slow down, waiting 20 seconds...");
        await Bun.sleep(20_000);
        continue;
      }
      throw new Error(`HTTP ${res.status}: ${error.slice(0, 300)}`);
    }
    const reply = (await res.json()) as any;
    const tokens = reply.usage ?? {}; // total includes the hidden "thinking", which is billed as output
    const input = tokens.prompt_tokens ?? tokens.input_tokens ?? 0;
    noteCall({ model: used, input, output: Math.max(0, (tokens.total_tokens ?? input) - input), ok: true });
    const answer = call.read(reply);
    if (!answer) throw new Error("the model returned no answer");
    return JSON.parse(answer);
  }
}

// Loaded once and shared, so calls running at the same time do not overwrite each other.
let store: Promise<Record<string, unknown>> | undefined;
let shipped: Promise<Record<string, unknown>> | undefined;
let writing: Promise<unknown> = Promise.resolve();
const load = async (file: string) => ((await Bun.file(file).exists()) ? Bun.file(file).json() : {});

/** Like ask, but the same question is only paid for once. data/saved-answers.json holds the answers for the test plans. Free plans allow few requests a day, and scores should be repeatable. */
export async function savedAsk<T>(name: string, properties: Record<string, unknown>, system: string, user: string, model = modelName()): Promise<T> {
  const file = path("rulings.json");
  const saved = await (store ??= load(file));
  shipped ??= load(path("saved-answers.json"));
  const key = new Bun.CryptoHasher("sha256").update([model, "low", system, user].join("\n")).digest("hex");
  const known = saved[key] ?? (await shipped)[key];
  if (known) {
    lab.onAnswer?.({ name, model, system, user, answer: known });
    return known as T;
  }
  requireKey();
  saved[key] = await ask<T>(name, properties, system, user, model);
  if (!process.env.KEEP_NOTHING) await (writing = writing.then(() => writeJson(file, saved)));
  lab.onAnswer?.({ name, model, system, user, answer: saved[key] });
  return saved[key] as T;
}
