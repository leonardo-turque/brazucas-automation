import { loadConfig } from "../config.js";
import { log } from "../lib/logger.js";

export type ChatMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  name?: string;
  tool_call_id?: string;
  tool_calls?: ToolCall[];
};

export type ToolCall = {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
};

export type ToolSpec = {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
};

export type ChatResult = {
  content: string | null;
  toolCalls: ToolCall[];
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
};

export async function chatCompletions(input: {
  messages: ChatMessage[];
  tools?: ToolSpec[];
  temperature?: number;
  maxTokens?: number;
  model?: string;
}): Promise<ChatResult> {
  const cfg = loadConfig();
  const model = input.model || cfg.AI_MODEL;
  const started = Date.now();
  if (!cfg.AI_API_KEY) {
    throw new Error("AI_API_KEY is not configured");
  }
  const base = cfg.AI_BASE_URL.replace(/\/$/, "");
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.AI_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/chat/completions`, {
      method: "POST",
      signal: ctrl.signal,
      headers: {
        Authorization: `Bearer ${cfg.AI_API_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: input.temperature ?? 0.4,
        max_tokens: input.maxTokens ?? 400,
        messages: input.messages,
        tools: input.tools,
        tool_choice: input.tools?.length ? "auto" : undefined,
      }),
    });
    const json = (await res.json()) as {
      error?: { message?: string };
      choices?: Array<{ message?: { content?: string | null; tool_calls?: ToolCall[] } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
      model?: string;
    };
    if (!res.ok) {
      throw new Error(json.error?.message ?? `AI HTTP ${res.status}`);
    }
    const msg = json.choices?.[0]?.message;
    return {
      content: msg?.content ?? null,
      toolCalls: msg?.tool_calls ?? [],
      model: json.model ?? model,
      promptTokens: json.usage?.prompt_tokens,
      completionTokens: json.usage?.completion_tokens,
      latencyMs: Date.now() - started,
    };
  } catch (err) {
    log.error("ai_provider_error", { error: err instanceof Error ? err.message : String(err) });
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export async function transcribeAudio(buffer: Buffer, mimeType: string): Promise<string | null> {
  const cfg = loadConfig();
  if (!cfg.TRANSCRIPTION_ENABLED) return null;
  const key = cfg.TRANSCRIPTION_API_KEY || cfg.AI_API_KEY;
  const base = (cfg.TRANSCRIPTION_BASE_URL || cfg.AI_BASE_URL).replace(/\/$/, "");
  if (!key) return null;
  const form = new FormData();
  form.append("model", cfg.TRANSCRIPTION_MODEL);
  form.append("file", new Blob([new Uint8Array(buffer)], { type: mimeType }), "audio.ogg");
  const res = await fetch(`${base}/audio/transcriptions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}` },
    body: form,
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { text?: string };
  return json.text ?? null;
}
