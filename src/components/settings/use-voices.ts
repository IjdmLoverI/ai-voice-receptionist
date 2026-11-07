"use client";

import { useSyncExternalStore } from "react";

let cache: { key: string; names: string[] } = { key: "", names: [] };
const EMPTY: string[] = [];

function snapshot(): string[] {
  const voices = window.speechSynthesis?.getVoices() ?? [];
  const names = voices.filter((v) => v.lang.toLowerCase().startsWith("en")).map((v) => `${v.name}`);
  const key = names.join("|");
  if (key !== cache.key) cache = { key, names };
  return cache.names;
}

function subscribe(onChange: () => void): () => void {
  const synth = window.speechSynthesis;
  if (!synth) return () => {};
  synth.addEventListener("voiceschanged", onChange);
  return () => synth.removeEventListener("voiceschanged", onChange);
}

/** English `speechSynthesis` voice names; they load asynchronously in most browsers. */
export function useEnglishVoices(): string[] {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
