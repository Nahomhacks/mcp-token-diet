import { stat } from "node:fs/promises";
import path from "node:path";
import { resolveInside, toPosix } from "./paths.js";
import { estimateTokens, formatCount, tokensFromChars, withSavings } from "./tokens.js";
import { walkTree, type TreeNode } from "./walk.js";

/** Keeps the tree well under Claude Code's MCP output limit. */
export const SKELETON_TOKEN_BUDGET = 8_000;

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}K`;
  return `${(bytes / 1024 / 1024).toFixed(1)}M`;
}

function render(node: TreeNode, depth: number, maxDepth: number, lines: string[]): void {
  for (const child of node.children) {
    const indent = "  ".repeat(depth - 1);
    const tokens = `~${formatCount(tokensFromChars(child.size))} tok`;
    if (!child.isDir) {
      lines.push(`${indent}${child.name}  ${formatSize(child.size)} ${tokens}`);
    } else if (depth >= maxDepth) {
      lines.push(`${indent}${child.name}/  [${child.files} files, ${formatSize(child.size)} ${tokens}]`);
    } else {
      lines.push(`${indent}${child.name}/  ${tokens}`);
      render(child, depth + 1, maxDepth, lines);
    }
  }
}

export async function repoSkeleton(
  root: string,
  directory = ".",
  maxDepth = 4,
  onBaseline?: (rawTokens: number) => void,
): Promise<string> {
  const dir = await resolveInside(root, directory);
  if (!(await stat(dir)).isDirectory()) throw new Error(`Not a directory: ${directory}`);
  const { node, skipped, truncated } = await walkTree(root, dir);

  // Shallow the tree until it fits the budget.
  let depth = Math.max(1, Math.floor(maxDepth));
  let lines: string[] = [];
  for (;;) {
    lines = [];
    render(node, 1, depth, lines);
    if (depth === 1 || estimateTokens(lines.join("\n")) <= SKELETON_TOKEN_BUDGET) break;
    depth--;
  }

  const notes: string[] = [];
  if (depth < maxDepth) notes.push(`Depth reduced to ${depth} to fit the output budget.`);
  let shown = lines;
  if (estimateTokens(lines.join("\n")) > SKELETON_TOKEN_BUDGET) {
    let chars = 0;
    shown = lines.filter((line) => (chars += line.length + 1) <= SKELETON_TOKEN_BUDGET * 4);
    notes.push(`${lines.length - shown.length} more entries not shown; pass a subdirectory.`);
  }
  if (truncated) notes.push("File limit reached; totals are partial.");

  const label = toPosix(path.relative(await resolveInside(root, "."), dir)) || ".";
  const header =
    `${label}/  (${formatCount(node.files)} files, ${formatSize(node.size)}, ` +
    `~${formatCount(tokensFromChars(node.size))} tok; ${skipped} ignored entries skipped)`;
  const body = [header, ...shown, ...notes].join("\n");
  onBaseline?.(tokensFromChars(node.size));
  return withSavings(body, tokensFromChars(node.size), "to read every listed file");
}
