import { createRequire } from "node:module";
import type ts from "typescript";
import { clip, collapse, elide, lineOf, lineStartsOf, MAX_VALUE_CHARS, numbered, verbatim, type Outline } from "./format.js";

/** TypeScript, JavaScript, TSX and JSX, read with the TypeScript compiler's parser. */

// The compiler is large, so it is loaded on first use and the server starts without it.
const require = createRequire(import.meta.url);
let compiler: typeof ts | undefined;
const loadCompiler = () => (compiler ??= require("typescript") as typeof ts);

interface Parsed {
  file: ts.SourceFile;
  errors: readonly ts.Diagnostic[];
}

function parse(source: string, lang: "ts" | "js", fileName: string | undefined): Parsed {
  const t = loadCompiler();
  const attempt = (name: string, kind: ts.ScriptKind): Parsed => {
    const options = { languageVersion: t.ScriptTarget.Latest, jsDocParsingMode: t.JSDocParsingMode.ParseNone };
    const file = t.createSourceFile(name, source, options, false, kind);
    // Not in the public typings; the test for the syntax-error warning fails if it ever goes away.
    const errors = (file as unknown as { parseDiagnostics?: readonly ts.Diagnostic[] }).parseDiagnostics ?? [];
    return { file, errors };
  };

  const name = fileName ?? `source.${lang}`;
  if (lang === "js") return attempt(name, t.ScriptKind.JS);
  if (/\.tsx$/i.test(name)) return attempt(name, t.ScriptKind.TSX);
  const plain = attempt(name, t.ScriptKind.TS);
  if (fileName || plain.errors.length === 0) return plain;
  // Without a file name the text may be TSX.
  const tsx = attempt("source.tsx", t.ScriptKind.TSX);
  return tsx.errors.length < plain.errors.length ? tsx : plain;
}

export function typescriptSignatures(source: string, lang: "ts" | "js", fileName?: string): Outline {
  const t = loadCompiler();
  const { file, errors } = parse(source, lang, fileName);
  const lineStarts = lineStartsOf(source);
  const out: string[] = [];

  const startOf = (node: ts.Node) => node.getStart(file);
  const emit = (at: number, depth: number, text: string) => out.push(numbered(lineOf(lineStarts, at), depth, text));

  /** Source of `[from, to)`, which lies inside `node`, with comments blanked. */
  function codeOf(node: ts.Node, from: number, to: number): string {
    const chars = source.slice(from, to).split("");
    const visit = (current: ts.Node) => {
      const children = current.getChildren(file);
      if (children.length) {
        for (const child of children) if (child.end > from && child.pos < to) visit(child);
        return;
      }
      // Whatever sits between a token's full start and its first character is whitespace or comments.
      const end = Math.min(current.getStart(file), to);
      for (let i = Math.max(current.pos, from); i < end; i++) if (source[i] !== "\n") chars[i - from] = " ";
    };
    visit(node);
    return chars.join("");
  }

  /** One-line text of part of a node, without its closing `;` or `,`. */
  const line = (node: ts.Node, from = startOf(node), to = node.end) =>
    collapse(codeOf(node, from, to)).replace(/\s*[;,]+$/, "");

  const keepWhole = (node: ts.Node, from: number, depth: number) => {
    const at = lineOf(lineStarts, from);
    const text = codeOf(node, from, node.end).replace(/\s*;\s*$/, "");
    out.push(...verbatim(text, at, from - lineStarts[at - 1]!, depth));
  };

  /** Emits decorators on their own lines and returns where the declaration itself starts. */
  function afterDecorators(node: ts.Node, depth: number): number {
    const decorators = (t.canHaveDecorators(node) && t.getDecorators(node)) || [];
    for (const decorator of decorators) emit(startOf(decorator), depth, clip(line(decorator), 100));
    if (!decorators.length) return startOf(node);
    const modifiers = (t.canHaveModifiers(node) && t.getModifiers(node)) || [];
    const first = modifiers[0];
    // `export @dec class X` keeps `export`; `@dec export class X` starts after the decorator.
    if (first && startOf(first) < startOf(decorators[0]!)) return startOf(first);
    let start = decorators.at(-1)!.end;
    while (start < node.end && /\s/.test(source[start]!)) start++;
    return start;
  }

  /** `{ a, b(x), c }` for object literals, so exported API objects stay visible. */
  function objectKeys(object: ts.ObjectLiteralExpression): string {
    const keys: string[] = [];
    for (const property of object.properties.slice(0, 30)) {
      const segment = line(property);
      const method = /^(?:async\s+|get\s+|set\s+|\*\s*)*[\w$]+\s*(?:<[^>]*>)?\([^)]*\)/.exec(segment);
      const key = method?.[0] ?? /^(?:\.\.\.[\w$.]+|[\w$]+|"[^"]*"|'[^']*'|\[[^\]]*\])/.exec(segment)?.[0];
      if (key) keys.push(key);
    }
    return keys.length ? clip(`{ ${keys.join(", ")} }`, 300) : "{}";
  }

  /** Shortens the right-hand side of a declaration. */
  function summarize(value: ts.Expression): string {
    if (t.isArrowFunction(value)) {
      // Curried arrows that end in a block show every parameter list; an expression body shows the first.
      let last = value;
      while (t.isArrowFunction(last.body)) last = last.body;
      const end = t.isBlock(last.body) ? last : value;
      return clip(line(value, startOf(value), end.equalsGreaterThanToken.end), 300);
    }
    if (t.isFunctionExpression(value)) return line(value, startOf(value), startOf(value.body));
    const full = line(value);
    if (full.length <= MAX_VALUE_CHARS) return full;
    let inner = value;
    while (t.isAsExpression(inner) || t.isSatisfiesExpression(inner)) inner = inner.expression;
    if (t.isObjectLiteralExpression(inner)) return objectKeys(inner);
    return elide(full);
  }

  function block(node: ts.Node, from: number, open: number, depth: number, body: () => void): void {
    emit(from, depth, `${line(node, from, open)} {`);
    body();
    out.push(`${"  ".repeat(depth)}}`);
  }

  function classBlock(owner: ts.Node, from: number, node: ts.ClassLikeDeclaration, depth: number): void {
    const brace = node.getChildren(file).find((child) => child.kind === t.SyntaxKind.OpenBraceToken);
    block(owner, from, brace ? startOf(brace) : node.members.pos, depth, () => {
      for (const element of node.members) member(element, depth + 1);
    });
  }

  function member(node: ts.ClassElement, depth: number): void {
    if (t.isSemicolonClassElement(node) || t.isClassStaticBlockDeclaration(node)) return;
    const from = afterDecorators(node, depth);
    if (t.isPropertyDeclaration(node) && node.initializer) {
      const left = line(node, from, (node.exclamationToken ?? node.type ?? node.questionToken ?? node.name).end);
      emit(from, depth, `${left} = ${summarize(node.initializer)}`);
      return;
    }
    const body = t.isFunctionLike(node) ? (node as ts.FunctionLikeDeclaration).body : undefined;
    emit(from, depth, line(node, from, body ? startOf(body) : node.end));
  }

  function variables(node: ts.VariableStatement, depth: number): void {
    const from = startOf(node);
    const declarations = node.declarationList.declarations;
    if (!declarations.length) return; // error recovery, as in `const = ;`
    const only = declarations.length === 1 ? declarations[0] : undefined;
    const prefix = line(node, from, startOf(declarations[0]!));
    const left = (d: ts.VariableDeclaration) => line(d, startOf(d), (d.type ?? d.exclamationToken ?? d.name).end);
    if (only?.initializer && t.isClassExpression(only.initializer)) {
      classBlock(node, from, only.initializer, depth);
      return;
    }
    const parts = declarations.map((d) => (d.initializer ? `${left(d)} = ${summarize(d.initializer)}` : left(d)));
    const text = `${prefix} ${parts.join(", ")}`;
    emit(from, depth, only?.initializer ? text : clip(text, only ? 300 : 500));
  }

  /** `module.exports = …`, `exports.x = …` and prototype methods are a CommonJS file's API. */
  function commonJs(node: ts.ExpressionStatement, depth: number): void {
    const expression = node.expression;
    if (!t.isBinaryExpression(expression) || expression.operatorToken.kind !== t.SyntaxKind.EqualsToken) return;
    const target = line(expression.left);
    if (!/^(?:module\.exports(?:\.[\w$]+)?|exports\.[\w$]+|[\w$]+\.prototype\.[\w$]+)$/.test(target)) return;
    const from = startOf(node);
    if (t.isClassExpression(expression.right)) classBlock(node, from, expression.right, depth);
    else emit(from, depth, `${target} = ${summarize(expression.right)}`);
  }

  function namespace(node: ts.ModuleDeclaration, depth: number): void {
    let body = node.body;
    while (body && t.isModuleDeclaration(body)) body = body.body;
    if (!body || !t.isModuleBlock(body)) {
      emit(startOf(node), depth, line(node));
      return;
    }
    const members = body.statements;
    block(node, startOf(node), startOf(body), depth, () => {
      for (const child of members) statement(child, depth + 1);
    });
  }

  // Executable statements are not listed: signatures leave them out.
  function statement(node: ts.Statement, depth: number): void {
    if (t.isImportDeclaration(node) || t.isImportEqualsDeclaration(node) || t.isExportDeclaration(node) ||
        t.isNamespaceExportDeclaration(node)) {
      emit(startOf(node), depth, line(node));
    } else if (t.isExportAssignment(node)) {
      const value = node.expression;
      if (t.isClassExpression(value)) classBlock(node, startOf(node), value, depth);
      else emit(startOf(node), depth, `export ${node.isExportEquals ? "=" : "default"} ${summarize(value)}`);
    } else if (t.isInterfaceDeclaration(node) || t.isTypeAliasDeclaration(node) || t.isEnumDeclaration(node)) {
      keepWhole(node, startOf(node), depth);
    } else if (t.isFunctionDeclaration(node)) {
      const from = afterDecorators(node, depth);
      emit(from, depth, line(node, from, node.body ? startOf(node.body) : node.end));
    } else if (t.isClassDeclaration(node)) {
      classBlock(node, afterDecorators(node, depth), node, depth);
    } else if (t.isModuleDeclaration(node)) {
      namespace(node, depth);
    } else if (t.isVariableStatement(node)) {
      variables(node, depth);
    } else if (t.isExpressionStatement(node)) {
      commonJs(node, depth);
    }
  }

  for (const node of file.statements) statement(node, 0);

  const first = errors[0];
  return {
    lines: out,
    problem: first && `${errors.length} syntax error${errors.length === 1 ? "" : "s"}, first at line ${lineOf(lineStarts, first.start ?? 0)}`,
  };
}
