/** The telemetry page. Self-contained: no external fonts, scripts or requests. */
export function renderPage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>token-diet telemetry</title>
<link rel="icon" href="data:,">
<style nonce="${nonce}">
/*@theme-CSS*/
:root{color-scheme:light;--page:#f5f6f8;--surface:#ffffff;--ink:#191919;--ink2:#5c6066;--line:#e1e4e8;--accent:#2370cd;--on-accent:#ffffff;--soft:#eaf2fc;--track:#e6e9ed;--code:#f4f5f7;--good:#0aac23;--good-ink:#006c10;--warn:#fbb315;--warn-ink:#8a5a00;--bad:#dc3c3d;--bad-ink:#b3282a;--shadow:0 1px 2px rgba(0,0,0,.05),0 6px 20px rgba(0,0,0,.05)}
@media (prefers-color-scheme:dark){:root:not([data-theme=light]){color-scheme:dark;--page:#101113;--surface:#191a1c;--ink:#efefef;--ink2:#a3a6ab;--line:#2c2e32;--accent:#519ced;--on-accent:#08111d;--soft:#172335;--track:#303236;--code:#121315;--good-ink:#53c556;--warn-ink:#fbb315;--bad-ink:#ff8889;--shadow:none}}
:root[data-theme=dark]{color-scheme:dark;--page:#101113;--surface:#191a1c;--ink:#efefef;--ink2:#a3a6ab;--line:#2c2e32;--accent:#519ced;--on-accent:#08111d;--soft:#172335;--track:#303236;--code:#121315;--good-ink:#53c556;--warn-ink:#fbb315;--bad-ink:#ff8889;--shadow:none}
*{box-sizing:border-box}
body{margin:0;background:var(--page);color:var(--ink);font:15px/1.55 system-ui,-apple-system,"Segoe UI",sans-serif}
.wrap{max-width:940px;margin:0 auto;padding:28px 20px 56px}
.top{display:flex;align-items:center;gap:14px;flex-wrap:wrap;margin-bottom:22px}
.logo{width:44px;height:44px;border-radius:12px;background:var(--accent);color:var(--on-accent);display:grid;place-items:center;font-weight:700;font-size:17px;flex:none}
h1{font-size:22px;line-height:1.2;margin:0}
.sub{margin:2px 0 0;color:var(--ink2);font-size:14px}
.grow{flex:1;min-width:200px}
.pill{display:inline-flex;align-items:center;gap:7px;padding:4px 12px;border-radius:99px;border:1px solid var(--line);background:var(--surface);font-size:13px;color:var(--ink2);white-space:nowrap}
.pill::before{content:"";width:8px;height:8px;border-radius:50%;background:var(--ink2)}
.pill.ok::before{background:var(--good)}
.pill.busy::before{background:var(--warn)}
.pill.bad::before{background:var(--bad)}
button,.btn{font:inherit;font-size:13px;color:var(--ink);background:var(--surface);border:1px solid var(--line);border-radius:9px;padding:7px 14px;cursor:pointer;text-decoration:none}
button:hover,.btn:hover{border-color:var(--accent)}
button.primary,.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--on-accent);font-weight:600}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:18px 20px;box-shadow:var(--shadow);min-width:0}
.try{list-style:none;margin:12px 0 0;padding:0;display:grid;gap:8px}
.try li{display:flex;gap:12px;align-items:center;justify-content:space-between;background:var(--soft);border-radius:10px;padding:9px 9px 9px 14px;text-align:left}
.try button{flex:none}
/*@end-theme-CSS*/
h2{font-size:15px;margin:30px 0 10px}
.hero{display:flex;gap:28px;align-items:center;flex-wrap:wrap}
.label{color:var(--ink2);font-size:13px}
.big{font-size:52px;font-weight:700;line-height:1.1}
.meter{height:12px;border-radius:99px;background:var(--track);overflow:hidden;margin:10px 0 6px}
.meter>i{display:block;height:100%;width:0;background:var(--accent);border-radius:99px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:14px;margin-top:14px}
.value{font-size:28px;font-weight:600}
.table{padding:4px 18px}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{padding:9px 8px;text-align:right;border-top:1px solid var(--line);font-variant-numeric:tabular-nums}
th{color:var(--ink2);font-size:12px;font-weight:600;border-top:0}
th:first-child,td:first-child{text-align:left;overflow-wrap:anywhere;padding-left:0}
th:last-child,td:last-child{padding-right:0}
.bar{height:6px;background:var(--track);border-radius:99px;overflow:hidden;margin-top:5px}
.bar>i{display:block;height:100%;background:var(--accent)}
.note{color:var(--ink2);font-size:13px;margin:8px 2px 0}
.empty{color:var(--ink2);text-align:left}
#start{margin-top:14px}
#start[hidden]{display:none}
@media (max-width:520px){th,td{padding:7px 4px;font-size:12px}.big{font-size:40px}}
</style>
</head>
<body>
<main class="wrap">
<header class="top">
<div class="logo">Td</div>
<div class="grow"><h1>Token savings</h1><p class="sub">Less text sent to Claude, so your limit goes further. Folder: <span id="root">&hellip;</span></p></div>
<span id="status" class="pill">Connecting</span>
<button id="theme" type="button">Theme</button>
</header>
<section class="card hero">
<div><div class="label">Tokens saved this session</div><div class="big" id="saved">0</div></div>
<div class="grow"><div class="label">Smaller than reading the whole files</div><div class="meter"><i id="ratioBar"></i></div><div><b id="ratio">0%</b> smaller</div></div>
</section>
<section class="card" id="start"><b>Nothing saved yet.</b> Paste one of these into Claude to start.</section>
<div class="cards">
<div class="card"><div class="label">Whole files would be</div><div class="value" id="before">0</div></div>
<div class="card"><div class="label">Claude got</div><div class="value" id="after">0</div></div>
<div class="card"><div class="label">Times used</div><div class="value" id="calls">0</div></div>
</div>
<h2>What did the saving</h2>
<div class="card table"><table><thead><tr><th>Tool</th><th>Uses</th><th>Whole files</th><th>Claude got</th><th>Smaller</th></tr></thead><tbody id="tools"></tbody></table></div>
<h2>Biggest files in this folder</h2>
<div class="card table"><table><thead><tr><th>File</th><th>Whole file</th><th>Outline only</th></tr></thead><tbody id="files"></tbody></table></div>
<p class="note">Longer bar means a bigger file. The coloured part is what its outline would cost.</p>
<p class="note">All numbers are estimates at 4 characters per token. "Whole files" counts reading each file in full every time, so the saving is a best case.</p>
</main>
<script nonce="${nonce}">
"use strict";
/*@theme-JS*/
var themeButton = document.getElementById("theme");
var themeFound = document.cookie.match(/(?:^|; )mcp-theme=(light|dark)/);
var theme = themeFound ? themeFound[1] : "auto";
function applyTheme() {
  if (theme === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", theme);
  themeButton.textContent = "Theme: " + theme.charAt(0).toUpperCase() + theme.slice(1);
}
themeButton.addEventListener("click", function () {
  theme = theme === "auto" ? "light" : theme === "light" ? "dark" : "auto";
  document.cookie = "mcp-theme=" + theme + "; path=/; max-age=31536000; SameSite=Strict";
  applyTheme();
});
applyTheme();
function tryList(prompts) {
  var ul = document.createElement("ul");
  ul.className = "try";
  prompts.forEach(function (text) {
    var li = document.createElement("li");
    var span = document.createElement("span");
    var button = document.createElement("button");
    span.textContent = text;
    button.type = "button";
    button.textContent = "Copy";
    button.addEventListener("click", function () {
      function done(label) {
        button.textContent = label;
        setTimeout(function () { button.textContent = "Copy"; }, 1500);
      }
      navigator.clipboard.writeText(text).then(function () { done("Copied"); }, function () { done("Select it"); });
    });
    li.append(span, button);
    ul.append(li);
  });
  return ul;
}
/*@end-theme-JS*/
const $ = (id) => document.getElementById(id);
const n = (v) => v.toLocaleString("en-US");
const short = (v) => v >= 1e6 ? (v / 1e6).toFixed(1) + "M" : v >= 1e4 ? (v / 1e3).toFixed(1) + "k" : n(v);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };
const bar = (width, fill) => { const outer = el("div", undefined, "bar"), inner = el("i"); outer.style.width = width + "%"; inner.style.width = fill + "%"; outer.append(inner); return outer; };
const rows = (id, data, empty, span) => {
  const body = $(id);
  if (data.length) return body.replaceChildren(...data);
  const tr = el("tr"), td = el("td", empty, "empty"); td.colSpan = span; tr.append(td); body.replaceChildren(tr);
};
const NAMES = { get_repo_skeleton: "Project outline", extract_code_signatures: "File outlines", smart_grep_context: "Smart search" };
$("start").append(tryList([
  "Use token-diet to show me the outline of this project.",
  "Use token-diet to find where this is defined, without reading whole files.",
]));
function render(s) {
  const t = s.total;
  $("root").textContent = s.root.split(/[\\\\/]/).filter(Boolean).pop() || s.root;
  $("root").title = s.root;
  $("saved").textContent = short(t.saved);
  $("before").textContent = short(t.before);
  $("after").textContent = short(t.after);
  $("ratio").textContent = t.percent + "%";
  $("ratioBar").style.width = Math.max(0, t.percent) + "%";
  $("calls").textContent = n(t.calls);
  $("start").hidden = t.calls > 0;
  rows("tools", Object.entries(s.tools).map(([name, v]) => {
    const tr = el("tr"); tr.append(el("td", NAMES[name] || name), el("td", n(v.calls)), el("td", n(v.before)), el("td", n(v.after)), el("td", v.percent + "%")); return tr;
  }), "Not used yet.", 5);
  const max = s.files.length ? s.files[0].tokens || 1 : 1;
  rows("files", s.files.map((f) => {
    const tr = el("tr"), name = el("td", f.path);
    name.append(bar(100 * f.tokens / max, f.signatureTokens === undefined || !f.tokens ? 0 : 100 * f.signatureTokens / f.tokens));
    tr.append(name, el("td", n(f.tokens)), el("td", f.signatureTokens === undefined ? "n/a" : n(f.signatureTokens)));
    return tr;
  }), "No files found.", 3);
}
const source = new EventSource("events");
const status = (text, kind) => { $("status").textContent = text; $("status").className = "pill " + kind; };
source.onopen = () => status("Live", "ok");
source.onerror = () => status("Disconnected", "bad");
source.onmessage = (e) => render(JSON.parse(e.data));
</script>
</body>
</html>`;
}
