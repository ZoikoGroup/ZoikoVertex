import { useEffect, useRef } from "react";
import { HiOutlinePaperAirplane } from "react-icons/hi2";

// Inline mic glyph (outline style) — matches the public-site chatbot's mic.
const MicIcon = ({ className = "h-4 w-4" }) => (
  <svg
    className={className}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
    <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
    <line x1="12" y1="19" x2="12" y2="22" />
  </svg>
);

export default function Composer({
  input,
  setInput,
  isTyping,
  onSend,
  theme,
  // Voice (Web Speech API) — all optional so the composer still works without it.
  isListening = false,
  voiceStatus = "",
  onMicToggle,
}) {
  const textareaRef = useRef(null);
  const isDark = theme === "dark";

  // Grow the textarea when the value changes programmatically too (e.g. live
  // voice dictation), not only on manual typing.
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 80)}px`;
  }, [input]);

  const handleSubmit = (event) => {
    event.preventDefault();
    if (!input.trim() || isTyping) return;
    onSend();
  };

  const handleKeyDown = (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      handleSubmit(event);
    }
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={`flex-shrink-0 border-t px-4 py-2 sm:px-5 sm:py-2.5 ${
        isDark
          ? "border-[rgba(255,255,255,0.05)]"
          : "border-[rgba(43,154,217,0.16)]"
      }`}
    >
      {/* ── Text panel: textarea + mic + send ── */}
      <div
        className={`flex items-end gap-2.5 rounded-[18px] border px-4 py-1.5 transition-colors duration-200 ${
          isDark
            ? "border-[rgba(23,51,124,0.55)] bg-[rgba(10,22,40,0.96)] focus-within:border-[rgba(77,184,255,0.35)]"
            : "border-[rgba(43,154,217,0.26)] bg-white focus-within:border-[rgba(43,154,217,0.55)] shadow-sm"
        }`}
      >
        <textarea
          ref={textareaRef}
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            event.target.style.height = "auto";
            event.target.style.height = `${Math.min(
              event.target.scrollHeight,
              80,
            )}px`;
          }}
          onKeyDown={handleKeyDown}
          placeholder="Ask anything about ZoikoVertex..."
          rows={1}
          disabled={isTyping}
          className={`flex-1 resize-none bg-transparent text-sm leading-relaxed outline-none disabled:opacity-50 ${
            isDark
              ? "text-[#d8eeff] placeholder-[#5a7da0]"
              : "text-[#0a2d5c] placeholder-[#5a7da0]"
          }`}
          style={{ maxHeight: "80px", minHeight: "22px" }}
        />

        <button
          type="button"
          onClick={onMicToggle}
          aria-label={isListening ? "Stop voice input" : "Speak your message"}
          aria-pressed={isListening}
          title={isListening ? "Stop listening" : "Voice input"}
          className={`voice-mic-button mb-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[11px] border transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4db8ff] ${
            isListening
              ? "voice-listening border-transparent text-white"
              : isDark
                ? "border-[rgba(43,154,217,0.35)] bg-[rgba(10,22,40,0.55)] text-[#7ac8f0] hover:bg-[rgba(23,51,124,0.45)]"
                : "border-[rgba(43,154,217,0.3)] bg-white text-[#1f6feb] hover:bg-[rgba(43,154,217,0.08)]"
          }`}
        >
          <MicIcon className="h-[17px] w-[17px]" />
        </button>

        <button
          type="submit"
          disabled={!input.trim() || isTyping}
          title="Send"
          aria-label="Send message"
          className="mb-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-[11px] bg-gradient-to-br from-[#4db8ff] to-[#1f6feb] text-white shadow-sm transition-all hover:opacity-90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-30"
        >
          <HiOutlinePaperAirplane className="h-4 w-4 text-white" />
        </button>
      </div>

      {/* Only show transient voice feedback (listening / errors); no "Heard" echo. */}
      {voiceStatus ? (
        <p
          role="status"
          aria-live="polite"
          className={`mt-2 truncate px-1 text-[12px] font-medium ${
            isDark ? "text-[#8ccdff]" : "text-[#1D4ED8]"
          }`}
        >
          {voiceStatus}
        </p>
      ) : null}

      <p
        className={`mt-1 select-none text-center text-[0.58rem] tracking-wide ${
          isDark ? "text-[#5a7da0]" : "text-[#5a7da0]"
        }`}
      >
        ZoikoVertex AI · Source-grounded · Governed responses
      </p>

      <style>{`
        .voice-mic-button { transition: background-color .18s ease, color .18s ease; }
        .voice-listening {
          background: linear-gradient(135deg, #ef4444, #dc2626) !important;
          animation: voicePulse 1.4s ease-out infinite;
        }
        .voice-listening:hover { background: linear-gradient(135deg, #f05252, #e02424) !important; }
        @keyframes voicePulse {
          0%   { box-shadow: 0 0 0 0 rgba(239,68,68,.55); }
          70%  { box-shadow: 0 0 0 7px rgba(239,68,68,0); }
          100% { box-shadow: 0 0 0 0 rgba(239,68,68,0); }
        }
        @media (prefers-reduced-motion: reduce) {
          .voice-listening { animation: none; }
        }
      `}</style>
    </form>
  );
}
