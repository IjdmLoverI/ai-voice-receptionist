/** G.711 μ-law, the 8 kHz telephone codec Twilio Media Streams use in both directions. */

const BIAS = 0x84;
const CLIP = 32635;

export const SAMPLE_RATE = 8000;
/** Twilio sends and expects 20 ms frames: 160 one-byte samples. */
export const FRAME_BYTES = 160;

export function encodeSample(pcm: number): number {
  let sample = Math.max(-32768, Math.min(32767, Math.round(pcm)));
  const sign = sample < 0 ? 0x80 : 0;
  if (sign) sample = -sample;
  if (sample > CLIP) sample = CLIP;
  sample += BIAS;
  let exponent = 7;
  for (let mask = 0x4000; (sample & mask) === 0 && exponent > 0; mask >>= 1) exponent--;
  const mantissa = (sample >> (exponent + 3)) & 0x0f;
  return ~(sign | (exponent << 4) | mantissa) & 0xff;
}

const DECODE = new Int16Array(256);
for (let i = 0; i < 256; i++) {
  const u = ~i & 0xff;
  const sign = u & 0x80;
  const exponent = (u >> 4) & 0x07;
  const mantissa = u & 0x0f;
  const magnitude = (((mantissa << 3) + BIAS) << exponent) - BIAS;
  DECODE[i] = sign ? -magnitude : magnitude;
}

export function decodeSample(byte: number): number {
  return DECODE[byte & 0xff]!;
}

export function encode(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) out[i] = encodeSample(pcm[i]!);
  return out;
}

export function decode(mulaw: Uint8Array): Int16Array {
  const out = new Int16Array(mulaw.length);
  for (let i = 0; i < mulaw.length; i++) out[i] = DECODE[mulaw[i]!]!;
  return out;
}

/** Root-mean-square level of a μ-law frame on the 16-bit scale. */
export function rms(mulaw: Uint8Array): number {
  if (mulaw.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < mulaw.length; i++) {
    const v = DECODE[mulaw[i]!]!;
    sum += v * v;
  }
  return Math.sqrt(sum / mulaw.length);
}

/** Splits audio into 20 ms frames; the last frame is padded with μ-law silence (0xFF). */
export function toFrames(mulaw: Uint8Array, frameBytes = FRAME_BYTES): Uint8Array[] {
  const frames: Uint8Array[] = [];
  for (let i = 0; i < mulaw.length; i += frameBytes) {
    const frame = new Uint8Array(frameBytes).fill(0xff);
    frame.set(mulaw.subarray(i, i + frameBytes));
    frames.push(frame);
  }
  return frames;
}

export function silence(ms: number): Uint8Array {
  return new Uint8Array(Math.round((ms / 1000) * SAMPLE_RATE)).fill(0xff);
}

export function durationMs(byteLength: number): number {
  return (byteLength / SAMPLE_RATE) * 1000;
}

/** A sine tone as μ-law, used for synthetic test audio and the demo voice. */
export function tone(frequency: number, ms: number, amplitude = 6000): Uint8Array {
  const n = Math.round((ms / 1000) * SAMPLE_RATE);
  const pcm = new Int16Array(n);
  const fade = Math.min(80, Math.floor(n / 4));
  for (let i = 0; i < n; i++) {
    const envelope = Math.min(1, i / fade, (n - 1 - i) / fade);
    pcm[i] = Math.round(Math.sin((2 * Math.PI * frequency * i) / SAMPLE_RATE) * amplitude * Math.max(0, envelope));
  }
  return encode(pcm);
}

export function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
