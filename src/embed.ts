/** Turn text into numbers that represent its meaning.
 * Uses a free model by default. Set OPENAI_EMBEDDING_MODEL to use OpenAI instead.
 * Results are saved: data/free-embeddings.json covers the records and plans, so scoring needs no model at all. */
import { join } from "node:path";
import { path, writeJson } from "./files.ts";

const FREE = "all-MiniLM-L6-v2";
type Saved = Record<string, number[]>;
const read = async (file: string): Promise<Saved> => ((await Bun.file(file).exists()) ? Bun.file(file).json() : {});

export async function embed(texts: string[]): Promise<number[][]> {
  const model = process.env.OPENAI_EMBEDDING_MODEL || FREE;
  const file = path("embeddings.json");
  const mine = await read(file);
  const saved = { ...(await read(path("free-embeddings.json"))), ...mine };
  const key = (t: string) => new Bun.CryptoHasher("sha256").update(`${model}\n${t}`).digest("hex");
  const missing = [...new Set(texts)].filter((t) => !saved[key(t)]);
  if (missing.length) {
    const vectors = await (model === FREE ? freeModel(missing) : openai(model, missing));
    missing.forEach((t, i) => { mine[key(t)] = saved[key(t)] = vectors[i]!; });
    if (!process.env.KEEP_NOTHING) await writeJson(file, mine);
  }
  return texts.map((t) => saved[key(t)]!);
}

async function freeModel(texts: string[]): Promise<number[][]> {
  const python = process.env.PYTHON ?? (process.platform === "win32" ? "python" : "python3");
  const p = Bun.spawn([python, join(import.meta.dir, "../tools/embed.py")], { stdin: new Blob([JSON.stringify(texts)]), stdout: "pipe", stderr: "pipe" });
  const [out, problem] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
  if (await p.exited) throw new Error(`The free model did not run (${problem.trim().split("\n").at(-1) || "no reason given"}). Install what it needs with: python -m pip install onnxruntime tokenizers numpy`);
  return JSON.parse(out);
}

async function openai(model: string, texts: string[]): Promise<number[][]> {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_EMBEDDING_MODEL is set, but OPENAI_API_KEY is not.");
  const res = await fetch(`${process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1"}/embeddings`, {
    method: "POST",
    signal: AbortSignal.timeout(60_000),
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.OPENAI_API_KEY}` },
    body: JSON.stringify({ model, input: texts }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const { data } = (await res.json()) as { data: { index: number; embedding: number[] }[] };
  return data.sort((a, b) => a.index - b.index).map((d) => d.embedding);
}

/** 1 means same direction (same meaning), 0 means unrelated. */
export function similarity(a: number[], b: number[]): number {
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
  return dot / Math.sqrt(aa * bb);
}
