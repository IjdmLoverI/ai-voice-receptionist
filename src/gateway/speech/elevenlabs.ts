import type { TtsProvider } from "./types";

export interface ElevenLabsOptions {
  apiKey: string;
  voiceId: string;
  model?: string;
  fetch?: typeof fetch;
  baseUrl?: string;
}

/**
 * Streaming text-to-speech from ElevenLabs, asked for μ-law 8 kHz so the bytes
 * go straight into Twilio media frames without resampling.
 */
export class ElevenLabsTts implements TtsProvider {
  readonly name = "elevenlabs";
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: ElevenLabsOptions) {
    this.fetchImpl = options.fetch ?? fetch;
  }

  async *synthesize(text: string, signal: AbortSignal): AsyncIterable<Uint8Array> {
    const base = this.options.baseUrl ?? "https://api.elevenlabs.io";
    const url = `${base}/v1/text-to-speech/${encodeURIComponent(this.options.voiceId)}/stream?output_format=ulaw_8000`;
    const res = await this.fetchImpl(url, {
      method: "POST",
      headers: { "xi-api-key": this.options.apiKey, "Content-Type": "application/json", Accept: "audio/basic" },
      body: JSON.stringify({ text, model_id: this.options.model ?? "eleven_flash_v2_5" }),
      signal,
    });
    if (!res.ok || !res.body) throw new Error(`ElevenLabs returned ${res.status}`);
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value?.length) yield value;
      }
    } finally {
      reader.releaseLock();
    }
  }
}
