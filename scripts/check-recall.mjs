// Output check: every declaration in the compiler's syntax tree should appear in our signatures.
// The reader uses the same compiler, so this tests the formatting, not the parsing.
// Usage: npm run build && node scripts/check-recall.mjs <dir>
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { extractSignatures, languageFor } from "../dist/signatures/index.js";

const files = [];
(function walk(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full);
    else if (["ts", "js"].includes(languageFor(full))) files.push(full);
  }
})(process.argv[2]);

let total = 0;
const missed = [];
for (const file of files) {
  const text = readFileSync(file, "utf8").replaceAll("\r\n", "\n");
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out = extractSignatures(text, languageFor(file), file).split("\n");
  const found = new Map(); // line -> output text from that line on
  out.forEach((line, i) => {
    const m = /^(\d+)\| /.exec(line);
    if (m) found.set(Number(m[1]), (found.get(Number(m[1])) ?? "") + out.slice(i, i + 3).join(" "));
  });
  const expect = (node, name) => {
    if (!name) return;
    total++;
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const nameLine = sf.getLineAndCharacterOfPosition((node.name ?? node).getStart(sf)).line + 1;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const re = new RegExp(`(^|[^\\w$])${escaped}($|[^\\w$])`);
    if (![line, nameLine].some((l) => re.test(found.get(l) ?? ""))) missed.push(`${file}:${line} ${name}`);
  };
  const visit = (statements) => {
    for (const s of statements) {
      if (ts.isFunctionDeclaration(s) || ts.isInterfaceDeclaration(s) || ts.isTypeAliasDeclaration(s) || ts.isEnumDeclaration(s)) {
        expect(s, s.name?.text);
      } else if (ts.isClassDeclaration(s)) {
        expect(s, s.name?.text);
        for (const m of s.members) if (m.name && ts.isIdentifier(m.name)) expect(m, m.name.text);
      } else if (ts.isVariableStatement(s)) {
        for (const d of s.declarationList.declarations.slice(0, 1)) if (ts.isIdentifier(d.name)) expect(s, d.name.text);
      } else if (ts.isModuleDeclaration(s) && s.body && ts.isModuleBlock(s.body)) {
        visit(s.body.statements);
      }
    }
  };
  visit(sf.statements);
}
console.log(`${files.length} files, ${total} declarations, ${total - missed.length} found (${(((total - missed.length) / total) * 100).toFixed(2)}%)`);
console.log(missed.slice(0, 25).join("\n"));
