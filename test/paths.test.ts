import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resolveInside } from "../src/paths.js";

const touched = vi.hoisted((): string[] => []);
vi.mock("node:fs/promises", async (original) => {
  const fs = await original<typeof import("node:fs/promises")>();
  return {
    ...fs,
    realpath: (target: string) => {
      touched.push(String(target));
      return fs.realpath(target);
    },
  };
});

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "token-diet-paths-"));
});
afterAll(() => rm(root, { recursive: true, force: true }));

describe("paths outside the workspace are refused before the filesystem is touched", () => {
  const outside = [
    "\\\\127.0.0.1\\no_such_share\\a.ts",
    "//127.0.0.1/no_such_share/a.ts",
    "\\\\?\\UNC\\127.0.0.1\\no_such_share\\a.ts",
    "../no-such-sibling/a.ts",
    path.resolve(tmpdir(), "no-such-dir-token-diet", "a.ts"),
  ];

  it.each(outside)("%s", async (target) => {
    touched.length = 0;
    await expect(resolveInside(root, target)).rejects.toThrow("outside the workspace");
    expect(touched.filter((p) => p !== root && p !== path.resolve(root))).toEqual([]);
  });

  it("still resolves paths inside", async () => {
    await expect(resolveInside(root, ".")).resolves.toBeTruthy();
    await expect(resolveInside(root, root)).resolves.toBeTruthy();
    await expect(resolveInside(root, "missing.ts")).rejects.toThrow("Path not found");
  });
});
