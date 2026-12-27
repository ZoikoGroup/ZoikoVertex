"use client";

import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BookOpen,
  Box,
  CalendarDays,
  Compass,
  Ellipsis,
  ExternalLink,
  FileText,
  Headset,
  Info,
  Link2,
  LogIn,
  Lock,
  MessageCircleQuestion,
  Minus,
  Plus,
  Send,
  ShieldCheck,
  Sparkles,
  Tag,
  ThumbsDown,
  ThumbsUp,
  User,
  UserRound,
  Users,
  Workflow,
  type LucideIcon,
} from "lucide-react";
import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import {
  readSession,
  resetCustosSession,
  sendCustosFeedback,
  sendCustosMessage,
  writeSession,
  type CustosContext,
  type CustosHighlight,
  type CustosLink,
  type CustosQuickAction,
} from "./custosClient";
import { trackCustos } from "./analytics";
import { ConsentProvider, useConsent } from "./consent/ConsentContext";
import { allows as consentAllows } from "./consent/consentManager";
import ConsentBanner from "./consent/ConsentBanner";
import ConsentPreferences from "./consent/ConsentPreferences";
import { useVoice } from "./hooks/useVoice";

// Public website Custos (PUBLIC_WEB). Answers come only from the approved
// public knowledge served by custos-BE; this component is presentation only.

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  links?: CustosLink[];
  source?: CustosLink | null;
  actions?: CustosLink[];
  suggestions?: string[];
  highlights?: CustosHighlight[];
  feedbackId?: string; // backend message id, for Helpful / Not helpful
  isError?: boolean;
};

const MESSAGES_KEY = "zv-custos-messages";
const MAX_STORED_MESSAGES = 40;
const MOBILE_QUERY = "(max-width: 639px)";

const ICONS: Record<string, LucideIcon> = {
  box: Box,
  book: BookOpen,
  compass: Compass,
  headset: Headset,
  users: Users,
  shield: ShieldCheck,
  tag: Tag,
  calendar: CalendarDays,
  link: Link2,
  workflow: Workflow,
  chart: BarChart3,
  file: FileText,
};

function iconFor(name: string | undefined): LucideIcon {
  return (name && ICONS[name]) || MessageCircleQuestion;
}

// Only ZoikoVertex destinations become clickable links; any other URL in an
// answer is shown as plain text.
const LINK_HOSTS = new Set([
  "zoikovertex.com",
  "www.zoikovertex.com",
  "getzoikovertex.com",
  "app.getzoikovertex.com",
]);
const TOKEN_PATTERN = /(https?:\/\/[^\s)<>"']+|[\w.+-]+@zoikovertex\.com)/g;
const LINK_CLASS = "font-medium text-[#1D4ED8] underline decoration-1 underline-offset-2 hover:text-[#1E40AF] break-words";

function makeId() {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Inline SVGs keep the voice + cookie controls dependency-free (no reliance on
// any particular lucide-react icon being present across versions).
const MicGlyph = ({ className = "h-[18px] w-[18px]" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" y1="19" x2="12" y2="22" />
  </svg>
);
const SpeakerOnGlyph = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
    <path d="M15.5 8.5a5 5 0 0 1 0 7" />
    <path d="M18.5 5.5a9 9 0 0 1 0 13" />
  </svg>
);
const SpeakerOffGlyph = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M11 5 6 9H2v6h4l5 4V5Z" />
    <line x1="22" y1="9" x2="16" y2="15" />
    <line x1="16" y1="9" x2="22" y2="15" />
  </svg>
);
const CookieGlyph = ({ className = "h-4 w-4" }: { className?: string }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5Z" />
    <path d="M8.5 8.5h.01M15 10h.01M11 13.5h.01M8 16h.01M15.5 15h.01" />
  </svg>
);

function loadMessages(): ChatMessage[] {
  try {
    // Restoring the conversation across reloads is a Functional purpose; with
    // optional storage denied, start fresh (deny-by-default).
    if (!consentAllows("functional")) return [];
    const parsed = JSON.parse(readSession(MESSAGES_KEY) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function normalizeQuickActions(actions: CustosContext["quickActions"]): CustosQuickAction[] {
  return (actions || []).map((action) =>
    typeof action === "string" ? { label: action, prompt: action, icon: "" } : action,
  );
}

function linkPathForAnalytics(href: string) {
  try {
    const url = new URL(href);
    return `${url.hostname}${url.pathname}`;
  } catch {
    return "mailto";
  }
}

function renderInline(text: string, keyPrefix: string): ReactNode[] {
  // Strip markdown emphasis markers — answers are rendered as plain text.
  const clean = text.replace(/\*\*/g, "");
  return clean.split(TOKEN_PATTERN).map((part, index) => {
    const key = `${keyPrefix}-${index}`;
    if (!part) return null;

    if (/^[\w.+-]+@zoikovertex\.com$/.test(part)) {
      return (
        <a key={key} href={`mailto:${part}`} className={LINK_CLASS}>
          {part}
        </a>
      );
    }

    if (/^https?:\/\//.test(part)) {
      const trimmed = part.replace(/[.,;:!?]+$/, "");
      const trailing = part.slice(trimmed.length);
      let host = "";
      try {
        host = new URL(trimmed).hostname;
      } catch {
        return <Fragment key={key}>{part}</Fragment>;
      }
      if (!LINK_HOSTS.has(host)) return <Fragment key={key}>{part}</Fragment>;

      const sameSite = host === window.location.hostname;
      return (
        <Fragment key={key}>
          <a
            href={trimmed}
            target={sameSite ? undefined : "_blank"}
            rel={sameSite ? undefined : "noopener noreferrer"}
            onClick={() => trackCustos("custos_link_click", { destination: linkPathForAnalytics(trimmed) })}
            className={LINK_CLASS}
          >
            {trimmed.replace(/^https?:\/\//, "")}
          </a>
          {trailing}
        </Fragment>
      );
    }

    return <Fragment key={key}>{part}</Fragment>;
  });
}

function Paragraphs({ text, id }: { text: string; id: string }) {
  return (
    <>
      {text
        .split(/\n{2,}/)
        .filter((para) => para.trim())
        .map((para, pi) => (
          <p key={`${id}-${pi}`} className="mt-2 first:mt-0">
            {para.split("\n").map((line, li, lines) => (
              <Fragment key={li}>
                {renderInline(line, `${id}-${pi}-${li}`)}
                {li < lines.length - 1 && <br />}
              </Fragment>
            ))}
          </p>
        ))}
    </>
  );
}

// Lead with the answer's first sentence as a headline (as in the design),
// followed by the rest of the approved answer text.
function splitHeadline(text: string): { headline: string | null; body: string } {
  const match = text.match(/^([^\n]{20,200}?[.!?])[ \t]+([\s\S]+)$/);
  if (!match) return { headline: null, body: text };
  return { headline: match[1], body: match[2] };
}

function AssistantAnswer({ message }: { message: ChatMessage }) {
  const { headline, body } = message.isError ? { headline: null, body: message.text } : splitHeadline(message.text);
  return (
    <>
      {headline && (
        <p className="text-[15px] font-semibold leading-snug text-[#0B1B3F]">{renderInline(headline, `${message.id}-h`)}</p>
      )}
      <div className={`text-[14px] leading-relaxed text-[#4B5563] ${headline ? "mt-2" : ""}`}>
        <Paragraphs id={message.id} text={body} />
      </div>
      {message.highlights && message.highlights.length > 0 && (
        <ul className="mt-3 divide-y divide-[#E5EAF2] rounded-xl bg-[#F6F9FD]">
          {message.highlights.map((row) => {
            const Icon = iconFor(row.icon);
            return (
              <li key={row.title} className="flex items-start gap-3 px-3 py-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#E8F0FE] text-[#2563EB]">
                  <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[14px] font-semibold text-[#0B1B3F]">{row.title}</span>
                  <span className="block text-[13px] leading-snug text-[#4B5563]">{row.description}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function TypingDots({ label }: { label: string }) {
  return (
    <div className="flex items-center gap-1.5 py-1">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          aria-hidden="true"
          style={{ animationDelay: `${i * 0.18}s` }}
          className="h-1.5 w-1.5 rounded-full bg-[#2563EB] opacity-80 motion-safe:animate-bounce"
        />
      ))}
    </div>
  );
}

const BotAvatar = (
  <Image
    src="/images/chatbot/zoikovertex-favicon.png"
    alt=""
    width={36}
    height={36}
    className="h-9 w-9 shrink-0 rounded-xl object-contain"
  />
);

const iconButton =
  "flex h-9 w-9 items-center justify-center rounded-xl border border-[#E1E7F0] bg-white text-[#0B1B3F] transition-colors hover:bg-[#F1F6FD] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]";
const menuItem =
  "flex w-full items-center gap-2.5 px-3.5 py-2.5 text-left text-[13px] text-[#0B1B3F] hover:bg-[#F1F6FD] focus-visible:bg-[#F1F6FD] focus-visible:outline-none";

type Props = {
  context: CustosContext;
  open: boolean;
  onClose: () => void;
};

function CustosPanelInner({ context, open, onClose }: Props) {
  const pathname = usePathname() || "/";
  const { openPreferences, purposes } = useConsent();
  const functionalOk = purposes.functional;
  const [messages, setMessages] = useState<ChatMessage[]>(loadMessages);
  const [menuOpen, setMenuOpen] = useState(false);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [votes, setVotes] = useState<Record<string, "up" | "down">>({});
  const [isMobile, setIsMobile] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const pushedHistoryRef = useRef(false);
  const noticeId = useId();
  const quickActions = normalizeQuickActions(context.quickActions);

  // Persist the conversation for this browser tab session only — and only with
  // Functional consent. When consent is granted mid-session this re-runs and
  // saves the current thread; when it is withdrawn the manager purges storage
  // and we stop writing.
  useEffect(() => {
    if (!functionalOk) return;
    writeSession(MESSAGES_KEY, JSON.stringify(messages.slice(-MAX_STORED_MESSAGES)));
  }, [messages, functionalOk]);

  useEffect(() => {
    const query = window.matchMedia(MOBILE_QUERY);
    const update = () => setIsMobile(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (open) bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, sending, open]);

  useEffect(() => {
    if (open) window.setTimeout(() => inputRef.current?.focus(), 0);
    else setMenuOpen(false);
  }, [open]);

  // Close the "more" menu on outside click.
  useEffect(() => {
    if (!menuOpen) return;
    const onClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [menuOpen]);

  const close = useCallback(() => {
    if (pushedHistoryRef.current) {
      pushedHistoryRef.current = false;
      // Consume the entry we pushed so Back keeps its normal meaning.
      window.history.back();
    }
    onClose();
  }, [onClose]);

  // Mobile: near-full-screen, lock page scroll (restored on close, so the
  // visitor's page position is preserved) and let the Back button close chat.
  useEffect(() => {
    if (!open || !isMobile) return;

    const { overflow } = document.body.style;
    document.body.style.overflow = "hidden";

    window.history.pushState({ custosChat: true }, "");
    pushedHistoryRef.current = true;
    const onPopState = () => {
      if (!pushedHistoryRef.current) return;
      pushedHistoryRef.current = false;
      onClose();
    };
    window.addEventListener("popstate", onPopState);

    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("popstate", onPopState);
    };
  }, [open, isMobile, onClose]);

  const send = useCallback(
    async (rawText: string) => {
      const text = rawText.trim();
      if (!text || sending) return;

      setInput("");
      if (inputRef.current) inputRef.current.style.height = "auto";
      setSending(true);
      setMessages((current) => [...current, { id: makeId(), role: "user", text }]);
      trackCustos("custos_message_sent", { page: pathname });

      try {
        const reply = await sendCustosMessage(text, pathname);
        setMessages((current) => [
          ...current,
          {
            id: makeId(),
            role: "assistant",
            text: reply.answer,
            links: reply.links,
            source: reply.source,
            actions: reply.actions,
            suggestions: reply.suggestions,
            highlights: reply.highlights,
            feedbackId: reply.id,
          },
        ]);
        trackCustos("custos_answer", { intent: reply.intent });
      } catch (error) {
        const message =
          error instanceof Error && error.message ? error.message : "Custos is unavailable right now.";
        setMessages((current) => [
          ...current,
          {
            id: makeId(),
            role: "assistant",
            text: `${message} You can still reach us at ${context.contactSalesUrl} or info@zoikovertex.com.`,
            isError: true,
          },
        ]);
        trackCustos("custos_error");
      } finally {
        setSending(false);
        inputRef.current?.focus();
      }
    },
    [context.contactSalesUrl, pathname, sending],
  );

  const restart = useCallback(() => {
    setMessages([]);
    setInput("");
    setMenuOpen(false);
    resetCustosSession();
    trackCustos("custos_restart");
    inputRef.current?.focus();
  }, []);

  // ── Voice: browser-only Web Speech (no keys, no backend). STT streams the
  // transcript into the composer live as you speak; TTS reads new answers in an
  // en-GB female voice, honouring mute. ──
  const voiceBaseRef = useRef(""); // input text captured when the mic starts

  // Insert dictated text after whatever was already typed, replacing (not
  // appending) on each update so growing interim results don't duplicate.
  const applyVoiceText = useCallback(
    (text: string, focus: boolean) => {
      const base = voiceBaseRef.current;
      const combined = (base ? `${base} ${text}` : text).slice(0, context.maxMessageLength);
      setInput(combined);
      const el = inputRef.current;
      if (el) {
        el.style.height = "auto";
        el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
        if (focus) el.focus();
      }
    },
    [context.maxMessageLength],
  );

  // Live (interim) results stream straight into the input; the final result
  // (on pause) confirms the same text and restores focus.
  const handleVoiceLive = useCallback((text: string) => applyVoiceText(text, false), [applyVoiceText]);
  const handleVoiceTranscript = useCallback((text: string) => applyVoiceText(text, true), [applyVoiceText]);

  const {
    speechSupported,
    isListening,
    status: voiceStatus,
    toggleListening,
    ttsAvailable,
    muted,
    toggleMute,
    speak,
    stopAll: stopVoice,
  } = useVoice({ onResult: handleVoiceTranscript, onLive: handleVoiceLive, region: "uk" });

  // Each new dictation starts from an empty box — one question per mic session,
  // never a running history of previous questions. Clearing the base + input on
  // start means the live transcript writes fresh text, not an accumulation.
  const onMicClick = useCallback(() => {
    if (!isListening) {
      voiceBaseRef.current = "";
      setInput("");
    }
    toggleListening();
  }, [isListening, toggleListening]);

  // Read newly-arrived assistant answers aloud (never restored history, never
  // errors). The hook stays silent if no en-GB female voice is available.
  const spokenRef = useRef<string | null>(null);
  const voiceInitRef = useRef(false);
  useEffect(() => {
    if (!voiceInitRef.current) {
      voiceInitRef.current = true;
      const lastA = [...messages].reverse().find((m) => m.role === "assistant");
      spokenRef.current = lastA ? lastA.id : null;
      return;
    }
    const last = messages[messages.length - 1];
    if (!last || last.role !== "assistant" || last.isError) return;
    if (spokenRef.current === last.id) return;
    spokenRef.current = last.id;
    speak(last.text);
  }, [messages, speak]);

  // Stop any mic/spoken reply when the panel is minimised (it stays mounted).
  useEffect(() => {
    if (!open) stopVoice();
  }, [open, stopVoice]);

  const onToggleMute = useCallback(() => {
    toggleMute();
  }, [toggleMute]);

  // Thumbs up/down on an answer — recorded once per message, best-effort.
  const onFeedback = useCallback(
    (feedbackId: string | undefined, vote: "up" | "down") => {
      if (!feedbackId || votes[feedbackId]) return;
      setVotes((current) => ({ ...current, [feedbackId]: vote }));
      void sendCustosFeedback(feedbackId, vote);
      trackCustos("custos_feedback", { vote });
    },
    [votes],
  );

  const onPanelKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        if (menuOpen) setMenuOpen(false);
        else close();
        return;
      }

      // Trap focus only in the mobile full-screen (modal) presentation.
      if (event.key !== "Tab" || !isMobile || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    },
    [close, isMobile, menuOpen],
  );

  const quickPrompts = new Set(quickActions.flatMap((action) => [action.label, action.prompt]));
  const lastAssistant = [...messages].reverse().find((message) => message.role === "assistant");
  const related = (lastAssistant?.suggestions || []).filter((s) => !quickPrompts.has(s)).slice(0, 3);
  const remaining = context.maxMessageLength - input.length;

  return (
    <div
      id="custos-panel"
      ref={panelRef}
      role="dialog"
      aria-modal={isMobile ? true : undefined}
      aria-label="Custos, the ZoikoVertex assistant"
      aria-describedby={noticeId}
      onKeyDown={onPanelKeyDown}
      className={`zt-chat-panel fixed inset-0 z-[70] flex-col overflow-hidden bg-white text-[#0B1B3F] sm:inset-auto sm:bottom-[104px] sm:right-6 sm:h-[min(700px,calc(100vh-128px))] sm:w-[480px] sm:rounded-3xl sm:border sm:border-[#E5EAF2] ${
        open ? "flex" : "hidden"
      }`}
      style={{
        boxShadow: isMobile ? undefined : "0 24px 64px rgba(15, 35, 80, 0.18), 0 2px 6px rgba(15, 35, 80, 0.06)",
        paddingTop: isMobile ? "env(safe-area-inset-top)" : undefined,
        paddingBottom: isMobile ? "env(safe-area-inset-bottom)" : undefined,
        height: isMobile ? "100dvh" : undefined,
      }}
    >
      {/* ── Header ── */}
      <header className="flex items-center gap-3 border-b border-[#EEF2F7] px-4 py-3.5">
        <Image
          src="/images/chatbot/zoikovertex-favicon.png"
          alt=""
          width={48}
          height={48}
          className="h-12 w-12 shrink-0 rounded-2xl object-contain"
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2.5">
            <p className="text-[20px] font-extrabold leading-tight tracking-wide text-[#0B1B3F]" aria-hidden="true">
              Custos<sup className="align-super text-[10px]">™</sup>
            </p>
            <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-[#4B5563]">
              <span className="h-2 w-2 rounded-full bg-[#22C55E]" aria-hidden="true" />
              Online
            </span>
          </div>
          <p className="truncate text-[13px] text-[#4B5563]">ZoikoVertex public assistant</p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5" ref={menuRef}>
          {ttsAvailable && (
            <button
              type="button"
              onClick={onToggleMute}
              className={iconButton}
              aria-pressed={muted}
              aria-label={muted ? "Turn voice replies on" : "Mute voice replies"}
              title={muted ? "Voice off — tap for spoken answers" : "Voice on — tap to mute"}
            >
              {muted ? <SpeakerOffGlyph className="h-4 w-4" /> : <SpeakerOnGlyph className="h-4 w-4" />}
            </button>
          )}
          <button type="button" onClick={close} className={iconButton} aria-label="Minimize chat" title="Minimize">
            <Minus className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={restart} className={iconButton} aria-label="New conversation" title="New conversation">
            <Plus className="h-4 w-4" aria-hidden="true" />
          </button>
          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((value) => !value)}
              className={iconButton}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label="More options"
              title="More options"
            >
              <Ellipsis className="h-4 w-4" aria-hidden="true" />
            </button>

            {menuOpen && (
              <div
                role="menu"
                className="absolute right-0 z-50 mt-2 w-56 overflow-hidden rounded-xl border border-[#E5EAF2] bg-white py-1 shadow-xl shadow-[rgba(15,35,80,0.12)]"
              >
                <a
                  role="menuitem"
                  href={context.contactSalesUrl}
                  onClick={() => trackCustos("custos_link_click", { destination: "contact-sales-menu" })}
                  className={menuItem}
                >
                  <UserRound className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" /> Talk to a person
                </a>
                <a role="menuitem" href={context.loginUrl} className={menuItem}>
                  <LogIn className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" /> Existing customer? Log in
                </a>
                <a role="menuitem" href={context.privacyUrl} className={menuItem}>
                  <Lock className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" /> Privacy Policy
                </a>
                <button
                  role="menuitem"
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    openPreferences();
                  }}
                  className={menuItem}
                >
                  <CookieGlyph className="h-4 w-4 shrink-0 text-[#2563EB]" /> Cookie Settings
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* ── Conversation ── */}
      <div className="flex-1 overflow-y-auto px-4 py-4">
        {/* Trust badge: public mode (persistent) */}
        {context.publicMode && (
          <div className="mb-3 flex items-start gap-2.5 rounded-xl bg-[#EEF2FE] px-3.5 py-2.5">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-[#1E3A8A]">
                {context.publicMode.label}
                <Info className="h-3.5 w-3.5 shrink-0 text-[#6B7280]" aria-hidden="true" />
              </p>
              {context.publicMode.note && (
                <p className="mt-0.5 text-[12px] leading-snug text-[#4B5563]">{context.publicMode.note}</p>
              )}
            </div>
          </div>
        )}

        {/* Greeting (empty state only) */}
        {messages.length === 0 && (
          <div className="mb-4 flex gap-3.5 rounded-2xl bg-[#F1F6FD] p-4">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-[#E3EDFB] text-[#2563EB]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2 className="text-[16px] font-bold text-[#0B1B3F]">
                {context.greeting?.title || context.welcomeTitle || "How can I help with ZoikoVertex?"}
              </h2>
              <p className="mt-1 text-[14px] leading-relaxed text-[#4B5563]">
                {context.greeting?.subtitle || context.welcomeMessage}
              </p>
              <p className="mt-2 text-[11.5px] leading-snug text-[#6B7280]">
                {context.privacyNotice}{" "}
                <a href={context.privacyUrl} className={LINK_CLASS}>
                  Privacy Policy
                </a>
              </p>
            </div>
          </div>
        )}

        <div role="log" aria-live="polite" aria-relevant="additions">
          {messages.map((message) =>
            message.role === "user" ? (
              <div key={message.id} className="zt-msg mb-4 flex justify-end gap-2.5">
                <p className="max-w-[80%] whitespace-pre-wrap break-words rounded-2xl bg-[#E8F0FE] px-4 py-2.5 text-[14px] text-[#0B1B3F]">
                  <span className="sr-only">You: </span>
                  {message.text}
                </p>
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#EEF3FB] text-[#1E3A6E]" aria-hidden="true">
                  <User className="h-[18px] w-[18px]" />
                </span>
              </div>
            ) : (
              <div key={message.id} className="zt-msg mb-4 flex gap-2.5">
                {BotAvatar}
                <div className="min-w-0 max-w-[88%]">
                  <div
                    role={message.isError ? "alert" : undefined}
                    className={`rounded-2xl border bg-white px-4 py-3 ${
                      message.isError ? "border-[rgba(239,68,68,0.35)]" : "border-[#E5EAF2]"
                    }`}
                  >
                    <span className="sr-only">Custos: </span>
                    <AssistantAnswer message={message} />
                  </div>

                  {message.source && (
                    <a
                      href={message.source.url}
                      onClick={() =>
                        trackCustos("custos_link_click", { destination: linkPathForAnalytics(message.source!.url) })
                      }
                      className="mt-2 inline-flex items-center gap-1.5 text-[12.5px] font-medium text-[#1D4ED8] hover:text-[#1E40AF]"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      View source: {message.source.label}
                      <span aria-hidden="true">→</span>
                    </a>
                  )}

                  {(() => {
                    const actions =
                      message.actions && message.actions.length > 0 ? message.actions : message.links || [];
                    if (actions.length === 0) return null;
                    return (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {actions.map((link) => (
                          <a
                            key={link.url}
                            href={link.url}
                            onClick={() =>
                              trackCustos("custos_link_click", { destination: linkPathForAnalytics(link.url) })
                            }
                            className="inline-flex items-center gap-1 rounded-full border border-[#D6E2F3] bg-white px-3 py-1 text-[12px] font-medium text-[#1D4ED8] hover:border-[#2563EB]"
                          >
                            {link.label}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        ))}
                      </div>
                    );
                  })()}

                  {!message.isError && message.feedbackId && (
                    <div className="mt-2 flex flex-wrap items-center gap-1.5" role="group" aria-label="Was this answer helpful?">
                      <button
                        type="button"
                        onClick={() => onFeedback(message.feedbackId, "up")}
                        disabled={!!votes[message.feedbackId]}
                        aria-pressed={votes[message.feedbackId] === "up"}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-medium transition disabled:cursor-default ${
                          votes[message.feedbackId] === "up"
                            ? "border-[#16A34A] bg-[#F0FDF4] text-[#15803D]"
                            : "border-[#E5EAF2] text-[#4B5563] hover:border-[#16A34A] hover:text-[#15803D] disabled:opacity-60"
                        }`}
                      >
                        <ThumbsUp className="h-3.5 w-3.5" aria-hidden="true" /> Helpful
                      </button>
                      <button
                        type="button"
                        onClick={() => onFeedback(message.feedbackId, "down")}
                        disabled={!!votes[message.feedbackId]}
                        aria-pressed={votes[message.feedbackId] === "down"}
                        className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-medium transition disabled:cursor-default ${
                          votes[message.feedbackId] === "down"
                            ? "border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C]"
                            : "border-[#E5EAF2] text-[#4B5563] hover:border-[#DC2626] hover:text-[#B91C1C] disabled:opacity-60"
                        }`}
                      >
                        <ThumbsDown className="h-3.5 w-3.5" aria-hidden="true" /> Not helpful
                      </button>
                      {votes[message.feedbackId] && (
                        <span className="text-[12px] text-[#6B7280]">Thanks for the feedback.</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ),
          )}

          {sending && (
            <div className="zt-msg mb-4 flex gap-2.5">
              {BotAvatar}
              <div className="rounded-2xl border border-[#E5EAF2] bg-white px-4 py-2.5">
                <TypingDots label="Custos is typing" />
              </div>
            </div>
          )}
        </div>

        {!sending && related.length > 0 && (
          <div className="mb-3 ml-[46px] flex flex-wrap gap-1.5" role="group" aria-label="Related questions">
            {related.map((suggestion) => (
              <button
                key={suggestion}
                type="button"
                onClick={() => send(suggestion)}
                className="rounded-full bg-[#F1F6FD] px-3 py-1 text-[12px] font-medium text-[#1D4ED8] hover:bg-[#E3EDFB] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563EB]"
              >
                {suggestion}
              </button>
            ))}
          </div>
        )}

        {!sending && messages.length === 0 && quickActions.length > 0 && (
          <div className="grid grid-cols-1 gap-2 min-[380px]:grid-cols-2" role="group" aria-label="Suggested topics">
            {quickActions.map((action) => {
              const Icon = iconFor(action.icon);
              return (
                <button
                  key={action.label}
                  type="button"
                  onClick={() => send(action.prompt)}
                  className="flex items-start gap-2.5 rounded-xl border border-[#E5EAF2] bg-white px-3 py-2.5 text-left transition hover:border-[#2563EB] hover:bg-[#F7FAFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#2563EB]"
                >
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#EEF3FB] text-[#2563EB]">
                    <Icon className="h-[18px] w-[18px]" aria-hidden="true" />
                  </span>
                  <span className="min-w-0">
                    <span className="block text-[13.5px] font-semibold leading-tight text-[#0B1B3F]">{action.label}</span>
                    {action.description && (
                      <span className="mt-0.5 block text-[12px] leading-snug text-[#6B7280]">{action.description}</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
        )}

        {/* Human escalation — shown once a conversation is under way */}
        {context.specialists && context.specialists.options.length > 0 && messages.length > 0 && (
          <div className="mt-4 rounded-2xl border border-[#E5EAF2] bg-[#F7FAFF] p-3.5">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 shrink-0 text-[#2563EB]" aria-hidden="true" />
              <p className="text-[14px] font-semibold text-[#0B1B3F]">{context.specialists.title}</p>
            </div>
            {context.specialists.subtitle && (
              <p className="mt-0.5 text-[12.5px] text-[#4B5563]">{context.specialists.subtitle}</p>
            )}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {context.specialists.options.map((opt) => (
                <a
                  key={opt.url}
                  href={opt.url}
                  onClick={() => trackCustos("custos_link_click", { destination: linkPathForAnalytics(opt.url) })}
                  className="inline-flex items-center gap-1 rounded-full border border-[#D6E2F3] bg-white px-3 py-1 text-[12px] font-medium text-[#1D4ED8] hover:border-[#2563EB]"
                >
                  {opt.label}
                </a>
              ))}
            </div>
          </div>
        )}

        <div ref={bottomRef} />
      </div>

      {/* ── Composer ── */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          send(input);
        }}
        className="shrink-0 px-4 pb-3 pt-2"
      >
        <div className="flex items-end gap-2 rounded-2xl border border-[#D6E2F3] bg-white py-1.5 pl-4 pr-1.5 transition-colors focus-within:border-[#2563EB]">
          <label htmlFor="custos-input" className="sr-only">
            Ask Custos about ZoikoVertex
          </label>
          <textarea
            id="custos-input"
            ref={inputRef}
            value={input}
            rows={1}
            maxLength={context.maxMessageLength}
            onChange={(event) => {
              setInput(event.target.value);
              event.target.style.height = "auto";
              event.target.style.height = `${Math.min(event.target.scrollHeight, 96)}px`;
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey) {
                event.preventDefault();
                send(input);
              }
            }}
            placeholder="Ask anything about ZoikoVertex..."
            className="max-h-24 min-h-[24px] flex-1 resize-none self-center bg-transparent py-2 text-base leading-snug text-[#0B1B3F] outline-none placeholder:text-[#6B7280] sm:text-[14px]"
          />
          {speechSupported && (
            <button
              type="button"
              onClick={onMicClick}
              aria-pressed={isListening}
              aria-label={isListening ? "Stop voice input" : "Speak your message"}
              title={isListening ? "Stop listening" : "Voice input"}
              className={`flex h-10 w-10 shrink-0 items-center justify-center self-end rounded-xl border transition active:scale-95 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                isListening
                  ? "border-transparent bg-[#DC2626] text-white shadow-[0_4px_12px_rgba(220,38,38,0.35)] motion-safe:animate-pulse"
                  : "border-[#D6E2F3] bg-white text-[#1F6FEB] hover:bg-[#F1F6FD]"
              }`}
            >
              <MicGlyph className="h-[18px] w-[18px]" />
            </button>
          )}
          <button
            type="submit"
            disabled={sending || !input.trim()}
            aria-label="Send message"
            title="Send"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1F6FEB] text-white shadow-[0_4px_12px_rgba(31,111,235,0.35)] transition hover:bg-[#1858C2] active:scale-95 disabled:opacity-40 disabled:shadow-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB]"
          >
            <Send className="h-[18px] w-[18px]" aria-hidden="true" />
          </button>
        </div>

        {voiceStatus && (
          <p role="status" aria-live="polite" className="mt-2 px-1 text-[12px] font-medium text-[#1D4ED8]">
            {voiceStatus}
          </p>
        )}

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[12px] text-[#4B5563]">
          <span className="flex items-center gap-1.5">
            <UserRound className="h-4 w-4 shrink-0 text-[#6B7280]" aria-hidden="true" />
            <span>
              Need a human?{" "}
              <a
                href={context.contactSalesUrl}
                onClick={() => trackCustos("custos_link_click", { destination: "contact-sales-footer" })}
                className={LINK_CLASS}
              >
                Contact sales
              </a>
            </span>
          </span>
          <span className="hidden h-4 w-px shrink-0 bg-[#E1E7F0] min-[440px]:block" aria-hidden="true" />
          {remaining < 100 ? (
            <span aria-live="polite" className="shrink-0">
              {remaining} characters left
            </span>
          ) : (
            <span className="flex shrink-0 items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 text-[#6B7280]" aria-hidden="true" />
              Source-grounded • Governed responses
            </span>
          )}
        </div>

        <p id={noticeId} className="mt-2 flex items-center justify-center gap-1.5 text-center text-[11.5px] text-[#6B7280]">
          <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {context.safetyNote || "Do not share passwords, API keys, or sensitive data."}
        </p>
      </form>

      {/* Consent is scoped to this widget: both render absolutely within the
          fixed, overflow-hidden panel, so they never cover the rest of the
          website. */}
      <ConsentBanner privacyUrl={context.privacyUrl} />
      <ConsentPreferences />
    </div>
  );
}

export default function CustosPanel(props: Props) {
  return (
    <ConsentProvider>
      <CustosPanelInner {...props} />
    </ConsentProvider>
  );
}
