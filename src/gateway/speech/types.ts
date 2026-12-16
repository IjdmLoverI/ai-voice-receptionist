import WebSocket from "ws";

export interface SttEvents {
  /** Text so far for the current utterance (not final). */
  onPartial?(text: string): void;
  /** A finished utterance: the caller stopped talking. */
  onFinal(text: string): void;
  /** The caller started talking; used for barge-in. */
  onSpeechStarted?(): void;
  onError?(error: Error): void;
}

export interface SttStream {
  /** μ-law 8 kHz audio from the caller. */
  write(mulaw: Uint8Array): void;
  close(): void;
}

export interface SttProvider {
  readonly name: string;
  start(events: SttEvents): SttStream;
}

export interface TtsProvider {
  readonly name: string;
  /** μ-law 8 kHz audio for the text, streamed in chunks as it is generated. */
  synthesize(text: string, signal: AbortSignal): AsyncIterable<Uint8Array>;
}

/** The subset of a `ws` WebSocket the adapters use, so tests can pass a fake. */
export interface SocketLike {
  readonly readyState: number;
  send(data: string | Uint8Array): void;
  close(code?: number, reason?: string): void;
  on(event: "open", listener: () => void): unknown;
  on(event: "message", listener: (data: WebSocket.RawData, isBinary: boolean) => void): unknown;
  on(event: "close", listener: (code: number) => void): unknown;
  on(event: "error", listener: (error: Error) => void): unknown;
}

export type SocketFactory = (url: string, headers: Record<string, string>) => SocketLike;

export const defaultSocketFactory: SocketFactory = (url, headers) => new WebSocket(url, { headers });

export const OPEN = 1;
