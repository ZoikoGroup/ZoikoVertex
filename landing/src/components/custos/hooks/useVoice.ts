"use client";

import { useCallback, useEffect, useRef, useState } from "react";

// ─────────────────────────────────────────────────────────────────────────────
// Voice hook for the public-website Custos: browser-only Web Speech API
// (no external services / keys / backend).
//   • Speech-to-text  (SpeechRecognition / webkitSpeechRecognition)
//   • Text-to-speech  (speechSynthesis) — en-GB female voice only, else silent
// Everything degrades gracefully when a capability is missing.
// ─────────────────────────────────────────────────────────────────────────────

// Minimal Web Speech typings (not in the standard DOM lib for webkit prefix).
type SpeechRecognitionResultLike = { isFinal: boolean; 0: { transcript: string } };
type SpeechRecognitionEventLike = { results: ArrayLike<SpeechRecognitionResultLike> };
type SpeechRecognitionErrorEventLike = { error: string };
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

type SpeechWindow = Window & {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
};

export type VoiceRegion = "uk" | "us" | "india";

// A voice is accepted only if its NAME looks female and does NOT look male.
// `\bmale\b` deliberately does not match "Female" (no word boundary inside it).
const FEMALE_RE =
  /\b(female|woman|google uk english female|sonia|libby|hazel|kate|serena|fiona|stephanie|samantha|karen|moira|victoria|aria|jenny|emma|heera|neerja|priya|raveena|kalpana|zira|ava|allison|susan|catherine|amy|clara|olivia|mia)\b/i;
const MALE_RE =
  /\b(male|man|daniel|alex|george|oliver|james|ryan|arthur|thomas|paul|mark|david|john|richard|brian|eric|aaron|guy|gordon|rowan|lee|fred|rishi|prabhat|hemant)\b/i;

// Region → which English accent + which named voices to prefer. The public
// website defaults to "uk" (en-GB British female) per voice policy.
const REGION_VOICE: Record<VoiceRegion, { langs: string[]; nameHints: RegExp; preferred: RegExp[] }> = {
  uk: {
    langs: ["en-GB"],
    nameHints: /UK|United Kingdom|British|England|Great Britain/i,
    preferred: [
      /google uk english female/i,
      /\bsonia\b/i,
      /\blibby\b/i,
      /\bhazel\b/i,
      /\bkate\b/i,
      /\bserena\b/i,
      /\bfiona\b/i,
      /\bstephanie\b/i,
    ],
  },
  us: {
    langs: ["en-US"],
    nameHints: /US|United States|American/i,
    preferred: [/google us english/i, /\bsamantha\b/i, /\baria\b/i, /\bjenny\b/i, /\bemma\b/i, /\bzira\b/i, /\bava\b/i, /\ballison\b/i],
  },
  india: {
    langs: ["en-IN"],
    nameHints: /India|Indian/i,
    preferred: [/google.*english.*india/i, /\bheera\b/i, /\bneerja\b/i, /\bpriya\b/i, /\braveena\b/i, /\bkalpana\b/i],
  },
};

function pickVoice(voices: SpeechSynthesisVoice[], region: VoiceRegion): SpeechSynthesisVoice | null {
  const cfg = REGION_VOICE[region] || REGION_VOICE.uk;
  const langOk = (v: SpeechSynthesisVoice) =>
    cfg.langs.some((l) => (v.lang || "").toLowerCase().startsWith(l.toLowerCase())) ||
    cfg.nameHints.test(v.name || "");
  const isFemale = (v: SpeechSynthesisVoice) => FEMALE_RE.test(v.name || "") && !MALE_RE.test(v.name || "");

  const candidates = (voices || []).filter((v) => langOk(v) && isFemale(v));
  if (!candidates.length) return null; // policy: no match → stay silent, no fallback

  for (const re of cfg.preferred) {
    const hit = candidates.find((v) => re.test(v.name || ""));
    if (hit) return hit;
  }
  return candidates[0];
}

// Strip HTML, URLs, emoji and symbols; keep letters, digits, spaces and ' , . ! ? £ -
function cleanForSpeech(text: string): string {
  if (!text) return "";
  let t = String(text);
  t = t.replace(/<[^>]*>/g, " "); // HTML tags
  t = t.replace(/https?:\/\/[^\s]+/gi, " "); // URLs
  t = t.replace(/\bwww\.[^\s]+/gi, " ");
  t = t.replace(/[^\p{L}\p{N}\s',.!?£-]/gu, " "); // drop emoji/symbols, keep allowed set
  t = t.replace(/\s+/g, " ").trim();
  return t;
}

// The speech engine never hears the Zoiko brand correctly — it comes back as
// "zoicher vertex", "zico vertex", "zeeko" etc. Rewrite the common mishearings
// to the correct spelling so dictation always writes "ZoikoVertex" / "Zoiko".
// Clear nonsense mishearings (incl. a dropped leading "Z" → "ico"/"iko") —
// safe to rewrite wherever they appear.
const BRAND_CORE =
  "zoiko|zoyko|zoico|zoicho|zoicher|zoiker|zocho|zico|zeeko|zeico|zeeco|ziko|zyko|zeko|zoika|zoik|zioco|zeeka|ico|iko|eico|eeko|eeco|oiko|oico|aiko|ikoh|ikor|eyeko";
// Real words and two-word splits ("eco", "echo", "i co") — rewrite ONLY when
// "vertex" follows, so ordinary language ("eco friendly", "I co-operate") is
// left alone.
const BRAND_LOOSE =
  "eco|echo|psycho|sycho|psaiko|syko|psych\\s+o|i\\s+co|e\\s+co|ee\\s+co|zee\\s+co|zy\\s+co|zi\\s+co|oy\\s+co|eye\\s+co|i\\s+ko|zee\\s+ko";
const BRAND_VERTEX_RE = new RegExp(`\\b(?:${BRAND_CORE}|${BRAND_LOOSE})\\s+vertex\\b`, "gi");
const BRAND_WORD_RE = new RegExp(`\\b(?:${BRAND_CORE})\\b`, "gi");
function fixBrandTerms(text: string): string {
  if (!text) return text;
  // "<mishearing> vertex" → the product name first, then any stray brand word.
  return text.replace(BRAND_VERTEX_RE, "ZoikoVertex").replace(BRAND_WORD_RE, "Zoiko");
}

// Why speech-to-text can't run here — returned as a clear, user-facing reason
// so the mic button never silently does nothing. null = good to go.
function sttUnavailableReason(): string | null {
  if (typeof window === "undefined") return "Voice input isn't available here.";
  const w = window as SpeechWindow;
  if (!(w.SpeechRecognition || w.webkitSpeechRecognition)) {
    return "Voice input needs Chrome, Edge or Safari — this browser doesn't support it.";
  }
  // SpeechRecognition + getUserMedia both require a secure context. localhost
  // counts as secure; a plain http:// LAN address (e.g. 192.168.x.x) does not.
  if (window.isSecureContext === false) {
    return "Voice input needs a secure (https) connection — it won't run over plain http.";
  }
  return null;
}

// Turn a getUserMedia / mic failure into actionable copy.
function micPermissionMessage(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || "";
  switch (name) {
    case "NotAllowedError":
    case "SecurityError":
      return "Microphone blocked — allow mic access (address-bar icon), then tap the mic again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
      return "No microphone found — connect one and try again.";
    case "NotReadableError":
    case "TrackStartError":
      return "Microphone is busy in another app — close it and try again.";
    default:
      return "Couldn't start the microphone — check its permission and try again.";
  }
}

// Friendly, actionable copy for SpeechRecognition error codes.
function errorMessage(code: string): string {
  switch (code) {
    case "no-speech":
      return "No speech detected.";
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone blocked — allow mic access in your browser (address-bar icon), then retry.";
    case "audio-capture":
      return "No microphone found — check it's connected and enabled.";
    case "network":
      return "Network error reaching the speech service — check your connection.";
    case "aborted":
      return "Voice input stopped.";
    default:
      return `Mic error: ${code}`;
  }
}

type UseVoiceOptions = {
  onResult?: (text: string) => void;
  // Fires on every interim/partial result while listening, so the text can
  // stream into the input live (not just once the mic stops).
  onLive?: (text: string) => void;
  region?: VoiceRegion;
};

export function useVoice({ onResult, onLive, region = "uk" }: UseVoiceOptions = {}) {
  const [speechSupported, setSpeechSupported] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [status, setStatus] = useState("");
  const [muted, setMuted] = useState(false);
  const [ttsAvailable, setTtsAvailable] = useState(false);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const voiceRef = useRef<SpeechSynthesisVoice | null>(null);
  const statusTimerRef = useRef<number | null>(null);
  const silenceTimerRef = useRef<number | null>(null); // auto-stops after a pause
  const micReadyRef = useRef(false); // mic permission confirmed → skip slow preflight
  const speakingRef = useRef(false); // true while the assistant is speaking (TTS)
  const finalTranscriptRef = useRef(""); // best final transcript for the active mic session

  // Mirrors so the stable callbacks below can read latest state without deps.
  const onResultRef = useRef(onResult);
  const onLiveRef = useRef(onLive);
  const listeningRef = useRef(false);
  const mutedRef = useRef(false);
  useEffect(() => {
    onResultRef.current = onResult;
  }, [onResult]);
  useEffect(() => {
    onLiveRef.current = onLive;
  }, [onLive]);
  useEffect(() => {
    listeningRef.current = isListening;
  }, [isListening]);
  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  const clearStatusLater = useCallback((ms: number) => {
    if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    statusTimerRef.current = window.setTimeout(() => setStatus(""), ms);
  }, []);

  const clearSilenceTimer = useCallback(() => {
    if (silenceTimerRef.current) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
  }, []);

  // In continuous mode the engine keeps every utterance of the session, so a
  // user asking several questions gets one long run-on. Auto-stop the mic once
  // they stop talking: each pause ends the question, delivers it, and the next
  // click starts a clean, empty one.
  //   • Before any speech → a generous window so a slow start isn't cut off.
  //   • After speech is flowing → a short trailing window ends the question.
  const armSilenceTimer = useCallback(
    (ms: number) => {
      clearSilenceTimer();
      silenceTimerRef.current = window.setTimeout(() => {
        silenceTimerRef.current = null;
        try {
          recognitionRef.current?.stop();
        } catch {
          /* already stopped */
        }
      }, ms);
    },
    [clearSilenceTimer],
  );

  // Feature-detect STT once on mount, and learn the mic permission up front so
  // the first tap can skip the (slow) getUserMedia preflight when it's already
  // granted — recognition then starts instantly.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const w = window as SpeechWindow;
    setSpeechSupported(!!(w.SpeechRecognition || w.webkitSpeechRecognition));

    const perms = window.navigator?.permissions;
    if (!perms?.query) return;
    let status: PermissionStatus | null = null;
    perms
      .query({ name: "microphone" } as unknown as PermissionDescriptor)
      .then((st) => {
        status = st;
        micReadyRef.current = st.state === "granted";
        st.onchange = () => {
          micReadyRef.current = st.state === "granted";
        };
      })
      .catch(() => {
        /* Permissions API or 'microphone' name unsupported — fall back to preflight */
      });
    return () => {
      if (status) status.onchange = null;
    };
  }, []);

  // ── Text-to-speech: load + reload the chosen voice (voices arrive async) ──
  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;

    const load = () => {
      const chosen = pickVoice(window.speechSynthesis.getVoices(), region);
      if (chosen) {
        voiceRef.current = chosen;
        setTtsAvailable(true);
      } else if (!voiceRef.current) {
        setTtsAvailable(false);
      }
    };

    load();
    window.speechSynthesis.onvoiceschanged = load;
    return () => {
      if (window.speechSynthesis) window.speechSynthesis.onvoiceschanged = null;
    };
  }, [region]);

  const speak = useCallback((text: string) => {
    if (mutedRef.current) return;
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const voice = voiceRef.current;
    if (!voice) return; // no matching en-GB female voice → stay silent

    const clean = cleanForSpeech(text);
    if (!clean) return;

    // Hard-stop the mic so the recogniser can't hear the assistant's own voice
    // through the speakers (echo / feedback loop). abort() is immediate and
    // discards any pending result, unlike stop().
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort();
      } catch {
        /* already stopped */
      }
    }
    setIsListening(false);

    // Mark TTS active: any speech result that still slips through is ignored
    // (see onresult), and the mic button cancels TTS before it restarts.
    speakingRef.current = true;

    window.speechSynthesis.cancel(); // never let replies overlap
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.voice = voice;
    utterance.lang = voice.lang || "en-GB";
    utterance.rate = 0.9;
    utterance.pitch = 1.06;
    utterance.onend = () => {
      speakingRef.current = false;
    };
    utterance.onerror = () => {
      speakingRef.current = false;
    };
    window.speechSynthesis.speak(utterance);
  }, []);

  // ── Speech-to-text: build the recogniser lazily, reuse one instance ──
  const buildRecognition = useCallback((): SpeechRecognitionLike | null => {
    if (recognitionRef.current) return recognitionRef.current;
    if (typeof window === "undefined") return null;
    const w = window as SpeechWindow;
    const SR = w.SpeechRecognition || w.webkitSpeechRecognition;
    if (!SR) return null;

    const rec = new SR();
    rec.lang = "en-GB";
    // Continuous dictation mode streams interim results in near real-time.
    // In single-utterance mode (false), the engine holds results until it
    // detects a pause and then dumps them, which feels laggy.
    rec.continuous = true;
    rec.interimResults = true; // capture speech progressively, not only on final
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      finalTranscriptRef.current = ""; // fresh session
      setIsListening(true);
      setStatus("🎙️ Listening… speak now");
      armSilenceTimer(8000); // generous: give the user time to start speaking
    };
    // Rebuild the running transcript from ALL results (interim + final) on every
    // event — overwrite, never append — so we always hold the best-so-far text
    // even when the final result is slow to arrive, and show it live so the user
    // can see their words being heard.
    rec.onresult = (event) => {
      if (speakingRef.current) return; // ignore the assistant's own voice (echo)
      armSilenceTimer(2200); // speech heard → short trailing window ends the question
      let transcript = "";
      for (let i = 0; i < event.results.length; i += 1) {
        transcript += event.results[i][0].transcript;
      }
      transcript = fixBrandTerms(transcript.replace(/\s+/g, " ").trim());
      finalTranscriptRef.current = transcript;
      if (transcript) onLiveRef.current?.(transcript); // stream straight into the input
    };
    rec.onerror = (event) => {
      setIsListening(false);
      clearSilenceTimer();
      if (event.error === "aborted") return; // intentional stop (e.g. TTS starting)
      setStatus(errorMessage(event.error));
      clearStatusLater(event.error === "no-speech" ? 3500 : 6000);
    };
    // Deliver the transcript exactly once, when the user pauses and the mic stops.
    rec.onend = () => {
      setIsListening(false);
      clearSilenceTimer();
      const text = finalTranscriptRef.current.trim();
      finalTranscriptRef.current = "";
      if (speakingRef.current) return; // stopped because TTS started — drop it
      if (text) {
        setStatus("");
        onResultRef.current?.(text); // drop transcript into the composer input
      } else {
        setStatus("Didn't catch that — tap the mic and speak.");
        clearStatusLater(3500);
      }
    };

    recognitionRef.current = rec;
    return rec;
  }, [clearStatusLater, armSilenceTimer, clearSilenceTimer]);

  const toggleListening = useCallback(async () => {
    if (typeof window === "undefined") return;

    // Surface exactly why voice won't run (browser / insecure http) so the
    // button is never a silent no-op.
    const reason = sttUnavailableReason();
    if (reason) {
      setStatus(reason);
      clearStatusLater(6000);
      return;
    }
    const rec = buildRecognition();
    if (!rec) {
      setStatus("Voice input isn't supported in this browser.");
      clearStatusLater(4000);
      return;
    }
    // Second tap = stop. Cancel the pending auto-stop and end the session now.
    if (listeningRef.current) {
      clearSilenceTimer();
      try {
        rec.stop();
      } catch {
        /* already stopped */
      }
      return;
    }
    // Silence any ongoing spoken reply before listening, so the two never
    // overlap and the mic can't capture the assistant's voice.
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    speakingRef.current = false;

    const startNow = () => {
      try {
        rec.start();
      } catch {
        // start() throws only if it's already starting — treat as a no-op retry.
        setStatus("Mic busy — try again.");
        clearStatusLater(3500);
      }
    };

    // Fast path: permission already granted → start instantly, no preflight.
    if (micReadyRef.current) {
      startNow();
      return;
    }

    // First use: preflight the mic once for a reliable permission prompt and a
    // clear error if it's blocked/missing. After this we cache the grant, so the
    // delay is paid only on the very first tap, never on subsequent ones.
    setStatus("🎙️ Starting microphone…");
    try {
      const md = window.navigator?.mediaDevices;
      if (md?.getUserMedia) {
        const stream = await md.getUserMedia({ audio: true });
        stream.getTracks().forEach((t) => t.stop()); // release immediately
      }
      micReadyRef.current = true;
    } catch (err) {
      setStatus(micPermissionMessage(err));
      clearStatusLater(6000);
      return;
    }
    startNow();
  }, [buildRecognition, clearStatusLater, clearSilenceTimer]);

  const toggleMute = useCallback(() => {
    let nextMuted = false;
    setMuted((m) => {
      nextMuted = !m;
      if (nextMuted && typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      return nextMuted;
    });
    return nextMuted;
  }, []);

  // Stop everything — used on close/minimise and unmount.
  const stopAll = useCallback(() => {
    if (typeof window === "undefined") return;
    clearSilenceTimer();
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    if (recognitionRef.current && listeningRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        /* ignore */
      }
    }
  }, [clearSilenceTimer]);

  useEffect(() => {
    return () => {
      stopAll(); // unmount = panel closed/minimised
      if (statusTimerRef.current) window.clearTimeout(statusTimerRef.current);
    };
  }, [stopAll]);

  return {
    // STT
    speechSupported,
    isListening,
    status,
    toggleListening,
    // TTS
    ttsAvailable,
    muted,
    toggleMute,
    speak,
    // lifecycle
    stopAll,
  };
}
