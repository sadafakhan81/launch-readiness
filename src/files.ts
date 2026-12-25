import { readdir } from "node:fs/promises";
import { join } from "node:path";

export type Source = { id: string; company: string; url: string };

/** The four fields the model drafts. */
export const JUDGED_FIELDS = ["trigger", "rootCause", "impact", "missingSafeguard"] as const;

export type Incident = Source & {
  date: string | null; // when the incident happened, YYYY-MM-DD
  dateHint: string | null; // publish date found on the page, only a clue
  trigger: string;
  rootCause: string;
  impact: string;
  missingSafeguard: string;
  reviewed: boolean; // set to true by hand, after reading the article
  aiChecked?: number; // CHECK_VERSION of the verify.ts that passed it
  evidence?: Record<string, string[]>; // article sentences that verify.ts found for each field
};

/** Raise this when verify.ts gets stricter: records that passed an older version are then checked again. */
export const CHECK_VERSION = 2;
export const isUsable = (i: Incident) => i.reviewed || i.aiChecked === CHECK_VERSION;

export type Labels = { relevantIncidents: string[]; expectedRisks: string[] };

export type Plan = Labels & {
  id: string;
  split: "dev" | "locked";
  hasPrecedent: boolean;
  modeledOn: string | null; // the later incident this plan is based on
  cutoffDate: string; // search may only see incidents before this date
  title: string;
  plan: string;
  labeledBy?: "person" | "ai"; // who chose the relevant incidents
};

export type SecondLabels = Labels & { planId: string };

export const root = () => process.env.READINESS_DATA ?? join(import.meta.dir, "..", "data");
export const path = (...parts: string[]) => join(root(), ...parts);

export async function readJsonDir<T>(dir: string): Promise<T[]> {
  const names = (await readdir(path(dir)).catch(() => [])).filter((n) => n.endsWith(".json")).sort();
  return Promise.all(
    names.map(async (n) => {
      try {
        return (await Bun.file(path(dir, n)).json()) as T;
      } catch (e) {
        throw new Error(`data/${dir}/${n} is not valid JSON: ${(e as Error).message}`);
      }
    }),
  );
}

export const writeJson = (file: string, value: unknown) => Bun.write(file, JSON.stringify(value, null, 2) + "\n");

export const isDate = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) &&
  new Date(s).toISOString().startsWith(s);
