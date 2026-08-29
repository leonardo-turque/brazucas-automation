# Deployment

## Development

```bash
cp .env.example .env
# set SESSION_SECRET (32+ chars) and SEED_ADMIN_PASSWORD
docker compose up -d postgres redis rabbitmq
# Host port 5433 maps to Postgres 5432 in the container.
# Redis 6380, RabbitMQ 5673 (management 127.0.0.1:15673).
npm run db:migrate
npm run db:seed
npm run db:seed:dev   # optional fake customers; sets is_synthetic=true
npm run dev:api
npm run dev:web
```

Dashboard: http://localhost:3000  
API health: http://localhost:4000/health

Login: `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` (change immediately).

## Production (Compose)

1. Fill `.env` with real `SESSION_SECRET`, `DATABASE_URL` (compose overrides host to `postgres`), `AI_*`, `EVOLUTION_API_KEY`.
2. Do **not** expose PostgreSQL publicly. Remove the `ports: ["5433:5432"]` mapping on the VPS (dev compose includes it for convenience).
3. Put TLS in front of ports 3000/4000 (Caddy/nginx). Set `APP_URL` and `API_URL` to https URLs. `TRUST_PROXY=true`. `WEBHOOK_PUBLIC_URL=https://api.example.com/webhooks/whatsapp`.
4. Start:

```bash
docker compose up -d postgres redis rabbitmq api worker web
docker compose --profile whatsapp up -d evolution
```

5. Activate the Evo Go community license in the Evolution manager once.
6. Dashboard → WhatsApp → connect QR with the shop phone.
7. Confirm service durations, then enable automatic booking.

Production images: `docker compose build`.

## PostgreSQL backup

Recommended: daily dump, keep 7–14 copies off-box.

Backup:

```bash
docker compose exec -T postgres pg_dump -U brazucas -d brazucas -Fc > backup-$(date +%Y%m%d).dump
```

Restore:

```bash
docker compose exec -T postgres pg_restore -U brazucas -d brazucas --clean --if-exists < backup-YYYYMMDD.dump
```

Windows PowerShell: use `Get-Date -Format yyyyMMdd` instead of `date`.

Evo Go database `evogo` can be dumped the same way if you want session restore; the shop can also re-scan QR.

## Resource notes

Typical small VPS:

- Postgres 256–384 MB
- API ~150–300 MB
- Next.js ~150–250 MB
- Evo Go ~200–512 MB (much less than Evolution API Node)

Keep `DATABASE_MAX_CONNECTIONS=10`. Do not enable RabbitMQ/MinIO/Redis.
