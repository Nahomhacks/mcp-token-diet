import { describe, expect, it } from "vitest";
import { extractSignatures } from "../src/signatures/index.js";

const has = (out: string, ...parts: string[]) => parts.forEach((p) => expect(out).toContain(p));
const hasNot = (out: string, ...parts: string[]) => parts.forEach((p) => expect(out).not.toContain(p));

describe("TypeScript", () => {
  const source = `
import { readFile } from "node:fs/promises";
import type {
  Config,
} from "./config.js";
export * from "./other.js";

/** docs */
export interface User {
  id: string; // trailing
  name?: string;
}

export type Result<T> = { ok: true; value: T } | { ok: false };

export enum Color { Red, Green }

export async function load<T extends { id: string }>(
  path: string,
  options: { retries?: number } = {},
): Promise<{ data: T }> {
  const secretBody = await readFile(path);
  if (secretBody) { return JSON.parse(\`\${secretBody} }{\`); }
  throw new Error("} unbalanced {");
}

@Injectable()
export class Service extends Base<Config> implements Runner {
  private cache = new Map<string, User>();
  static readonly limit: number = 5;

  constructor(private readonly config: Config) {
    super();
    this.hiddenWork();
  }

  async run(id: string): Promise<void> {
    const re = /\\}+\\{/g;
    hiddenWork(re);
  }

  get size(): number { return this.cache.size; }

  handle = async (event: Event): Promise<void> => {
    hiddenWork(event);
  };
}

export const double = (n: number) => n * 2 + 1000000 - 1000000 + 0 * 12345678901234567890;
export const UserSchema = z.object({
  id: z.string(),
  hiddenField: z.number(),
  anotherFieldToMakeThisLong: z.boolean(),
});
export const api = {
  get(id: string) { return hiddenWork(id); },
  remove: hiddenRemove,
};
export default function main(): void { hiddenWork(); }
registerSideEffect(() => { hiddenWork(); });
`;
  const out = extractSignatures(source, "ts");

  it("keeps imports, types and signatures", () => {
    has(
      out,
      'import { readFile } from "node:fs/promises"',
      'import type { Config } from "./config.js"',
      'export * from "./other.js"',
      "export interface User {",
      "name?: string;",
      "export type Result<T> =",
      "export enum Color",
      "export async function load<T extends { id: string }>(path: string, options: { retries?: number } = {}): Promise<{ data: T }>",
      "@Injectable()",
      "export class Service extends Base<Config> implements Runner {",
      "private cache = new Map<string, User>()",
      "static readonly limit: number = 5",
      "constructor(private readonly config: Config)",
      "async run(id: string): Promise<void>",
      "get size(): number",
      "handle = async (event: Event): Promise<void> =>",
      "export const double = (n: number) =>",
      "export const UserSchema = z.object(…)",
      "export const api = { get(id: string), remove }",
      "export default function main(): void",
    );
  });

  it("drops bodies, comments and executable statements", () => {
    hasNot(out, "secretBody", "hiddenWork", "hiddenRemove", "hiddenField", "docs", "trailing", "unbalanced", "registerSideEffect");
  });

  it("reports original line numbers", () => {
    expect(out).toMatch(/^2\| import \{ readFile \}/m);
    expect(out).toMatch(/^9\| export interface User/m);
  });

  it("handles code without semicolons", () => {
    const result = extractSignatures(
      "import a from 'a'\nconst x = 1\nfunction f() {\n  return x\n}\nconst y =\n  2\nexport class C {\n  n = 1\n  m() {}\n}\n",
      "ts",
    );
    expect(result.split("\n").map((l) => l.replace(/^\d+\| /, ""))).toEqual([
      "import a from 'a'",
      "const x = 1",
      "function f()",
      "const y = 2",
      "export class C {",
      "  n = 1",
      "  m()",
      "}",
    ]);
  });

  it("survives JSX with apostrophes and self-closing tags", () => {
    const result = extractSignatures(
      "export function A() {\n  return <div a={b} />;\n}\nexport function B() {\n  return <p>Don't stop</p>;\n}\nexport function C() {}\n",
      "ts",
    );
    has(result, "function A()", "function B()", "function C()");
    hasNot(result, "return");
  });
});

describe("JavaScript", () => {
  it("keeps the source of destructured bindings", () => {
    const out = extractSignatures("const { join } = require('path');\nexport const { a, b } = thing;\n", "js");
    has(out, "const { join } = require('path')", "export const { a, b } = thing");
  });

  it("handles CommonJS exports and prototype methods", () => {
    const out = extractSignatures(
      "const fs = require('fs');\nmodule.exports = { a, b };\nexports.run = function (x) {\n  hidden(x);\n};\nFoo.prototype.go = async (y) => {\n  hidden(y);\n};\n",
      "js",
    );
    has(out, "require('fs')", "module.exports = { a, b }", "exports.run = function (x)", "Foo.prototype.go = async (y) =>");
    hasNot(out, "hidden");
  });
});

describe("Python", () => {
  const out = extractSignatures(
    `"""Module docstring with def fake(): inside."""
import os
from typing import (
    Any,
    List,
)

LIMIT: int = 10
TABLE = {
    "a": "x" * 100, "b": "y" * 100, "c": "zzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzzz",
}

@dataclass(frozen=True)
class Repo(Base):
    """Docs."""
    name: str
    size: int = 0

    def add(self, item: Any, tags: dict = {"k": 1}) -> None:
        hidden = os.getcwd()
        def inner():
            return hidden

    @property
    async def total(self) -> int:  # comment: here
        return 1

def helper(a,
           b=":"):
    return a

if __name__ == "__main__":
    import sys
    main()
`,
    "python",
  );

  it("keeps imports, class headers, fields and signatures", () => {
    has(
      out,
      "import os",
      "from typing import (Any, List)",
      "LIMIT: int = 10",
      "TABLE = {…}",
      "@dataclass(frozen=True)",
      "class Repo(Base):",
      "    name: str",
      "    size: int = 0",
      '    def add(self, item: Any, tags: dict = {"k": 1}) -> None',
      "    @property",
      "    async def total(self) -> int",
      'def helper(a, b=":")',
      "import sys",
    );
  });

  it("drops bodies, nested functions and docstrings", () => {
    hasNot(out, "hidden", "inner", "fake", "Docs", "return", "main()");
  });
});

describe("Go", () => {
  const out = extractSignatures(
    `package store

import (
\t"context"
\t"errors"
)

var ErrMissing = errors.New("missing")

type Store struct {
\titems map[string]int
}

type Reader interface {
\tRead(ctx context.Context) ([]byte, error)
}

// Get returns a value.
func (s *Store) Get(ctx context.Context, key string) (int, error) {
\thidden := s.items[key]
\treturn hidden, nil
}

func New() interface{} { return &Store{} }
`,
    "go",
  );

  it("keeps package, imports, types and funcs without bodies", () => {
    has(
      out,
      "package store",
      '"context"',
      'var ErrMissing = errors.New("missing")',
      "type Store struct {",
      "items map[string]int",
      "Read(ctx context.Context) ([]byte, error)",
      "func (s *Store) Get(ctx context.Context, key string) (int, error)",
      "func New() interface{}",
    );
    hasNot(out, "hidden", "return", "returns a value", "&Store");
  });
});

describe("Rust", () => {
  const out = extractSignatures(
    `use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone)]
pub struct Cache<'a> {
    name: &'a str,
}

pub trait Store {
    fn get(&self, key: &str) -> Option<u32>;
}

impl<'a> Store for Cache<'a> {
    fn get(&self, key: &str) -> Option<u32> {
        let hidden = r#"} { "#;
        let c = '}';
        None
    }
}

pub(crate) async fn run<T>(value: T) -> Result<(), Error>
where
    T: Send,
{
    hidden(value)
}
`,
    "rust",
  );

  it("keeps uses, types, impl headers and fn signatures", () => {
    has(
      out,
      "use std::collections::{HashMap, HashSet}",
      "#[derive(Debug, Clone)]",
      "pub struct Cache<'a> {",
      "name: &'a str,",
      "pub trait Store {",
      "fn get(&self, key: &str) -> Option<u32>",
      "impl<'a> Store for Cache<'a> {",
      "pub(crate) async fn run<T>(value: T) -> Result<(), Error> where T: Send,",
    );
    hasNot(out, "hidden", "None");
  });
});
