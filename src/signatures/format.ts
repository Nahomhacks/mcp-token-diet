/** The line format shared by the brace-language and TypeScript readers. */

export const MAX_VALUE_CHARS = 60;

export interface Outline {
  lines: string[];
  /** Why the outline may be missing declarations, when the reader cannot be sure. */
  problem?: string;
}

export const collapse = (text: string) =>
  text.replace(/\s+/g, " ").replace(/([([<]) /g, "$1").replace(/,? ([)\]>])(?!=)/g, "$1").replace(/, }/g, " }").trim();

export const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A value too long to show: keep the callee or constructor, as in `z.object(…)` or `new Map(…)`. */
export function elide(value: string): string {
  const call = /^(?:await\s+|new\s+|&)?[\w$.:!]*(?:<[^()=]{0,60}>)?\s*([([{])/.exec(value);
  if (!call) return "…";
  const closer = { "(": ")", "[": "]", "{": "}" }[call[1] as "(" | "[" | "{"];
  return `${call[0]}…${closer}`;
}

export function lineStartsOf(source: string): number[] {
  const starts = [0];
  for (let i = source.indexOf("\n"); i !== -1; i = source.indexOf("\n", i + 1)) starts.push(i + 1);
  return starts;
}

export function lineOf(lineStarts: number[], index: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo + 1;
}

export const numbered = (line: number, depth: number, text: string) => `${line}| ${"  ".repeat(depth)}${text}`;

/** A declaration kept whole: `text` starts at `column` of `line`; blank lines and that indent are dropped. */
export function verbatim(text: string, line: number, column: number, depth: number): string[] {
  const indent = new RegExp(`^[ \\t]{0,${column}}`);
  const [first, ...rest] = text
    .split("\n")
    .map((part, i) => (i === 0 ? part : part.replace(indent, "")).trimEnd())
    .filter((part) => part.trim() !== "");
  if (first === undefined) return [];
  const pad = "  ".repeat(depth);
  return [numbered(line, depth, first), ...rest.map((part) => `${pad}${part}`)];
}
