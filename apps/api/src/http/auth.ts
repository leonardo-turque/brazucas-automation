import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq, gt } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { sessions, users } from "../db/schema.js";
import { randomToken, sha256, verifyPassword } from "../lib/crypto.js";
import { loadConfig } from "../config.js";

export const COOKIE = "brazucas_session";

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  role: string;
};

declare module "fastify" {
  interface FastifyRequest {
    user?: AuthUser;
  }
}

export async function createSession(userId: string, ip?: string, userAgent?: string) {
  const db = getDb();
  const token = randomToken(32);
  const expires = new Date(Date.now() + 1000 * 60 * 60 * 24 * 14);
  await db.insert(sessions).values({
    userId,
    tokenHash: sha256(token),
    expiresAt: expires,
    ip: ip ?? null,
    userAgent: userAgent ?? null,
  });
  return { token, expires };
}

export async function login(email: string, password: string, ip?: string, ua?: string) {
  const db = getDb();
  const [user] = await db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
  if (!user || !user.active) return null;
  const ok = await verifyPassword(password, user.passwordHash);
  if (!ok) return null;
  await db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
  const session = await createSession(user.id, ip, ua);
  return { user, session };
}

export async function loadUserFromToken(token: string | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const db = getDb();
  const [row] = await db
    .select({
      id: users.id,
      email: users.email,
      name: users.name,
      role: users.role,
      active: users.active,
      expiresAt: sessions.expiresAt,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.tokenHash, sha256(token)), gt(sessions.expiresAt, new Date())))
    .limit(1);
  if (!row?.active) return null;
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

export async function destroySession(token: string) {
  const db = getDb();
  await db.delete(sessions).where(eq(sessions.tokenHash, sha256(token)));
}

export function setSessionCookie(reply: FastifyReply, token: string, expires: Date) {
  const cfg = loadConfig();
  reply.setCookie(COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: cfg.NODE_ENV === "production",
    sameSite: "lax",
    expires,
  });
}

export function clearSessionCookie(reply: FastifyReply) {
  reply.clearCookie(COOKIE, { path: "/" });
}

export async function requireUser(req: FastifyRequest, reply: FastifyReply) {
  const user = await loadUserFromToken(req.cookies[COOKIE]);
  if (!user) {
    return reply.code(401).send({ error: "Unauthorized", code: "UNAUTHENTICATED" });
  }
  req.user = user;
}

export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
  await requireUser(req, reply);
  if (reply.sent) return;
  if (req.user?.role !== "ADMIN") {
    return reply.code(403).send({ error: "Forbidden", code: "FORBIDDEN" });
  }
}
