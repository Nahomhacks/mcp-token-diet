import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { skipReason } from "../src/filters.js";
import { smartGrep } from "../src/grep.js";
import { extractCodeSignatures, extractSignatures } from "../src/signatures/index.js";
import { repoSkeleton } from "../src/skeleton.js";

const after = "\nexport function after() {\n  return 1;\n}\n";

describe("TypeScript and JavaScript outlines do not silently drop code", () => {
  const cases: [string, string, string][] = [
    ["a glob in JSX text", "a.tsx", "export const Y = () => <p>files in src/* here</p>;"],
    ["a backtick in JSX text", "a.tsx", "export const Z = () => <p>a ` tick</p>;"],
    ["quotes in a regex inside ${}", "a.js", "export const q = (s) => `\"${s.replace(/[\"]/g, '')}\"`;"],
    ["a division after a non-null assertion", "a.ts", 'export const q = x! / 2, z = "/{";'],
    ["a division after a property named return", "a.ts", 'let v = obj.return / 2; let s = "a/{";'],
  ];

  it.each(cases)("survives %s", (_name, file, line) => {
    const out = extractSignatures(line + after, file.endsWith(".js") ? "js" : "ts", file);
    expect(out).toContain("export function after()");
    expect(out).not.toContain("return 1");
    expect(out).not.toContain("warning");
  });

  it("keeps every parameter list of a curried arrow with a block body", () => {
    const out = extractSignatures("export const wrap = (a: A) => (next: N) => {\n  run();\n};\n", "ts", "a.ts");
    expect(out).toBe("1| export const wrap = (a: A) => (next: N) =>");
  });

  it("keeps the whole of a conditional type and a generic default", () => {
    const out = extractSignatures(
      "type A<T> = T extends { a: 1 } ? {}\n  : T;\nclass C {\n  m<T = unknown>(x: T): void {}\n}\n",
      "ts",
      "a.ts",
    );
    expect(out).toContain(": T");
    expect(out).toContain("m<T = unknown>(x: T): void");
  });

  it("says so when the file has syntax errors", () => {
    const out = extractSignatures("export function ok() {}\nexport const = ;\n}}}\n", "ts", "a.ts");
    expect(out).toContain("export function ok()");
    expect(out).toMatch(/^\(warning: .*syntax error.*read the file/m);
  });
});

describe("other readers", () => {
  it("handles nested Rust block comments", () => {
    const out = extractSignatures('/* a /* b */ " */\npub fn one() {\n  1;\n}\npub struct S;\n', "rust");
    expect(out).toContain("pub fn one()");
    expect(out).toContain("pub struct S");
    expect(out).not.toContain("warning");
  });

  it("handles an escaped quote char and C strings in Rust", () => {
    const out = extractSignatures(
      "fn a() { let q = ('\\'', '{'); }\nfn b() { let s = cr#\"a\"{\"#; }\npub fn c() {}\n",
      "rust",
    );
    expect(out).toContain("pub fn c()");
    expect(out).not.toContain("warning");
  });

  it.each([
    ["an unterminated Rust comment", "rust", "pub fn a() {}\n/* /* */\npub fn b() {}\n"],
    ["an unterminated Go raw string", "go", "package p\nvar x = `abc\nfunc B() {}\n"],
    ["unbalanced Go braces", "go", "package p\nfunc A() {\nfunc B() {}\n"],
    ["an unterminated Python docstring", "python", 'def a():\n    pass\n"""\ndef b():\n    pass\n'],
    ["an unclosed Python bracket", "python", "x = (\ndef b():\n    pass\n"],
    ["declarations inside a Rust macro", "rust", "cfg_if::cfg_if! {\n  if #[cfg(unix)] { pub fn platform() {} }\n}\n"],
  ] as const)("warns about %s", (_name, lang, source) => {
    expect(extractSignatures(source, lang)).toMatch(/^\(warning: /m);
  });
});

describe("batches", () => {
  let root: string;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "token-diet-batch-"));
    await writeFile(path.join(root, "good.ts"), `export function good() {\n${"  work();\n".repeat(20)}}\n`);
    await writeFile(path.join(root, "deep.rs"), "mod a{\n".repeat(20_000));
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  it("keeps the other files when one cannot be parsed", async () => {
    const out = await extractCodeSignatures(root, ["deep.rs", "good.ts"]);
    expect(out).toContain("deep.rs: skipped (could not be processed");
    expect(out).toContain("export function good()");
  });
});

describe("secret files by name", () => {
  it.each([
    ".envrc", ".env.bak", ".aws/credentials", ".aws/config", "service-account.json", "my-serviceAccountKey.json",
    "client_secret_123.json", "terraform.tfstate.backup", "prod.tfvars.json", "AuthKey_AB12.p8", "key.ppk",
    "kubeconfig", "admin.kubeconfig", ".kube/config", ".htpasswd", ".pgpass", ".docker/config.json", "id_rsa.bak",
    "id_ed25519.old", "server.key.orig", "wp-config.php", "wp-config.php.bak", "appsettings.json",
    "appsettings.Production.json", "local.settings.json", "credentials",
  ])("skips %s", (name) => {
    expect(skipReason(name)).toBe("secret");
  });

  it.each([
    "id_rsa.pub", "src/config.ts", "src/credentials.ts", "serviceAccount.ts", "appsettings.example.json",
    "wp-config-sample.php", ".env.example", "package.json", "docs/aws.md", "config",
  ])("reads %s", (name) => {
    expect(skipReason(name)).not.toBe("secret");
  });
});

// Assembled at run time so this file does not itself trip secret scanners.
const fake = {
  aws: "AKIA" + "IOSFODNN7EXAMPLQ",
  github: "ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8",
  openai: "sk-" + "proj-a1B2c3D4e5F6g7H8i9J0k1L2m3N4",
  jwt: ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N"].join("."),
  pem: ["-----BEGIN " + "PRIVATE KEY-----", "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQ", "-----END " + "PRIVATE KEY-----"],
  password: "hunter2" + "!x",
};
const values = [fake.aws, fake.github, fake.openai, fake.jwt, fake.pem[1]!, fake.password, "s3cr3tDbPass", "Zx9kQ2mN7vB4"];

describe("secret values are redacted by content", () => {
  let root: string;
  const code = [
    `export const AWS = "${fake.aws}";`,
    `export const gh = '${fake.github}';`,
    `const client = connect({ apiKey: "${fake.openai}" });`,
    `const jwt = "${fake.jwt}";`,
    `export const config = { password: "${fake.password}" };`,
    "export const url = 'postgres://admin:s3cr3tDbPass@db.internal:5432/app';",
    `export const secretKey = process.env.SECRET_KEY || "Zx9kQ2mN7vB4";`,
    "export const key = `",
    ...fake.pem,
    "`;",
    "export function marker() {",
    "  return 1;",
    "}",
  ].join("\n");

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), "token-diet-redact-"));
    await mkdir(path.join(root, ".aws"));
    await writeFile(path.join(root, "app.ts"), code);
    await writeFile(path.join(root, "compose.yml"), `services:\n  db:\n    POSTGRES_PASSWORD: ${fake.password}\n`);
    await writeFile(path.join(root, ".aws", "credentials"), `aws_access_key_id = ${fake.aws}\n`);
    await writeFile(path.join(root, ".envrc"), `export TOKEN=${fake.password}\n`);
  });
  afterAll(() => rm(root, { recursive: true, force: true }));

  const clean = (out: string) => values.forEach((value) => expect(out).not.toContain(value));

  it("in search results, keeping line numbers", async () => {
    const out = await smartGrep(root, ".", 0, 200);
    clean(out);
    expect(out).toContain("[redacted]");
    expect(out).toContain("13: export function marker() {");
    expect(out).not.toContain(".envrc");
    expect(out).not.toContain(".aws");
    expect(await repoSkeleton(root)).not.toContain(".envrc");
  });

  it("so that a search cannot be used to guess a secret", async () => {
    expect(await smartGrep(root, "hunter2")).toContain("No matches");
    expect(await smartGrep(root, "s3cr3t")).toContain("No matches");
  });

  it("in outlines", async () => {
    const out = await extractCodeSignatures(root, ["app.ts"]);
    clean(out);
    expect(out).toContain("[redacted]");
  });

  it("in a file returned whole because it is small", async () => {
    await writeFile(path.join(root, "small.ts"), `export const password = "${fake.password}";\n`);
    const out = await extractCodeSignatures(root, ["small.ts"]);
    clean(out);
    expect(out).toContain('password = "[redacted]"');
  });

  it("hides secret defaults and unquoted config values, but not lists of words", async () => {
    await writeFile(path.join(root, "defaults.py"), `KEY = os.getenv("API_KEY", "${fake.password}")\n`);
    await writeFile(path.join(root, "settings.ini"), `[db]\npassword=${fake.password}\n`);
    await writeFile(path.join(root, "names.py"), `MOVED = ("HTTPPasswordMgr", "urllib2")\nX = ("tokens", "symbol2label")\n`);
    const out = await smartGrep(root, "getenv|^password|MOVED|^X ", 0, 200);
    clean(out);
    expect(out).toContain('os.getenv("API_KEY", "[redacted]")');
    expect(out).toContain("password=[redacted]");
    expect(out).toContain('("HTTPPasswordMgr", "urllib2")');
    expect(out).toContain('("tokens", "symbol2label")');
  });

  it("leaves ordinary code alone", async () => {
    const ordinary = [
      'const password = req.body.password;',
      'const token = await getToken("user-session");',
      'const passwordField = "password";',
      'export const TOKEN_HEADER = "X-Auth-Token";',
      'const apiKeyEnv = "OPENAI_API_KEY";',
      'const tokenUrl = "https://example.com/oauth2/token";',
      'const resetPasswordPath = "/account/reset-password";',
      'const passwordPattern = "^(?=.*\\\\d).{8,}$";',
      'if (input.type === "password") hide(input);',
      'const t = { token: "keyword", secret: "Enter your secret here" };',
      'const header = `Bearer ${token}`;',
      'const dsn = "postgres://user:${DB_PASSWORD}@localhost/app";',
      'const example = "mysql://user:<password>@host/db";',
      'const cls = "sk-circle-fade-dot-animation-wrapper";',
      "const max_tokens = 4096; const tokenType: TokenType = TokenType.Identifier;",
      'const begin = "-----BEGIN PRIVATE KEY-----";',
      'lastSignificantToken = "?NoLineTerminatorHere";',
      '"Unexpected_token_1012": "予期しないトークンです。",',
      '"@esfx/canceltoken": "^1.0.0",',
      'const TOKEN_STRINGS = "[A-Za-z0-9._~+/-]+=*";',
      'this.currentToken.data = "[CDATA[";',
      'const pair = ["ws://example.com/?token=SECRET", "ws://example.com/?token=secret"];',
      'const doc = new URL("https://abc:xyz123@example.com");',
      "// - `url-token`: `url('./icon.png')`",
    ];
    await writeFile(path.join(root, "ordinary.ts"), ordinary.join("\n"));
    const out = await smartGrep(root, ".", 0, 200);
    for (const line of ordinary) expect(out).toContain(line);
  });
});
