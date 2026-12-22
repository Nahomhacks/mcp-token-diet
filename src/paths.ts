import { realpath } from "node:fs/promises";
import path from "node:path";

/** The only directory tree the server reads from. */
export function workspaceRoot(env: NodeJS.ProcessEnv = process.env): string {
  return path.resolve(env.TOKEN_DIET_ROOT || env.CLAUDE_PROJECT_DIR || process.cwd());
}

export function isInside(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

/** Resolves a user-supplied path, following symlinks, and rejects anything outside the root. */
export async function resolveInside(root: string, target: string): Promise<string> {
  const realRoot = await realpath(root);
  const outside = () =>
    new Error(`Path is outside the workspace (${realRoot}): ${target}. Set TOKEN_DIET_ROOT to widen it.`);
  // Checked on the text first: merely looking up a UNC path contacts the host it names.
  const wanted = path.resolve(realRoot, target);
  if (!isInside(realRoot, wanted) && !isInside(path.resolve(root), wanted)) throw outside();
  let real: string;
  try {
    real = await realpath(wanted);
  } catch {
    throw new Error(`Path not found: ${target}`);
  }
  if (!isInside(realRoot, real)) throw outside();
  return real;
}

export function toPosix(p: string): string {
  return path.sep === "\\" ? p.replaceAll("\\", "/") : p;
}
