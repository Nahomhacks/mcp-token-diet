# Parser check for Python: every def/class that `ast` sees (outside function bodies) should appear.
# Usage: npm run build && python scripts/check-recall.py <dir>
import ast, json, pathlib, subprocess, sys, warnings

warnings.simplefilter("ignore")
js = "import{extractSignatures}from'./dist/signatures/index.js';import{readFileSync}from'fs';process.stdout.write(JSON.stringify(JSON.parse(readFileSync(0,'utf8')).map(f=>extractSignatures(readFileSync(f,'utf8'),'python'))))"
files = [str(p) for p in pathlib.Path(sys.argv[1]).rglob("*.py")]
outs = json.loads(subprocess.run(["node", "--input-type=module", "-e", js], input=json.dumps(files).encode(), capture_output=True, check=True).stdout)

def declarations(body):
    for node in body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            yield node
        elif isinstance(node, ast.ClassDef):
            yield node
            yield from declarations(node.body)
        else:
            for field in ("body", "orelse", "finalbody", "handlers"):
                yield from declarations(getattr(node, field, []))

total, missed = 0, []
for file, out in zip(files, outs):
    try:
        tree = ast.parse(pathlib.Path(file).read_text(encoding="utf-8"))
    except (SyntaxError, UnicodeDecodeError):
        continue
    lines = {}
    for line in out.split("\n"):
        number, _, text = line.partition("| ")
        lines[number] = lines.get(number, "") + text
    for node in declarations(tree.body):
        total += 1
        if node.name not in lines.get(str(node.lineno), ""):
            missed.append(f"{file}:{node.lineno} {node.name}")
print(f"{len(files)} files, {total} declarations, {total - len(missed)} found ({(total - len(missed)) / total * 100:.2f}%)")
print("\n".join(missed[:25]))
