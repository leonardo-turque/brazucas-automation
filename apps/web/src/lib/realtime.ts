export function subscribeRealtime(onEvent: (event: string, data: unknown) => void) {
  const es = new EventSource("/backend/realtime/events", { withCredentials: true });
  const bounce = (type: string) => {
    es.addEventListener(type, (ev) => {
      try {
        onEvent(type, JSON.parse((ev as MessageEvent).data || "{}"));
      } catch {
        onEvent(type, {});
      }
    });
  };
  [
    "message.new",
    "message.status",
    "conversation.state",
    "conversation.suggestion",
    "appointment.changed",
    "whatsapp.status",
    "notification.new",
    "ai.event",
    "hello",
    "ping",
  ].forEach(bounce);
  return () => es.close();
}
