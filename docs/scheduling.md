# Scheduling

Timezone: **America/Los_Angeles**. Instants stored as `timestamptz` (UTC).

Relative phrases (`tomorrow`, `sexta`, `às 16h`, `in two hours`) are parsed in `lib/datetime.ts` against shop local time. The LLM must still call `get_available_slots` for real openings.

A slot is valid only if:

- shop hours (plus special hours / holidays)
- barber hours
- service duration **is known** (minutes > 0, bookable)
- full duration fits before close
- no overlap with appointments, breaks, time off, blocked ranges
- min-notice and buffers from business settings

**Automatic booking stays off** until:

- durations are owner-verified
- a bookable barber with hours exists
- WhatsApp + AI are configured
- `autoBookingEnabled` is turned on in Business Settings

`computeReadiness()` gates `create_appointment` for WhatsApp.

## Statuses

PENDING, CONFIRMED, COMPLETED, CANCELLED, NO_SHOW

Sources: WHATSAPP, DASHBOARD, MANUAL
