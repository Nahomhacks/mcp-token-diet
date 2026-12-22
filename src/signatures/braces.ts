import { clip, collapse, elide, lineOf, lineStartsOf, MAX_VALUE_CHARS, numbered, verbatim, type Outline } from "./format.js";
import { maskSource } from "./mask.js";

/** Go and Rust share this brace-based declaration walker. */

interface Source {
  lang: "go" | "rust";
  code: string;
  mask: string;
  /** For each opening bracket, the index of its partner (or the end of file). */
  pair: Map<number, number>;
  lineStarts: number[];
  out: string[];
  /** Set when a macro invocation may hold declarations that are not listed. */
  macro?: string;
}

function pairBrackets(mask: string): { pair: Map<number, number>; balanced: boolean } {
  const pair = new Map<number, number>();
  const stack: number[] = [];
  const closers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  let balanced = true;
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i]!;
    if (c === "(" || c === "[" || c === "{") stack.push(i);
    else if (closers[c]) {
      // Drop unmatched inner openers so one typo does not derail the whole file.
      const at = stack.findLastIndex((open) => mask[open] === closers[c]);
      if (at === -1 || at !== stack.length - 1) balanced = false;
      if (at === -1) continue;
      pair.set(stack[at]!, i);
      stack.length = at;
    }
  }
  for (const open of stack) pair.set(open, mask.length);
  return { pair, balanced: balanced && stack.length === 0 };
}

/** A `{` after one of these opens a type or value, not the declaration's body. */
const INLINE_BRACE = /(?:[:|&<,=(]|\b(?:extends|is|keyof|struct|interface))$/;
/** Rust has no inline object types, and a trailing comma there ends a `where` clause. */
const RUST_INLINE_BRACE = /(?:::|[=(&|])$/;
const LINE_CONTINUES = /(?:[=+\-*/%&|^!~?:,.<([{]|=>|\b(?:extends|implements|where|new|typeof))$/;
const NEXT_CONTINUES = /^(?:[.{|&?:=+\-*/%<>^,)\]]|(?:extends|implements|where)\b)/;

interface Statement {
  end: number;
  /** Index of the body's `{`, when the statement has one. */
  body?: number;
}

function scanStatement(src: Source, start: number, limit: number): Statement {
  const { mask, pair } = src;
  let lastSignificant = start;
  for (let i = start; i < limit; i++) {
    const c = mask[i]!;
    if (c === "(" || c === "[") {
      i = pair.get(i)!;
      lastSignificant = i;
    } else if (c === "{") {
      const before = mask.slice(Math.max(start, lastSignificant - 24), lastSignificant + 1);
      const opensInline =
        src.lang === "rust" && !/^(?:pub(?:\([^)]*\))? )?use\b/.test(mask.slice(start, start + 24))
          ? RUST_INLINE_BRACE.test(before)
          : INLINE_BRACE.test(before);
      const inline = i > start && !before.endsWith("=>") && opensInline;
      if (!inline) return { end: pair.get(i)! + 1, body: i };
      i = pair.get(i)!;
      lastSignificant = i;
    } else if (c === ";") {
      return { end: i };
    } else if (c === "}" || c === ")" || c === "]") {
      return { end: i === start ? i + 1 : i };
    } else if (c === "\n") {
      const tail = mask.slice(Math.max(start, lastSignificant - 12), lastSignificant + 1);
      if (LINE_CONTINUES.test(tail)) continue;
      let next = i + 1;
      while (next < limit && /\s/.test(mask[next]!)) next++;
      if (next < limit && NEXT_CONTINUES.test(mask.slice(next, next + 12))) continue;
      return { end: i };
    } else if (c !== " " && c !== "\t" && c !== "\r") {
      lastSignificant = i;
    }
  }
  return { end: limit };
}

/** First index in [from, to) outside any brackets where `test` holds. */
function findTopLevel(src: Source, from: number, to: number, test: (i: number) => boolean): number {
  for (let i = from; i < to; i++) {
    const c = src.mask[i]!;
    if (test(i)) return i;
    if (c === "(" || c === "[" || c === "{") i = src.pair.get(i)!;
  }
  return -1;
}

const isAssign = (mask: string) => (i: number) =>
  mask[i] === "=" && mask[i + 1] !== "=" && mask[i + 1] !== ">" && !/[=!<>+\-*/%&|^?]/.test(mask[i - 1] ?? "");
const isArrow = (mask: string) => (i: number) => mask[i] === "=" && mask[i + 1] === ">";

function emit(src: Source, at: number, depth: number, text: string): void {
  src.out.push(numbered(lineOf(src.lineStarts, at), depth, text));
}

/** Type declarations are the architecture, so they are kept whole (without comments). */
function emitVerbatim(src: Source, from: number, to: number, depth: number): void {
  const line = lineOf(src.lineStarts, from);
  src.out.push(...verbatim(src.code.slice(from, to), line, from - src.lineStarts[line - 1]!, depth));
}

/** `{ a, b }` for a long braced value. */
function objectKeys(src: Source, open: number): string {
  const close = Math.min(src.pair.get(open)!, src.mask.length);
  const keys: string[] = [];
  let from = open + 1;
  while (from < close && keys.length < 30) {
    let comma = findTopLevel(src, from, close, (i) => src.mask[i] === ",");
    if (comma === -1) comma = close;
    const key = /^(?:\.\.[\w$.]+|[\w$]+|"[^"]*"|'[^']*'|\[[^\]]*\])/.exec(collapse(src.code.slice(from, comma)))?.[0];
    if (key) keys.push(key);
    from = comma + 1;
  }
  return keys.length ? clip(`{ ${keys.join(", ")} }`, 300) : "{}";
}

/** Shortens the right-hand side of a declaration. */
function summarizeValue(src: Source, from: number, to: number): string {
  while (from < to && /\s/.test(src.mask[from]!)) from++;
  const full = collapse(src.code.slice(from, to));
  const arrow = findTopLevel(src, from, to, isArrow(src.mask));
  if (arrow !== -1) return clip(collapse(src.code.slice(from, arrow + 2)), 300);
  if (full.length <= MAX_VALUE_CHARS) return full;
  if (src.mask[from] === "{") return objectKeys(src, from);
  return elide(full);
}

/** `const x: T = <summary>`, or the whole statement when there is no value. */
function emitBinding(src: Source, from: number, to: number, depth: number): void {
  const assign = findTopLevel(src, from, to, isAssign(src.mask));
  if (assign === -1) {
    emit(src, from, depth, clip(collapse(src.code.slice(from, to)), 300));
    return;
  }
  const left = collapse(src.code.slice(from, assign));
  emit(src, from, depth, `${left} = ${summarizeValue(src, assign + 1, to)}`);
}

function emitGrouped(src: Source, start: number, end: number, depth: number): void {
  const text = src.code.slice(start, end);
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (text.length <= 400) return emitVerbatim(src, start, end, depth);
  emit(src, start, depth, lines[0]!);
  for (const line of lines.slice(1, -1)) src.out.push(`${"  ".repeat(depth + 1)}${line.replace(/\s*=.*$/, "")}`);
  src.out.push(`${"  ".repeat(depth)})`);
}

const MODIFIERS = /^(?:(?:export|unsafe|async|pub(?:\s*\([^)]*\))?|extern(?:\s*"x*")?)(?![\w$])\s*)*/;

/** Emits `header {`, the members of the block, then `}`. */
function emitContainer(src: Source, start: number, body: number, depth: number): void {
  emit(src, start, depth, `${collapse(src.code.slice(start, body))} {`);
  walk(src, body + 1, Math.min(src.pair.get(body)!, src.mask.length), depth + 1);
  src.out.push(`${"  ".repeat(depth)}}`);
}

function declaration(src: Source, start: number, st: Statement, depth: number): void {
  const { code, mask, lang } = src;
  const { end, body } = st;
  const headEnd = body ?? end;
  const head = mask.slice(start, headEnd).replace(/\s+/g, " ").trim();
  const rest = head.replace(MODIFIERS, "");
  const signature = () => emit(src, start, depth, collapse(code.slice(start, headEnd)));

  if (/^(?:use|package|import)\b/.test(rest) || /^extern crate\b/.test(head)) {
    const text = collapse(code.slice(start, end));
    if (lang === "go" && text.startsWith("import (")) return emitVerbatim(src, start, end, depth);
    return emit(src, start, depth, text);
  }
  if ((lang === "rust" && /^(?:struct|enum|union|type)\b/.test(rest)) || (lang === "go" && /^type\b/.test(rest))) {
    return emitVerbatim(src, start, end, depth);
  }
  if (/^(?:fn\b|func\b|const fn\b)/.test(rest)) return signature();
  if (/^macro_rules!/.test(rest)) return signature();

  if (lang === "rust") {
    if (body !== undefined && (/^(?:impl|trait|mod)\b/.test(rest) || /^extern\b/.test(head))) {
      return emitContainer(src, start, body, depth);
    }
    if (body === undefined && /^mod\b/.test(rest)) return signature();
    if (body !== undefined && /^(?:[\w]+::)*\w+!/.test(rest) && !src.macro &&
        /\b(?:fn|struct|enum|trait|impl|mod|static|const)\b/.test(mask.slice(body, end))) {
      src.macro = `declarations inside the macro at line ${lineOf(src.lineStarts, start)} are not listed`;
    }
  }

  if (lang === "go" && /^(?:const|var) ?\(/.test(rest)) return emitGrouped(src, start, end, depth);

  if (/^(?:const|let|var|static)\b/.test(rest)) return emitBinding(src, start, end, depth);
  // Anything else is executable code, which signatures leave out.
}

function walk(src: Source, from: number, to: number, depth: number): void {
  const { mask, pair, code } = src;
  let i = from;
  while (i < to) {
    const c = mask[i]!;
    if (/[\s;,]/.test(c)) {
      i++;
      continue;
    }
    // Rust attributes are kept, then the declaration they apply to follows.
    const annotation = src.lang === "rust" && c === "#" ? /^#!?(?=\[)/.exec(mask.slice(i, i + 3)) : null;
    if (annotation) {
      let end = i + annotation[0].length;
      if (mask[end] === "[") end = pair.get(end)! + 1;
      emit(src, i, depth, clip(collapse(code.slice(i, end)), 100));
      i = end;
      continue;
    }
    const st = scanStatement(src, i, to);
    declaration(src, i, st, depth);
    i = Math.max(st.end, i + 1);
  }
}

export function braceSignatures(source: string, lang: "go" | "rust"): Outline {
  const { code, mask, problem } = maskSource(source, lang);
  const { pair, balanced } = pairBrackets(mask);
  const src: Source = { lang, code, mask, pair, lineStarts: lineStartsOf(source), out: [] };
  walk(src, 0, mask.length, 0);
  return { lines: src.out, problem: problem ?? (balanced ? src.macro : "brackets do not balance") };
}
