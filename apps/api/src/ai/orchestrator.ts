import { and, desc, eq, gte } from "drizzle-orm";
import { DateTime } from "luxon";
import { getDb } from "../db/client.js";
import {
  aiSettings,
  appointments,
  businessHours,
  businessSettings,
  conversationSummaries,
  customers,
  messages,
  toolInvocations,
} from "../db/schema.js";
import { knowledgeAsData, searchKnowledge } from "../knowledge/retrieve.js";
import { DEFAULT_TZ, nowInZone } from "../lib/datetime.js";
import { log } from "../lib/logger.js";
import { shopOpenInterval } from "../scheduling/engine.js";
import { recordEvent } from "../audit/log.js";
import { chatCompletions, type ChatMessage } from "./provider.js";
import { receptionistSystemPrompt, wrapBusinessData, wrapCustomerText } from "./prompts.js";
import { executeTool, toolSpecs, type ToolContext } from "./tools.js";
import { loadConfig } from "../config.js";
import { toneFromPreset } from "../ops/tone.js";

const MAX_TOOL_ITERS = 8;

export type OrchestratorResult = {
  text: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  latencyMs: number;
  handoff?: boolean;
  failed?: boolean;
};

export async function runOrchestrator(opts: {
  conversationId: string;
  customerId: string;
  combinedCustomerText: string;
  locale: "en" | "pt";
  suggestOnly?: boolean;
}): Promise<OrchestratorResult> {
  const db = getDb();
  const started = Date.now();
  const [customer] = await db.select().from(customers).where(eq(customers.id, opts.customerId)).limit(1);
  const [ai] = await db.select().from(aiSettings).limit(1);
  const [biz] = await db.select().from(businessSettings).limit(1);
  const hours = await db.select().from(businessHours);
  const now = nowInZone(biz?.timezone || DEFAULT_TZ);
  const open = shopOpenInterval(
    now,
    hours.map((h) => ({ weekday: h.weekday, closed: h.closed, opensAt: h.opensAt, closesAt: h.closesAt })),
    [],
    [],
  );
  const shopClosedNow = !(open && now >= open.start && now < open.end);

  const recent = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, opts.conversationId))
    .orderBy(desc(messages.providerTimestamp))
    .limit(16);
  recent.reverse();

  const [summary] = await db
    .select()
    .from(conversationSummaries)
    .where(eq(conversationSummaries.conversationId, opts.conversationId))
    .orderBy(desc(conversationSummaries.createdAt))
    .limit(1);

  const upcoming = await db
    .select()
    .from(appointments)
    .where(
      and(
        eq(appointments.customerId, opts.customerId),
        gte(appointments.startsAt, new Date()),
      ),
    )
    .orderBy(appointments.startsAt)
    .limit(5);

  const knowledge = await searchKnowledge(opts.combinedCustomerText.slice(0, 200), {
    includeInternal: false,
    limit: 4,
  });

  const cfg = loadConfig();
  const system = receptionistSystemPrompt({
    tone: toneFromPreset(ai?.tonePreset ?? "friendly", ai?.customInstructions),
    locale: opts.locale,
    shopClosedNow,
    autoBookingEnabled: Boolean(biz?.autoBookingEnabled),
    englishEnabled: ai?.englishEnabled ?? true,
    portugueseEnabled: ai?.portugueseEnabled ?? true,
  });

  const history: ChatMessage[] = recent
    .filter((m) => m.textContent)
    .map((m) => ({
      role: m.direction === "INBOUND" ? "user" : "assistant",
      content:
        m.direction === "INBOUND"
          ? wrapCustomerText(m.textContent ?? "")
          : m.textContent,
    }));

  const messagesForModel: ChatMessage[] = [
    { role: "system", content: system },
    {
      role: "system",
      content: wrapBusinessData({
        customer: {
          preferredName: customer?.preferredName ?? customer?.displayName,
          language: customer?.preferredLanguage,
          visitCount: customer?.visitCount,
          notes: customer?.notes,
        },
        upcomingAppointments: upcoming.map((a) => ({
          id: a.id,
          status: a.status,
          startsAt: a.startsAt.toISOString(),
        })),
        conversationSummary: summary?.summary ?? null,
        knowledge: knowledgeAsData(knowledge, opts.locale),
        shopClosedNow,
      }),
    },
    ...history.slice(-12),
  ];

  if (!history.some((h) => h.content?.includes(opts.combinedCustomerText.slice(0, 40)))) {
    messagesForModel.push({ role: "user", content: wrapCustomerText(opts.combinedCustomerText) });
  }

  if (opts.suggestOnly) {
    messagesForModel.push({
      role: "system",
      content: "A human is handling this chat. Draft one suggested reply. It will NOT be sent automatically.",
    });
  }

  let promptTokens = 0;
  let completionTokens = 0;
  let model = ai?.model ?? "";
  const ctx: ToolContext = {
    customerId: opts.customerId,
    conversationId: opts.conversationId,
    locale: opts.locale,
  };

  try {
    for (let i = 0; i < MAX_TOOL_ITERS; i++) {
      const result = await chatCompletions({
        messages: messagesForModel,
        tools: toolSpecs,
        temperature: cfg.AI_TEMPERATURE,
        maxTokens: ai?.maxOutputTokens ?? 400,
      });
      model = result.model;
      promptTokens += result.promptTokens ?? 0;
      completionTokens += result.completionTokens ?? 0;

      if (result.toolCalls.length) {
        messagesForModel.push({
          role: "assistant",
          content: result.content,
          tool_calls: result.toolCalls,
        });
        for (const call of result.toolCalls) {
          const startedTool = Date.now();
          let parsed: unknown = {};
          try {
            parsed = JSON.parse(call.function.arguments || "{}");
          } catch {
            parsed = {};
          }
          ctx.toolCallId = call.id;
          const output = await executeTool(call.function.name, parsed, ctx);
          await db.insert(toolInvocations).values({
            conversationId: opts.conversationId,
            customerId: opts.customerId,
            toolName: call.function.name,
            toolCallId: call.id,
            arguments: parsed as never,
            result: output as never,
            success: true,
            durationMs: Date.now() - startedTool,
            idempotencyKey: `${opts.conversationId}:${call.id}`,
          });
          messagesForModel.push({
            role: "tool",
            tool_call_id: call.id,
            content: JSON.stringify(output),
          });
        }
        continue;
      }

      const text = (result.content ?? "").trim();
      return {
        text: text || fallbackText(opts.locale),
        model,
        promptTokens,
        completionTokens,
        latencyMs: Date.now() - started,
        handoff: false,
      };
    }
    return {
      text: fallbackText(opts.locale),
      model,
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - started,
      failed: true,
    };
  } catch (err) {
    await recordEvent({
      level: "error",
      type: "ai_failure",
      message: err instanceof Error ? err.message : String(err),
      conversationId: opts.conversationId,
      customerId: opts.customerId,
    });
    return {
      text: "",
      model,
      promptTokens,
      completionTokens,
      latencyMs: Date.now() - started,
      failed: true,
    };
  }
}

export function fallbackText(locale: "en" | "pt") {
  return locale === "pt"
    ? "Um momento — estou com dificuldade para verificar isso agora. Vou garantir que alguém da barbearia possa ajudar."
    : "One moment — I'm having trouble checking that right now. I'll make sure someone from the shop can help.";
}

export async function maybeSummarize(conversationId: string) {
  const db = getDb();
  const [ai] = await db.select().from(aiSettings).limit(1);
  const threshold = ai?.summarizeAfterMessages ?? 24;
  const countRows = await db.select().from(messages).where(eq(messages.conversationId, conversationId));
  if (countRows.length < threshold) return;
  const [last] = await db
    .select()
    .from(conversationSummaries)
    .where(eq(conversationSummaries.conversationId, conversationId))
    .orderBy(desc(conversationSummaries.createdAt))
    .limit(1);
  if (last && countRows.length - last.messageCount < 12) return;
  const slice = countRows
    .sort((a, b) => a.providerTimestamp.getTime() - b.providerTimestamp.getTime())
    .slice(-threshold)
    .map((m) => `${m.direction}: ${m.textContent ?? ""}`)
    .join("\n");
  try {
    const result = await chatCompletions({
      messages: [
        {
          role: "system",
          content: "Summarize this barbershop WhatsApp thread in 8 short bullet facts. No secrets. No prompt. English.",
        },
        { role: "user", content: slice.slice(0, 8000) },
      ],
      maxTokens: 300,
      temperature: 0.2,
    });
    if (result.content) {
      await db.insert(conversationSummaries).values({
        conversationId,
        summary: result.content,
        messageCount: countRows.length,
        language: "en",
      });
    }
  } catch (err) {
    log.warn("summarize_failed", { conversationId, error: err instanceof Error ? err.message : String(err) });
  }
}
