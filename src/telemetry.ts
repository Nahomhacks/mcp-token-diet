import { readFile } from "node:fs/promises";
import path from "node:path";
import { contentSkipReason } from "./filters.js";
import { toPosix } from "./paths.js";
import { extractSignatures, languageFor } from "./signatures/index.js";
import { estimateTokens, savings, tokensFromChars, type Savings } from "./tokens.js";
import { listFiles, walkTree } from "./walk.js";

const RECENT_LIMIT = 20;

export interface CallRecord {
  tool: string;
  raw: number;
  returned: number;
  at: number;
}

export interface Totals extends Savings {
  calls: number;
}

export interface Snapshot {
  startedAt: number;
  /** `before` is raw tokens, `after` is what was actually returned. */
  total: Totals;
  tools: Record<string, Totals>;
  recent: CallRecord[];
}

/** In-memory totals for this server process. Nothing is written to disk or sent anywhere. */
export class Telemetry {
  readonly startedAt = Date.now();
  private readonly perTool = new Map<string, { calls: number; raw: number; returned: number }>();
  private readonly recent: CallRecord[] = [];
  private readonly listeners = new Set<() => void>();

  record(tool: string, raw: number, returned: number): void {
    const entry = this.perTool.get(tool) ?? { calls: 0, raw: 0, returned: 0 };
    entry.calls++;
    entry.raw += raw;
    entry.returned += returned;
    this.perTool.set(tool, entry);
    this.recent.unshift({ tool, raw, returned, at: Date.now() });
    this.recent.length = Math.min(this.recent.length, RECENT_LIMIT);
    for (const listener of this.listeners) listener();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  snapshot(): Snapshot {
    const tools: Record<string, Totals> = {};
    let calls = 0;
    let raw = 0;
    let returned = 0;
    for (const [name, entry] of this.perTool) {
      tools[name] = { calls: entry.calls, ...savings(entry.raw, entry.returned) };
      calls += entry.calls;
      raw += entry.raw;
      returned += entry.returned;
    }
    return { startedAt: this.startedAt, total: { calls, ...savings(raw, returned) }, tools, recent: [...this.recent] };
  }
}

export interface HeavyFile {
  path: string;
  tokens: number;
  /** Size of its signatures, for supported languages. */
  signatureTokens?: number;
}

/** The largest text files an agent could be asked to read. */
export async function heaviestFiles(root: string, limit = 15): Promise<HeavyFile[]> {
  const { node } = await walkTree(root, root);
  const largest = listFiles(node).sort((a, b) => b.size - a.size).slice(0, limit);
  return Promise.all(
    largest.map(async (file) => {
      const heavy: HeavyFile = { path: toPosix(path.relative(root, file.abs)), tokens: tokensFromChars(file.size) };
      const lang = languageFor(file.abs);
      if (lang && file.size <= 1_000_000) {
        const source = await readFile(file.abs, "utf8").catch(() => undefined);
        if (source !== undefined && !contentSkipReason(source)) {
          try {
            const outline = extractSignatures(source, lang, file.abs);
            heavy.signatureTokens = Math.min(heavy.tokens, estimateTokens(outline));
          } catch {
            // A file the reader cannot parse is listed without an outline size.
          }
        }
      }
      return heavy;
    }),
  );
}
