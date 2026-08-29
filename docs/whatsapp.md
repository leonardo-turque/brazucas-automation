# WhatsApp

## Provider adapter

Application code speaks `WhatsAppProvider` only.

| `WHATSAPP_PROVIDER` | Class | When |
|---|---|---|
| `mock` | `MockWhatsAppProvider` | local/dev/tests |
| `evo-go` | `EvolutionCompatibleProvider` | preferred production |
| `evolution` | same class, Evolution API paths | fallback |

Inbound Evolution/Evo Go JSON is normalized in `normalize.ts` into `NormalizedInboundMessage`. Raw Baileys structs do not leak into CRM or AI.

## Webhook

`POST /webhooks/whatsapp`

Security: header `apikey`, `x-api-key`, or `x-webhook-secret` must match `WEBHOOK_SECRET` or `EVOLUTION_API_KEY` when configured.

Idempotency: `processed_provider_events (provider, event_id)` unique. Duplicates return `{ duplicate: true }` and do not reply or book again.

Also unique on `messages.provider_message_id`.

## Flows implemented

- QR / connect / disconnect from the dashboard
- Inbound text (and media metadata)
- Outbound text (human or AI)
- Delivery/read status when the provider sends updates
- Quoted message ids when present
- Reconnect: `ensureInstance` + `connect` on API boot for non-mock providers
- Per-conversation debounce then AI
- Human takeover blocks automatic replies

## Evo Go operations

1. `docker compose --profile whatsapp up -d evolution`
2. Open `http://localhost:8080/manager/login` and complete **free** license activation
3. In the dashboard: WhatsApp → Connect / refresh QR
4. Point instance webhook to `https://<your-api>/webhooks/whatsapp`

Evo Go env in Compose stores its own data in database `evogo` on the same Postgres (not mixed with shop data). Message persistence in Evo Go is off.

## Mock inbound (non-production)

`POST /backend/api/dev/inbound` with `{ "jid": "1555…", "text": "…", "name": "Alex" }` while logged in.
