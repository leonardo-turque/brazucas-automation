"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, customerName, fmtTime } from "@/lib/api";
import { Badge, EmptyState, Input, PageHeader, Surface, Tabs } from "@/ui";

type Customer = {
  id: string;
  phone: string;
  displayName: string | null;
  preferredLanguage: string;
  visitCount: number;
  lastContactAt: string;
  firstContactAt: string;
};

export default function CustomersPage() {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState("all");
  const [items, setItems] = useState<Customer[]>([]);

  useEffect(() => {
    const t = setTimeout(() => {
      void api<{ items: Customer[] }>(`/api/customers?q=${encodeURIComponent(q)}`).then((d) => setItems(d.items));
    }, 150);
    return () => clearTimeout(t);
  }, [q]);

  const shown = items.filter((c) => {
    if (tab === "new") return Date.now() - new Date(c.firstContactAt).getTime() < 7 * 86400000;
    if (tab === "returning") return c.visitCount > 0;
    if (tab === "inactive") return Date.now() - new Date(c.lastContactAt).getTime() > 45 * 86400000;
    return true;
  });

  return (
    <div>
      <PageHeader title="Customers" subtitle="A light CRM for the shop floor." />
      <div className="mb-4 flex flex-wrap gap-3">
        <Input className="max-w-sm" placeholder="Search name or phone" value={q} onChange={(e) => setQ(e.target.value)} />
        <Tabs value={tab} onChange={setTab} items={[{ id: "all", label: "All" }, { id: "new", label: "New" }, { id: "returning", label: "Returning" }, { id: "inactive", label: "Inactive" }]} />
      </div>
      <Surface>
        {shown.length === 0 ? (
          <EmptyState title="No customers yet." body="They appear here as soon as someone writes the shop on WhatsApp." />
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase text-[var(--color-muted)]">
              <tr>
                <th className="px-4 py-3">Name</th>
                <th>Phone</th>
                <th>Language</th>
                <th>Visits</th>
                <th>Last contact</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((c) => (
                <tr key={c.id} className="border-t border-[var(--color-line)]">
                  <td className="px-4 py-3">
                    <Link className="underline-offset-2 hover:underline" href={`/customers/${c.id}`}>
                      {customerName(c)}
                    </Link>
                  </td>
                  <td>{c.phone}</td>
                  <td><Badge>{c.preferredLanguage.toUpperCase()}</Badge></td>
                  <td>{c.visitCount}</td>
                  <td>{fmtTime(c.lastContactAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Surface>
    </div>
  );
}
