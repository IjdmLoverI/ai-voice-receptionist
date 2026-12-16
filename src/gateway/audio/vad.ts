import { FRAME_BYTES, rms } from "./mulaw";

export interface VadOptions {
  /** RMS on the 16-bit scale above which a frame counts as speech. */
  threshold?: number;
  /** Consecutive speech frames before "speech started" (3 x 20 ms). */
  startFrames?: number;
  /** Consecutive quiet frames before "speech ended" (25 x 20 ms). */
  endFrames?: number;
}

export type VadEvent = "start" | "end" | undefined;

/**
 * Energy-based voice activity detection with hysteresis. Good enough to detect
 * barge-in on a phone line; recognition itself is left to the STT provider.
 */
export class EnergyVad {
  private readonly threshold: number;
  private readonly startFrames: number;
  private readonly endFrames: number;
  private loud = 0;
  private quiet = 0;
  speaking = false;

  constructor(options: VadOptions = {}) {
    this.threshold = options.threshold ?? 900;
    this.startFrames = options.startFrames ?? 3;
    this.endFrames = options.endFrames ?? 25;
  }

  /** Feed one or more frames of μ-law audio; returns a transition if one happened. */
  push(mulaw: Uint8Array): VadEvent {
    let event: VadEvent;
    for (let i = 0; i < mulaw.length; i += FRAME_BYTES) {
      const level = rms(mulaw.subarray(i, i + FRAME_BYTES));
      if (level >= this.threshold) {
        this.loud++;
        this.quiet = 0;
        if (!this.speaking && this.loud >= this.startFrames) {
          this.speaking = true;
          event = "start";
        }
      } else {
        this.quiet++;
        this.loud = 0;
        if (this.speaking && this.quiet >= this.endFrames) {
          this.speaking = false;
          event = "end";
        }
      }
    }
    return event;
  }

  reset(): void {
    this.loud = 0;
    this.quiet = 0;
    this.speaking = false;
  }
}
