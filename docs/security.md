# Security

- Dashboard sessions: httpOnly, SameSite=Lax, Secure in production, scrypt password hashes, 14-day server-side sessions
- Login rate limit (`AUTH_RATE_LIMIT_*`)
- Helmet, CORS allowlist (`APP_URL`)
- Zod validation on mutating routes
- SQL via parameterized postgres.js / Drizzle — no string-built queries for user input
- Webhook shared secret
- AI tools scoped to the current customer; no arbitrary SQL
- Customer content treated as untrusted
- Internal knowledge never sent to the model
- API keys only in env; dashboard shows `apiKeyConfigured: true/false`
- Audit log for booking edits, AI/business setting changes, takeovers, customer delete
- Do not commit `.env`

## Privacy

Owners can view, export (`GET /api/customers/:id/export`), and delete a customer (`DELETE`, admin). Retention policies can be added later without changing the message schema.
