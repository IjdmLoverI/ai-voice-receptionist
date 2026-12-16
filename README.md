# AI Voice Receptionist

An AI phone receptionist for a small service business, with a dashboard for the owner. It answers calls, answers questions, books, moves and cancels appointments, takes messages, transfers to a person and texts a confirmation. The demo business is **Copper Fern Salon**, a fictional hair salon in Portland; every name, number and booking in the demo is made up.

It runs end to end without any API keys (deterministic demo mode), and switches to Claude or OpenAI, Twilio, Deepgram, ElevenLabs and Google Calendar with environment variables.

![Browser call in progress, with the live transcript, latency per turn and the tool-call timeline](docs/screenshots/call-page.png)

## What it does

- **Talk to it in the browser.** Hold the mic button (Web Speech API) or type. The reply is spoken with `speechSynthesis`. Talk or type while it speaks to interrupt it (barge-in); the transcript marks what you actually heard.
- **Or call it on a real number.** A Twilio Media Streams gateway streams μ-law audio to Deepgram, the agent, and ElevenLabs, with barge-in, transfers and signed webhooks. A built-in simulator plays a whole phone call locally with no account.
- **Books for real.** A scheduling engine with business hours, per-service durations and cleanup buffers, staff skills and days off, lead time, a booking horizon, holidays, time zones and DST. It never double-books, even with concurrent requests.
- **Tool calling.** `get_business_info`, `check_availability`, `find_appointments`, `book_appointment`, `reschedule_appointment`, `cancel_appointment`, `take_message`, `transfer_call`, `end_call`. The LLM and the demo brain call exactly the same tools.
- **Texts and calendar.** SMS confirmations through Twilio (or a local outbox in demo mode), and a Google Calendar mirror (or the built-in calendar).
- **Dashboard.** Call log with outcome, duration, sentiment and summary; transcripts with the tool timeline and latency per turn; a week calendar; messages and the SMS outbox; settings for hours, services, greeting, voice and answers.
- **Vapi and Retell export.** The same assistant as JSON for teams that already use those platforms; its tools call this app.

| Call log | Transcript and tool timeline |
| --- | --- |
| ![Call log](docs/screenshots/call-log.png) | ![Transcript](docs/screenshots/transcript.png) |

| Bookings | Settings |
| --- | --- |
| ![Week calendar](docs/screenshots/bookings.png) | ![Settings](docs/screenshots/settings.png) |

## Architecture

```mermaid
flowchart LR
  subgraph Callers
    B[Browser call page<br/>Web Speech STT + speechSynthesis]
    P[Phone caller]
  end
  P -->|PSTN| T[Twilio]
  T -->|POST /twilio/voice<br/>signed webhook| G
  T <-->|Media Streams WebSocket<br/>μ-law 8 kHz| G[Telephony gateway :3214]
  G <-->|audio| DG[Deepgram STT]
  G <-->|text → μ-law| EL[ElevenLabs TTS]
  B -->|/api/calls, /turns| W
  G -->|/api/calls, /turns<br/>GATEWAY_TOKEN| W[Next.js app :3204]
  subgraph Core [Agent core, transport independent]
    A[Agent<br/>call lifecycle, latency, analysis] --> BR{Brain}
    BR --> DM[Demo NLU + dialog policy]
    BR --> CL[Claude / OpenAI<br/>tool-calling loop]
    DM --> TB[Toolbox]
    CL --> TB
    TB --> S[Scheduling engine]
    TB --> KB[FAQ knowledge base]
    TB --> SMS[SMS: Twilio or outbox]
    TB --> CAL[Calendar: Google or local]
    TB --> DB[(JSON store)]
  end
  W --> A
  VR[Vapi / Retell] -->|tool webhooks| W
  W --> D[Dashboard pages]
```

- `src/core` is plain TypeScript with no Next.js imports: the agent, brains, tools, scheduling, NLU, adapters and store. Both the web app and the gateway use it.
- `src/app` is the Next.js 16 app: the call page, the dashboard and the API routes.
- `src/gateway` is the Twilio gateway: TwiML webhook, Media Streams sessions, μ-law codec, VAD, STT/TTS adapters and the call simulator.

More detail: [docs/architecture.md](docs/architecture.md), [docs/telephony.md](docs/telephony.md), [docs/vapi-retell.md](docs/vapi-retell.md).

## Run it locally

Requirements: Node 22 or newer.

```bash
npm ci
npm run dev                  # http://localhost:3204
```

Open **Try a call** and talk or type. The first request seeds a week of fictional calls, bookings and messages into `.data/store.json`. To start over, use *Reset demo data* in Settings or run `npm run seed`.

A phone call without a phone:

```bash
npm run simulate:call        # with `npm run dev` running, the call appears in the log
```

```
Simulated Twilio call -> gateway on :3214 -> agent at http://localhost:3204
  caller: Hi, I'd like to book a beard trim | agent: Beard trim, great choice. What day works best for you?
  caller: Whatever is the first available | agent: On Saturday, November 7 I have noon, 1:30 PM or 3 PM. Which would you like?
  barge-in (stt) after 1/75 chars
  caller: The first one please | agent: Great choice. Just to confirm: shall I book a beard trim with Maya on Saturday, November 7 at noon?
  ...
Agent audio frames: 831, marks played: 7, barge-in clears: 1
```

The real gateway for Twilio: `npm run gateway` (see [docs/telephony.md](docs/telephony.md)).

## Demo mode and real providers

| Part | Demo mode (no keys) | Real provider (set these) |
| --- | --- | --- |
| Conversation | Deterministic NLU: intents, slot extraction and natural dates ("next Tuesday at 3", "the 21st after 2pm"), driving the same tools | Claude (`ANTHROPIC_API_KEY`, default `claude-opus-5-5`) or OpenAI (`OPENAI_API_KEY`) |
| SMS | Saved to the outbox in the dashboard | Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`) |
| Calendar | The built-in bookings calendar | Google Calendar mirror (`GOOGLE_CALENDAR_ID`, service account) |
| Phone line | Browser calls and `npm run simulate:call` | Twilio Voice + gateway (`GATEWAY_PUBLIC_URL`, `GATEWAY_TOKEN`) |
| Phone speech | Scripted STT and tone TTS (simulator) | Deepgram (`DEEPGRAM_API_KEY`) and ElevenLabs (`ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`) |

The sidebar shows which mode is active; Settings lists each integration. Keys are never shown in the UI.

**Model choice.** The default is `claude-opus-5-5` at `low` effort, with server-side refusal fallbacks enabled. For a latency- or cost-sensitive line, set `LLM_MODEL=claude-haiku-5-5` (fastest, cheapest) or `claude-sonnet-5-5`. Voice replies are short, so `LLM_EFFORT=low` is usually right; raise it if the agent handles complicated policies.

## Environment variables

All optional. See [.env.example](.env.example) for the full annotated list.

| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `demo`, `anthropic` or `openai`; unset picks by available key |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | LLM providers |
| `LLM_MODEL`, `LLM_EFFORT` | Model override and Anthropic effort level |
| `DATA_DIR` | Where the JSON store lives (default `.data`, `/tmp/...` on Vercel) |
| `SEED_DEMO_DATA`, `DEMO_RESET`, `SETTINGS_READ_ONLY` | Demo data and public-demo switches |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `SMS_PROVIDER` | Voice, SMS and webhook signatures |
| `GATEWAY_PORT`, `GATEWAY_PUBLIC_URL`, `APP_URL`, `GATEWAY_TOKEN` | Telephony gateway |
| `DEEPGRAM_API_KEY`, `DEEPGRAM_MODEL` | Phone speech-to-text |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL` | Phone text-to-speech |
| `GOOGLE_CALENDAR_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_KEY` | Calendar mirror |
| `TOOLS_SECRET`, `PUBLIC_APP_URL` | Vapi/Retell tool webhooks and exports |

## Tests

```bash
npm run lint
npm run typecheck
npm test                     # unit + integration (Vitest)
npm run e2e                  # Playwright: builds, starts on :3204, runs desktop and mobile
npm run screenshots          # refreshes docs/screenshots from a running app
```

- **Unit:** scheduling edge cases (DST gaps and repeats, overlaps with buffers, outside hours, closures, lead time, concurrency), NLU table tests (intents, slots, dates and times), tool handlers, conversation flows as table tests, Twilio signatures (including Twilio's documented example), the μ-law codec, VAD, the Deepgram and ElevenLabs adapters against mocked sockets and fetch, the Anthropic and OpenAI brains with the network mocked, Google Calendar JWT signing, the Vapi/Retell exports and webhooks, and the demo data replay for every weekday.
- **Integration:** a simulated Twilio Media Streams call end to end: signed webhook, TwiML, WebSocket, μ-law speech, marks, a barge-in `clear`, booking, SMS and hang-up.
- **End to end:** booking by text on the call page, then checking the call log, transcript, calendar and SMS outbox; messages, hang-up, keyboard use, settings; axe checks (no serious or critical issues) on every page, on desktop and a phone viewport.

Playwright uses the bundled Chromium by default; set `PW_CHANNEL=chrome` to use an installed Chrome.

## Deploying

- **Dashboard and browser calls:** any Node host. On Vercel the JSON store lives in `/tmp` and resets on cold starts, which suits a public demo (`SETTINGS_READ_ONLY=true`). For a real salon, swap `JsonFileStore` for a database behind the same `Store` interface.
- **Gateway:** a host that keeps WebSockets open (a small VM, Fly.io, Railway or Render), reachable over HTTPS for Twilio.

## Project layout

```
src/core/        agent, brains (demo + LLM), tools, scheduling, NLU, knowledge base, adapters, store, export
src/app/         Next.js pages and API routes
src/components/  UI, call console, transcript, tool timeline, settings form
src/gateway/     Twilio webhook + Media Streams, μ-law, VAD, STT/TTS adapters, simulator
scripts/         call simulator, assistant export, screenshots
tests/           unit, integration and Playwright e2e
```

## License

MIT, see [LICENSE](LICENSE).
