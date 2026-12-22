import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import ignoreFactory, { type Ignore } from "ignore";
import { NOISY_DIRS, skipReason } from "./filters.js";
import { isInside, toPosix } from "./paths.js";

// `ignore` is CommonJS; this keeps both the types and the runtime happy under NodeNext.
const createIgnore = ignoreFactory as unknown as () => Ignore;

interface Layer {
  base: string;
  rules: Ignore;
}

async function loadLayer(base: string, file: string): Promise<Layer | undefined> {
  try {
    const text = await readFile(file, "utf8");
    return { base, rules: createIgnore().add(text) };
  } catch {
    return undefined;
  }
}

/** Git precedence: the last (deepest) rule that says anything wins. */
function verdict(layers: Layer[], abs: string, isDir: boolean): "ignored" | "unignored" | undefined {
  let result: "ignored" | "unignored" | undefined;
  for (const { base, rules } of layers) {
    const rel = toPosix(path.relative(base, abs));
    if (!rel || rel.startsWith("../")) continue;
    const test = rules.test(isDir ? `${rel}/` : rel);
    if (test.ignored) result = "ignored";
    else if (test.unignored) result = "unignored";
  }
  return result;
}

function isExcluded(layers: Layer[], abs: string, name: string, isDir: boolean): boolean {
  const git = verdict(layers, abs, isDir);
  if (git === "ignored") return true;
  // A `!build/` style rule in .gitignore overrides the built-in noisy directory list.
  return isDir && NOISY_DIRS.has(name) && (name === ".git" || git !== "unignored");
}

/** Rules that apply to `dir` from its ancestors, up to the workspace root. */
async function ancestorLayers(root: string, dir: string): Promise<Layer[]> {
  const chain: string[] = [];
  for (let current = dir; current !== root && isInside(root, current); ) {
    current = path.dirname(current);
    chain.unshift(current);
  }
  const layers: (Layer | undefined)[] = [await loadLayer(root, path.join(root, ".git", "info", "exclude"))];
  for (const ancestor of chain) layers.push(await loadLayer(ancestor, path.join(ancestor, ".gitignore")));
  return layers.filter((l): l is Layer => l !== undefined);
}

/** True when a single file, named explicitly, is covered by .gitignore or a noisy directory. */
export async function isIgnoredPath(root: string, file: string): Promise<boolean> {
  const layers = await ancestorLayers(root, file);
  const parts = path.relative(root, file).split(path.sep);
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    const name = parts[i]!;
    current = path.join(current, name);
    if (isExcluded(layers, current, name, i < parts.length - 1)) return true;
  }
  return false;
}

export interface TreeNode {
  name: string;
  abs: string;
  isDir: boolean;
  /** Bytes; for directories the sum of all listed descendants. */
  size: number;
  /** Number of files at or below this node. */
  files: number;
  children: TreeNode[];
}

export interface Tree {
  node: TreeNode;
  /** Entries left out because of ignore rules or file type. */
  skipped: number;
  /** True when the file limit stopped the walk early. */
  truncated: boolean;
}

export const MAX_FILES = 20_000;

/** Reads the tree under `dir`, honoring ignore rules. Symlinks are never followed. */
export async function walkTree(root: string, dir: string, maxFiles = MAX_FILES): Promise<Tree> {
  let skipped = 0;
  let count = 0;
  let truncated = false;

  async function visit(abs: string, name: string, inherited: Layer[]): Promise<TreeNode> {
    const node: TreeNode = { name, abs, isDir: true, size: 0, files: 0, children: [] };
    const own = await loadLayer(abs, path.join(abs, ".gitignore"));
    const layers = own ? [...inherited, own] : inherited;
    let entries;
    try {
      entries = await readdir(abs, { withFileTypes: true });
    } catch {
      return node;
    }
    entries.sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || (a.name < b.name ? -1 : 1));

    for (const entry of entries) {
      if (count >= maxFiles) {
        truncated = true;
        break;
      }
      const childAbs = path.join(abs, entry.name);
      const isDir = entry.isDirectory();
      if ((!isDir && !entry.isFile()) || isExcluded(layers, childAbs, entry.name, isDir) || (!isDir && skipReason(entry.name))) {
        skipped++;
        continue;
      }
      let child: TreeNode;
      if (isDir) {
        child = await visit(childAbs, entry.name, layers);
        // A directory with nothing worth reading is only noise in the tree.
        if (child.files === 0) continue;
      } else {
        const info = await stat(childAbs).catch(() => undefined);
        if (!info) continue;
        count++;
        child = { name: entry.name, abs: childAbs, isDir: false, size: info.size, files: 1, children: [] };
      }
      node.children.push(child);
      node.size += child.size;
      node.files += child.files;
    }
    return node;
  }

  const node = await visit(dir, path.basename(dir), await ancestorLayers(root, dir));
  return { node, skipped, truncated };
}

export function listFiles(node: TreeNode, into: TreeNode[] = []): TreeNode[] {
  for (const child of node.children) {
    if (child.isDir) listFiles(child, into);
    else into.push(child);
  }
  return into;
}
