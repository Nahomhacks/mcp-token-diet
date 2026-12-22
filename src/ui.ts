import { randomBytes, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { announce } from "./announce.js";
import { renderPage } from "./page.js";
import { heaviestFiles, type HeavyFile, type Telemetry } from "./telemetry.js";

const FILES_TTL_MS = 10_000;
const HEARTBEAT_MS = 15_000;

/**
 * Local telemetry page. Listens on 127.0.0.1 only. Other local processes can reach that
 * address and web pages can try to (DNS rebinding), so every request needs the loopback
 * Host header and a random token that is part of the URL.
 */
export class TelemetryUi {
  private server?: Server;
  private withdraw?: () => void;
  private starting?: Promise<string>;
  private readonly token = randomBytes(24).toString("base64url");
  private files?: { at: number; value: Promise<HeavyFile[]> };
  private readonly cleanups = new Set<() => void>();

  constructor(
    private readonly root: string,
    readonly telemetry: Telemetry,
  ) {}

  /** Starts the server once and returns the page URL. */
  start(): Promise<string> {
    this.starting ??= new Promise<string>((resolve, reject) => {
      const server = createServer((req, res) => void this.handle(req, res));
      server.once("error", (error) => {
        this.starting = undefined;
        reject(error);
      });
      server.listen(0, "127.0.0.1", () => {
        this.server = server;
        // The page must never keep the MCP process alive on its own.
        server.unref();
        const { port } = server.address() as AddressInfo;
        const url = `http://127.0.0.1:${port}/${this.token}/`;
        this.withdraw = announce(url, this.root);
        resolve(url);
      });
    });
    return this.starting;
  }

  async close(): Promise<void> {
    const server = this.server;
    this.server = undefined;
    this.starting = undefined;
    this.withdraw?.();
    this.withdraw = undefined;
    for (const cleanup of this.cleanups) cleanup();
    if (!server) return;
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  private heavy(): Promise<HeavyFile[]> {
    if (!this.files || Date.now() - this.files.at > FILES_TTL_MS) {
      this.files = { at: Date.now(), value: heaviestFiles(this.root).catch(() => []) };
    }
    return this.files.value;
  }

  private allowed(req: IncomingMessage): string | undefined {
    const port = (this.server?.address() as AddressInfo | null)?.port;
    const host = req.headers.host;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return undefined;
    const [, token = "", ...rest] = (req.url ?? "").split("/");
    const given = Buffer.from(token);
    const expected = Buffer.from(this.token);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return undefined;
    return rest.join("/");
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const headers = {
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
    };
    const route = this.allowed(req);
    if (route === undefined || req.method !== "GET") {
      res.writeHead(403, headers).end("Forbidden");
      return;
    }
    if (route === "") {
      const nonce = randomBytes(16).toString("base64");
      res.writeHead(200, {
        ...headers,
        "Content-Type": "text/html; charset=utf-8",
        // Inline styles set from script (bar widths) are CSSOM writes, which CSP permits.
        "Content-Security-Policy":
          `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; ` +
          "img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      });
      res.end(renderPage(nonce));
      return;
    }
    if (route === "events") return this.stream(res, headers);
    res.writeHead(404, headers).end("Not found");
  }

  private stream(res: ServerResponse, headers: Record<string, string>): void {
    res.writeHead(200, { ...headers, "Content-Type": "text/event-stream" });
    const send = async () => {
      const files = await this.heavy();
      if (!res.writableEnded) {
        res.write(`data: ${JSON.stringify({ ...this.telemetry.snapshot(), root: this.root, files })}\n\n`);
      }
    };
    const unsubscribe = this.telemetry.subscribe(() => void send());
    const heartbeat = setInterval(() => res.write(": ping\n\n"), HEARTBEAT_MS);
    heartbeat.unref();
    const cleanup = () => {
      clearInterval(heartbeat);
      unsubscribe();
      this.cleanups.delete(cleanup);
    };
    this.cleanups.add(cleanup);
    res.on("close", cleanup);
    void send();
  }
}
