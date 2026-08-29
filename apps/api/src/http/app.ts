import Fastify from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { loadConfig } from "../config.js";
import { log } from "../lib/logger.js";
import { registerRoutes } from "./routes.js";
import { subscribeRealtime } from "./realtime.js";
import { COOKIE, loadUserFromToken } from "./auth.js";

export async function buildApp() {
  const cfg = loadConfig();
  const app = Fastify({
    logger: false,
    trustProxy: cfg.TRUST_PROXY,
    bodyLimit: 5 * 1024 * 1024,
    requestIdHeader: "x-request-id",
    genReqId: () => crypto.randomUUID(),
  });

  await app.register(helmet, {
    contentSecurityPolicy: false,
    crossOriginEmbedderPolicy: false,
  });
  await app.register(cookie);
  await app.register(cors, {
    origin: [cfg.APP_URL, "http://localhost:3000"],
    credentials: true,
  });
  await app.register(rateLimit, {
    max: 300,
    timeWindow: "1 minute",
    allowList: (req) => req.url.startsWith("/webhooks/"),
  });

  app.addHook("onRequest", async (req) => {
    req.user = (await loadUserFromToken(req.cookies[COOKIE])) ?? undefined;
  });

  app.get("/health", async () => ({ ok: true, service: "brazucas-api" }));

  app.get("/realtime/events", async (req, reply) => {
    if (!req.user) return reply.code(401).send({ error: "Unauthorized" });
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(`event: hello\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    const unsub = subscribeRealtime((event, data) => {
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    });
    const ping = setInterval(() => {
      reply.raw.write(`event: ping\ndata: {}\n\n`);
    }, 25000);
    req.raw.on("close", () => {
      clearInterval(ping);
      unsub();
    });
  });

  await registerRoutes(app);

  app.setErrorHandler((err, req, reply) => {
    if (err && typeof err === "object" && "issues" in err) {
      return reply.code(400).send({ error: "Invalid input", code: "VALIDATION", details: (err as { issues: unknown }).issues });
    }
    log.error("request_error", {
      requestId: req.id,
      error: err instanceof Error ? err.message : String(err),
      url: req.url,
    });
    if (!reply.sent) {
      reply.code(500).send({ error: "Internal error", code: "INTERNAL" });
    }
  });

  return app;
}
