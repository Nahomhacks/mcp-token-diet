import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildMatcher, matchingLines, smartGrep } from "../src/grep.js";
import { extractCodeSignatures } from "../src/signatures/index.js";
import { repoSkeleton } from "../src/skeleton.js";
import { listFiles, walkTree } from "../src/walk.js";
import { toPosix } from "../src/paths.js";

let root: string;
let outside: string;

async function put(file: string, content: string, base = root) {
  const full = path.join(base, file);
  await mkdir(path.dirname(full), { recursive: true });
  await writeFile(full, content);
}

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "token-diet-"));
  outside = await mkdtemp(path.join(tmpdir(), "token-diet-out-"));
  await put(".gitignore", "*.log\n/secret-dir/\ngenerated/\n!keep.log\n");
  await put("pkg/.gitignore", "local.ts\n!important.log\n");
  await put("src/app.ts", "export function needle() {\n  return 1;\n}\n");
  await put("src/copy-a.ts", "// header\nexport const NEEDLE_COPY = 1;\n");
  await put("src/copy-b.ts", "// header\nexport const NEEDLE_COPY = 1;\n");
  await put("pkg/local.ts", "needle");
  await put("pkg/important.log", "needle");
  await put("keep.log", "needle");
  await put("debug.log", "needle");
  await put("secret-dir/a.ts", "needle");
  await put("pkg/secret-dir/b.ts", "const needle = 'nested, not anchored';");
  await put("pkg/generated/c.ts", "needle");
  await put("node_modules/x/index.js", "needle");
  await put("dist/app.js", "needle");
  await put("package-lock.json", "needle");
  await put("app.min.js", "needle");
  await put("logo.png", "needle");
  await put("blob.dat2", "needle\0\0");
  await put(".env", "needle=hunter2");
  await put("outside.ts", "export const needle = 'outside';", outside);
});

afterAll(async () => {
  await rm(root, { recursive: true, force: true });
  await rm(outside, { recursive: true, force: true });
});

const relativeFiles = async () =>
  listFiles((await walkTree(root, root)).node)
    .map((f) => toPosix(path.relative(root, f.abs)))
    .sort();

describe(".gitignore and built-in filtering", () => {
  it("applies root and nested rules, negations and noisy defaults", async () => {
    expect(await relativeFiles()).toEqual(
      [
        ".gitignore",
        "blob.dat2",
        "keep.log",
        "pkg/.gitignore",
        "pkg/important.log",
        "pkg/secret-dir/b.ts",
        "src/app.ts",
        "src/copy-a.ts",
        "src/copy-b.ts",
      ].sort(),
    );
  });

  it("applies parent rules when listing a subdirectory", async () => {
    const out = await repoSkeleton(root, "pkg");
    expect(out).toContain("important.log");
    expect(out).not.toContain("local.ts");
    expect(out).not.toContain("generated");
  });

  it("refuses ignored and secret files named explicitly", async () => {
    const out = await extractCodeSignatures(root, ["pkg/local.ts", "node_modules/x/index.js", ".env", "package-lock.json"]);
    expect(out).toContain("pkg/local.ts: skipped (ignored");
    expect(out).toContain("node_modules/x/index.js: skipped (ignored");
    expect(out).toContain(".env: skipped (secret file)");
    expect(out).toContain("package-lock.json: skipped (lockfile file)");
    expect(out).not.toContain("hunter2");
  });
});

describe("workspace boundary", () => {
  it("rejects paths outside the root", async () => {
    const escape = path.join(outside, "outside.ts");
    expect(await extractCodeSignatures(root, [escape])).toContain("outside the workspace");
    await expect(repoSkeleton(root, "..")).rejects.toThrow("outside the workspace");
  });

  it("does not follow links out of the root", async () => {
    // A junction needs no privileges on Windows; other systems ignore the type argument.
    await symlink(outside, path.join(root, "link"), "junction");
    expect(await smartGrep(root, "outside")).not.toContain("link/outside.ts");
    expect(await extractCodeSignatures(root, ["link/outside.ts"])).toContain("outside the workspace");
    await rm(path.join(root, "link"), { recursive: true, force: true });
  });
});

describe("smart_grep_context", () => {
  it("skips noise and merges identical blocks", async () => {
    const out = await smartGrep(root, "NEEDLE_COPY", 1);
    expect(out).toContain("2 matching lines in 2 files");
    expect(out).toContain("== src/copy-a.ts");
    expect(out).toContain("identical block also at src/copy-b.ts:1");
    expect(out).toContain("2: export const NEEDLE_COPY = 1;");
  });

  it("never returns ignored, secret, binary or lock content", async () => {
    const out = await smartGrep(root, "needle", 0, 100);
    for (const name of ["node_modules", "dist/", "package-lock", "app.min.js", "logo.png", ".env", "debug.log", "blob.dat2", "hunter2"]) {
      expect(out).not.toContain(name);
    }
  });

  it("names a file once for several separate matches", async () => {
    await put("src/twice.ts", `const twice = 1;\n${"\n".repeat(9)}const twiceAgain = 2;\n`);
    const out = await smartGrep(root, "twice", 0);
    expect(out.match(/== src\/twice\.ts/g)).toHaveLength(1);
    expect(out).toContain("11: const twiceAgain = 2;");
    await rm(path.join(root, "src/twice.ts"));
  });

  it("respects max_results", async () => {
    const out = await smartGrep(root, "needle", 0, 2);
    expect(out).toContain("showing 2.");
  });

  it("falls back to plain text for an invalid regex", () => {
    const { regex, note } = buildMatcher("foo(");
    expect(regex.test("x foo( y")).toBe(true);
    expect(note).toContain("plain text");
  });

  it("interrupts catastrophic backtracking", () => {
    expect(() => matchingLines(/^(a+)+$/, [`${"a".repeat(40)}!`])).toThrow("too slow");
  }, 20_000);
});
