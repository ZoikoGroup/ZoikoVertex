import { useRef } from "react";
import { HiOutlinePaperAirplane } from "react-icons/hi2";

// Inline SVG keeps the mic icon dependency-free (no icon package needed).
const MicIcon = ({ className = "h-4 w-4" }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" aria-hidden="true">
    <path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Z" fill="currentColor" />
    <path d="M19 11a7 7 0 0 1-14 0M12 18v3" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" fill="none" />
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
          aria-label="Voice input"
          aria-pressed={isListening}
          title={isListening ? "Stop listening" : "Voice input"}
          className={`voice-mic-button orbit-icon-button mb-0.5 h-8 w-8 flex-shrink-0 rounded-[11px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#4db8ff] ${
            isListening ? "voice-listening text-white" : ""
          } ${
            isDark
              ? "text-[#7ac8f0] hover:bg-[rgba(23,51,124,0.3)]"
              : "text-[#1a5fa8] hover:bg-[rgba(43,154,217,0.12)]"
          }`}
        >
          <MicIcon className="h-4 w-4" />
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
          className={`mt-1.5 truncate text-center text-[0.68rem] font-medium tracking-wide ${
            isDark ? "text-[#7ac8f0]" : "text-[#1a5fa8]"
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
