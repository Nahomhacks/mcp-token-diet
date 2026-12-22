import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Opt-in: when MCP_TOOLBOX_DIR is set, leave the page address there so a local home page
 * can link to it. The address holds the page's secret token. Returns a function that
 * takes it back.
 */
export function announce(url: string, root: string, dir = process.env.MCP_TOOLBOX_DIR): () => void {
  if (!dir) return () => {};
  const file = path.join(dir, "live", `token-diet-${process.pid}.json`);
  const remove = (): void => {
    try {
      rmSync(file, { force: true });
    } catch {
      // A stale entry is harmless; the home page drops entries whose process is gone.
    }
  };
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const cwd = root;
    writeFileSync(file, JSON.stringify({ url, cwd, pid: process.pid }), { mode: 0o600 });
  } catch {
    return () => {};
  }
  process.once("exit", remove);
  return () => {
    process.off("exit", remove);
    remove();
  };
}
