# Hosting the public demo

The demo needs no keys and no outside service. One small container is enough.

## Run

```bash
docker compose up -d --build        # http://localhost:3204
curl http://localhost:3204/api/health
```

Put it behind HTTPS (Caddy, Cloudflare, a platform proxy) for a public address. The browser mic needs HTTPS outside localhost.

## Memory and disk

- Measured in CI (GitHub Actions, compose smoke job): image 333 MB; idle memory 52 MiB right after start. A 512 MB container limit leaves plenty of room.
- Data is one JSON file in the `demo-data` volume (`/data/store.json`), a few hundred KB.
- The image is built once; the build itself needs about 2 GB of memory.

## Settings for strangers

| Variable | Demo value | Why |
| --- | --- | --- |
| `LLM_PROVIDER` | `demo` | The built-in NLU answers; no model is called, so no bill is possible. |
| `SMS_PROVIDER` | `outbox` | Texts stay in the local outbox, even if Twilio keys exist. |
| `DEMO_RESET_HOURS` | `24` | Rebuilds the fictional data once a day, so visitors' calls and bookings do not stay. |
| `DEMO_RESET` | `true` (set in the compose file) | Shows the "Reset demo data" button. Off by default. |
| `SETTINGS_READ_ONLY` | `true` for a public site | Visitors cannot change the business settings. |
| `RATE_LIMIT_CALLS` | `20` | Call starts per minute for each address. |
| `RATE_LIMIT_TURNS` | `120` | Messages per minute for each address. |

The reset button in Settings shares the call-start limit. Other limits are built in: a message is at most 1000 characters, and the call log keeps the last 300 calls.

Behind a proxy, make sure it replaces `X-Forwarded-For` instead of appending to what the client sent; the rate limit uses the first address in it. Without it, all visitors share one bucket.

## Health check

`GET /api/health` returns `{"ok":true,...}` and is what the container health check calls.
