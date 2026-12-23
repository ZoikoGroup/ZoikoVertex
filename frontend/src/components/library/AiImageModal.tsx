"use client";

/**
 * AiImageModal — "Generate with AI" for Media Vault.
 * One image at a time: describe → generate → preview → Save to Media Vault / Regenerate / Discard.
 * Saved images go through the same safety scan as uploads.
 */

import { useState } from "react";
import { createPortal } from "react-dom";
import { Sparkles, Loader2, X, RefreshCw, Save, Trash2, ImagePlus } from "lucide-react";
import { api } from "@/lib/api";

const RATIOS = [
  { value: "1:1", label: "Square 1:1", hint: "Feed posts" },
  { value: "4:5", label: "Portrait 4:5", hint: "Instagram / Facebook" },
  { value: "9:16", label: "Story 9:16", hint: "Stories / Reels" },
  { value: "16:9", label: "Landscape 16:9", hint: "X / LinkedIn / YouTube" },
  { value: "3:4", label: "Portrait 3:4", hint: "Pinterest" },
  { value: "4:3", label: "Landscape 4:3", hint: "General" },
];

const STYLES = [
  { value: "none", label: "No style" },
  { value: "photo", label: "Photo" },
  { value: "illustration", label: "Illustration" },
  { value: "3d", label: "3D render" },
  { value: "minimal", label: "Minimal" },
  { value: "flat", label: "Flat graphic" },
];

export interface ReferenceOption { url: string; title: string }

interface Draft { draft_url: string; width: number; height: number; size_bytes: number; model: string; prompt_used: string }

export default function AiImageModal({
  open, onClose, onSaved, references,
}: {
  open: boolean;
  onClose: () => void;
  onSaved: (message: string) => void;
  references: ReferenceOption[];
}) {
  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState("1:1");
  const [style, setStyle] = useState("none");
  const [enhance, setEnhance] = useState(true);
  const [referenceUrl, setReferenceUrl] = useState("");
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<"generate" | "save" | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (!open || typeof document === "undefined") return null;

  const discardDraft = (d: Draft | null) => {
    if (d) api.post("/api/v1/library/ai-image/discard", { draftUrl: d.draft_url }).catch(() => {});
  };

  const generate = async () => {
    if (busy || prompt.trim().length < 3) return;
    setBusy("generate");
    setError(null);
    const previous = draft;
    try {
      const r = await api.post("/api/v1/library/ai-image/generate", {
        prompt: prompt.trim(), aspectRatio, style, enhance,
        ...(referenceUrl ? { referenceUrl } : {}),
      });
      if (!r?.success) throw new Error(r?.error || "Image generation failed");
      discardDraft(previous); // only one image at a time
      setDraft(r.data);
      if (!title.trim()) setTitle(prompt.trim().slice(0, 60));
    } catch (e: any) {
      setError(e?.message || "Image generation failed");
    } finally {
      setBusy(null);
    }
  };

  const save = async () => {
    if (!draft || busy) return;
    setBusy("save");
    setError(null);
    try {
      const r = await api.post("/api/v1/library/ai-image/save", {
        draftUrl: draft.draft_url, title: title.trim() || "AI image", size_bytes: draft.size_bytes,
      });
      if (r?.success === false) throw new Error(r.error || "Could not save the image");
      const status = r?.data?.status;
      onSaved(status && status !== "approved" && status !== "APPROVED"
        ? "AI image saved — it is waiting for safety review before it can be used."
        : "AI image saved to Media Vault.");
      reset();
      onClose();
    } catch (e: any) {
      setError(e?.message || "Could not save the image");
    } finally {
      setBusy(null);
    }
  };

  const reset = () => { setDraft(null); setPrompt(""); setTitle(""); setReferenceUrl(""); setError(null); };

  const close = () => {
    if (busy === "save") return;
    discardDraft(draft);
    reset();
    onClose();
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4" onClick={close}>
      <div
        className="w-full max-w-4xl max-h-[94vh] overflow-y-auto bg-[var(--card)] border border-[var(--border)] rounded-3xl shadow-2xl"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Generate image with AI"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-[var(--border)]">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-info-text" />
            <h2 className="text-lg font-bold text-[var(--foreground)]">Generate image with AI</h2>
          </div>
          <button onClick={close} className="p-2 rounded-xl hover:bg-[var(--surface-hover)] text-[var(--foreground-muted)]" aria-label="Close">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid md:grid-cols-2 gap-5 p-5">
          {/* Controls */}
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">Describe the image</span>
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                maxLength={2000}
                rows={3}
                placeholder='e.g. A flat-lay of our new green tea bottle on a marble table with fresh mint leaves, morning light, text "Fresh Start"'
                className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-2xl p-3 text-sm text-[var(--foreground)] outline-none focus:ring-2 focus:ring-info-text resize-none"
              />
              <span className="text-xs text-[var(--foreground-muted)] text-right">{prompt.length}/2000</span>
            </label>

            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">Size</span>
              <div className="grid grid-cols-3 gap-2">
                {RATIOS.map((r) => (
                  <button
                    key={r.value}
                    type="button"
                    onClick={() => setAspectRatio(r.value)}
                    title={r.hint}
                    className={`px-2 py-2 rounded-xl text-xs font-medium border transition-all ${aspectRatio === r.value
                      ? "bg-info-text/15 border-info-border text-[var(--foreground)]"
                      : "border-[var(--border)] text-[var(--foreground-muted)] hover:text-[var(--foreground)]"}`}
                  >
                    {r.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">Style</span>
              <select
                value={style}
                onChange={(e) => setStyle(e.target.value)}
                className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 text-sm text-[var(--foreground)] outline-none"
              >
                {STYLES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </label>

            <label className="flex flex-col gap-2">
              <span className="text-sm font-semibold text-[var(--foreground)]">Reference image <span className="font-normal text-[var(--foreground-muted)]">(optional — edit or restyle a vault image)</span></span>
              <select
                value={referenceUrl}
                onChange={(e) => setReferenceUrl(e.target.value)}
                className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 text-sm text-[var(--foreground)] outline-none"
              >
                <option value="">None — create from text</option>
                {references.map((r) => <option key={r.url} value={r.url}>{r.title}</option>)}
              </select>
            </label>

            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" checked={enhance} onChange={(e) => setEnhance(e.target.checked)} className="w-4 h-4 accent-[var(--info-text)]" />
              <span className="text-sm text-[var(--foreground)]">Improve my prompt for better quality</span>
            </label>

            <button
              type="button"
              onClick={generate}
              disabled={!!busy || prompt.trim().length < 3}
              className="sticky bottom-0 mt-1 flex items-center justify-center gap-2 bg-info-text text-white px-6 py-3 rounded-2xl font-semibold transition-all disabled:opacity-50"
            >
              {busy === "generate" ? <Loader2 className="w-5 h-5 animate-spin" /> : draft ? <RefreshCw className="w-5 h-5" /> : <Sparkles className="w-5 h-5" />}
              {busy === "generate" ? "Generating… (up to a minute)" : draft ? "Regenerate" : "Generate image"}
            </button>

            {error && (
              <div className="p-3 rounded-xl bg-error-text/10 border border-error-border/20 text-error-text text-sm">{error}</div>
            )}
          </div>

          {/* Preview */}
          <div className="flex flex-col gap-3">
            <div className="relative flex-1 min-h-[240px] rounded-2xl bg-black/40 border border-[var(--border)] flex items-center justify-center overflow-hidden">
              {busy === "generate" ? (
                <div className="flex flex-col items-center gap-3 text-[var(--foreground-muted)]">
                  <Loader2 className="w-10 h-10 animate-spin text-info-text" />
                  <span className="text-sm">Creating a high-quality image…</span>
                </div>
              ) : draft ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={draft.draft_url} alt="AI generated preview" className="max-w-full max-h-[60vh] object-contain" />
              ) : (
                <div className="flex flex-col items-center gap-2 text-[var(--foreground-muted)] text-sm">
                  <ImagePlus className="w-10 h-10" />
                  Your image will appear here
                </div>
              )}
            </div>

            {draft && busy !== "generate" && (
              <>
                <p className="text-xs text-[var(--foreground-muted)]">
                  {draft.width}×{draft.height} • {(draft.size_bytes / 1024).toFixed(0)} KB • AI-generated
                </p>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={200}
                  placeholder="Title"
                  className="bg-[var(--surface)] border border-[var(--border)] rounded-xl p-2.5 text-sm text-[var(--foreground)] outline-none focus:ring-2 focus:ring-info-text"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={save}
                    disabled={!!busy}
                    className="flex-1 flex items-center justify-center gap-2 bg-success-text/90 hover:bg-success-text text-white px-4 py-2.5 rounded-xl font-semibold text-sm disabled:opacity-50"
                  >
                    {busy === "save" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save to Media Vault
                  </button>
                  <button
                    type="button"
                    onClick={() => { discardDraft(draft); setDraft(null); }}
                    disabled={!!busy}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold text-error-text bg-error-text/10 border border-error-border/30 disabled:opacity-50"
                  >
                    <Trash2 className="w-4 h-4" /> Discard
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
