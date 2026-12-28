# Configuration

All optional. See [.env.example](.env.example) for the full annotated list.

| Variable | Purpose |
| --- | --- |
| `LLM_PROVIDER` | `demo`, `anthropic` or `openai`; unset picks by available key |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | LLM providers |
| `LLM_MODEL`, `LLM_EFFORT` | Model override and Anthropic effort level |
| `ADMIN_PASSWORD` | Password for the dashboard, settings and their API |
| `WEB_CALLS_LIVE`, `WEB_CALLS_PER_DAY` | Live providers for browser calls (off by default), and their daily cap (default 50) |
| `DATA_DIR` | Where the JSON store lives (default `.data`, `/tmp/...` on Vercel) |
| `SEED_DEMO_DATA`, `DEMO_RESET`, `SETTINGS_READ_ONLY` | Demo data and public-demo switches |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`, `SMS_PROVIDER` | Voice, SMS and webhook signatures |
| `GATEWAY_PORT`, `GATEWAY_PUBLIC_URL`, `APP_URL`, `GATEWAY_TOKEN` | Telephony gateway |
| `DEEPGRAM_API_KEY`, `DEEPGRAM_MODEL` | Phone speech-to-text |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL` | Phone text-to-speech |
| `GOOGLE_CALENDAR_ID`, `GOOGLE_SERVICE_ACCOUNT_EMAIL`, `GOOGLE_SERVICE_ACCOUNT_KEY` | Calendar mirror |
| `TOOLS_SECRET`, `PUBLIC_APP_URL` | Vapi/Retell tool webhooks and exports |

## Demo mode and real providers

| Part | Demo mode (no keys) | Real provider (set these) |
| --- | --- | --- |
| Conversation | Deterministic NLU: intents, slot extraction and natural dates ("next Tuesday at 3", "the 21st after 2pm"), driving the same tools | Claude (`ANTHROPIC_API_KEY`, default `claude-opus-5-5`) or OpenAI (`OPENAI_API_KEY`) |
| SMS | Saved to the outbox in the dashboard | Twilio (`TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`) |
| Calendar | The built-in bookings calendar | Google Calendar mirror (`GOOGLE_CALENDAR_ID`, service account) |
| Phone line | Browser calls and `npm run simulate:call` | Twilio Voice + gateway (`GATEWAY_PUBLIC_URL`, `GATEWAY_TOKEN`) |
| Phone speech | Scripted STT and tone TTS (simulator) | Deepgram (`DEEPGRAM_API_KEY`) and ElevenLabs (`ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`) |

The sidebar shows which mode is active; Settings lists each integration. Keys are never shown in the UI.

**Browser calls.** The keys above switch phone calls and platform webhooks to the real providers. Browser calls stay on the demo brain and the SMS outbox, because anyone who can open the page can start one. With `WEB_CALLS_LIVE=true` they use the live model and SMS too, up to `WEB_CALLS_PER_DAY` calls in 24 hours for all visitors together. The count is kept in memory, so a restart clears it.

## Password

Set `ADMIN_PASSWORD` before you add any live key. The browser then asks for it (basic auth, any user name) on every page and on the API behind them. These stay reachable without it:

- `POST /api/calls...` from the gateway, with `GATEWAY_TOKEN`
- `/api/integrations/...` and `/api/tools/...`, with `TOOLS_SECRET`
- `/api/health`

With a live key and no password, saving settings is refused and the start log says so, but the pages themselves stay open. Use a long random password and HTTPS: failed attempts are not limited. For named users or roles, put your own SSO in front.

**Model choice.** The default is `claude-opus-5-5` at `low` effort, with server-side refusal fallbacks enabled. For a latency- or cost-sensitive line, set `LLM_MODEL=claude-haiku-5-5` (fastest, cheapest) or `claude-sonnet-5-5`. Voice replies are short, so `LLM_EFFORT=low` is usually right; raise it if the agent handles complicated policies.
