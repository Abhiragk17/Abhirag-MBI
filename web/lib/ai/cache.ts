import "server-only";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import { dataPath } from "@/lib/server";

// Insights are cached per (kind, params, data date): the underlying data only changes once per session, so a briefing
// is generated once and reused until the next `daily` run. Files live in data/ai/ (git-ignored, safe to delete).

const file = (kind: string, params: Record<string, string>, date: string) =>
  dataPath("ai", `${kind}-${createHash("sha1").update(JSON.stringify(params)).digest("hex").slice(0, 12)}-${date}.json`);

export async function readCached(kind: string, params: Record<string, string>, date: string | null): Promise<{ text: string; generatedAt: string } | null> {
  if (!date) return null;
  try {
    return JSON.parse(await fs.readFile(file(kind, params, date), "utf-8"));
  } catch {
    return null;
  }
}

export async function writeCached(kind: string, params: Record<string, string>, date: string | null, text: string): Promise<void> {
  if (!date) return;
  try {
    const p = file(kind, params, date);
    await fs.mkdir(dataPath("ai"), { recursive: true });
    await fs.writeFile(`${p}.tmp`, JSON.stringify({ text, generatedAt: new Date().toISOString() }), "utf-8");
    await fs.rename(`${p}.tmp`, p);
  } catch { /* caching is best-effort */ }
}
