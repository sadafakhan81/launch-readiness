/** Build the page into public/. Only needed after changing something in web/. */
import { rm } from "node:fs/promises";
import { join } from "node:path";
import tailwind from "bun-plugin-tailwind";

const out = join(import.meta.dir, "..", "public");
await rm(out, { recursive: true, force: true });
const { outputs } = await Bun.build({
  entrypoints: ["index.html", "monitor.html"].map((f) => join(import.meta.dir, f)), outdir: out, minify: true, plugins: [tailwind],
  define: { "process.env.NODE_ENV": '"production"' },
});
for (const o of outputs) console.log(o.path.replace(out, "public"), `${Math.ceil(o.size / 1024)} KB`);
