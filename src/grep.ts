import { readFile } from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { contentSkipReason } from "./filters.js";
import { resolveInside, toPosix } from "./paths.js";
import { redactSecrets } from "./redact.js";
import { estimateTokens, formatCount, tokensFromChars, withSavings } from "./tokens.js";
import { listFiles, walkTree } from "./walk.js";

export const GREP_TOKEN_BUDGET = 6_000;
const MAX_FILE_BYTES = 1_000_000;
const MAX_LINE_CHARS = 200;
const MAX_LOCATIONS = 10;
const REGEX_TIMEOUT_MS = 1_000;

export interface Matcher {
  regex: RegExp;
  note?: string;
}

/** Treats the pattern as a regex, or as plain text when it does not compile. */
export function buildMatcher(pattern: string): Matcher {
  try {
    return { regex: new RegExp(pattern) };
  } catch {
    const escaped = pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return { regex: new RegExp(escaped), note: "Pattern is not a valid regular expression; searched as plain text." };
  }
}

// Running the regex inside a VM context lets a timeout interrupt catastrophic backtracking.
const searchScript = new vm.Script(
  "for (let i = 0; i < lines.length; i++) { if (regex.test(lines[i])) hits.push(i); }",
);

export function matchingLines(regex: RegExp, lines: string[]): number[] {
  const hits: number[] = [];
  try {
    searchScript.runInNewContext({ regex, lines, hits }, { timeout: REGEX_TIMEOUT_MS });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
      throw new Error("The pattern is too slow to evaluate (catastrophic backtracking). Simplify it.");
    }
    throw error;
  }
  return hits;
}

function clip(line: string, regex: RegExp | undefined): string {
  if (line.length <= MAX_LINE_CHARS) return line;
  const at = regex ? Math.max(0, line.search(regex) - 60) : 0;
  return `${at > 0 ? "…" : ""}${line.slice(at, at + MAX_LINE_CHARS)}…`;
}

interface Hunk {
  file: string;
  start: number;
  text: string[];
  matches: number;
  alsoAt: string[];
}

/** Turns match positions into non-overlapping context windows. */
function hunksFor(file: string, lines: string[], hits: number[], context: number, regex: RegExp): Hunk[] {
  const windows: { from: number; to: number; hits: Set<number> }[] = [];
  for (const hit of hits) {
    const from = Math.max(0, hit - context);
    const to = Math.min(lines.length - 1, hit + context);
    const last = windows.at(-1);
    if (last && from <= last.to + 1) {
      last.to = Math.max(last.to, to);
      last.hits.add(hit);
    } else {
      windows.push({ from, to, hits: new Set([hit]) });
    }
  }
  return windows.map(({ from, to, hits: inWindow }) => ({
    file,
    start: from + 1,
    matches: inWindow.size,
    alsoAt: [],
    text: lines.slice(from, to + 1).map((line, i) => {
      const n = from + i;
      return `${n + 1}${inWindow.has(n) ? ":" : "-"} ${clip(line, inWindow.has(n) ? regex : undefined)}`;
    }),
  }));
}

/** The file header is left out when the previous block came from the same file. */
function renderHunk(hunk: Hunk, previousFile: string | undefined): string {
  const lines = [hunk.file === previousFile ? "…" : `\n== ${hunk.file}`, ...hunk.text];
  if (hunk.alsoAt.length) {
    const extra = hunk.alsoAt.length - MAX_LOCATIONS;
    lines.push(`(identical block also at ${hunk.alsoAt.slice(0, MAX_LOCATIONS).join(", ")}${extra > 0 ? ` and ${extra} more` : ""})`);
  }
  return lines.join("\n");
}

export async function smartGrep(
  root: string,
  pattern: string,
  contextLines = 3,
  maxResults = 25,
  onBaseline?: (rawTokens: number) => void,
): Promise<string> {
  const context = Math.min(20, Math.max(0, Math.floor(contextLines)));
  const limit = Math.min(200, Math.max(1, Math.floor(maxResults)));
  const { regex, note } = buildMatcher(pattern);

  const dir = await resolveInside(root, ".");
  const tree = await walkTree(dir, dir);

  const hunks: Hunk[] = [];
  const seen = new Map<string, Hunk>();
  let shownMatches = 0;
  let totalMatches = 0;
  let matchedFiles = 0;
  let matchedChars = 0;
  let tooLarge = 0;

  for (const file of listFiles(tree.node)) {
    if (file.size > MAX_FILE_BYTES) {
      tooLarge++;
      continue;
    }
    const content = await readFile(file.abs, "utf8").catch(() => undefined);
    if (content === undefined || contentSkipReason(content)) continue;
    // Searched after redaction, so a pattern cannot be used to guess a hidden value.
    const lines = redactSecrets(content, file.abs).split(/\r?\n/);
    const hits = matchingLines(regex, lines);
    if (hits.length === 0) continue;

    totalMatches += hits.length;
    matchedFiles++;
    matchedChars += content.length;
    if (shownMatches >= limit) continue;

    const rel = toPosix(path.relative(dir, file.abs));
    const take = hits.slice(0, limit - shownMatches);
    shownMatches += take.length;
    for (const hunk of hunksFor(rel, lines, take, context, regex)) {
      const key = hunk.text.map((l) => l.replace(/^\d+([:-]) /, "$1").trim()).join("\n");
      const duplicate = seen.get(key);
      if (duplicate) {
        duplicate.alsoAt.push(`${rel}:${hunk.start}`);
      } else {
        seen.set(key, hunk);
        hunks.push(hunk);
      }
    }
  }

  const blocks: string[] = [];
  let used = 0;
  let omitted = 0;
  let previousFile: string | undefined;
  for (const hunk of hunks) {
    const block = renderHunk(hunk, previousFile);
    const cost = estimateTokens(block);
    if (blocks.length > 0 && used + cost > GREP_TOKEN_BUDGET) {
      omitted += hunk.matches * (1 + hunk.alsoAt.length);
      continue;
    }
    used += cost;
    blocks.push(block);
    previousFile = hunk.file;
  }

  const summary =
    totalMatches === 0
      ? `No matches for /${pattern}/.`
      : `${formatCount(totalMatches)} matching lines in ${formatCount(matchedFiles)} files; showing ${formatCount(shownMatches - omitted)}.`;
  const notes = [
    note,
    omitted ? `${omitted} matches dropped to stay within ${formatCount(GREP_TOKEN_BUDGET)} tokens; narrow the pattern.` : undefined,
    tooLarge ? `${tooLarge} files over 1 MB not searched.` : undefined,
    tree.truncated ? "File limit reached; not every file was searched." : undefined,
  ].filter(Boolean);
  const header = [summary, ...notes].join("\n");
  const body = blocks.length ? `${header}\n${blocks.join("\n")}` : header;

  onBaseline?.(tokensFromChars(matchedChars));
  return matchedFiles > 0
    ? withSavings(body, tokensFromChars(matchedChars), `to read the ${matchedFiles} matched files in full`)
    : body;
}
