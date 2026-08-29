import { z } from "zod";

export const QUEUES = {
  inbound: "brazucas.whatsapp.inbound",
  aggregate: "brazucas.conversation.aggregate",
  ai: "brazucas.ai.process",
  outbound: "brazucas.whatsapp.outbound",
  reminders: "brazucas.appointments.reminders",
  followups: "brazucas.appointments.followups",
  notifications: "brazucas.notifications",
} as const;

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];

export const inboundJobSchema = z.object({
  jobId: z.string(),
  correlationId: z.string(),
  conversationId: z.string().uuid(),
  customerId: z.string().uuid(),
  messageId: z.string().uuid(),
  providerMessageId: z.string().nullable(),
});
export type InboundWhatsAppJob = z.infer<typeof inboundJobSchema>;

export const aggregateJobSchema = z.object({
  jobId: z.string(),
  correlationId: z.string(),
  conversationId: z.string().uuid(),
  turnVersion: z.number().int(),
  silentUntil: z.number(),
});
export type ConversationReadyJob = z.infer<typeof aggregateJobSchema>;

export const aiJobSchema = z.object({
  jobId: z.string(),
  correlationId: z.string(),
  conversationId: z.string().uuid(),
  turnVersion: z.number().int(),
});
export type AIProcessingJob = z.infer<typeof aiJobSchema>;

export const outboundJobSchema = z.object({
  jobId: z.string(),
  correlationId: z.string(),
  messageId: z.string().uuid(),
  conversationId: z.string().uuid(),
});
export type OutboundWhatsAppJob = z.infer<typeof outboundJobSchema>;

export const reminderJobSchema = z.object({
  jobId: z.string(),
  correlationId: z.string(),
  notificationJobId: z.string().uuid(),
  appointmentId: z.string().uuid(),
  reminderType: z.string(),
});
export type ReminderJob = z.infer<typeof reminderJobSchema>;

export type JobPayload =
  | InboundWhatsAppJob
  | ConversationReadyJob
  | AIProcessingJob
  | OutboundWhatsAppJob
  | ReminderJob;

export function newJobIds(correlationId?: string) {
  const jobId = crypto.randomUUID();
  return { jobId, correlationId: correlationId ?? jobId };
}
