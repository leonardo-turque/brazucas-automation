"use client";

import { useEffect, useState } from "react";
import { KNOWLEDGE_CATEGORIES, KNOWLEDGE_CATEGORY_LABELS } from "@brazucas/shared";
import { api } from "@/lib/api";
import { Badge, Button, Dialog, EmptyState, Field, Input, PageHeader, Select, Surface, Switch, Textarea } from "@/ui";

type Entry = {
  id: string;
  category: string;
  titleEn: string;
  titlePt: string;
  bodyEn: string;
  bodyPt: string;
  enabled: boolean;
};

const cats = KNOWLEDGE_CATEGORIES.filter((c) => c !== "INTERNAL");

export default function KnowledgePage() {
  const [items, setItems] = useState<Entry[]>([]);
  const [cat, setCat] = useState("ALL");
  const [edit, setEdit] = useState<Partial<Entry> | null>(null);

  async function load() {
    const d = await api<{ items: Entry[] }>("/api/knowledge");
    setItems(d.items);
  }
  useEffect(() => {
    void load();
  }, []);

  const shown = items.filter((i) => cat === "ALL" || i.category === cat);

  async function save() {
    if (!edit) return;
    const payload = {
      category: edit.category ?? "GENERAL",
      titleEn: edit.titleEn,
      titlePt: edit.titlePt || edit.titleEn,
      bodyEn: edit.bodyEn,
      bodyPt: edit.bodyPt || edit.bodyEn,
      enabled: edit.enabled ?? true,
    };
    if (edit.id) await api(`/api/knowledge/${edit.id}`, { method: "PATCH", body: JSON.stringify(payload) });
    else await api("/api/knowledge", { method: "POST", body: JSON.stringify(payload) });
    setEdit(null);
    await load();
  }

  return (
    <div>
      <PageHeader
        title="Business knowledge"
        subtitle="Teach your assistant. Write the answers you would give a customer — in English and Portuguese."
        actions={<Button kind="gold" onClick={() => setEdit({ category: "FAQ", enabled: true })}>New entry</Button>}
      />
      <div className="mb-4">
        <Select value={cat} onChange={(e) => setCat(e.target.value)} className="max-w-xs">
          <option value="ALL">All categories</option>
          {cats.map((c) => (
            <option key={c} value={c}>{KNOWLEDGE_CATEGORY_LABELS[c]}</option>
          ))}
        </Select>
      </div>
      <div className="space-y-3">
        {shown.length === 0 ? <EmptyState title="Nothing taught yet." body="Add parking, payments, walk-ins — whatever customers ask." action={<Button onClick={() => setEdit({ category: "FAQ", enabled: true })}>Add an answer</Button>} /> : null}
        {shown.map((e) => (
          <Surface key={e.id} className="p-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex gap-2">
                  <Badge>{KNOWLEDGE_CATEGORY_LABELS[e.category as keyof typeof KNOWLEDGE_CATEGORY_LABELS] ?? (e.category === "INTERNAL" ? "Shop notes" : e.category)}</Badge>
                  {!e.enabled ? <Badge tone="warn">Off</Badge> : null}
                </div>
                <div className="mt-1 font-medium">{e.titleEn}</div>
                <p className="mt-1 text-sm text-[var(--color-muted)]">{e.bodyEn}</p>
              </div>
              <Button size="sm" kind="ghost" onClick={() => setEdit(e)}>Edit</Button>
            </div>
          </Surface>
        ))}
      </div>
      <Dialog open={Boolean(edit)} onClose={() => setEdit(null)} title="Teach your assistant" wide>
        {edit ? (
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Category">
              <Select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                {cats.map((c) => <option key={c} value={c}>{KNOWLEDGE_CATEGORY_LABELS[c]}</option>)}
              </Select>
            </Field>
            <Switch checked={edit.enabled !== false} onChange={(v) => setEdit({ ...edit, enabled: v })} label="Enabled" />
            <Field label="Question / title (English)"><Input value={edit.titleEn ?? ""} onChange={(e) => setEdit({ ...edit, titleEn: e.target.value })} /></Field>
            <Field label="Question / title (Portuguese)"><Input value={edit.titlePt ?? ""} onChange={(e) => setEdit({ ...edit, titlePt: e.target.value })} /></Field>
            <Field label="Answer in English"><Textarea value={edit.bodyEn ?? ""} onChange={(e) => setEdit({ ...edit, bodyEn: e.target.value })} /></Field>
            <Field label="Answer in Portuguese"><Textarea value={edit.bodyPt ?? ""} onChange={(e) => setEdit({ ...edit, bodyPt: e.target.value })} /></Field>
          </div>
        ) : null}
        <div className="mt-4 flex justify-end gap-2">
          {edit?.id ? <Button kind="danger" onClick={() => void api(`/api/knowledge/${edit.id}`, { method: "DELETE" }).then(() => { setEdit(null); void load(); })}>Delete</Button> : null}
          <Button kind="ghost" onClick={() => setEdit(null)}>Cancel</Button>
          <Button onClick={() => void save()}>Save</Button>
        </div>
      </Dialog>
    </div>
  );
}
