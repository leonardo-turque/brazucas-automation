"use client";

import { clsx } from "clsx";
import { type ButtonHTMLAttributes, type InputHTMLAttributes, type TextareaHTMLAttributes, type SelectHTMLAttributes, type ReactNode } from "react";

export function cn(...v: Array<string | false | null | undefined>) {
  return clsx(v);
}

export function Button({
  kind = "primary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: "primary" | "ghost" | "danger" | "gold"; size?: "sm" | "md" }) {
  const kinds = {
    primary: "bg-[var(--color-ink)] text-[var(--color-surface)] hover:bg-black",
    gold: "bg-[var(--color-gold)] text-[var(--color-ink)] hover:bg-[var(--color-gold-2)]",
    ghost: "bg-transparent text-[var(--color-ink-soft)] hover:bg-[var(--color-gold-soft)] border border-[var(--color-line-strong)]",
    danger: "bg-[var(--color-danger)] text-white hover:opacity-90",
  };
  const sizes = { sm: "h-8 px-3 text-xs", md: "h-10 px-4 text-sm" };
  return (
    <button
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:opacity-50",
        kinds[kind],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
}

export function IconButton({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      className={cn(
        "inline-flex h-9 w-9 items-center justify-center rounded-lg text-[var(--color-ink-soft)] hover:bg-[var(--color-gold-soft)]",
        className,
      )}
      {...props}
    />
  );
}

export const fieldClass =
  "h-10 w-full rounded-lg border border-[var(--color-line-strong)] bg-[var(--color-surface-2)] px-3 text-sm text-[var(--color-ink)] placeholder:text-[var(--color-muted)]";

export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(fieldClass, props.className)} {...props} />;
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn(fieldClass, "h-28 py-2", props.className)} {...props} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(fieldClass, props.className)} {...props} />;
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="mb-3 block">
      <div className="mb-1.5 text-xs font-medium uppercase tracking-[0.12em] text-[var(--color-muted)]">{label}</div>
      {children}
      {hint ? <div className="mt-1 text-xs text-[var(--color-muted)]">{hint}</div> : null}
    </label>
  );
}

export function Badge({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "gold" | "ok" | "danger" | "warn" }) {
  const map = {
    neutral: "bg-[var(--color-canvas-2)] text-[var(--color-ink-soft)]",
    gold: "bg-[var(--color-gold-soft)] text-[var(--color-warn)]",
    ok: "bg-[rgba(47,107,79,0.12)] text-[var(--color-ok)]",
    danger: "bg-[rgba(155,58,50,0.12)] text-[var(--color-danger)]",
    warn: "bg-[rgba(154,107,36,0.12)] text-[var(--color-warn)]",
  };
  return <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", map[tone])}>{children}</span>;
}

export function Avatar({ name, size = "md" }: { name?: string | null; size?: "sm" | "md" | "lg" }) {
  const initials = (name || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() ?? "")
    .join("");
  const sizes = { sm: "h-8 w-8 text-[10px]", md: "h-10 w-10 text-xs", lg: "h-14 w-14 text-base" };
  return (
    <div className={cn("flex shrink-0 items-center justify-center rounded-full bg-[var(--color-ink)] text-[var(--color-gold-2)]", sizes[size])}>
      {initials || "?"}
    </div>
  );
}

export function EmptyState({ title, body, action }: { title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="font-display text-2xl">{title}</div>
      {body ? <p className="mt-2 max-w-md text-sm text-[var(--color-muted)]">{body}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-lg bg-[var(--color-canvas-2)]", className)} />;
}

export function MetricCard({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div className="rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] p-4 shadow-soft">
      <div className="text-xs uppercase tracking-[0.14em] text-[var(--color-muted)]">{label}</div>
      <div className="mt-2 font-display text-3xl leading-none">{value}</div>
      {hint ? <div className="mt-2 text-xs text-[var(--color-muted)]">{hint}</div> : null}
    </div>
  );
}

export function Surface({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("rounded-2xl border border-[var(--color-line)] bg-[var(--color-surface)] shadow-soft", className)}>{children}</section>;
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="font-display text-3xl md:text-4xl">{title}</h1>
        {subtitle ? <p className="mt-1 text-sm text-[var(--color-muted)]">{subtitle}</p> : null}
      </div>
      {actions}
    </header>
  );
}

export function Switch({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="flex w-full items-center justify-between gap-4 py-3 text-left">
      <span className="text-sm">{label}</span>
      <span className={cn("relative h-6 w-11 rounded-full transition", checked ? "bg-[var(--color-gold)]" : "bg-[var(--color-canvas-2)]")}>
        <span className={cn("absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition", checked ? "left-5" : "left-0.5")} />
      </span>
    </button>
  );
}

export function Dialog({
  open,
  onClose,
  title,
  children,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  wide?: boolean;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal>
      <button className="absolute inset-0 bg-black/40" aria-label="Close" onClick={onClose} />
      <div className={cn("relative z-10 max-h-[92vh] w-full overflow-y-auto rounded-t-2xl bg-[var(--color-surface)] p-5 shadow-soft sm:rounded-2xl", wide ? "sm:max-w-3xl" : "sm:max-w-lg")}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="font-display text-2xl">{title}</h2>
          <IconButton onClick={onClose} aria-label="Close">
            ×
          </IconButton>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Confirm({
  open,
  title,
  body,
  confirmLabel = "Confirm",
  danger,
  onClose,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel?: string;
  danger?: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <p className="mb-5 text-sm text-[var(--color-muted)]">{body}</p>
      <div className="flex justify-end gap-2">
        <Button kind="ghost" onClick={onClose}>
          Cancel
        </Button>
        <Button kind={danger ? "danger" : "primary"} onClick={onConfirm}>
          {confirmLabel}
        </Button>
      </div>
    </Dialog>
  );
}

export function Toast({ text, onDone }: { text: string; onDone: () => void }) {
  return (
    <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-[var(--color-ink)] px-4 py-3 text-sm text-[var(--color-surface)] shadow-soft" role="status">
      {text}
      <button className="ml-3 opacity-70" onClick={onDone}>
        Dismiss
      </button>
    </div>
  );
}

export function Tabs({ value, onChange, items }: { value: string; onChange: (v: string) => void; items: Array<{ id: string; label: string }> }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl bg-[var(--color-canvas-2)] p-1">
      {items.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={cn("rounded-lg px-3 py-1.5 text-sm", value === t.id ? "bg-[var(--color-surface-2)] shadow-soft" : "text-[var(--color-muted)]")}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
