import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { HttpAgentClient } from "@/gateway/agent-client";
import { FRAME_BYTES, concat, decode, decodeSample, durationMs, encode, encodeSample, rms, silence, toFrames, tone } from "@/gateway/audio/mulaw";
import { EnergyVad } from "@/gateway/audio/vad";
import { DeepgramStt } from "@/gateway/speech/deepgram";
import { ElevenLabsTts } from "@/gateway/speech/elevenlabs";
import type { SocketLike } from "@/gateway/speech/types";
import {
  TwilioCallControl,
  computeSignature,
  connectStreamTwiml,
  streamToken,
  transferTwiml,
  validateSignature,
  verifyStreamToken,
} from "@/gateway/twilio";

describe("μ-law codec", () => {
  it("matches G.711 reference points", () => {
    expect(encodeSample(0)).toBe(0xff);
    expect(decodeSample(0xff)).toBe(0);
    expect(decodeSample(0x7f)).toBe(0);
    expect(decodeSample(0x00)).toBe(-32124);
    expect(decodeSample(0x80)).toBe(32124);
    expect(encodeSample(32767)).toBe(0x80);
    expect(encodeSample(-32768)).toBe(0x00);
  });

  it("round-trips within the companding error and keeps the sign", () => {
    for (let v = -32000; v <= 32000; v += 97) {
      const back = decodeSample(encodeSample(v));
      expect(Math.sign(back) === Math.sign(v) || Math.abs(v) < 8).toBe(true);
      expect(Math.abs(back - v)).toBeLessThanOrEqual(Math.max(8, Math.abs(v) * 0.07));
    }
  });

  it("is monotonic over the full input range", () => {
    let previous = -Infinity;
    for (let v = -32768; v <= 32767; v += 64) {
      const decoded = decodeSample(encodeSample(v));
      expect(decoded).toBeGreaterThanOrEqual(previous);
      previous = decoded;
    }
  });

  it("encodes buffers, frames and measures level", () => {
    const pcm = new Int16Array([0, 1000, -1000, 20000]);
    expect(Array.from(decode(encode(pcm))).map((v) => Math.sign(v))).toEqual([0, 1, -1, 1]);
    const t = tone(440, 100);
    expect(t.length).toBe(800);
    expect(durationMs(t.length)).toBe(100);
    expect(rms(t)).toBeGreaterThan(2000);
    expect(rms(silence(20))).toBe(0);
    const frames = toFrames(concat([t, silence(10)]));
    expect(frames).toHaveLength(6);
    expect(frames.every((f) => f.length === FRAME_BYTES)).toBe(true);
    expect(frames.at(-1)![FRAME_BYTES - 1]).toBe(0xff);
  });
});

describe("energy VAD", () => {
  it("needs a few loud frames to start and a long pause to end", () => {
    const vad = new EnergyVad({ startFrames: 3, endFrames: 5 });
    expect(vad.push(tone(300, 40))).toBeUndefined();
    expect(vad.push(tone(300, 20))).toBe("start");
    expect(vad.push(silence(80))).toBeUndefined();
    expect(vad.push(silence(20))).toBe("end");
    expect(vad.speaking).toBe(false);
  });
});

describe("Twilio signatures", () => {
  // The example from Twilio's webhook security documentation.
  const url = "https://mycompany.com/myapp.php?foo=1&bar=2";
  const params = { CallSid: "CA1234567890ABCDE", Caller: "+12349013030", Digits: "1234", From: "+12349013030", To: "+18005551212" };

  it("computes the documented signature", () => {
    expect(computeSignature("12345", url, params)).toBe("0/KCTR6DLpKmkAf8muzZqo1nDgQ=");
  });

  it("validates, rejects tampering and tolerates the default port", () => {
    const sig = computeSignature("12345", url, params);
    expect(validateSignature("12345", sig, url, params)).toBe(true);
    expect(validateSignature("12345", sig, url, { ...params, Digits: "9999" })).toBe(false);
    expect(validateSignature("wrong", sig, url, params)).toBe(false);
    expect(validateSignature("12345", undefined, url, params)).toBe(false);
    expect(validateSignature("12345", sig, "https://mycompany.com:443/myapp.php?foo=1&bar=2", params)).toBe(true);
  });

  it("binds media streams to the call with a token", () => {
    const token = streamToken("secret", "CA1");
    expect(verifyStreamToken("secret", "CA1", token)).toBe(true);
    expect(verifyStreamToken("secret", "CA2", token)).toBe(false);
    expect(verifyStreamToken("secret", "CA1", undefined)).toBe(false);
  });

  it("escapes TwiML attributes", () => {
    expect(connectStreamTwiml("wss://x/twilio/media", { from: '"<a&b>' })).toContain('value="&quot;&lt;a&amp;b&gt;"');
    expect(transferTwiml("+15035550101")).toContain("<Dial>+15035550101</Dial>");
  });
});

describe("TwilioCallControl", () => {
  it("redirects a live call with TwiML for transfers and completes it for hang-ups", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("{}", { status: 200 }));
    const control = new TwilioCallControl({ accountSid: "AC1", authToken: "tok", fetch: fetchMock as unknown as typeof fetch });
    await control.transfer("CA9", "+15035550101");
    await control.hangup("CA9");
    expect(fetchMock.mock.calls[0]![0]).toBe("https://api.twilio.com/2010-04-01/Accounts/AC1/Calls/CA9.json");
    expect((fetchMock.mock.calls[0]![1].body as URLSearchParams).get("Twiml")).toContain("<Dial>+15035550101</Dial>");
    expect((fetchMock.mock.calls[1]![1].body as URLSearchParams).get("Status")).toBe("completed");
  });
});

describe("HttpAgentClient", () => {
  it("gives up on an app that never answers", async () => {
    const hanging = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as unknown as typeof fetch;
    const client = new HttpAgentClient({ baseUrl: "http://app.local", fetch: hanging, timeoutMs: 20 });
    await expect(client.turn("c1", { text: "hello" })).rejects.toThrow(/timeout/i);
  }, 2000);
});

class FakeSocket extends EventEmitter implements SocketLike {
  readyState = 0;
  sent: (string | Uint8Array)[] = [];
  constructor(
    readonly url: string,
    readonly headers: Record<string, string>,
  ) {
    super();
  }
  send(data: string | Uint8Array) {
    this.sent.push(data);
  }
  close() {
    this.readyState = 3;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  receive(msg: unknown) {
    this.emit("message", Buffer.from(JSON.stringify(msg)), false);
  }
}

describe("DeepgramStt (mocked socket)", () => {
  const results = (transcript: string, is_final: boolean, speech_final = false) => ({
    type: "Results",
    is_final,
    speech_final,
    channel: { alternatives: [{ transcript }] },
  });

  it("connects with μ-law settings, buffers audio until open and emits partial and final text", () => {
    let socket!: FakeSocket;
    const stt = new DeepgramStt({
      apiKey: "dg-test",
      socketFactory: (url, headers) => (socket = new FakeSocket(url, headers)),
    });
    const events = { onFinal: vi.fn(), onPartial: vi.fn(), onSpeechStarted: vi.fn() };
    const stream = stt.start(events);
    expect(socket.url).toContain("wss://api.deepgram.com/v1/listen?");
    expect(socket.url).toContain("encoding=mulaw");
    expect(socket.url).toContain("sample_rate=8000");
    expect(socket.headers.Authorization).toBe("Token dg-test");

    stream.write(silence(20));
    expect(socket.sent).toHaveLength(0);
    socket.open();
    expect(socket.sent).toHaveLength(1);

    socket.receive({ type: "SpeechStarted" });
    socket.receive(results("next tuesday", false));
    socket.receive(results("next tuesday at three", true));
    socket.receive(results("pm please", true, true));
    expect(events.onSpeechStarted).toHaveBeenCalledOnce();
    expect(events.onPartial).toHaveBeenCalledWith("next tuesday");
    expect(events.onFinal).toHaveBeenCalledWith("next tuesday at three pm please");

    socket.receive(results("hello", true));
    socket.receive({ type: "UtteranceEnd" });
    expect(events.onFinal).toHaveBeenLastCalledWith("hello");

    stream.close();
    expect(socket.sent.at(-1)).toBe(JSON.stringify({ type: "CloseStream" }));
    expect(socket.readyState).toBe(3);
  });
});

describe("ElevenLabsTts (mocked fetch)", () => {
  it("streams μ-law audio chunks from the stream endpoint", async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3]));
        controller.enqueue(new Uint8Array([4, 5]));
        controller.close();
      },
    });
    const fetchMock = vi.fn().mockResolvedValue(new Response(body, { status: 200 }));
    const tts = new ElevenLabsTts({ apiKey: "el-test", voiceId: "voice123", fetch: fetchMock as unknown as typeof fetch });
    const chunks: number[] = [];
    for await (const chunk of tts.synthesize("Hello there", new AbortController().signal)) chunks.push(...chunk);
    expect(chunks).toEqual([1, 2, 3, 4, 5]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.elevenlabs.io/v1/text-to-speech/voice123/stream?output_format=ulaw_8000");
    expect(init.headers["xi-api-key"]).toBe("el-test");
    expect(JSON.parse(init.body)).toEqual({ text: "Hello there", model_id: "eleven_flash_v2_5" });
  });

  it("fails loudly on an API error", async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response("nope", { status: 401 }));
    const tts = new ElevenLabsTts({ apiKey: "bad", voiceId: "v", fetch: fetchMock as unknown as typeof fetch });
    const consume = async () => {
      for await (const chunk of tts.synthesize("x", new AbortController().signal)) void chunk;
    };
    await expect(consume()).rejects.toThrow(/401/);
  });
});
