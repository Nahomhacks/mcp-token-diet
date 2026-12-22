// Measures token reduction on a directory, using the built server.
// Usage: npm run build && npm run benchmark -- <directory> [grep pattern]
import { readFileSync } from "node:fs";
import path from "node:path";
import { contentSkipReason } from "../dist/filters.js";
import { smartGrep } from "../dist/grep.js";
import { extractSignatures, languageFor } from "../dist/signatures/index.js";
import { repoSkeleton } from "../dist/skeleton.js";
import { estimateTokens } from "../dist/tokens.js";
import { listFiles, walkTree } from "../dist/walk.js";

const dir = path.resolve(process.argv[2] ?? "examples/sample-repo");
const pattern = process.argv[3];
const percent = (before, after) => `${(((before - after) / before) * 100).toFixed(1)}%`;
const report = (label, before, after) =>
  console.log(`${label.padEnd(26)} ${String(before).padStart(9)} -> ${String(after).padStart(7)} tokens  (-${percent(before, after)})`);

const totals = {};
let files = 0;
const started = performance.now();
for (const file of listFiles((await walkTree(dir, dir)).node)) {
  const lang = languageFor(file.abs);
  if (!lang) continue;
  const source = readFileSync(file.abs, "utf8");
  if (contentSkipReason(source)) continue;
  const before = estimateTokens(source);
  const out = extractSignatures(source, lang);
  // Same rule as the server: never return more than the file, plus one header line.
  const after = Math.min(before, estimateTokens(out)) + estimateTokens(`== ${path.relative(dir, file.abs)} (000 -> 000 tok, -00%)\n`);
  (totals[lang] ??= { before: 0, after: 0 }).before += before;
  totals[lang].after += after;
  files++;
}
const all = Object.values(totals).reduce((a, t) => ({ before: a.before + t.before, after: a.after + t.after }), { before: 0, after: 0 });
console.log(`${files} source files, parsed in ${Math.round(performance.now() - started)} ms`);
for (const [lang, t] of Object.entries(totals)) report(`signatures (${lang})`, t.before, t.after);
report("signatures (all)", all.before, all.after);

const footer = (text) => text.split("\n").at(-1);
console.log(`skeleton: ${footer(await repoSkeleton(dir))}`);
if (pattern) console.log(`grep /${pattern}/: ${footer(await smartGrep(dir, pattern))}`);
