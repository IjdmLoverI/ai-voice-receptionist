"use client";

import { useSyncExternalStore } from "react";

/** Minimal typing for the Web Speech API recogniser (not in TypeScript's DOM lib). */
export interface Recognizer {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

type RecognizerCtor = new () => Recognizer;

export function recognizerCtor(): RecognizerCtor | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as { SpeechRecognition?: RecognizerCtor; webkitSpeechRecognition?: RecognizerCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const noop = () => () => {};

/** Browser speech support, read without a state update in an effect. */
export function useSpeechSupport(): { stt: boolean; tts: boolean } {
  const stt = useSyncExternalStore(noop, () => Boolean(recognizerCtor()), () => false);
  const tts = useSyncExternalStore(noop, () => typeof window !== "undefined" && "speechSynthesis" in window, () => false);
  return { stt, tts };
}

export function pickVoice(preferred: string | null): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  if (preferred) {
    const exact = voices.find((v) => v.name === preferred);
    if (exact) return exact;
  }
  const english = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));
  return (
    english.find((v) => /natural|neural/i.test(v.name) && v.lang === "en-US") ??
    english.find((v) => /google us english|samantha|aria|jenny/i.test(v.name)) ??
    english.find((v) => v.lang === "en-US") ??
    english[0]
  );
}

/** Rough speaking time, used when the browser never reports the end of an utterance (headless, no audio device). */
export function estimatedSpeechMs(text: string, rate: number): number {
  return 1200 + (text.length * 62) / Math.max(0.5, rate);
}
