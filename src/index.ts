#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createServer, VERSION } from "./server.js";
import { workspaceRoot } from "./paths.js";
import { Telemetry } from "./telemetry.js";
import { TelemetryUi } from "./ui.js";

const args = process.argv.slice(2);
if (args.includes("--version") || args.includes("-v")) {
  console.log(VERSION);
} else if (args.includes("--help") || args.includes("-h")) {
  console.log(
    "mcp-token-diet: MCP server (stdio) that keeps coding context small.\n\n" +
      "Add it to Claude Code:\n  claude mcp add token-diet -- node /path/to/mcp-token-diet/dist/index.js\n\n" +
      "Options:\n  --ui  also serve the telemetry page on 127.0.0.1 (URL is printed to stderr)\n\n" +
      "Reads files under TOKEN_DIET_ROOT, else CLAUDE_PROJECT_DIR, else the current directory.",
  );
} else {
  // stdout carries the protocol, so diagnostics go to stderr.
  const root = workspaceRoot();
  const ui = new TelemetryUi(root, new Telemetry());
  await createServer(root, ui).connect(new StdioServerTransport());
  // The client closing stdin ends the session, so the page goes with it.
  process.stdin.once("end", () => void ui.close());
  console.error(`mcp-token-diet ${VERSION} ready (root: ${root})`);
  if (args.includes("--ui")) {
    try {
      console.error(`Telemetry page: ${await ui.start()}`);
    } catch (error) {
      console.error(`Telemetry page could not start: ${(error as Error).message}`);
    }
  }
}
