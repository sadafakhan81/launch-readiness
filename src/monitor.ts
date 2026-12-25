/** Remembers how every request went, compares it with the targets, and raises alerts.
 * It never stores a launch plan or a brief: only times, counts and what kind of problem there was. */
import { Database } from "bun:sqlite";
import { path } from "./files.ts";
import type { Call, Span, Trace } from "./trace.ts";

export const TARGETS = { slowMs: 20_000, success: 0.95 };
export const DAILY_CALLS = 20; // free calls per model per day
const RECENT = 5; // with a few plans a day, percentages mean little, so alerts look at the last 5
const TOO_MANY = 2; // and fire when this many of them went wrong
export const ENOUGH = 20; // fewer than this, and a P95 is really just the slowest one

// Dollars per million tokens, if this were not on the free plan. From price trackers in December 2026: check Google's page before relying on them.
const PRICES: Record<string, [input: number, output: number]> = {
  "gemini-3-flash-preview": [0.5, 3],
  "gemini-3.5-flash-lite": [0.3, 2.5],
};
export const cost = (calls: Call[]) =>
  calls.reduce((sum, c) => sum + (c.input * (PRICES[c.model]?.[0] ?? 0) + c.output * (PRICES[c.model]?.[1] ?? 0)) / 1e6, 0);

/** The free limits reset at midnight Pacific time. */
export const pacificDay = (at = Date.now()) => new Date(at).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** The value that p percent of the numbers are at or below. */
export function percentile(values: number[], p: number): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil((p / 100) * sorted.length) - 1] ?? null;
}

/** example: a practice plan with a saved answer. new: the models were asked. repeat: a new plan answered from memory. */
export type Kind = "example" | "new" | "repeat";
export type Outcome = "ok" | "limit" | "model" | "app";
export type Entry = { at: number; kind: Kind; outcome: Outcome; ms: number; spans: Span[]; calls: Call[] };
export type Alert = { name: "slow" | "failing" | "limit" | "wrong"; message: string };

export class Monitor {
  private db: Database;
  private firing = new Map<string, string>();
  private known: { ok: boolean; at: number; detail: string } | null = null;

  constructor(file = process.env.METRICS_DB ?? path("metrics.db"), private say: (line: string) => void = console.error) {
    this.db = new Database(file, { create: true });
    this.db.run("PRAGMA journal_mode = WAL");
    this.db.run("CREATE TABLE IF NOT EXISTS requests (id INTEGER PRIMARY KEY, at INTEGER, day TEXT, kind TEXT, outcome TEXT, ms INTEGER, spans TEXT, calls TEXT)");
  }

  add(kind: Kind, outcome: Outcome, ms: number, trace: Trace, at = Date.now()) {
    this.db.query("INSERT INTO requests (at, day, kind, outcome, ms, spans, calls) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(at, pacificDay(at), kind, outcome, ms, JSON.stringify(trace.spans), JSON.stringify(trace.calls));
    this.check(at);
  }

  /** The result of asking for a brief whose answer we know. */
  addKnownExample(ok: boolean, detail: string, at = Date.now()) {
    this.known = { ok, at, detail };
    this.check(at);
  }

  private read(where: string, ...values: (string | number)[]): Entry[] {
    const rows = this.db.query(`SELECT at, kind, outcome, ms, spans, calls FROM requests ${where}`).all(...values) as (Omit<Entry, "spans" | "calls"> & { spans: string; calls: string })[];
    return rows.map((r) => ({ ...r, spans: JSON.parse(r.spans), calls: JSON.parse(r.calls) }));
  }

  /** Calls to each model today, counting the ones that failed: they use up the limit too. */
  callsToday(at = Date.now()): Record<string, number> {
    const count: Record<string, number> = {};
    for (const { calls } of this.read("WHERE day = ?", pacificDay(at))) for (const c of calls) count[c.model] = (count[c.model] ?? 0) + 1;
    return count;
  }

  newToday = (at = Date.now()) => this.read("WHERE day = ? AND kind = 'new'", pacificDay(at)).length;

  alerts(at = Date.now()): Alert[] {
    const last = this.read("WHERE kind = 'new' AND at > ? ORDER BY id DESC LIMIT ?", at - 7 * 86_400_000, RECENT);
    const slow = last.filter((e) => e.ms > TARGETS.slowMs).length;
    const failed = last.filter((e) => e.outcome !== "ok").length;
    const [model, used] = Object.entries(this.callsToday(at)).sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
    const list: Alert[] = [];
    if (this.known && !this.known.ok) list.push({ name: "wrong", message: `Briefs may be wrong: the known example failed (${this.known.detail}). Roll back.` });
    if (failed >= TOO_MANY) list.push({ name: "failing", message: `${failed} of the last ${last.length} new plans got no brief.` });
    if (slow >= TOO_MANY) list.push({ name: "slow", message: `${slow} of the last ${last.length} new plans took longer than ${TARGETS.slowMs / 1000} seconds.` });
    if (used >= DAILY_CALLS * 0.8) list.push({ name: "limit", message: `${used} of ${DAILY_CALLS} free calls to ${model} are used today.` });
    return list;
  }

  /** Say so once when an alert starts, and once when it ends. */
  private check(at: number) {
    const now = new Map(this.alerts(at).map((a) => [a.name as string, a.message]));
    for (const [name, message] of now) if (!this.firing.has(name)) this.say(`ALERT ${message}`);
    for (const name of this.firing.keys()) if (!now.has(name)) this.say(`RESOLVED ${name}`);
    this.firing = now;
  }

  report(at = Date.now()) {
    const week = this.read("WHERE at > ? ORDER BY id DESC", at - 7 * 86_400_000);
    const fresh = week.filter((e) => e.kind === "new");
    const good = fresh.filter((e) => e.outcome === "ok");
    const times = good.map((e) => e.ms);
    const total = good.reduce((sum, e) => sum + cost(e.calls), 0);
    return {
      targets: TARGETS, enough: ENOUGH, dailyCalls: DAILY_CALLS,
      alerts: this.alerts(at), known: this.known, callsToday: this.callsToday(at),
      plans: { new: fresh.length, ok: good.length, examples: week.filter((e) => e.kind === "example").length },
      ms: { p50: percentile(times, 50), p95: percentile(times, 95), p99: percentile(times, 99) },
      costEach: good.length ? total / good.length : null,
      recent: fresh.slice(0, 20).map(({ at, outcome, ms, spans, calls }) => ({ at, outcome, ms, spans, calls: calls.length, cost: cost(calls) })),
    };
  }
}
