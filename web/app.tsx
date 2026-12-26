import { Check, Copy, ExternalLink, LoaderCircle, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { createRoot } from "react-dom/client";

type Example = { id: string; title: string; plan: string };
type Risk = {
  risk: string; planWords: string; question: string; id: string; company: string; date: string; url: string;
  trigger: string; rootCause: string; missingSafeguard: string; checkedByPerson: boolean;
};
type Brief = { title: string; risks: Risk[]; searched: number; before: string | null };

const when = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
const focus = "outline-none focus-visible:ring-2 focus-visible:ring-teal-ink dark:focus-visible:ring-teal-night focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0d1416]";
const safeLink = (url: string) => (/^https?:\/\//.test(url) ? url : undefined);

function asText({ title, risks, searched, before }: Brief) {
  const body = risks.length
    ? risks.map((r, n) => `${n + 1}. ${r.risk}\nThe plan says: "${r.planWords}"\nIt happened to: ${r.company}, ${when(r.date)}. ${r.trigger}\nWhat was missing: ${r.missingSafeguard}\nAsk the team: ${r.question}\nSource: ${r.url}`).join("\n\n")
    : "No relevant precedent found. That does not prove the launch is safe.";
  return `Risk brief: ${title}\n\n${body}\n\nSearched ${searched} past incidents${before ? ` from before ${when(before)}` : ""}. Drafted by AI. It can miss risks. A person decides.`;
}

function App() {
  const [examples, setExamples] = useState<Example[]>([]);
  const [chosen, setChosen] = useState("");
  const [plan, setPlan] = useState("");
  const [brief, setBrief] = useState<Brief | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const latest = useRef(0);

  async function run(body: object, title: string) {
    const mine = ++latest.current; // a slow answer must not replace a newer one
    setBusy(true); setError(""); setCopied(false);
    try {
      const res = await fetch("/api/brief", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const data = await res.json().catch(() => ({ error: "The server gave an answer this page could not read." }));
      if (mine !== latest.current) return;
      if (res.ok) setBrief({ title, ...data });
      else { setBrief(null); setError(data.error); }
    } catch {
      if (mine === latest.current) { setBrief(null); setError("Could not reach the server. Check that it is running."); }
    } finally {
      if (mine === latest.current) setBusy(false);
    }
  }

  function open(e: Example) {
    setChosen(e.id); setPlan(e.plan);
    void run({ example: e.id }, e.title);
  }

  useEffect(() => {
    fetch("/api/examples").then((r) => r.json()).then((list: Example[]) => { setExamples(list); if (list[0]) open(list[0]); })
      .catch(() => setError("Could not load the examples. Check that the server is running."));
  }, []);

  function submit(e: FormEvent) {
    e.preventDefault();
    const example = examples.find((x) => x.id === chosen && x.plan === plan);
    if (example) open(example);
    else { setChosen(""); void run({ plan }, "New launch"); }
  }

  return (
    <div className="lg:grid lg:min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]">
      <aside className="bg-teal-ink px-5 py-8 text-white sm:px-8 lg:px-10 lg:py-12">
        <div className="lg:sticky lg:top-12">
          <h1 className="font-serif text-4xl leading-tight">Launch readiness</h1>
          <p className="mt-3 max-w-prose text-teal-50">Describe a launch. This looks for past cloud outages that started the same way, and gives you up to three questions to ask before you go.</p>
          <form onSubmit={submit} className="mt-7">
            <label htmlFor="example" className="block font-medium">Start from an example</label>
            <select id="example" value={chosen} onChange={(e) => { const x = examples.find((y) => y.id === e.target.value); if (x) open(x); }}
              className="mt-2 h-11 w-full rounded-md bg-white px-3 text-base text-slate-950 outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-teal-ink">
              <option value="" disabled>Your own plan</option>
              {examples.map((e) => <option key={e.id} value={e.id}>{e.title}</option>)}
            </select>
            <label htmlFor="plan" className="mt-5 block font-medium">Launch plan</label>
            <textarea id="plan" value={plan} onChange={(e) => { setPlan(e.target.value); setChosen(""); }} rows={7} maxLength={3000} required minLength={20}
              className="mt-2 block w-full rounded-md bg-white p-3 text-base text-slate-950 outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-teal-ink" />
            <p className="mt-3 text-sm text-teal-50">Your own plans are sent to Google's Gemini. Do not enter anything confidential.</p>
            <button disabled={busy} className="mt-5 inline-flex h-11 items-center gap-2 rounded-md bg-white px-5 font-semibold text-teal-ink outline-none hover:bg-teal-50 focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-teal-ink disabled:opacity-70">
              {busy && <LoaderCircle className="size-5 animate-spin motion-reduce:animate-none" aria-hidden />}
              {busy ? "Reading past outages" : "Write the brief"}
            </button>
          </form>
        </div>
      </aside>

      <main className="px-5 py-8 sm:px-8 lg:px-14 lg:py-12" aria-live="polite" aria-busy={busy}>
        {error && (
          <p role="alert" className="flex gap-3 rounded-md bg-amber-100 p-4 text-amber-950 dark:bg-amber-950 dark:text-amber-100">
            <TriangleAlert className="mt-0.5 size-5 shrink-0" aria-hidden />{error}
          </p>
        )}
        {busy && !brief && <p className="text-slate-600 dark:text-slate-300">Comparing the plan with past outages. A new plan can take up to a minute.</p>}
        {brief && (
          <article className={`max-w-3xl transition-opacity ${busy ? "opacity-40" : ""}`}>
            <header className="flex flex-wrap items-start justify-between gap-4">
              <h2 className="font-serif text-3xl leading-tight">{brief.title}</h2>
              <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(asText(brief)); setCopied(true); } catch { setError("Your browser blocked copying. Select the text instead."); } }}
                className={`inline-flex h-11 items-center gap-2 rounded-md border border-slate-300 px-4 font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800 ${focus}`}>
                {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}{copied ? "Copied" : "Copy brief"}
              </button>
            </header>
            {brief.risks.length === 0 && (
              <div className="mt-8">
                <p className="text-xl font-semibold">No relevant precedent found</p>
                <p className="mt-2 max-w-prose">None of the outages searched match this plan closely. That does not prove the launch is safe.</p>
              </div>
            )}
            <ol className="mt-4 divide-y divide-slate-200 dark:divide-slate-700">
              {brief.risks.map((r) => (
                <li key={r.id} className="py-7">
                  <h3 className="text-xl leading-snug font-semibold text-balance">{r.risk}</h3>
                  <p className="mt-4 text-lg text-teal-ink dark:text-teal-night"><span className="font-semibold">Ask the team: </span>{r.question}</p>
                  <dl className="mt-5 grid gap-x-6 gap-y-3 sm:grid-cols-[10rem_minmax(0,1fr)] [&_dt]:font-medium [&_dt]:text-slate-600 dark:[&_dt]:text-slate-300">
                    <dt>The plan says</dt><dd>“{r.planWords}”</dd>
                    <dt>It happened to</dt><dd><strong>{r.company}, {when(r.date)}.</strong> {r.trigger}</dd>
                    <dt>Why it failed</dt><dd>{r.rootCause}</dd>
                    <dt>What was missing</dt><dd>{r.missingSafeguard}</dd>
                    <dt>Source</dt>
                    <dd>
                      <a href={safeLink(r.url)} target="_blank" rel="noreferrer" className={`inline-flex items-center gap-1.5 rounded-sm underline underline-offset-4 ${focus}`}>Read the outage report<ExternalLink className="size-4" aria-hidden /></a>
                      <span className="block text-sm text-slate-600 dark:text-slate-300">Record checked by {r.checkedByPerson ? "a person" : "AI only"}</span>
                    </dd>
                  </dl>
                </li>
              ))}
            </ol>
            <footer className="mt-4 border-t border-slate-200 pt-5 text-slate-700 dark:border-slate-700 dark:text-slate-300">
              <p>{brief.before ? `This example only searched the ${brief.searched} outages from before ${when(brief.before)}, because that is all a team could have known then.` : `Searched ${brief.searched} past outages.`}</p>
              <p className="mt-2">AI drafted this brief, and it misses risks. In a separate test on 5 other plans, it found 3 of the 12 outages it should have. A person makes the go or no-go call.</p>
              <p className="mt-2"><a href="/monitor" className={`rounded-sm underline underline-offset-4 ${focus}`}>How this tool is running</a></p>
            </footer>
          </article>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
