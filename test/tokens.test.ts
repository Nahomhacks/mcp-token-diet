import { describe, expect, it } from "vitest";
import { estimateTokens, formatSavings, savings, tokensFromChars, withSavings } from "../src/tokens.js";

describe("token math", () => {
  it("estimates 4 characters per token, rounding up", () => {
    expect([0, 1, 4, 5].map(tokensFromChars)).toEqual([0, 1, 1, 2]);
    expect(estimateTokens("abcdefghi")).toBe(3);
  });

  it("computes saved tokens and percent", () => {
    expect(savings(1000, 250)).toEqual({ before: 1000, after: 250, saved: 750, percent: 75 });
    expect(savings(3, 2).percent).toBe(33.3);
    expect(savings(0, 10).percent).toBe(0);
  });

  it("never claims savings when output grew", () => {
    expect(formatSavings(savings(10, 30), "baseline")).toContain("20 more than the baseline");
  });

  it("counts the footer itself in the returned size", () => {
    const out = withSavings("x".repeat(400), 1000, "in the original files");
    const returned = Number(/-> ([\d,]+) returned/.exec(out)![1]);
    expect(returned).toBe(estimateTokens(out));
    expect(out).toContain(`saved ${1000 - returned} `);
  });
});
