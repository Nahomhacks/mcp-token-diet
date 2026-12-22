import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "../src/server.js";
import { Telemetry } from "../src/telemetry.js";
import { TelemetryUi } from "../src/ui.js";

let root: string;
let client: Client;
let ui: TelemetryUi;

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "token-diet-mcp-"));
  await writeFile(path.join(root, "a.ts"), `export function add(a: number, b: number) {\n${"  a += b;\n".repeat(20)}  return a;\n}\n`);
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  ui = new TelemetryUi(root, new Telemetry());
  await createServer(root, ui).connect(serverSide);
  client = new Client({ name: "test", version: "1.0.0" });
  await client.connect(clientSide);
});

afterAll(async () => {
  await client.close();
  await ui.close();
  await rm(root, { recursive: true, force: true });
});

const call = async (name: string, args: Record<string, unknown>) => {
  const result = await client.callTool({ name, arguments: args });
  return { text: (result.content as { text: string }[])[0]!.text, isError: result.isError === true };
};

describe("MCP server", () => {
  it("lists the three core tools and the telemetry tool", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "extract_code_signatures",
      "get_repo_skeleton",
      "open_token_telemetry",
      "smart_grep_context",
    ]);
  });

  it("serves each tool with a savings report", async () => {
    expect((await call("get_repo_skeleton", {})).text).toContain("a.ts");
    const signatures = await call("extract_code_signatures", { file_paths: ["a.ts"] });
    expect(signatures.text).toContain("export function add(a: number, b: number)");
    expect(signatures.text).toMatch(/saved \d+ \(\d/);
    expect((await call("smart_grep_context", { pattern: "return" })).text).toContain("a.ts");
  });

  it("adds successful calls to the telemetry totals and reports the page URL", async () => {
    const before = ui.telemetry.snapshot().total;
    const { text } = await call("extract_code_signatures", { file_paths: ["a.ts"] });
    const after = ui.telemetry.snapshot().total;
    expect(after.calls).toBe(before.calls + 1);
    expect(after.after - before.after).toBe(Math.ceil(text.length / 4));
    expect(after.before).toBeGreaterThan(before.before);

    await call("get_repo_skeleton", { directory: "nope" });
    expect(ui.telemetry.snapshot().total.calls).toBe(after.calls);

    const opened = await call("open_token_telemetry", {});
    expect(opened.text).toMatch(/http:\/\/127\.0\.0\.1:\d+\/[\w-]{32}\//);
    expect((await call("open_token_telemetry", {})).text).toBe(opened.text);
  });

  it("returns tool errors instead of crashing", async () => {
    expect((await call("get_repo_skeleton", { directory: "nope" })).isError).toBe(true);
    expect((await call("extract_code_signatures", { file_paths: [] })).isError).toBe(true);
  });
});
