# mcp-token-diet

> **Early release.** Token counts are estimates (characters / 4), not a real tokenizer.

Keep Claude Code's context small. This MCP server lets Claude see the shape of a codebase (tree, signatures, targeted search) before it reads whole files, and reports how many tokens each call avoided.

No configuration, no API keys, nothing sent anywhere. It only reads files. The one thing that opens a port is the optional [telemetry page](#telemetry--debugging), on `127.0.0.1`.

## Install

Not on npm yet, so install from GitHub:

```bash
git clone https://github.com/Nahomhacks/mcp-token-diet.git
cd mcp-token-diet
npm install
npm run build
claude mcp add --scope user token-diet -- node "$PWD/dist/index.js"
```

These lines work in PowerShell, bash and zsh. Check it with `/mcp` inside Claude Code. For all four tools with a home page, see [claude-code-toolbox](https://github.com/Nahomhacks/claude-code-toolbox).

Requires Node.js 20 or newer.

## Try these prompts

- "Give me the repo skeleton, then tell me where authentication lives."
- "Extract signatures from everything in `src/services` and explain how the pieces fit. Don't read full files yet."
- "Search for `createUser` with token-diet and show me the callers."
- "Before editing `src/db.ts`, look at its signatures and read only the lines for `query`."

To make this a habit, add a line to your project's `CLAUDE.md`:

```markdown
Explore with the token-diet tools first; read whole files only when you need the implementation.
```

## Tools

| Tool | Inputs | Returns |
| --- | --- | --- |
| `get_repo_skeleton` | `directory` (default `.`), `max_depth` (default 4) | Directory tree with file sizes and token estimates |
| `extract_code_signatures` | `file_paths` | Imports, types, class headers and function signatures with original line numbers |
| `smart_grep_context` | `pattern`, `context_lines` (default 3), `max_results` (default 25) | Matches with context, overlapping windows merged and identical blocks listed once |
| `open_token_telemetry` | none | URL of the local [telemetry page](#telemetry--debugging) and the session totals |

`pattern` is a case-sensitive JavaScript regular expression. If it does not compile it is searched as plain text.

Each result ends with a line like this:

```text
Tokens (est. 4 chars/token): 2,358 in the original files -> 868 returned; saved 1,490 (63.2%)
```

### What signature extraction keeps

Before (`src/services/users.ts` in the sample repo, 579 estimated tokens):

```ts
export class UserService {
  private readonly cache = new Map<string, User>();

  constructor(private readonly db: Database) {}

  async create(input: NewUser): Promise<User> {
    const email = input.email.trim().toLowerCase();
    // ... 25 more lines
  }
  // ...
}
```

After (excerpt; the whole file comes to about 180 tokens):

```text
21| export class UserService {
22|   private readonly cache = new Map<string, User>()
24|   constructor(private readonly db: Database)
26|   async create(input: NewUser): Promise<User>
53|   async get(id: string): Promise<User>
63|   async disable(id: string): Promise<void>
70|   async search(term: string, limit = 20): Promise<User[]>
}
```

The line numbers let Claude read just the range it needs afterwards.

## Benchmarks

Measured with `npm run benchmark` on 2026-12-21. Tokens are estimates (characters / 4), not a real tokenizer count.

### Signature extraction

| Code | Files | Full source | Signatures | Reduction |
| --- | ---: | ---: | ---: | ---: |
| [`examples/sample-repo`](examples/sample-repo) (TS, JS, Python, Go, Rust) | 5 | 2,358 | 832 | 64.7% |
| zod 4.6.7 `src/` (TypeScript) | 332 | 755,037 | 112,169 | 85.1% |
| MCP TypeScript SDK 1.32.3 `dist/esm` (JS and `.d.ts`) | 176 | 379,536 | 65,197 | 82.8% |
| CPython 3.11.9 `asyncio` | 33 | 126,540 | 16,201 | 87.2% |
| CPython 3.11.9 `email` | 29 | 97,131 | 10,134 | 89.6% |
| CPython 3.11.9 `logging` | 3 | 46,107 | 4,189 | 90.9% |

The reduction depends on how much of a file is function bodies. Small files and files that are mostly type declarations save less (57% to 81% per language on the sample repo), and a file of pure types saves close to nothing, because types are kept whole. Go and Rust have only been measured on the small sample.

### Skeleton and search

These compare the output with reading every file involved in full. That is an upper bound: an agent would not always read all of them.

| Call | Baseline | Returned |
| --- | ---: | ---: |
| Skeleton, sample repo | 2,365 | 107 |
| Skeleton, zod `src/` | 771,938 | 2,945 |
| Search `UserNotFound\|GetUser`, sample repo (3 files) | 1,346 | 431 |
| Search `ZodError`, zod `src/` (136 files, first 25 matches) | 390,122 | 1,431 |
| Search `sendRequest`, SDK `dist/esm` (3 files) | 26,021 | 357 |

Run it on your own code:

```bash
npm run build
npm run benchmark -- path/to/code "optionalPattern"
```

### Parser accuracy

`scripts/check-recall.mjs` and `scripts/check-recall.py` compare the output with the TypeScript compiler and Python's `ast`. Every declaration they look for appeared in the output: 3,453 in zod, 2,289 in the SDK, 2,031 across the Python packages above plus `json`. They check top-level declarations and class members by name and line. They do not check that each signature is complete, or that every body was removed.

## Telemetry & Debugging

Ask Claude to "open token telemetry" and it returns a link to a page on `127.0.0.1` that updates live: raw versus returned tokens for this session, a breakdown by tool, and the 15 heaviest files in the workspace next to what their signatures would cost.

To start the page together with the server, add the `--ui` flag:

```bash
claude mcp add --scope user token-diet -- node "$PWD/dist/index.js" --ui
```

The URL is printed to stderr (stdout carries only MCP messages), which Claude Code does not show in the chat, so asking for it is the easiest way to get it. Running `node dist/index.js --ui` by hand in a terminal shows the workspace files, but no session totals: each server process counts only its own calls.

- Totals live in memory and reset when the server stops. Nothing is written to disk.
- "Raw" means reading the files involved in full, so savings are an upper bound. A skeleton call counts every listed file, and repeated calls count again.
- The server binds to `127.0.0.1` on a random free port. Requests need a random token that is part of the URL and a loopback `Host` header, which blocks DNS rebinding. Do not share the link: it shows file names from your project.

## What is skipped

- Directories: `node_modules`, `.git`, `dist`, `build`, `out`, `coverage`, `target`, `vendor`, `.next`, `__pycache__`, `.venv` and similar caches. A negation such as `!build/` in `.gitignore` brings one back.
- Everything matched by `.gitignore` (nested files included) and `.git/info/exclude`. Your global git ignore file is not read.
- Lockfiles, minified files, source maps, images, archives and other binaries.
- Files that look like secrets (`.env*`, private keys, `.npmrc`, `credentials.json`, Terraform state). This is a file-name check, not a secret scanner.
- Symlinks in the tree walk.
- Search and signatures skip files over 1 MB.

The server only reads inside the workspace: `TOKEN_DIET_ROOT` if set, otherwise `CLAUDE_PROJECT_DIR`, otherwise the directory it was started in.

Output is capped so one call cannot flood the context: about 8,000 tokens for a skeleton, 6,000 for search, 20,000 for signatures. The result says what was left out.

## Limitations

- The parsers are lightweight scanners, not compilers. Unusual syntax can produce a missing or oversized signature; read the file when something looks off.
- Code wrapped entirely in a call or IIFE (`define([...], function () {...})`) yields little, because declarations inside function bodies are not listed.
- Comments and docstrings are removed.
- Supported languages for signatures: TypeScript, JavaScript (including JSX/TSX), Python, Go, Rust. The tree and search work on any text file.

## Run a local build

```bash
npm install
npm run build
claude mcp add token-diet -- node /absolute/path/to/mcp-token-diet/dist/index.js
```

## Development

```bash
npm run typecheck
npm test
npm run build
```

## License

MIT
