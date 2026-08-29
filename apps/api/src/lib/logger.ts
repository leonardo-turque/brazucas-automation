type Level = "debug" | "info" | "warn" | "error";

const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function currentLevel(): Level {
  const raw = (process.env.LOG_LEVEL ?? "info").toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") return raw;
  return "info";
}

export type LogFields = {
  requestId?: string;
  conversationId?: string;
  customerId?: string;
  appointmentId?: string;
  providerMessageId?: string;
  [key: string]: unknown;
};

function write(level: Level, msg: string, fields?: LogFields) {
  if (order[level] < order[currentLevel()]) return;
  const rec: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    msg,
  };
  if (fields) {
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      const lk = k.toLowerCase();
      if (lk.includes("secret") || lk.includes("password") || lk.includes("apikey") || lk.includes("authorization")) {
        continue;
      }
      rec[k] = v;
    }
  }
  const line = JSON.stringify(rec);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export const log = {
  debug: (msg: string, fields?: LogFields) => write("debug", msg, fields),
  info: (msg: string, fields?: LogFields) => write("info", msg, fields),
  warn: (msg: string, fields?: LogFields) => write("warn", msg, fields),
  error: (msg: string, fields?: LogFields) => write("error", msg, fields),
};
