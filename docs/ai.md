# AI

OpenAI-compatible Chat Completions:

- `AI_BASE_URL` (default OpenAI)
- `AI_API_KEY` (server only)
- `AI_MODEL`

Works with OpenAI, OpenRouter, Caedral, and other `/v1/chat/completions` endpoints.

Dashboard AI settings never display the key. Model override is optional; empty uses the env model.

## Orchestration

The model never touches the database. It may call:

`get_business_information`, `get_services`, `get_service_details`, `get_barbers`, `get_opening_hours`, `get_available_slots`, `create_appointment`, `reschedule_appointment`, `cancel_appointment`, `get_customer_appointments`, `get_customer_profile`, `update_customer_profile`, `search_knowledge`, `request_human_assistance`.

The backend validates arguments, booking rules, customer scoping, and idempotency (`create:{conversation}:{toolCallId}`).

## Context layers

1. Recent messages
2. Conversation summary (generated after long threads; raw messages stay)
3. Customer profile
4. Upcoming appointments
5. Retrieved knowledge (marked as `<business_data>`, not instructions)
6. Business flags (shop closed, auto-booking)

## Language

English default. Portuguese if the customer writes PT. Detection is deterministic (`detectLanguage`), not model-only.

## Prompt injection

Customer text is wrapped in `<customer_message>` as untrusted data. Internal knowledge rows (`internal = true`) are never retrieved for the model. Tools cannot query other customers.

## Failures

If the provider times out, the customer still gets a holding reply and a `system_events` row. Messages are not dropped.

Voice transcription is optional (`TRANSCRIPTION_ENABLED`) and is not required to run the system.
