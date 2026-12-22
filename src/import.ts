/** Download each article in data/sources.json, and create a record to fill in. Safe to rerun. */
import { path, writeJson, type Incident, type Source } from "./files.ts";

const PARALLEL = 6;
const MIN_CHARS = 800; // shorter pages are usually an error, a login wall or an empty JavaScript shell
const BLOCKS = "p, li, h1, h2, h3, h4, h5, h6, br, div, tr, pre, blockquote";
const NAMED: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“",
  mdash: "—", ndash: "–", hellip: "…",
};

const decode = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name] ?? all;
    const code = hex ? parseInt(hex, 16) : Number(dec);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  });

export async function extract(html: string): Promise<{ text: string; dateHint: string | null }> {
  let raw = "";
  let main = ""; // text inside <article> or <main>, which leaves out most menus
  let inMain = 0;
  let skipping = 0;
  let dateHint: string | null = null;
  const note = (value: string | null) => {
    dateHint ??= value?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  };
  const write = (s: string) => {
    if (skipping) return;
    raw += s;
    if (inMain) main += s;
  };
  await new HTMLRewriter()
    .on("article, main", { element(el) { inMain++; el.onEndTag(() => void inMain--); } })
    .on("script, style, noscript, nav, header, footer, svg, form", {
      element(el) {
        skipping++;
        try { el.onEndTag(() => void skipping--); } catch { skipping--; } // self-closing
      },
    })
    .on('meta[property="article:published_time"], meta[name="date"]', { element: (el) => note(el.getAttribute("content")) })
    .on("time[datetime]", { element: (el) => note(el.getAttribute("datetime")) })
    .on(BLOCKS, { element() { write("\n"); } })
    .on("body", { text(chunk) { write(chunk.text); } })
    .transform(new Response(html))
    .text();
  const clean = (s: string) =>
    decode(s).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  const article = clean(main);
  return { text: article.length >= MIN_CHARS ? article : clean(raw), dateHint };
}

async function download(url: string) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(30_000),
    headers: { "user-agent": "Mozilla/5.0 (compatible; launch-readiness-importer)" },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get("content-type") ?? "";
  if (!/html|text\/plain/.test(type)) throw new Error(`unsupported type ${type || "unknown"}`);
  const page = await extract(await res.text());
  if (page.text.length < MIN_CHARS) throw new Error(`only ${page.text.length} characters of text`);
  return page;
}

async function downloadOrArchive({ url }: Source) {
  try {
    return await download(url);
  } catch (first) {
    if (url.includes("web.archive.org")) throw first;
    try {
      return await download(`${process.env.ARCHIVE_URL ?? "https://web.archive.org/web/2id_/"}${url}`);
    } catch (second) {
      throw new Error(`${(first as Error).message}; archive: ${(second as Error).message}`);
    }
  }
}

if (import.meta.main) {
  const sources: Source[] = await Bun.file(path("sources.json")).json();
  const failed: string[] = [];
  let added = 0;
  const add = async (source: Source) => {
    const textFile = path("text", `${source.id}.txt`);
    const recordFile = path("incidents", `${source.id}.json`);
    let dateHint: string | null = null;
    if (!(await Bun.file(textFile).exists())) {
      try {
        const page = await downloadOrArchive(source);
        await Bun.write(textFile, page.text);
        dateHint = page.dateHint;
      } catch (e) {
        failed.push(`${source.id}: ${(e as Error).message}\n    ${source.url}`);
        return;
      }
    }
    if (await Bun.file(recordFile).exists()) return; // never overwrite your edits
    await writeJson(recordFile, {
      ...source, date: null, dateHint, trigger: "", rootCause: "", impact: "", missingSafeguard: "", reviewed: false,
    } satisfies Incident);
    added++;
    console.log(`added ${source.id}`);
  };
  const queue = [...sources];
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) await add(next);
  }));
  console.log(`\n${added} added, ${sources.length - added - failed.length} already there, ${failed.length} failed.`);
  if (failed.length) {
    console.log("\nFor each failure, open the link, paste the article into data/text/<id>.txt and rerun:");
    for (const f of failed) console.log(`  ${f}`);
  }
}
