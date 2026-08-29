import { desc, eq, isNull } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { ownerNotifications } from "../db/schema.js";
import { emitRealtime } from "../http/realtime.js";

export async function notifyOwner(opts: {
  type: string;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
}) {
  const [row] = await getDb()
    .insert(ownerNotifications)
    .values({
      type: opts.type,
      title: opts.title,
      body: opts.body,
      entityType: opts.entityType,
      entityId: opts.entityId,
    })
    .returning();
  emitRealtime("notification.new", {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    entityType: row.entityType,
    entityId: row.entityId,
    createdAt: row.createdAt,
  });
  return row;
}

export async function listNotifications(limit = 30) {
  return getDb().select().from(ownerNotifications).orderBy(desc(ownerNotifications.createdAt)).limit(limit);
}

export async function unreadCount() {
  const rows = await getDb().select().from(ownerNotifications).where(isNull(ownerNotifications.readAt)).limit(100);
  return rows.length;
}

export async function markNotificationRead(id: string) {
  await getDb().update(ownerNotifications).set({ readAt: new Date() }).where(eq(ownerNotifications.id, id));
}

export async function markAllNotificationsRead() {
  await getDb().update(ownerNotifications).set({ readAt: new Date() }).where(isNull(ownerNotifications.readAt));
}
