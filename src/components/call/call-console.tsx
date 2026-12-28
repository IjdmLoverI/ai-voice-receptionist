"use client";

import { ArrowRight, Mic, MicOff, PhoneCall, PhoneOff, Send, Volume2, VolumeX } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CallOutcome, CallStatus, ToolEvent, Turn, VoiceSettings } from "@/core/domain/types";
import { Badge, buttonClass } from "../ui";
import { ToolTimeline } from "./tool-timeline";
import { TranscriptBubble } from "./transcript-bubble";
import { estimatedSpeechMs, pickVoice, recognizerCtor, useSpeechSupport, type Recognizer } from "./speech";

type Phase = "idle" | "connecting" | "live" | "ended";
type Activity = "idle" | "listening" | "thinking" | "speaking";

export interface UiTurn extends Turn {
  pending?: boolean;
}

interface Metrics {
  turnId: string;
  sttMs?: number;
  roundTripMs?: number;
  ttsStartMs?: number;
}

interface Speaking {
  turnId: string;
  text: string;
  charIndex: number;
}

const ACTIVITY_LABEL: Record<Activity, string> = {
  idle: "Your turn: hold the mic button or type",
  listening: "Listening…",
  thinking: "Fern is thinking…",
  speaking: "Fern is speaking. Talk or type to interrupt",
};

export function CallConsole({
  businessName,
  voice,
  brainLabel,
  suggestions,
}: {
  businessName: string;
  voice: VoiceSettings;
  brainLabel: string;
  suggestions: string[];
}) {
  const support = useSpeechSupport();
  const [phase, setPhase] = useState<Phase>("idle");
  const [activity, setActivity] = useState<Activity>("idle");
  const [callId, setCallId] = useState<string>();
  const [turns, setTurns] = useState<UiTurn[]>([]);
  const [events, setEvents] = useState<ToolEvent[]>([]);
  const [interim, setInterim] = useState("");
  const [draft, setDraft] = useState("");
  const [ttsOn, setTtsOn] = useState(true);
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string>();
  const [ending, setEnding] = useState<{ status: CallStatus; outcome?: CallOutcome }>();
  const [startedAt, setStartedAt] = useState<number>();
  const [elapsed, setElapsed] = useState(0);

  const speakingRef = useRef<Speaking | null>(null);
  const interruptionRef = useRef<{ turnId: string; heardChars: number } | undefined>(undefined);
  const metricsRef = useRef<Metrics | undefined>(undefined);
  const recognizerRef = useRef<Recognizer | null>(null);
  const heardRef = useRef({ final: "", interim: "" });
  const releasedAtRef = useRef(0);
  const pressRef = useRef({ downAt: 0, ignoreUp: false });
  const finishTimerRef = useRef<number | undefined>(undefined);
  const scrollRef = useRef<HTMLDivElement>(null);
  const callIdRef = useRef<string | undefined>(undefined);
  const phaseRef = useRef<Phase>("idle");
  const sendRef = useRef<(text: string, sttMs?: number) => Promise<void>>(async () => {});

  useEffect(() => {
    phaseRef.current = phase;
    callIdRef.current = callId;
  }, [phase, callId]);

  useEffect(() => {
    if (phase !== "live" || !startedAt) return;
    const id = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAt) / 1000)), 1000);
    return () => window.clearInterval(id);
  }, [phase, startedAt]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" });
  }, [turns, interim]);

  useEffect(() => {
    const onHide = () => {
      if (phaseRef.current === "live" && callIdRef.current) {
        navigator.sendBeacon(`/api/calls/${callIdRef.current}/hangup`, new Blob([JSON.stringify({})], { type: "application/json" }));
      }
    };
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      window.speechSynthesis?.cancel();
      recognizerRef.current?.abort();
    };
  }, []);

  const takeMetrics = useCallback((): Metrics | undefined => {
    const m = metricsRef.current;
    metricsRef.current = undefined;
    return m;
  }, []);

  const finishCall = useCallback(
    async (id: string, info: { status: CallStatus; outcome?: CallOutcome }) => {
      // A late speech or timer callback of the previous call must not end the new one.
      if (callIdRef.current !== id) return;
      window.clearTimeout(finishTimerRef.current);
      setPhase("ended");
      setActivity("idle");
      setEnding(info);
      const metrics = takeMetrics();
      if (metrics) {
        await fetch(`/api/calls/${id}/hangup`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ metrics }) }).catch(() => undefined);
      }
    },
    [takeMetrics],
  );

  /** Stops the agent mid-sentence and remembers how much the caller heard. */
  const bargeIn = useCallback(() => {
    const s = speakingRef.current;
    if (!s) return;
    speakingRef.current = null;
    window.speechSynthesis?.cancel();
    const heard = s.text.slice(0, s.charIndex).trim();
    interruptionRef.current = { turnId: s.turnId, heardChars: s.charIndex };
    setTurns((list) => list.map((t) => (t.id === s.turnId ? { ...t, interrupted: true, heardText: heard } : t)));
    setActivity("idle");
  }, []);

  const speak = useCallback(
    (turn: Turn, receivedAt: number, then?: () => void) => {
      const done = () => {
        if (speakingRef.current?.turnId === turn.id) speakingRef.current = null;
        // With the voice off the reply goes straight from "thinking" to the caller's turn.
        setActivity((a) => (a === "speaking" || a === "thinking" ? "idle" : a));
        then?.();
      };
      if (!ttsOn || !("speechSynthesis" in window)) {
        done();
        return;
      }
      const utterance = new SpeechSynthesisUtterance(turn.text);
      const v = pickVoice(voice.browserVoice);
      if (v) utterance.voice = v;
      utterance.lang = v?.lang ?? "en-US";
      utterance.rate = voice.rate;
      utterance.pitch = voice.pitch;
      speakingRef.current = { turnId: turn.id, text: turn.text, charIndex: 0 };
      utterance.onstart = () => {
        if (metricsRef.current?.turnId === turn.id) metricsRef.current.ttsStartMs = Math.round(performance.now() - receivedAt);
        setTurns((list) =>
          list.map((t) => (t.id === turn.id && t.latency ? { ...t, latency: { ...t.latency, ttsStartMs: Math.round(performance.now() - receivedAt) } } : t)),
        );
      };
      utterance.onboundary = (e) => {
        if (speakingRef.current?.turnId === turn.id) speakingRef.current.charIndex = e.charIndex + (e.charLength ?? 0);
      };
      let finished = false;
      const finishOnce = () => {
        if (finished) return;
        finished = true;
        done();
      };
      utterance.onend = finishOnce;
      utterance.onerror = finishOnce;
      window.speechSynthesis.cancel();
      window.speechSynthesis.speak(utterance);
      setActivity("speaking");
      // Some environments never fire onend (no audio device); don't leave the call hanging.
      window.setTimeout(() => {
        if (speakingRef.current?.turnId === turn.id) speakingRef.current.charIndex = turn.text.length;
        finishOnce();
      }, estimatedSpeechMs(turn.text, voice.rate));
    },
    [ttsOn, voice],
  );

  const startCall = useCallback(async () => {
    setError(undefined);
    setPhase("connecting");
    setTurns([]);
    setEvents([]);
    setEnding(undefined);
    window.clearTimeout(finishTimerRef.current);
    setCallId(undefined);
    callIdRef.current = undefined;
    try {
      const res = await fetch("/api/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ channel: "web" }) });
      if (res.status === 429) {
        setPhase("idle");
        setError(((await res.json()) as { message: string }).message);
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { callId: string; greeting: Turn };
      setCallId(data.callId);
      callIdRef.current = data.callId;
      setStartedAt(Date.now());
      setElapsed(0);
      setPhase("live");
      setTurns([data.greeting]);
      metricsRef.current = { turnId: data.greeting.id };
      speak(data.greeting, performance.now());
    } catch {
      setPhase("idle");
      setError("Couldn't connect the call. Is the server running?");
    }
  }, [speak]);

  const send = useCallback(
    async (text: string, sttMs?: number) => {
      const id = callIdRef.current;
      const said = text.trim();
      if (!id || !said || phaseRef.current !== "live") return;
      if (speakingRef.current) bargeIn();
      const interruption = interruptionRef.current;
      interruptionRef.current = undefined;
      const metrics = takeMetrics();
      const tempId = `pending-${Date.now()}`;
      setTurns((list) => [...list, { id: tempId, role: "caller", text: said, at: new Date().toISOString(), pending: true }]);
      setActivity("thinking");
      setError(undefined);
      const t0 = performance.now();
      try {
        const res = await fetch(`/api/calls/${id}/turns`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: said, interruption, metrics }),
        });
        const roundTripMs = Math.round(performance.now() - t0);
        if (res.status === 409) {
          setTurns((list) => list.filter((t) => t.id !== tempId));
          await finishCall(id, { status: "completed" });
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as {
          callerTurn: Turn;
          agentTurn: Turn;
          events: ToolEvent[];
          ended: boolean;
          status: CallStatus;
          outcome?: CallOutcome;
        };
        const agentTurn: UiTurn = { ...data.agentTurn, latency: { ...data.agentTurn.latency!, roundTripMs, sttMs } };
        setTurns((list) => [...list.filter((t) => t.id !== tempId), data.callerTurn, agentTurn]);
        setEvents((list) => [...list, ...data.events]);
        metricsRef.current = { turnId: data.agentTurn.id, roundTripMs, sttMs };
        const receivedAt = performance.now();
        if (data.ended) {
          const finish = () => void finishCall(id, { status: data.status, outcome: data.outcome });
          finishTimerRef.current = window.setTimeout(finish, estimatedSpeechMs(agentTurn.text, voice.rate) + 1500);
          speak(agentTurn, receivedAt, finish);
        } else {
          speak(agentTurn, receivedAt);
        }
      } catch {
        setTurns((list) => list.map((t) => (t.id === tempId ? { ...t, pending: false } : t)));
        setActivity("idle");
        setError("That message didn't go through. Try again.");
      }
    },
    [bargeIn, finishCall, speak, takeMetrics, voice.rate],
  );

  useEffect(() => {
    sendRef.current = send;
  }, [send]);

  const hangUp = useCallback(async () => {
    bargeIn();
    recognizerRef.current?.abort();
    window.clearTimeout(finishTimerRef.current);
    const id = callIdRef.current;
    setPhase("ended");
    setActivity("idle");
    if (!id) return;
    const res = await fetch(`/api/calls/${id}/hangup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ metrics: takeMetrics() }),
    }).catch(() => undefined);
    const data = res?.ok ? ((await res.json()) as { status: CallStatus; outcome?: CallOutcome }) : undefined;
    setEnding(data ?? { status: "completed" });
  }, [bargeIn, takeMetrics]);

  const startListening = useCallback(() => {
    const Ctor = recognizerCtor();
    if (!Ctor || phaseRef.current !== "live" || recognizerRef.current) return;
    bargeIn();
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = true;
    heardRef.current = { final: "", interim: "" };
    rec.onresult = (event) => {
      let interimText = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i]!;
        if (result.isFinal) heardRef.current.final += `${result[0].transcript} `;
        else interimText += result[0].transcript;
      }
      heardRef.current.interim = interimText;
      setInterim(`${heardRef.current.final}${interimText}`.trim());
    };
    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setError("Microphone access is blocked. You can type your reply instead.");
      else if (event.error !== "no-speech" && event.error !== "aborted") setError(`Speech recognition error: ${event.error}. Typing still works.`);
    };
    rec.onend = () => {
      recognizerRef.current = null;
      setListening(false);
      setInterim("");
      const said = `${heardRef.current.final}${heardRef.current.interim}`.trim();
      if (said) void sendRef.current(said, releasedAtRef.current ? Math.round(performance.now() - releasedAtRef.current) : undefined);
      else setActivity((a) => (a === "listening" ? "idle" : a));
    };
    recognizerRef.current = rec;
    releasedAtRef.current = 0;
    try {
      rec.start();
      setListening(true);
      setActivity("listening");
    } catch {
      recognizerRef.current = null;
    }
  }, [bargeIn]);

  const stopListening = useCallback(() => {
    releasedAtRef.current = performance.now();
    recognizerRef.current?.stop();
  }, []);

  // Hold to talk, or tap once to start and once to stop.
  const pressStart = () => {
    if (recognizerRef.current) {
      stopListening();
      pressRef.current.ignoreUp = true;
      return;
    }
    pressRef.current = { downAt: performance.now(), ignoreUp: false };
    startListening();
  };
  const pressEnd = () => {
    if (pressRef.current.ignoreUp) return;
    if (performance.now() - pressRef.current.downAt > 350) stopListening();
  };

  const live = phase === "live";
  const minutes = `${String(Math.floor(elapsed / 60)).padStart(2, "0")}:${String(elapsed % 60).padStart(2, "0")}`;
  const statusText = phase === "idle" ? "Ready to call" : phase === "connecting" ? "Connecting…" : phase === "live" ? `Connected · ${minutes}` : "Call ended";

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_360px]">
      <section
        aria-labelledby="call-heading"
        className="flex min-h-[600px] flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)] lg:h-[calc(100dvh-210px)] lg:max-h-[900px]"
      >
        <div className="flex flex-wrap items-center gap-3 border-b border-line px-5 py-4">
          <div className="relative grid size-11 place-items-center rounded-full bg-copper text-white dark:text-canvas" aria-hidden="true">
            {live && activity === "listening" && <span className="absolute inset-0 rounded-full bg-copper animate-pulse-ring" />}
            <PhoneCall className="relative size-5" />
          </div>
          <div className="mr-auto min-w-0">
            <h2 id="call-heading" className="truncate font-semibold">
              {businessName}
            </h2>
            <p className="font-mono text-xs text-muted" data-testid="call-status">
              {statusText}
            </p>
          </div>
          <Badge tone="plum">{brainLabel}</Badge>
          {support.tts && (
            <button
              type="button"
              className={buttonClass.ghost}
              onClick={() => {
                if (ttsOn) bargeIn();
                setTtsOn((v) => !v);
              }}
              aria-pressed={ttsOn}
            >
              {ttsOn ? <Volume2 className="size-4" aria-hidden="true" /> : <VolumeX className="size-4" aria-hidden="true" />}
              Voice {ttsOn ? "on" : "off"}
            </button>
          )}
          {live ? (
            <button type="button" onClick={() => void hangUp()} className={`${buttonClass.secondary} border-rose/40 text-rose`}>
              <PhoneOff className="size-4" aria-hidden="true" />
              Hang up
            </button>
          ) : (
            <button type="button" onClick={() => void startCall()} disabled={phase === "connecting"} className={buttonClass.primary}>
              <PhoneCall className="size-4" aria-hidden="true" />
              {phase === "ended" ? "Call again" : "Start call"}
            </button>
          )}
        </div>

        <div
          ref={scrollRef}
          tabIndex={0}
          className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-canvas/40 px-4 py-5 sm:px-6"
          role="log"
          aria-label="Live transcript"
          aria-live="polite"
        >
          {phase === "idle" && turns.length === 0 && (
            <div className="mx-auto max-w-md py-16 text-center">
              <p className="text-lg font-semibold">Call the salon&apos;s AI receptionist</p>
              <p className="mt-2 text-sm text-muted">
                Ask about hours or prices, book a haircut, move or cancel an appointment, leave a message, or ask for a person. Everything is fictional; texts land in the
                demo outbox.
              </p>
              <button type="button" onClick={() => void startCall()} className={`${buttonClass.primary} mt-6`}>
                <PhoneCall className="size-4" aria-hidden="true" />
                Start call
              </button>
            </div>
          )}
          {turns.map((turn) => (
            <TranscriptBubble key={turn.id} turn={turn} pending={turn.pending} />
          ))}
          {interim && (
            <div className="flex justify-end">
              <p className="max-w-[80%] rounded-2xl rounded-br-md border border-dashed border-copper/50 px-4 py-2.5 text-sm text-muted italic">{interim}</p>
            </div>
          )}
          {ending && (
            <div className="rounded-xl border border-line bg-surface p-4 text-sm" role="status">
              <p className="font-semibold">
                {ending.status === "transferred" ? "Transferred to the front desk (demo: no real phone call is placed)." : "Call ended."}
              </p>
              {callId && (
                <Link href={`/calls/${callId}`} className="mt-1 inline-flex items-center gap-1 font-medium text-copper underline-offset-4 hover:underline">
                  Open the transcript, summary and tool timeline <ArrowRight className="size-4" aria-hidden="true" />
                </Link>
              )}
            </div>
          )}
        </div>

        <div className="border-t border-line px-4 py-4 sm:px-6">
          {live && (
            <div className="mb-3 flex flex-wrap gap-2" role="group" aria-label="Try saying">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void send(s)}
                  className="rounded-full border border-line bg-surface px-3 py-1 text-xs text-muted transition-colors hover:border-copper hover:text-ink"
                >
                  {s}
                </button>
              ))}
            </div>
          )}
          <p className="mb-2 text-xs text-muted" role="status">
            {live ? ACTIVITY_LABEL[activity] : phase === "ended" ? "The call has ended." : "Start the call to talk."}
          </p>
          {error && (
            <p className="mb-2 text-sm text-rose" role="alert">
              {error}
            </p>
          )}
          <div className="flex items-center gap-3">
            {support.stt ? (
              <button
                type="button"
                disabled={!live}
                aria-pressed={listening}
                aria-label={listening ? "Stop talking" : "Hold to talk"}
                onPointerDown={(e) => {
                  e.preventDefault();
                  pressStart();
                }}
                onPointerUp={pressEnd}
                onPointerLeave={() => listening && pressEnd()}
                onKeyDown={(e) => {
                  if ((e.key === " " || e.key === "Enter") && !e.repeat) {
                    e.preventDefault();
                    pressStart();
                  }
                }}
                onKeyUp={(e) => {
                  if (e.key === " " || e.key === "Enter") pressEnd();
                }}
                className={`relative grid size-14 shrink-0 place-items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  listening ? "bg-copper text-white dark:text-canvas" : "bg-ink text-canvas hover:bg-copper"
                }`}
              >
                {listening && <span className="absolute inset-0 rounded-full bg-copper animate-pulse-ring" aria-hidden="true" />}
                {listening ? <MicOff className="relative size-6" aria-hidden="true" /> : <Mic className="relative size-6" aria-hidden="true" />}
              </button>
            ) : (
              <p className="max-w-40 text-xs text-muted">This browser has no speech recognition. Type instead.</p>
            )}
            <form
              className="flex min-w-0 flex-1 gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const text = draft;
                setDraft("");
                void send(text);
              }}
            >
              <label htmlFor="caller-input" className="sr-only">
                Type what you would say
              </label>
              <input
                id="caller-input"
                value={draft}
                onChange={(e) => {
                  if (speakingRef.current && e.target.value.length > draft.length) bargeIn();
                  setDraft(e.target.value);
                }}
                disabled={!live}
                autoComplete="off"
                placeholder={live ? "Type what you'd say…" : "Start the call first"}
                className="min-w-0 flex-1 rounded-lg border border-line bg-canvas px-3 py-2.5 text-sm placeholder:text-muted focus:border-copper focus:outline-none disabled:opacity-60"
              />
              <button type="submit" disabled={!live || !draft.trim()} className={buttonClass.primary}>
                <Send className="size-4" aria-hidden="true" />
                <span className="sr-only sm:not-sr-only">Send</span>
              </button>
            </form>
          </div>
        </div>
      </section>

      <ToolTimeline events={events} live={live} />
    </div>
  );
}
