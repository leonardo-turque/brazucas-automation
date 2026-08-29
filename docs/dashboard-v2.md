# Dashboard V2

The owner product is the **operating system for Brazuca's**, not a developer console.

Navigation: Overview, Inbox, Appointments, Calendar, Customers, Services, Team, Knowledge, Analytics, WhatsApp, Settings.

Removed from the owner UI: AI model/provider/base URL/keys, Evolution URL/keys, Redis, RabbitMQ, raw logs, environment variables.

Model and infrastructure stay in `.env`. Operational switches (receptionist on/off, auto-booking, tone, reminders) live in Settings.

Visual language: cream canvas, graphite sidebar, gold as accent. Custom components in `apps/web/src/ui`.

Every owner-editable field writes to PostgreSQL and is read by scheduling, tools, or the orchestrator on the next request.

Command palette: Ctrl/Cmd+K. Create appointment is global.

WhatsApp: Connect → QR → scan → connected, with friendly errors. Mock provider shows a QR and auto-connects after ~12s so the flow can be demonstrated without a phone.

Calendar: day (barbers as columns) / week / month. Drag an appointment onto a time; the server scheduling engine still validates overlaps.

Onboarding checklist on Overview hides once every item is ready.

Visual QA screenshots: `docs/visual-qa/` (`npm run qa:visual` with the dashboard running).
