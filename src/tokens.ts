/** Rough token estimate used everywhere: about 4 characters per token. */
export const CHARS_PER_TOKEN = 4;

export function tokensFromChars(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

export function estimateTokens(text: string): number {
  return tokensFromChars(text.length);
}

export interface Savings {
  before: number;
  after: number;
  saved: number;
  /** Share of `before` that was avoided, 0-100, one decimal. Negative if output grew. */
  percent: number;
}

export function savings(before: number, after: number): Savings {
  const saved = before - after;
  const percent = before > 0 ? Math.round((saved / before) * 1000) / 10 : 0;
  return { before, after, saved, percent };
}

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

export function formatSavings(s: Savings, baseline: string): string {
  const head = `Tokens (est. ${CHARS_PER_TOKEN} chars/token): ${formatCount(s.before)} ${baseline} -> ${formatCount(s.after)} returned`;
  return s.saved >= 0
    ? `${head}; saved ${formatCount(s.saved)} (${s.percent}%)`
    : `${head}; ${formatCount(-s.saved)} more than the baseline`;
}

/** Appends the savings footer. The footer's own size is counted in `after`. */
export function withSavings(body: string, beforeTokens: number, baseline: string): string {
  let footer = formatSavings(savings(beforeTokens, estimateTokens(body)), baseline);
  // Two passes are enough for the number of digits to settle.
  for (let i = 0; i < 2; i++) {
    const after = estimateTokens(`${body}\n\n${footer}`);
    footer = formatSavings(savings(beforeTokens, after), baseline);
  }
  return `${body}\n\n${footer}`;
}
