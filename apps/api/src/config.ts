import { config as loadEnv } from "dotenv";
import { z } from "zod";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { existsSync } from "node:fs";

const here = dirname(fileURLToPath(import.meta.url));
const candidates = [
  resolve(here, "../../../.env"),
  resolve(here, "../../.env"),
  resolve(process.cwd(), ".env"),
  resolve(process.cwd(), "../../.env"),
];
for (const p of candidates) {
  if (existsSync(p)) {
    loadEnv({ path: p });
    break;
  }
}

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.string().default("info"),
  APP_URL: z.string().default("http://localhost:3000"),
  API_URL: z.string().default("http://localhost:4000"),
  API_PORT: z.coerce.number().default(4000),
  SESSION_SECRET: z.string().min(16),
  SEED_ADMIN_EMAIL: z.string().email().default("admin@brazucas.local"),
  SEED_ADMIN_PASSWORD: z.string().min(8).default("change-me-now"),
  SEED_FAKE_CUSTOMERS: z
    .string()
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  DATABASE_URL: z.string().min(1),
  DATABASE_MAX_CONNECTIONS: z.coerce.number().default(10),
  BUSINESS_TIMEZONE: z.string().default("America/Los_Angeles"),
  AI_BASE_URL: z.string().default("https://api.openai.com/v1"),
  AI_API_KEY: z.string().optional().default(""),
  AI_MODEL: z.string().default("gpt-4.1-mini"),
  AI_TEMPERATURE: z.coerce.number().default(0.4),
  AI_TIMEOUT_MS: z.coerce.number().default(45000),
  REDIS_URL: z.string().default(""),
  RABBITMQ_URL: z.string().default(""),
  QUEUE_DRIVER: z.enum(["auto", "rabbitmq", "memory"]).default("auto"),
  WORKER_MODE: z.enum(["embedded", "external"]).default("embedded"),
  MESSAGE_DEBOUNCE_MS: z.coerce.number().int().min(400).max(15000).default(2500),
  QUEUE_MAX_RETRIES: z.coerce.number().int().min(1).max(20).default(8),
  QUEUE_PREFETCH: z.coerce.number().int().min(1).max(50).default(8),
  TRANSCRIPTION_BASE_URL: z.string().optional().default(""),
  TRANSCRIPTION_API_KEY: z.string().optional().default(""),
  TRANSCRIPTION_MODEL: z.string().default("whisper-1"),
  TRANSCRIPTION_ENABLED: z
    .string()
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  WHATSAPP_PROVIDER: z.enum(["mock", "evo-go", "evolution"]).default("mock"),
  EVOLUTION_API_URL: z.string().default("http://localhost:8080"),
  EVOLUTION_API_KEY: z.string().default(""),
  EVOLUTION_INSTANCE: z.string().default("brazucas"),
  WEBHOOK_SECRET: z.string().default(""),
  WEBHOOK_PUBLIC_URL: z.string().default("http://localhost:4000/webhooks/whatsapp"),
  TRUST_PROXY: z
    .string()
    .default("false")
    .transform((v) => v === "true" || v === "1"),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().default(10),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60000),
});

export type AppConfig = z.infer<typeof schema>;

let cached: AppConfig | null = null;

export function loadConfig(): AppConfig {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid environment: ${issues}`);
  }
  cached = parsed.data;
  return cached;
}

export function resetConfig() {
  cached = null;
}
