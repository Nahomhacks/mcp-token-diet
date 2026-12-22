import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { smartGrep } from "./grep.js";
import { workspaceRoot } from "./paths.js";
import { extractCodeSignatures } from "./signatures/index.js";
import { repoSkeleton } from "./skeleton.js";
import { Telemetry } from "./telemetry.js";
import { estimateTokens, formatCount } from "./tokens.js";
import { TelemetryUi } from "./ui.js";

export const VERSION = "0.2.0";

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };

async function respond(run: () => Promise<string>): Promise<ToolResult> {
  try {
    return { content: [{ type: "text", text: await run() }] };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { content: [{ type: "text", text: message }], isError: true };
  }
}

const readOnly = { readOnlyHint: true, openWorldHint: false };

export function createServer(
  root: string = workspaceRoot(),
  ui: TelemetryUi = new TelemetryUi(root, new Telemetry()),
): McpServer {
  const { telemetry } = ui;
  /** Runs a tool and adds its raw and returned tokens to the session totals. */
  const measured = (tool: string, run: (onBaseline: (raw: number) => void) => Promise<string>) =>
    respond(async () => {
      let raw = 0;
      const text = await run((tokens) => (raw = tokens));
      telemetry.record(tool, raw, estimateTokens(text));
      return text;
    });

  const server = new McpServer(
    { name: "mcp-token-diet", version: VERSION },
    {
      instructions:
        "Use these tools to save context while exploring code: get_repo_skeleton before listing or reading files, " +
        "extract_code_signatures to understand files without reading them whole, smart_grep_context to find code. " +
        "Read a full file only when you need the implementation.",
    },
  );

  server.registerTool(
    "get_repo_skeleton",
    {
      title: "Repository skeleton",
      description:
        "Directory tree with file sizes and estimated token counts, without dependencies, build output, lockfiles, " +
        "binaries or .gitignore'd files. Use it first to orient yourself in a codebase.",
      inputSchema: {
        directory: z.string().optional().describe("Directory to list, relative to the project root. Default: ."),
        max_depth: z.number().int().min(1).max(20).optional().describe("Levels to expand. Default: 4"),
      },
      annotations: readOnly,
    },
    ({ directory, max_depth }) =>
      measured("get_repo_skeleton", (baseline) => repoSkeleton(root, directory, max_depth, baseline)),
  );

  server.registerTool(
    "extract_code_signatures",
    {
      title: "Code signatures",
      description:
        "Imports, types, class headers and function signatures (no bodies) for TypeScript, JavaScript, Python, Go " +
        "and Rust files, with line numbers. Much cheaper than reading the files when you only need their shape.",
      inputSchema: {
        file_paths: z.array(z.string()).min(1).describe("Files to summarize, relative to the project root"),
      },
      annotations: readOnly,
    },
    ({ file_paths }) =>
      measured("extract_code_signatures", (baseline) => extractCodeSignatures(root, file_paths, baseline)),
  );

  server.registerTool(
    "smart_grep_context",
    {
      title: "Smart search",
      description:
        "Regex search of the project that skips dependencies, build output, lockfiles and ignored files. Returns " +
        "merged, deduplicated matches with context, capped to a token budget.",
      inputSchema: {
        pattern: z.string().min(1).describe("Regular expression (JavaScript syntax), case-sensitive"),
        context_lines: z.number().int().min(0).max(20).optional().describe("Lines around each match. Default: 3"),
        max_results: z.number().int().min(1).max(200).optional().describe("Maximum matching lines. Default: 25"),
      },
      annotations: readOnly,
    },
    ({ pattern, context_lines, max_results }) =>
      measured("smart_grep_context", (baseline) => smartGrep(root, pattern, context_lines, max_results, baseline)),
  );

  server.registerTool(
    "open_token_telemetry",
    {
      title: "Token telemetry",
      description:
        "Starts a local web page (127.0.0.1 only) showing tokens saved in this session and the heaviest files, " +
        "and returns its URL. Use it only when the user asks to see token usage or telemetry.",
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    () =>
      respond(async () => {
        const url = await ui.start();
        const { total } = telemetry.snapshot();
        return (
          `Telemetry page: ${url}\n` +
          `This session: ${total.calls} tool calls, ${formatCount(total.before)} raw -> ${formatCount(total.after)} returned, ` +
          `${formatCount(total.saved)} saved (${total.percent}%), estimated.`
        );
      }),
  );

  return server;
}
