/** One structured call to the OpenAI Responses API. */
export const MAX_CHARS = 60_000;

export function requireKey() {
  if (process.env.OPENAI_API_KEY && process.env.OPENAI_MODEL) return;
  console.error("Set OPENAI_API_KEY and OPENAI_MODEL first (see .env.example).");
  process.exit(1);
}

/** Optional "first N only" argument. */
export function limitArg(): number {
  const limit = process.argv[2] === undefined ? Infinity : Number(process.argv[2]);
  if (limit >= 1) return limit;
  console.error('Give a number of incidents, for example "bun run draft 3".');
  process.exit(1);
}

export async function ask<T>(name: string, properties: Record<string, unknown>, system: string, user: string): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(`${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"}/responses`, {
      method: "POST",
      signal: AbortSignal.timeout(120_000),
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
      body: JSON.stringify({
        model: process.env.OPENAI_MODEL,
        input: [{ role: "system", content: system }, { role: "user", content: user }],
        text: {
          format: {
            type: "json_schema", name, strict: true,
            schema: { type: "object", additionalProperties: false, required: Object.keys(properties), properties },
          },
        },
      }),
    });
    if (!res.ok) {
      const error = (await res.text()).slice(0, 300);
      // 429 means "slow down" or "out of credit"; only the first is worth waiting for.
      if (res.status === 429 && !error.includes("insufficient_quota") && attempt < 6) {
        console.log("  OpenAI asked us to slow down, waiting 20 seconds...");
        await Bun.sleep(20_000);
        continue;
      }
      throw new Error(`HTTP ${res.status}: ${error}`);
    }
    const body = (await res.json()) as { output?: { content?: { type: string; text?: string }[] }[] };
    const answer = body.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text;
    if (!answer) throw new Error("the model returned no answer");
    return JSON.parse(answer);
  }
}
