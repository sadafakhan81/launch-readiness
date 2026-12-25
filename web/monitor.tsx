import { ArrowLeft, CircleCheck, TriangleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { Monitor } from "../src/monitor.ts";

type Report = ReturnType<Monitor["report"]> & { version: string };

const secs = (ms: number | null) => (ms === null ? "–" : ms < 950 ? `${ms} ms` : `${(ms / 1000).toFixed(1)} s`);
const cents = (dollars: number | null) => (dollars === null ? "–" : `${(dollars * 100).toFixed(2)}¢`);
const STEPS: Record<string, { label: string; color: string }> = {
  search: { label: "Search", color: "bg-slate-400" },
  review: { label: "First model finds risks", color: "bg-teal-ink dark:bg-teal-night" },
  cut: { label: "Second model cuts to 3", color: "bg-orange-600 dark:bg-orange-400" },
};
const OUTCOMES: Record<string, string> = { ok: "Brief written", limit: "Daily limit reached", model: "AI model failed", app: "Our fault" };

function Figure({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="border-t border-slate-300 pt-3 dark:border-slate-600">
      <dt className="font-medium">{label}</dt>
      <dd className="mt-1 text-3xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 text-sm text-slate-600 dark:text-slate-300">{note}</dd>
    </div>
  );
}

function App() {
  const [r, setReport] = useState<Report | null>(null);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const load = () => fetch("/api/monitor").then((x) => x.json()).then((x) => { setReport(x); setLost(false); }).catch(() => setLost(true));
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, []);

  if (!r) return <p className="p-8">{lost ? "Could not reach the server. Check that it is running." : "Loading measurements"}</p>;
  const { plans, ms, targets, known } = r;
  const few = plans.ok < r.enough;
  const slowest = Math.max(targets.slowMs, ...r.recent.map((x) => x.ms));
  const problems = r.alerts.length > 0 || lost;

  return (
    <>
      <header className={`py-8 text-white ${problems ? "bg-red-800" : "bg-teal-ink"}`}>
        <div className="mx-auto max-w-5xl px-5 sm:px-10">
          <a href="/" className="inline-flex items-center gap-1.5 rounded-sm underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-white"><ArrowLeft className="size-4" aria-hidden />Back to briefs</a>
          <h1 className="mt-4 flex items-center gap-3 font-serif text-4xl leading-tight">
            {problems ? <TriangleAlert className="size-8 shrink-0" aria-hidden /> : <CircleCheck className="size-8 shrink-0" aria-hidden />}
            {lost ? "The server stopped answering" : problems ? `${r.alerts.length} alert${r.alerts.length > 1 ? "s" : ""}` : known ? "No alerts" : "Starting"}
          </h1>
          <ul role="status" className="mt-3 space-y-1 text-lg">{r.alerts.map((a) => <li key={a.name}>{a.message}</li>)}</ul>
          <p className="mt-3 text-white/90">Version {r.version}. {known ? `The known example was ${known.ok ? "right" : "wrong"} at ${new Date(known.at).toLocaleTimeString([], { timeStyle: "short" })}.` : ""}</p>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5 py-8 sm:px-10">
        <h2 className="font-serif text-2xl">New plans, last 7 days</h2>
        <dl className="mt-4 grid gap-x-8 gap-y-6 sm:grid-cols-2 lg:grid-cols-4">
          <Figure label="Got a brief" value={plans.new ? `${plans.ok} of ${plans.new}` : "–"} note={`Target: ${targets.success * 100}%`} />
          <Figure label="Typical time (P50)" value={secs(ms.p50)} note="Half were faster" />
          <Figure label={few ? "Slowest" : "Slow ones (P95)"} value={secs(few ? ms.p99 : ms.p95)}
            note={few ? `Target: ${targets.slowMs / 1000} s. P95 and P99 need ${r.enough} plans, and there are ${plans.ok}` : `Target: ${targets.slowMs / 1000} s. P99: ${secs(ms.p99)}`} />
          <Figure label="Cost per brief" value={cents(r.costEach)} note="Estimate at paid prices. The free plan costs nothing" />
        </dl>

        <h2 className="mt-12 font-serif text-2xl">Free AI calls used today</h2>
        <div className="mt-4 space-y-4">
          {Object.keys(r.callsToday).length === 0 && <p>None yet. The limit is {r.dailyCalls} for each model, and it resets at midnight Pacific time.</p>}
          {Object.entries(r.callsToday).map(([model, used]) => (
            <div key={model}>
              <p className="flex flex-wrap justify-between gap-x-4"><span>{model}</span><span className="tabular-nums">{used} of {r.dailyCalls}</span></p>
              <div className="mt-1 h-3 bg-slate-200 dark:bg-slate-700"><div className={`h-full ${used >= r.dailyCalls * 0.8 ? "bg-red-700 dark:bg-red-400" : "bg-teal-ink dark:bg-teal-night"}`} style={{ width: `${Math.min(100, (100 * used) / r.dailyCalls)}%` }} /></div>
            </div>
          ))}
        </div>

        <h2 className="mt-12 font-serif text-2xl">Where the time went</h2>
        {r.recent.length === 0 ? <p className="mt-4">No new plans yet. Write a brief for your own plan and it shows up here. The examples have saved answers, so they are not timed.</p> : (
          <>
            <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
              {Object.entries(STEPS).map(([k, s]) => <li key={k} className="flex items-center gap-2"><span className={`size-3 ${s.color}`} aria-hidden />{s.label}</li>)}
            </ul>
            <ol className="mt-4 divide-y divide-slate-200 dark:divide-slate-700">
              {r.recent.map((x) => (
                <li key={x.at} className="grid gap-x-6 gap-y-2 py-3 sm:grid-cols-[13rem_minmax(0,1fr)_4.5rem] sm:items-center">
                  <span>{new Date(x.at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}
                    <span className={`block text-sm ${x.outcome === "ok" ? "text-slate-600 dark:text-slate-300" : "font-semibold text-red-700 dark:text-red-300"}`}>{OUTCOMES[x.outcome]}, {x.calls} AI call{x.calls === 1 ? "" : "s"}</span></span>
                  <span className="relative block h-6 bg-slate-100 dark:bg-slate-800" role="img" aria-label={x.spans.map((s) => `${STEPS[s.step]?.label ?? s.step} ${secs(s.ms)}`).join(", ") || "No steps ran"}>
                    {x.spans.map((s) => <span key={s.step} title={`${STEPS[s.step]?.label ?? s.step}: ${secs(s.ms)}`} className={`absolute inset-y-0 ${STEPS[s.step]?.color ?? "bg-slate-500"}`} style={{ left: `${(100 * s.start) / slowest}%`, width: `max(2px, ${(100 * s.ms) / slowest}%)` }} />)}
                    <span className="absolute inset-y-0 border-l-2 border-dashed border-slate-950 dark:border-white" style={{ left: `calc(${(100 * targets.slowMs) / slowest}% - 2px)` }} />
                  </span>
                  <span className="tabular-nums sm:text-right">{secs(x.ms)}</span>
                </li>
              ))}
            </ol>
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-300">The dashed line is the {targets.slowMs / 1000}-second target. Launch plans are never stored, only these measurements.</p>
          </>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
