# Using the receptionist on Vapi or Retell

Many businesses already run their phone agent on a hosted platform. The same assistant exports to both: the prompt, the greeting, the business tools as server URLs on this app, and the platforms' own transfer and end-call tools. Bookings, texts and messages made through those platforms land in this dashboard, because the tools run here.

## Export

- From the dashboard: **Settings → Export the assistant** downloads `vapi-assistant.json` or `retell-agent.json` built from the current settings.
- From the command line: `npm run export:assistant -- --app-url https://your-app.example.com` writes both files to `exports/`.
- Examples generated from the demo business are in [`docs/examples`](examples).

The tool secret is always a placeholder (`<TOOLS_SECRET>`). Replace it in the platform UI with the value of `TOOLS_SECRET` you set on the app.

## Tool endpoints

| Platform | Endpoint | Request | Response |
| --- | --- | --- | --- |
| Vapi | `POST /api/integrations/vapi/tools` | Vapi `tool-calls` server message (`message.toolCallList[]`) | `{ "results": [{ "toolCallId", "result" }] }` |
| Retell | `POST /api/integrations/retell/tools/<tool>` | `{ "name", "args", "call" }` | the tool's JSON output |
| Anything else | `POST /api/tools/<tool>` | the tool input as JSON | the tool's JSON output |

Authentication: send the shared secret as Vapi's server secret (`x-vapi-secret`), an `X-Tool-Secret` header, or `Authorization: Bearer <secret>`. Without `TOOLS_SECRET`, only non-production builds accept tool calls.

The caller's number from the platform (`call.customer.number` on Vapi, `call.from_number` on Retell) is passed to the tools as caller ID, so `find_appointments` works without asking for the number.

## Vapi

1. Create an assistant from the JSON (Vapi dashboard → Assistants → import, or `POST https://api.vapi.ai/assistant` with the file as the body).
2. Set the `server.secret` of each function tool to your `TOOLS_SECRET`.
3. Pick the voice: the command-line export uses `ELEVENLABS_VOICE_ID`; without it, and in the dashboard download, the ElevenLabs voice id from Settings is used.
4. Check the model. The export names Claude Opus 5.5; choose whichever model your Vapi account offers.
5. Attach a phone number to the assistant.

## Retell

1. Create the LLM first (`POST https://api.retellai.com/create-retell-llm` with the `llm` object). Note the returned `llm_id`.
2. Create the agent with the `agent` object, replacing `llm_id` and `voice_id`.
3. Set the `X-Tool-Secret` header value on each custom function. If your Retell plan has no custom headers, verify Retell's `x-retell-signature` instead (not implemented in this demo).
4. Check the model name against Retell's current list; the export uses `gpt-4.1`.

## What stays in this app

Platform calls don't create call records in this dashboard yet (only their bookings, texts and messages do). Adding Vapi's `end-of-call-report` or Retell's call webhooks would bring their transcripts into the call log.

Field names follow the platforms' public APIs at the time of writing; check them against the current docs before importing.
