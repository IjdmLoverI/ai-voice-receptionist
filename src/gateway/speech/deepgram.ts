import { OPEN, defaultSocketFactory, type SocketFactory, type SttEvents, type SttProvider, type SttStream } from "./types";

export interface DeepgramOptions {
  apiKey: string;
  model?: string;
  language?: string;
  /** Silence (ms) that ends an utterance on Deepgram's side. */
  endpointingMs?: number;
  socketFactory?: SocketFactory;
  keepAliveMs?: number;
}

interface DeepgramMessage {
  type?: string;
  is_final?: boolean;
  speech_final?: boolean;
  channel?: { alternatives?: { transcript?: string }[] };
}

/** Streaming speech-to-text over Deepgram's live WebSocket API, fed with Twilio's μ-law audio as is. */
export class DeepgramStt implements SttProvider {
  readonly name = "deepgram";
  private readonly factory: SocketFactory;

  constructor(private readonly options: DeepgramOptions) {
    this.factory = options.socketFactory ?? defaultSocketFactory;
  }

  url(): string {
    const params = new URLSearchParams({
      encoding: "mulaw",
      sample_rate: "8000",
      channels: "1",
      model: this.options.model ?? "nova-3",
      language: this.options.language ?? "en-US",
      interim_results: "true",
      endpointing: String(this.options.endpointingMs ?? 300),
      utterance_end_ms: "1000",
      vad_events: "true",
      smart_format: "true",
      punctuate: "true",
    });
    return `wss://api.deepgram.com/v1/listen?${params}`;
  }

  start(events: SttEvents): SttStream {
    const socket = this.factory(this.url(), { Authorization: `Token ${this.options.apiKey}` });
    const pending: Uint8Array[] = [];
    let committed = "";
    let lastSent = Date.now();
    let closed = false;

    const flush = () => {
      const text = committed.trim();
      committed = "";
      if (text) events.onFinal(text);
    };

    socket.on("open", () => {
      for (const chunk of pending.splice(0)) socket.send(chunk);
    });
    socket.on("message", (data, isBinary) => {
      if (isBinary) return;
      let msg: DeepgramMessage;
      try {
        msg = JSON.parse(data.toString()) as DeepgramMessage;
      } catch {
        return;
      }
      if (msg.type === "SpeechStarted") {
        events.onSpeechStarted?.();
        return;
      }
      if (msg.type === "UtteranceEnd") {
        flush();
        return;
      }
      if (msg.type !== "Results") return;
      const transcript = msg.channel?.alternatives?.[0]?.transcript?.trim() ?? "";
      if (msg.is_final) {
        if (transcript) committed = `${committed} ${transcript}`;
        if (msg.speech_final) flush();
        else if (committed.trim()) events.onPartial?.(committed.trim());
      } else if (transcript) {
        events.onPartial?.(`${committed} ${transcript}`.trim());
      }
    });
    socket.on("error", (error) => events.onError?.(error));

    // Deepgram closes idle streams after about ten seconds without audio.
    const keepAlive = setInterval(() => {
      if (socket.readyState === OPEN && Date.now() - lastSent > (this.options.keepAliveMs ?? 8000)) {
        socket.send(JSON.stringify({ type: "KeepAlive" }));
        lastSent = Date.now();
      }
    }, 2000);
    keepAlive.unref?.();

    return {
      write(mulaw) {
        if (closed) return;
        if (socket.readyState === OPEN) {
          socket.send(mulaw);
          lastSent = Date.now();
        } else {
          pending.push(mulaw);
        }
      },
      close() {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        if (socket.readyState === OPEN) socket.send(JSON.stringify({ type: "CloseStream" }));
        socket.close();
      },
    };
  }
}
