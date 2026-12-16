import { concat, silence, tone } from "../audio/mulaw";
import { EnergyVad } from "../audio/vad";
import type { SttEvents, SttProvider, SttStream, TtsProvider } from "./types";

/**
 * Demo speech-to-text for simulations and tests: it cannot understand audio, so
 * it detects utterances with the energy VAD and returns the next line of a script.
 */
export class ScriptedStt implements SttProvider {
  readonly name = "scripted";

  constructor(private readonly lines: string[]) {}

  start(events: SttEvents): SttStream {
    const vad = new EnergyVad({ endFrames: 15 });
    const lines = [...this.lines];
    return {
      write(mulaw) {
        const event = vad.push(mulaw);
        if (event === "start") events.onSpeechStarted?.();
        if (event === "end") {
          const line = lines.shift();
          if (line) events.onFinal(line);
        }
      },
      close() {},
    };
  }
}

/** Demo text-to-speech: a short tone per word, so frames, marks and barge-in run for real. */
export class ToneTts implements TtsProvider {
  readonly name = "tone";

  constructor(private readonly msPerWord = 90) {}

  async *synthesize(text: string, signal: AbortSignal): AsyncIterable<Uint8Array> {
    const words = text.split(/\s+/).filter(Boolean);
    // Yield a few words at a time, like a streaming provider would.
    for (let i = 0; i < words.length; i += 4) {
      if (signal.aborted) return;
      const chunk = words.slice(i, i + 4).map((w, j) => concat([tone(180 + ((w.length * 23 + j * 17) % 90), this.msPerWord, 5000), silence(20)]));
      yield concat(chunk);
      await new Promise((r) => setTimeout(r, 1));
    }
  }
}
