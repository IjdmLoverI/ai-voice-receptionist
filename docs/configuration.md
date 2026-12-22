# Configuration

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
