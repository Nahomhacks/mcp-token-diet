import { maskSource, type Language } from "./mask.js";

/** TypeScript, JavaScript, Go and Rust share this brace-based declaration walker. */

const MAX_VALUE_CHARS = 60;

type Scope = "top" | "class";

interface Source {
  lang: Language;
  code: string;
  mask: string;
  /** For each opening bracket, the index of its partner (or the end of file). */
  pair: Map<number, number>;
  lineStarts: number[];
  out: string[];
}

function pairBrackets(mask: string): Map<number, number> {
  const pair = new Map<number, number>();
  const stack: number[] = [];
  const closers: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (let i = 0; i < mask.length; i++) {
    const c = mask[i]!;
    if (c === "(" || c === "[" || c === "{") stack.push(i);
    else if (closers[c]) {
      // Drop unmatched inner openers so one typo does not derail the whole file.
      const at = stack.findLastIndex((open) => mask[open] === closers[c]);
      if (at === -1) continue;
      pair.set(stack[at]!, i);
      stack.length = at;
    }
  }
  for (const open of stack) pair.set(open, mask.length);
  return pair;
}

function lineOf(src: Source, index: number): number {
  let lo = 0;
  let hi = src.lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (src.lineStarts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

const collapse = (text: string) =>
  text.replace(/\s+/g, " ").replace(/([([<]) /g, "$1").replace(/,? ([)\]>])(?!=)/g, "$1").replace(/, }/g, " }").trim();

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A `{` after one of these opens a type or value, not the declaration's body. */
const INLINE_BRACE = /(?:[:|&<,=(]|\b(?:extends|is|keyof|struct|interface))$/;
/** Rust has no inline object types, and a trailing comma there ends a `where` clause. */
const RUST_INLINE_BRACE = /(?:::|[=(&|])$/;
/** `import {`, `export type {` and destructuring such as `const {`. */
const MODULE_BRACE = /^(?:import|export)(?:\s+type)?$|^(?:export\s+)?(?:declare\s+)?(?:const|let|var)$/;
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
      const head = lastSignificant - start < 24 ? before.trim() : "";
      const opensInline =
        src.lang === "rust" && !/^(?:pub(?:\([^)]*\))? )?use\b/.test(mask.slice(start, start + 24))
          ? RUST_INLINE_BRACE.test(before)
          : INLINE_BRACE.test(before) || MODULE_BRACE.test(head);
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
  src.out.push(`${lineOf(src, at)}| ${"  ".repeat(depth)}${text}`);
}

/** Type declarations are the architecture, so they are kept whole (without comments). */
function emitVerbatim(src: Source, from: number, to: number, depth: number): void {
  const column = from - src.lineStarts[lineOf(src, from) - 1]!;
  const indent = new RegExp(`^[ \\t]{0,${column}}`);
  const lines = src.code
    .slice(from, to)
    .split("\n")
    .map((line, i) => (i === 0 ? line : line.replace(indent, "")).trimEnd())
    .filter((line) => line.trim() !== "");
  if (lines.length === 0) return;
  emit(src, from, depth, lines[0]!);
  const pad = "  ".repeat(depth);
  for (const line of lines.slice(1)) src.out.push(`${pad}${line}`);
}

/** `{ a, b(x), c }` for object literals, so exported API objects stay visible. */
function objectKeys(src: Source, open: number): string {
  const close = Math.min(src.pair.get(open)!, src.mask.length);
  const keys: string[] = [];
  let from = open + 1;
  while (from < close && keys.length < 30) {
    let comma = findTopLevel(src, from, close, (i) => src.mask[i] === ",");
    if (comma === -1) comma = close;
    const segment = collapse(src.code.slice(from, comma));
    const method = /^(?:async\s+|get\s+|set\s+|\*\s*)*[\w$]+\s*(?:<[^>]*>)?\([^)]*\)/.exec(segment);
    const key = method?.[0] ?? /^(?:\.\.\.[\w$.]+|[\w$]+|"[^"]*"|'[^']*'|\[[^\]]*\])/.exec(segment)?.[0];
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
  if (/^(?:async\s+)?function\b/.test(full)) {
    const open = findTopLevel(src, from, to, (i) => src.mask[i] === "{");
    return collapse(src.code.slice(from, open === -1 ? to : open));
  }
  if (full.length <= MAX_VALUE_CHARS) return full;
  if (src.mask[from] === "{") return objectKeys(src, from);
  // Keep the callee or constructor: `z.object(…)`, `new Map(…)`, `[…]`.
  const call = /^(?:await\s+|new\s+|&)?[\w$.:!]*(?:<[^()=]{0,60}>)?\s*([([{])/.exec(full);
  if (call) {
    const closer = { "(": ")", "[": "]", "{": "}" }[call[1] as "(" | "[" | "{"];
    return `${call[0]}…${closer}`;
  }
  return "…";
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

const MODIFIERS = /^(?:(?:export|default|declare|abstract|async|unsafe|pub(?:\s*\([^)]*\))?|extern(?:\s*"x*")?)(?![\w$])\s*)*/;

/** Emits `header {`, the members of the block, then `}`. */
function emitContainer(src: Source, start: number, body: number, depth: number, scope: Scope): void {
  emit(src, start, depth, `${collapse(src.code.slice(start, body))} {`);
  walk(src, body + 1, Math.min(src.pair.get(body)!, src.mask.length), depth + 1, scope);
  src.out.push(`${"  ".repeat(depth)}}`);
}

function declaration(src: Source, start: number, st: Statement, depth: number, scope: Scope): void {
  const { code, mask, lang } = src;
  const { end, body } = st;
  const headEnd = body ?? end;
  const head = mask.slice(start, headEnd).replace(/\s+/g, " ").trim();
  const rest = head.replace(MODIFIERS, "");
  const signature = () => emit(src, start, depth, collapse(code.slice(start, headEnd)));

  if (/^(?:import|use|package)\b/.test(rest) || /^export (?:type )?[{*=]/.test(head) || /^extern crate\b/.test(head)) {
    const text = collapse(code.slice(start, end));
    if (lang === "go" && text.startsWith("import (")) return emitVerbatim(src, start, end, depth);
    return emit(src, start, depth, text);
  }
  if ((lang === "ts" && /^(?:interface|type|enum|const enum)\b/.test(rest)) ||
      (lang === "rust" && /^(?:struct|enum|union|type)\b/.test(rest)) ||
      (lang === "go" && /^type\b/.test(rest))) {
    return emitVerbatim(src, start, end, depth);
  }
  if (/^(?:function\b|fn\b|func\b|const fn\b)/.test(rest)) return signature();
  if (/^macro_rules!/.test(rest)) return signature();

  if (body !== undefined) {
    if (/^class\b/.test(rest) || /(?:=|\bdefault) ?class\b/.test(head)) return emitContainer(src, start, body, depth, "class");
    if ((lang === "rust" && (/^(?:impl|trait|mod)\b/.test(rest) || /^extern\b/.test(head))) ||
        (lang === "ts" && /^(?:namespace|module|global)\b/.test(rest))) {
      return emitContainer(src, start, body, depth, "top");
    }
  } else if (lang === "rust" && /^mod\b/.test(rest)) {
    return signature();
  }

  if (lang === "go" && /^(?:const|var) ?\(/.test(rest)) return emitGrouped(src, start, end, depth);

  if (scope === "class") {
    if (/^static$/.test(head)) return;
    const assign = findTopLevel(src, start, headEnd, isAssign(mask));
    if (assign !== -1) return emitBinding(src, start, end, depth);
    return signature();
  }

  const binding = /^(?:const|let|var|static)\b/.test(rest);
  const commonJs = (lang === "js" || lang === "ts") && /^(?:module\.exports|exports\.[\w$]+|[\w$]+\.prototype\.[\w$]+) ?=/.test(head);
  if (binding || commonJs) {
    // An arrow with a block body stops at `{`; everything before it is the signature.
    if (body !== undefined && /(?:=>|\bfunction\b[^=]*\))$/.test(head)) return signature();
    return emitBinding(src, start, end, depth);
  }
  if (/^export default\b/.test(head)) {
    if (body !== undefined) return signature();
    const value = start + mask.slice(start, end).indexOf("default") + "default".length;
    emit(src, start, depth, `export default ${summarizeValue(src, value, end)}`);
  }
  // Anything else is executable code, which signatures leave out.
}

function walk(src: Source, from: number, to: number, depth: number, scope: Scope): void {
  const { mask, pair, code } = src;
  let i = from;
  while (i < to) {
    const c = mask[i]!;
    if (/[\s;,]/.test(c)) {
      i++;
      continue;
    }
    // Decorators and Rust attributes are kept, then the declaration they apply to follows.
    const annotation =
      (src.lang === "ts" || src.lang === "js") && c === "@"
        ? /^@[\w$.]+/.exec(mask.slice(i, i + 200))
        : src.lang === "rust" && c === "#"
          ? /^#!?(?=\[)/.exec(mask.slice(i, i + 3))
          : null;
    if (annotation) {
      let end = i + annotation[0].length;
      if (mask[end] === "(" || mask[end] === "[") end = pair.get(end)! + 1;
      emit(src, i, depth, clip(collapse(code.slice(i, end)), 100));
      i = end;
      continue;
    }
    const st = scanStatement(src, i, to);
    declaration(src, i, st, depth, scope);
    i = Math.max(st.end, i + 1);
  }
}

export function braceSignatures(source: string, lang: Language): string[] {
  const { code, mask } = maskSource(source, lang);
  const lineStarts = [0];
  for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) lineStarts.push(i + 1);
  const src: Source = { lang, code, mask, pair: pairBrackets(mask), lineStarts, out: [] };
  walk(src, 0, mask.length, 0, "top");
  return src.out;
}
