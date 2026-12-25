/** Release a new version on this computer, and refuse it if it is broken.
 * bun run release v1            build, test beside the live version, then switch
 * bun run rollback              go back to the version before
 * bun run release v2 --force    skip the tests. Only for practicing a rollback. */
import { join } from "node:path";
import { $ } from "bun";

$.throws(true);
const root = join(import.meta.dir, "..");
const stateFile = join(import.meta.dir, "state.json"); // which versions are live and previous
type State = { live?: string; previous?: string };
const state: State = (await Bun.file(stateFile).exists()) ? await Bun.file(stateFile).json() : {};
const save = (next: State) => Bun.write(stateFile, JSON.stringify(next, null, 2) + "\n");

// The live version keeps its measurements when a new version replaces it. The test version gets its own, thrown away after.
const LIVE = { name: "launch-readiness-live", port: 3000, metrics: ["-v", "launch-readiness-metrics:/metrics"] };
const TEST = { name: "launch-readiness-test", port: 3001, metrics: ["--tmpfs", "/metrics:mode=1777"] };
const seconds = (since: number) => `${((performance.now() - since) / 1000).toFixed(1)} seconds`;
const stop = (name: string) => $`docker rm -f ${name}`.quiet().nothrow();

async function start({ name, port, metrics }: typeof LIVE, version: string) {
  await stop(name);
  // Read-only, and with no extra rights. The key is passed by name, so it never shows in the command.
  await $`docker run -d --name ${name} -p 127.0.0.1:${port}:3000 -e GEMINI_API_KEY ${metrics} --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges --memory 1g launch-readiness:${version}`.quiet();
}

/** Wait for the health check, then ask for a brief whose answer we know. Returns what is wrong, or nothing. */
async function check(port: number, version: string): Promise<string | undefined> {
  let last = "it never answered";
  for (const from = performance.now(); performance.now() - from < 40_000; await Bun.sleep(250)) {
    const res = await fetch(`http://localhost:${port}/health`, { signal: AbortSignal.timeout(3_000) }).catch(() => null);
    if (!res) continue;
    const health = await res.json().catch(() => null);
    last = `the health check said ${JSON.stringify(health?.checks ?? health)}`;
    if (health?.checks && !(health.checks.records && health.checks.modelKey)) return last; // waiting will not fix these
    if (!res.ok) continue;
    if (health.version !== version) return `version ${health.version} answered instead of ${version}`;
    const brief = await fetch(`http://localhost:${port}/api/brief`, {
      method: "POST", body: JSON.stringify({ example: "plan-01" }), signal: AbortSignal.timeout(20_000),
    }).then((r) => r.json()).catch(() => null);
    const cited = brief?.risks?.map((r: { id: string }) => r.id) ?? [];
    if (!cited.includes("amazon-41926")) return `it is running, but the known example gave the wrong brief (cited: ${cited.join(", ") || "nothing"})`;
    return;
  }
  return `not healthy after 40 seconds: ${last}`;
}

async function rollback(to: string) {
  const from = performance.now();
  await start(LIVE, to);
  const wrong = await check(LIVE.port, to);
  if (wrong) { console.error(`ROLLBACK FAILED: ${wrong}`); process.exit(1); }
  await save({ live: to });
  console.log(`Rolled back. ${to} is live and passed its checks, ${seconds(from)} after starting the rollback.`);
}

const args = process.argv.slice(2);
if (args.includes("--rollback")) {
  if (!state.previous) { console.error("There is no earlier version to go back to."); process.exit(1); }
  await rollback(state.previous);
  process.exit(0);
}

const force = args.includes("--force");
const version = args.find((a) => !a.startsWith("--")) ?? "";
if (!/^[a-z0-9][a-z0-9._-]{0,60}$/.test(version)) { console.error('Name the version, for example "bun run release v1".'); process.exit(1); }
if (version === state.live) { console.error(`${version} is already live. Use a new name, so you can tell them apart.`); process.exit(1); }
if (!process.env.GEMINI_API_KEY) { console.error("Set GEMINI_API_KEY first: the health check needs a key to be there."); process.exit(1); }

console.log(`Building ${version}...`);
await $`docker build -q --build-arg VERSION=${version} ${{ raw: process.env.DOCKER_BUILD_ARGS ?? "" }} -t launch-readiness:${version} ${root}`.quiet();

if (!force) {
  console.log(`Testing ${version} beside the live version...`);
  await start(TEST, version);
  const wrong = await check(TEST.port, version);
  await stop(TEST.name);
  if (wrong) {
    console.error(`REFUSED ${version}: ${wrong}.\n${state.live ? `${state.live} is still live and was not touched.` : "Nothing is live."}`);
    process.exit(1);
  }
}

const from = performance.now();
await start(LIVE, version);
if (force) {
  await save({ live: version, previous: state.live });
  console.log(`FORCED ${version} live without testing it.`);
} else {
  const wrong = await check(LIVE.port, version);
  if (wrong) {
    console.error(`${version} broke after the switch: ${wrong}.`);
    if (state.live) await rollback(state.live);
    process.exit(1);
  }
  await save({ live: version, previous: state.live });
  console.log(`${version} is live at http://localhost:${LIVE.port}. The switch took ${seconds(from)}.`);
}
