import { MAX_VALUE_CHARS, type Outline } from "./format.js";
import { maskSource } from "./mask.js";

interface LogicalLine {
  line: number;
  indent: number;
  code: string;
  mask: string;
}

/** Joins lines continued by open brackets, backslashes or multi-line strings. */
function logicalLines(source: string): { lines: LogicalLine[]; problem?: string } {
  const { code, mask, problem } = maskSource(source, "python");
  let balanced = true;
  const lines: LogicalLine[] = [];
  let start = 0;
  let startLine = 1;
  let line = 1;
  let depth = 0;
  for (let i = 0; i <= mask.length; i++) {
    const c = mask[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") {
      if (depth === 0) balanced = false;
      else depth--;
    }
    // Newlines inside strings are masked as "x", so count them from the source.
    const newline = source[i] === "\n";
    if (i === mask.length || (c === "\n" && depth === 0 && !/\\\r?$/.test(mask.slice(start, i)))) {
      const text = code.slice(start, i);
      if (text.trim()) {
        lines.push({
          line: startLine,
          indent: /^[ \t]*/.exec(text)![0].replaceAll("\t", "        ").length,
          code: text,
          mask: mask.slice(start, i),
        });
      }
      start = i + 1;
      startLine = line + 1;
    }
    if (newline) line++;
  }
  return { lines, problem: problem ?? (balanced && depth === 0 ? undefined : "brackets do not balance") };
}

const collapse = (text: string) =>
  text.replace(/\\\r?\n/g, " ").replace(/\s+/g, " ").replace(/([([{]) /g, "$1").replace(/,? ([)\]}])/g, "$1").trim();

/** Index of the first `:` or `=` outside brackets, or -1. */
function topLevel(mask: string, wanted: ":" | "="): number {
  let depth = 0;
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i]!;
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && c === wanted) {
      if (wanted === ":") return i;
      if (mask[i + 1] !== "=" && !/[=!<>+\-*/%&|^:@]/.test(mask[i - 1] ?? "")) return i;
    }
  }
  return -1;
}

export function pythonSignatures(source: string): Outline {
  const { lines, problem } = logicalLines(source);
  const out: string[] = [];
  /** Enclosing classes, outermost first, with the indent of their direct members. */
  const classes: { indent: number; member?: number }[] = [];
  let skipDeeperThan: number | undefined;

  for (const { line, indent, code, mask } of lines) {
    if (skipDeeperThan !== undefined) {
      if (indent > skipDeeperThan) continue;
      skipDeeperThan = undefined;
    }
    while (classes.length && indent <= classes.at(-1)!.indent) classes.pop();
    const current = classes.at(-1);
    if (current) current.member ??= indent;

    const text = collapse(code);
    const emit = (value: string) => out.push(`${line}| ${"    ".repeat(classes.length)}${value}`);
    const header = () => {
      const colon = topLevel(mask.trimStart(), ":");
      return collapse(colon === -1 ? code : code.trimStart().slice(0, colon));
    };

    if (/^(?:import|from)\s/.test(text)) emit(text);
    else if (text.startsWith("@")) emit(text.length > 100 ? `${text.slice(0, 100)}…` : text);
    else if (/^(?:async\s+)?def\s/.test(text)) {
      emit(header());
      skipDeeperThan = indent;
    } else if (/^class\s/.test(text)) {
      emit(`${header()}:`);
      classes.push({ indent });
    } else if (indent === (current ? current.member : 0) && /^[A-Za-z_]\w*\s*[:=]/.test(text)) {
      if (/^(?:else|try|finally|except)\s*:/.test(text)) continue;
      const eq = topLevel(mask.trimStart(), "=");
      if (eq === -1) emit(text);
      else {
        const left = collapse(code.trimStart().slice(0, eq));
        const value = collapse(code.trimStart().slice(eq + 1));
        const callee = /^[\w.]*[([{]/.exec(value)?.[0];
        const closer = callee ? { "(": ")", "[": "]", "{": "}" }[callee.at(-1) as "(" | "[" | "{"] : "";
        emit(`${left} = ${value.length <= MAX_VALUE_CHARS ? value : callee ? `${callee}…${closer}` : "…"}`);
      }
    }
  }
  return { lines: out, problem };
}
