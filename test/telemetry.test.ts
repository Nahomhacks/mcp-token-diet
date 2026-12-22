import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { heaviestFiles, Telemetry } from "../src/telemetry.js";
import { TelemetryUi } from "../src/ui.js";

let root: string;
let ui: TelemetryUi;
let url: URL;
const telemetry = new Telemetry();

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "token-diet-ui-"));
  await writeFile(path.join(root, "big.ts"), `export function big() {\n${"  work();\n".repeat(200)}}\n`);
  await writeFile(path.join(root, "notes.txt"), "x".repeat(400));
  await mkdir(path.join(root, "node_modules"));
  await writeFile(path.join(root, "node_modules", "huge.js"), "x".repeat(100_000));
  ui = new TelemetryUi(root, telemetry);
  url = new URL(await ui.start());
});

afterAll(async () => {
  await ui.close();
  await rm(root, { recursive: true, force: true });
});

/** `fetch` cannot forge a Host header, so these requests use node:http. */
function get(pathname: string, host = url.host, method = "GET") {
  return new Promise<{ status: number; body: string; csp: string }>((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port: url.port, path: pathname, method, headers: { host } }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => {
        body += chunk;
        // The event stream never ends; one message is enough.
        if (body.startsWith("data:") && body.endsWith("\n\n")) {
          resolve({ status: res.statusCode!, body, csp: "" });
          req.destroy();
        }
      });
      res.on("end", () => resolve({ status: res.statusCode!, body, csp: String(res.headers["content-security-policy"]) }));
    });
    req.on("error", reject);
    req.end();
  });
}

describe("telemetry aggregation", () => {
  it("sums calls overall and per tool", () => {
    const totals = new Telemetry();
    let notified = 0;
    totals.subscribe(() => notified++);
    totals.record("a", 1000, 100);
    totals.record("a", 500, 200);
    totals.record("b", 0, 20);
    const snapshot = totals.snapshot();
    expect(snapshot.total).toEqual({ calls: 3, before: 1500, after: 320, saved: 1180, percent: 78.7 });
    expect(snapshot.tools.a).toEqual({ calls: 2, before: 1500, after: 300, saved: 1200, percent: 80 });
    expect(snapshot.recent.map((r) => r.tool)).toEqual(["b", "a", "a"]);
    expect(notified).toBe(3);
  });

  it("starts empty and keeps only recent calls", () => {
    const totals = new Telemetry();
    expect(totals.snapshot().total).toEqual({ calls: 0, before: 0, after: 0, saved: 0, percent: 0 });
    for (let i = 0; i < 50; i++) totals.record("a", 10, 1);
    expect(totals.snapshot().recent).toHaveLength(20);
    expect(totals.snapshot().total.calls).toBe(50);
  });

  it("ranks the heaviest files without ignored ones", async () => {
    const files = await heaviestFiles(root);
    expect(files.map((f) => f.path)).toEqual(["big.ts", "notes.txt"]);
    expect(files[0]!.signatureTokens).toBeLessThan(files[0]!.tokens);
    expect(files[1]).toEqual({ path: "notes.txt", tokens: 100 });
  });
});

describe("telemetry page", () => {
  it("serves a self-contained page under the secret path", async () => {
    const page = await get(url.pathname);
    expect(page.status).toBe(200);
    expect(page.body).toContain("token-diet telemetry");
    expect(page.body).not.toMatch(/https?:\/\//);
    expect(page.csp).toContain("default-src 'none'");
  });

  it("streams totals and files over SSE", async () => {
    telemetry.record("get_repo_skeleton", 600, 60);
    const { body } = await get(`${url.pathname}events`);
    const data = JSON.parse(body.slice("data: ".length));
    expect(data.total.saved).toBe(540);
    expect(data.files[0].path).toBe("big.ts");
  });

  it("refuses a missing or wrong token, a foreign Host and other methods", async () => {
    const wrong = `/${"a".repeat(url.pathname.length - 2)}/`;
    for (const response of [
      await get("/"),
      await get("/events"),
      await get(wrong),
      await get(url.pathname, `evil.example:${url.port}`),
      await get(`${url.pathname}events`, "evil.example"),
      await get(url.pathname, url.host, "POST"),
    ]) {
      expect(response.status).toBe(403);
      expect(response.body).toBe("Forbidden");
    }
  });
});
