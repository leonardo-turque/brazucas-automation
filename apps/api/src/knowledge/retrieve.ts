import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "../db/client.js";
import { knowledgeEntries } from "../db/schema.js";

export async function searchKnowledge(query: string, opts?: { includeInternal?: boolean; limit?: number }) {
  const db = getDb();
  const limit = opts?.limit ?? 6;
  const q = query.trim();
  if (!q) {
    const rows = await db
      .select()
      .from(knowledgeEntries)
      .where(opts?.includeInternal ? sql`enabled = true` : and(eq(knowledgeEntries.enabled, true), eq(knowledgeEntries.internal, false)))
      .orderBy(knowledgeEntries.sortOrder)
      .limit(limit);
    return rows;
  }
  const rows = await db
    .select()
    .from(knowledgeEntries)
    .where(
      and(
        eq(knowledgeEntries.enabled, true),
        opts?.includeInternal ? sql`true` : eq(knowledgeEntries.internal, false),
        sql`(
          ${knowledgeEntries.searchVector} @@ plainto_tsquery('simple', ${q})
          OR title_en ILIKE ${"%" + q + "%"}
          OR title_pt ILIKE ${"%" + q + "%"}
          OR body_en ILIKE ${"%" + q + "%"}
          OR body_pt ILIKE ${"%" + q + "%"}
        )`,
      ),
    )
    .orderBy(desc(sql`ts_rank(${knowledgeEntries.searchVector}, plainto_tsquery('simple', ${q}))`))
    .limit(limit);
  return rows;
}

export function knowledgeAsData(rows: Array<typeof knowledgeEntries.$inferSelect>, locale: "en" | "pt") {
  return rows.map((r) => ({
    category: r.category,
    confirmation: r.confirmation,
    title: locale === "pt" ? r.titlePt : r.titleEn,
    body: locale === "pt" ? r.bodyPt : r.bodyEn,
  }));
}
