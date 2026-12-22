import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { contentSkipReason, skipReason } from "../filters.js";
import { resolveInside, toPosix } from "../paths.js";
import { redactSecrets } from "../redact.js";
import { estimateTokens, formatCount, savings, withSavings } from "../tokens.js";
import { isIgnoredPath } from "../walk.js";
import { braceSignatures } from "./braces.js";
import type { Language } from "./mask.js";
import { pythonSignatures } from "./python.js";
import { typescriptSignatures } from "./typescript.js";

export type { Language };

export const SIGNATURES_TOKEN_BUDGET = 20_000;
export const MAX_SIGNATURE_FILES = 100;
const MAX_FILE_BYTES = 1_000_000;

const EXTENSIONS: Record<string, Language> = {
  ".ts": "ts", ".tsx": "ts", ".mts": "ts", ".cts": "ts",
  ".js": "js", ".jsx": "js", ".mjs": "js", ".cjs": "js",
  ".py": "python", ".pyi": "python",
  ".go": "go",
  ".rs": "rust",
};

export function languageFor(file: string): Language | undefined {
  return EXTENSIONS[path.extname(file).toLowerCase()];
}

/** The outline of `source`. The file name, when known, tells TSX from TypeScript. */
export function extractSignatures(source: string, lang: Language, fileName?: string): string {
  const normalized = source.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  const { lines, problem } =
    lang === "python" ? pythonSignatures(normalized)
    : lang === "go" || lang === "rust" ? braceSignatures(normalized, lang)
    : typescriptSignatures(normalized, lang, fileName);
  const warning = problem ? [`(warning: ${problem}; this outline may be incomplete, so read the file)`] : [];
  return [...warning, ...lines].join("\n");
}

interface FileResult {
  block: string;
  /** Tokens of the original file; 0 when the file was skipped. */
  original: number;
}

async function processFile(root: string, requested: string): Promise<FileResult> {
  const skip = (why: string): FileResult => ({ block: `== ${requested}: skipped (${why})`, original: 0 });
  let file: string;
  try {
    file = await resolveInside(root, requested);
  } catch (error) {
    return skip((error as Error).message);
  }
  const info = await stat(file);
  if (!info.isFile()) return skip("not a file");

  const rel = toPosix(path.relative(await resolveInside(root, "."), file));
  const byName = skipReason(file);
  if (byName) return skip(`${byName} file`);
  if (await isIgnoredPath(await resolveInside(root, "."), file)) return skip("ignored by .gitignore or built-in rules");
  const lang = languageFor(file);
  if (!lang) return skip("unsupported language; supported: TypeScript, JavaScript, Python, Go, Rust");
  if (info.size > MAX_FILE_BYTES) return skip("larger than 1 MB");

  const source = await readFile(file, "utf8");
  const byContent = contentSkipReason(source);
  if (byContent) return skip(`${byContent} file`);

  const original = estimateTokens(source);
  const safe = redactSecrets(source, file);
  let signatures = extractSignatures(safe, lang, file);
  // Never return more than the file itself (tiny or declaration-only files).
  if (estimateTokens(signatures) >= original) signatures = safe.trimEnd();
  else if (!signatures) signatures = "(no declarations found)";
  const { percent } = savings(original, estimateTokens(signatures));
  return {
    block: `== ${rel} (${formatCount(original)} -> ${formatCount(estimateTokens(signatures))} tok, -${Math.max(0, percent)}%)\n${signatures}`,
    original,
  };
}

export async function extractCodeSignatures(
  root: string,
  filePaths: string[],
  onBaseline?: (rawTokens: number) => void,
): Promise<string> {
  const unique = [...new Set(filePaths)];
  const blocks: string[] = [];
  const omitted: string[] = [];
  let before = 0;
  let used = 0;

  for (const [index, requested] of unique.entries()) {
    if (index >= MAX_SIGNATURE_FILES) {
      omitted.push(requested);
      continue;
    }
    // One file that cannot be read or parsed must not lose the rest of the batch.
    const result = await processFile(root, requested).catch((error: Error): FileResult => ({
      block: `== ${requested}: skipped (could not be processed: ${error.message}; read the file)`,
      original: 0,
    }));
    const cost = estimateTokens(result.block);
    if (used + cost > SIGNATURES_TOKEN_BUDGET) {
      if (blocks.length > 0) {
        omitted.push(requested);
        continue;
      }
      // A single oversized file is cut rather than dropped.
      result.block = `${result.block.slice(0, SIGNATURES_TOKEN_BUDGET * 4)}\n… (truncated to fit the output budget)`;
    }
    used += estimateTokens(result.block);
    before += result.original;
    blocks.push(result.block);
  }

  if (omitted.length) {
    blocks.push(`Not processed (output budget), request these separately: ${omitted.join(", ")}`);
  }
  const body = ["Line numbers refer to the original files; function bodies are omitted.", ...blocks].join("\n\n");
  onBaseline?.(before);
  return before > 0 ? withSavings(body, before, "in the original files") : body;
}
