# Redis

Ephemeral only. If Redis restarts, **no customer message is lost** — those rows already exist in PostgreSQL. Debounce/locks rebuild on the next inbound job.

`REDIS_URL` (Compose: `redis://redis:6379`, host publish `6380:6379`). Empty URL → in-memory fallback for tests/dev.

Memory policy in Compose: `maxmemory 64mb`, `allkeys-lru`, no RDB (`--save ""`) because data is short-lived.

## Keys

| Key | Use |
|---|---|
| `conversation:{id}:fragments` | Message ids in the current burst (TTL ~120s) |
| `conversation:{id}:turn` | Last turn seen in Redis |
| `conversation:{id}:processing` | Distributed lock, 90s PX |

Turn version is also stored on `conversations.turn_version` in Postgres (source of truth for stale-AI cancellation).

Do not put conversation history, customers, or appointments in Redis.
