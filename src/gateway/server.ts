import { randomUUID } from "node:crypto";
import http from "node:http";
import { WebSocketServer } from "ws";
import { MediaSession, type MediaSessionDeps } from "./media-session";
import { connectStreamTwiml, sayTwiml, streamToken, validateSignature } from "./twilio";

export interface GatewayConfig {
  port: number;
  /** Public base URL Twilio reaches (https://... from a tunnel). Defaults to http://localhost:port. */
  publicUrl?: string;
  /** Twilio auth token. Without it, webhooks are accepted unsigned only when `allowUnsigned` is set. */
  authToken?: string;
  allowUnsigned?: boolean;
  session: Omit<MediaSessionDeps, "authToken" | "onClosed">;
  log?: (message: string) => void;
}

export interface Gateway {
  readonly server: http.Server;
  readonly sessions: Set<MediaSession>;
  listen(): Promise<number>;
  close(): Promise<void>;
}

function readBody(req: http.IncomingMessage, limit = 64 * 1024): Promise<string> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/**
 * The telephony gateway: Twilio's voice webhook (TwiML) and the Media Streams
 * WebSocket. It holds no business logic; every turn goes to the agent.
 */
export function createGateway(config: GatewayConfig): Gateway {
  const log = config.log ?? (() => {});
  const sessions = new Set<MediaSession>();
  let boundPort = config.port;
  const base = () => (config.publicUrl ?? `http://localhost:${boundPort}`).replace(/\/$/, "");

  function verified(req: http.IncomingMessage, path: string, params: Record<string, string>): boolean {
    if (!config.authToken) return Boolean(config.allowUnsigned);
    const signature = req.headers["x-twilio-signature"];
    return validateSignature(config.authToken, Array.isArray(signature) ? signature[0] : signature, `${base()}${path}`, params);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://gateway.local");
      if (req.method === "GET" && url.pathname === "/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true, stt: config.session.stt.name, tts: config.session.tts.name, calls: sessions.size }));
        return;
      }
      if (req.method === "POST" && (url.pathname === "/twilio/voice" || url.pathname === "/twilio/status")) {
        const params = Object.fromEntries(new URLSearchParams(await readBody(req)));
        // Twilio signs the exact URL it called, including the query string.
        if (!verified(req, `${url.pathname}${url.search}`, params)) {
          log(`rejected unsigned ${url.pathname}`);
          res.writeHead(403, { "Content-Type": "text/plain" });
          res.end("Invalid Twilio signature");
          return;
        }
        if (url.pathname === "/twilio/status") {
          res.writeHead(204);
          res.end();
          return;
        }
        const callSid = params.CallSid ?? `CA${randomUUID().replace(/-/g, "")}`;
        const streamUrl = `${base().replace(/^http/, "ws")}/twilio/media`;
        const twiml =
          sessions.size >= 20
            ? sayTwiml("Sorry, all our lines are busy. Please call back in a few minutes.")
            : connectStreamTwiml(streamUrl, {
                from: params.From ?? "",
                callSid,
                ...(config.authToken ? { token: streamToken(config.authToken, callSid) } : {}),
              });
        res.writeHead(200, { "Content-Type": "text/xml" });
        res.end(twiml);
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
    } catch (error) {
      log(`http error: ${(error as Error).message}`);
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });

  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    let pathname: string | undefined;
    try {
      pathname = new URL(req.url ?? "/", "http://gateway.local").pathname;
    } catch {
      // Not a URL we can parse, so not ours either.
    }
    if (pathname !== "/twilio/media") {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      const session = new MediaSession(
        { send: (data) => ws.readyState === ws.OPEN && ws.send(data), close: () => ws.close() },
        { ...config.session, authToken: config.authToken, onClosed: () => sessions.delete(session) },
      );
      sessions.add(session);
      ws.on("message", (data, isBinary) => {
        if (!isBinary) void session.handleMessage(data.toString()).catch((e: Error) => log(`session error: ${e.message}`));
      });
      ws.on("close", () => void session.shutdown());
      ws.on("error", (e) => log(`socket error: ${e.message}`));
    });
  });

  return {
    server,
    sessions,
    listen() {
      return new Promise((resolve) => {
        server.listen(config.port, () => {
          const address = server.address();
          boundPort = typeof address === "object" && address ? address.port : config.port;
          resolve(boundPort);
        });
      });
    },
    async close() {
      await Promise.all([...sessions].map((s) => s.shutdown()));
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
