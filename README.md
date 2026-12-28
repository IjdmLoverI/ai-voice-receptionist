# AI Voice Receptionist

An AI phone receptionist for a small service business, with a dashboard for the owner. It answers calls, books, moves and cancels appointments, takes messages, transfers to a person and texts a confirmation. The demo business is **Copper Fern Salon**, a fictional hair salon; every name, number and booking is made up.

This is my own portfolio project, not client work. It runs with no API keys in a deterministic demo mode, and switches to Claude or OpenAI, Twilio, Deepgram, ElevenLabs and Google Calendar with environment variables.

![Browser call in progress, with the live transcript, latency per turn and the tool-call timeline](docs/screenshots/call-page.png)

## Try it

You need Docker. Nothing else.

```bash
docker compose up
```

Open <http://localhost:3204>. There is no login in demo mode. Click **Try a call** and type, for example, "I'd like to book a beard trim". The call then shows up in the call log, the calendar and the SMS outbox. Data resets every 24 hours.

## What it does

- **Browser calls.** Hold the mic button (Web Speech API) or type. The reply is spoken; talk or type while it speaks to interrupt it.
- **Phone calls.** A Twilio Media Streams gateway connects Deepgram, the agent and ElevenLabs, with barge-in, transfers and signed webhooks. A built-in simulator plays a whole call with no account.
- **Real booking rules.** Business hours, service durations and buffers, staff skills and days off, lead time, holidays, time zones and DST. It never double-books, even with concurrent requests.
- **Tool calling.** Nine tools (availability, book, move, cancel, message, transfer and more). The LLM and the demo brain call the same tools.
- **Dashboard.** Call log with outcome and summary, transcripts with a tool timeline and latency per turn, a week calendar, messages, the SMS outbox and settings.
- **Vapi and Retell export.** The same assistant as JSON; its tools call this app.

| Call log | Transcript and tool timeline |
| --- | --- |
| ![Call log](docs/screenshots/call-log.png) | ![Transcript](docs/screenshots/transcript.png) |

## How it works

```mermaid
flowchart LR
  B[Browser call page] --> W[Next.js app :3204]
  P[Phone caller] --> T[Twilio] --> G[Telephony gateway :3214] --> W
  W --> A[Agent]
  A --> BR{Brain: demo NLU or Claude / OpenAI}
  BR --> TB[Tools: scheduling, FAQ, SMS, calendar]
  TB --> DB[(JSON store)]
```

`src/core` is plain TypeScript (agent, brains, tools, scheduling, NLU, store). `src/app` is the Next.js 16 app. `src/gateway` is the Twilio gateway. More: [architecture](docs/architecture.md), [telephony](docs/telephony.md), [Vapi and Retell](docs/vapi-retell.md).

## Tech

TypeScript, Next.js 16, React 19, Zod, Luxon, Tailwind. Vitest and Playwright for tests. Docker image on Node 22 Alpine, running as a non-root user.

## Development

Node 22 or newer:

```bash
npm ci
npm run dev                  # http://localhost:3204
npm run simulate:call        # a phone call without a phone, with the dev server running
```

## Tests

```bash
npm run lint
npm run typecheck
npm test                     # unit and integration (Vitest)
npm run e2e                  # Playwright: accessibility, booking flows, layout at 10 window widths
```

- **Unit:** scheduling edge cases (DST, buffers, closures, concurrency), NLU tables, tool handlers, conversation flows, Twilio signatures, the μ-law codec, VAD, the speech and LLM adapters with mocked networks, exports and demo limits.
- **Integration:** a simulated Twilio call end to end: signed webhook, WebSocket audio, barge-in, booking, SMS and hang-up.
- **End to end:** booking by text then checking the log, calendar and outbox; axe accessibility checks on every page; a layout test from 320 to 1920 px wide.

CI runs all of this, builds the image and starts it with `docker compose up` as a smoke test.

## Limits

- The demo brain understands the salon's own services and common phrasing, not open conversation. Use Claude or OpenAI for that.
- Data lives in one JSON file. For a real salon, replace `JsonFileStore` with a database behind the same `Store` interface.
- Browser speech depends on the browser (Chrome works best). Typing always works.
- Before you add live keys, set `ADMIN_PASSWORD`: it puts the dashboard and settings behind a login. Browser calls stay on the demo brain unless `WEB_CALLS_LIVE=true`. See [configuration](docs/configuration.md#password).
- Live providers (Twilio, Deepgram, ElevenLabs, Google Calendar) are tested against mocks, not against real accounts.

## More

[Configuration and environment variables](docs/configuration.md) · [Hosting the public demo](docs/demo-hosting.md) · [License: MIT](LICENSE)
