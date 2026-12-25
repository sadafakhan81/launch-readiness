/** A stopwatch for each step of one request, and a count of what the AI models used. */
import { AsyncLocalStorage } from "node:async_hooks";

export type Span = { step: string; start: number; ms: number };
export type Call = { model: string; input: number; output: number; ok: boolean };
export type Trace = { from: number; spans: Span[]; calls: Call[] };

const current = new AsyncLocalStorage<Trace>();

/** Run something and collect its steps and model calls. Outside of this, span and noteCall do nothing. */
export async function traced<T>(run: () => Promise<T>): Promise<{ trace: Trace; ms: number; result?: T; error?: Error }> {
  const trace: Trace = { from: performance.now(), spans: [], calls: [] };
  const done = () => ({ trace, ms: Math.round(performance.now() - trace.from) });
  try {
    const result = await current.run(trace, run);
    return { ...done(), result };
  } catch (e) {
    return { ...done(), error: e as Error };
  }
}

export async function span<T>(step: string, run: () => Promise<T>): Promise<T> {
  const trace = current.getStore();
  const start = performance.now();
  try {
    return await run();
  } finally {
    trace?.spans.push({ step, start: Math.round(start - trace.from), ms: Math.round(performance.now() - start) });
  }
}

/** Labs can set this to see the full questions and answers. The app never does, because they contain the launch plan. */
export const lab: { onAnswer?: (a: { name: string; model: string; system: string; user: string; answer: unknown }) => void } = {};

export const noteCall = (call: Call) => void current.getStore()?.calls.push(call);
