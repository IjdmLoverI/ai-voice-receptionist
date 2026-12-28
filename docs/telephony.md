# Phone calls with Twilio

The web app never touches audio. A small Node service, the **gateway** (`src/gateway`, port 3214), sits between Twilio and the agent:

```
Caller ──PSTN──▶ Twilio ──POST /twilio/voice──▶ gateway ──TwiML <Connect><Stream>──▶ Twilio
Twilio ◀──wss /twilio/media (μ-law 8 kHz, 20 ms frames)──▶ gateway
gateway ──audio──▶ Deepgram (STT) ──text──▶ POST /api/calls/:id/turns (web app, same agent as the browser)
gateway ◀──reply text── web app ; gateway ──text──▶ ElevenLabs (TTS, μ-law 8 kHz) ──frames──▶ Twilio
```

## What happens on a call

1. Twilio calls `POST /twilio/voice`. The gateway checks `X-Twilio-Signature` (HMAC-SHA1 of the URL and sorted form parameters with your auth token) and answers with TwiML that connects the call to `wss://<public host>/twilio/media`. The TwiML passes the caller ID and a per-call token (HMAC of the CallSid) as stream parameters.
2. On the socket's `start` message the gateway verifies that token, so only streams created by our own signed webhook are accepted, then starts the call on the web app (`POST /api/calls`, channel `phone`, authenticated with `GATEWAY_TOKEN`) and speaks the greeting.
3. Caller audio goes to the STT stream. When Deepgram reports the end of an utterance, the text becomes a turn on the web app. The reply goes to TTS; audio returns as 160-byte μ-law frames followed by a `mark` named after the turn.
4. **Barge-in**: if the caller starts talking while a reply is still playing (energy VAD on the inbound frames, or Deepgram's `SpeechStarted`), the gateway sends Twilio a `clear` message, stops TTS, and tells the agent how much of the reply was heard. The transcript shows the reply as interrupted, and the LLM gets a note instead of an edited history.
5. If a turn fails (the web app is down, returns an error or takes longer than 15 seconds), the caller hears a short apology and can try again. After a second failure in a row the gateway says goodbye and hangs up.
6. When the agent calls `transfer_call`, the gateway waits for the goodbye line to finish playing (the mark echo) and then redirects the live call with `<Dial>` through Twilio's REST API. `end_call` hangs up the same way.
7. Each turn records latency: speech end to final transcript, round trip to the agent, and reply to first audio byte. The dashboard shows them per turn.

## Run it

```bash
npm run dev                # web app on :3204
npm run gateway            # gateway on :3214
cloudflared tunnel --url http://localhost:3214   # or: ngrok http 3214
```

Set in the environment of both processes (see `.env.example`):

| Variable | Where to get it |
| --- | --- |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN` | Twilio Console → Account info |
| `TWILIO_PHONE_NUMBER` | A voice- and SMS-capable number you buy in Twilio |
| `GATEWAY_PUBLIC_URL` | The tunnel or host URL, e.g. `https://receptionist-gw.example.com` |
| `GATEWAY_TOKEN` | Any long random string, same value for the app and the gateway |
| `ADMIN_PASSWORD` | A long random password for the dashboard (web app only) |
| `DEEPGRAM_API_KEY` | Deepgram Console → API keys |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID` | ElevenLabs → Profile → API key; Voice library → voice id |

A real line stores callers' names, numbers and transcripts, and the settings hold the number calls are transferred to. `ADMIN_PASSWORD` puts both behind a login; the gateway keeps working with its own token. Without it the pages are open to anyone who can reach the app, and saving settings is refused. See [configuration](configuration.md#password).

In the Twilio Console, open the phone number and set **A call comes in** to *Webhook*, `POST`, `https://<GATEWAY_PUBLIC_URL>/twilio/voice`. Optionally set the status callback to `/twilio/status`.

The gateway needs a host that keeps WebSockets open (a small VM, Fly.io, Railway, Render). Vercel functions cannot hold the media socket; the dashboard itself can stay on Vercel and the gateway talks to it over `APP_URL`.

## Without keys: the simulator

```bash
npm run dev            # optional: watch the call land in the dashboard
npm run simulate:call
```

The simulator plays Twilio's side: it signs and posts the voice webhook, opens the media socket from the TwiML, streams synthetic μ-law speech, echoes playback marks, and interrupts the agent once while it lists times. The gateway runs with a scripted STT (it detects utterances with the VAD and returns the next scripted line) and a tone TTS, so every frame, mark and `clear` is real. No call is placed and nothing is sent to Twilio.

The same flow runs as the integration test in `tests/integration/media-stream.test.ts`.

## Swapping providers

`SttProvider` and `TtsProvider` (`src/gateway/speech/types.ts`) are small interfaces. A speech-to-speech provider such as OpenAI Realtime would replace both and the agent loop for a call; the tools and the dashboard stay the same.
