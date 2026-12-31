"use client";

import { useState, useRef, useCallback } from "react";
import Image from "next/image";
import { PackageCheck, Plus, GripVertical } from "lucide-react";
import { useTranslations } from "next-intl";

interface MediaPackManagerProps {
  allUrls: string[];
  fileType: string;
  selectedUrls: string[];
  onSelectionChange: (urls: string[]) => void;
}

export default function MediaPackManager({
  allUrls,
  fileType,
  selectedUrls,
  onSelectionChange,
}: MediaPackManagerProps) {
  const t = useTranslations("publishParts");
  // Items not yet included in the post — show ALL URLs as available so the
  // same file can be added multiple times (e.g. carousel with duplicate images).
  // Unlike the old behavior, we no longer remove already-selected URLs from the
  // available pool.
  const removedUrls = [...allUrls];

  // ── Drag-to-reorder state ─────────────────────────────────────────────────
  const dragIndex = useRef<number | null>(null);
  const dragOverIndex = useRef<number | null>(null);
  const [draggingIdx, setDraggingIdx] = useState<number | null>(null);

  const handleDragStart = (idx: number) => {
    dragIndex.current = idx;
    setDraggingIdx(idx);
  };

  const handleDragEnter = (idx: number) => {
    dragOverIndex.current = idx;
  };

  const handleDragEnd = useCallback(() => {
    const from = dragIndex.current;
    const to = dragOverIndex.current;
    if (from !== null && to !== null && from !== to) {
      const next = [...selectedUrls];
      const [moved] = next.splice(from, 1);
      next.splice(to, 0, moved);
      onSelectionChange(next);
    }
    dragIndex.current = null;
    dragOverIndex.current = null;
    setDraggingIdx(null);
  }, [selectedUrls, onSelectionChange]);

  // ── Remove a file from the post (moves to "available" pool) ──────────────
  const removeFromPost = (idx: number) => {
    onSelectionChange(selectedUrls.filter((_, i) => i !== idx));
  };

  // ── Re-add a file back into the post ─────────────────────────────────────
  const addToPost = (url: string) => {
    onSelectionChange([...selectedUrls, url]);
  };

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--card)] overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--border)] bg-[var(--surface)]/60">
        <div className="flex items-center gap-2">
          <PackageCheck className="w-4 h-4 text-info-text" />
          <span className="text-sm font-bold text-[var(--foreground)]">{t("mediaPackTitle")}</span>
        </div>
        <span className="text-xs text-[var(--foreground-muted)]">
          {t.rich("mediaPackInPostCount", {
            selected: selectedUrls.length,
            total: allUrls.length,
            b: (chunks) => <span className="text-[var(--foreground)] font-bold">{chunks}</span>,
          })}
        </span>
      </div>

      <div className="p-4 space-y-5">

        {/* ── SELECTED (IN POST) — draggable ────────────────────────────── */}
        <div>
          <p className="text-[10px] uppercase font-bold text-[var(--foreground-muted)] tracking-widest mb-3">
            {t("mediaPackInPostHeading")}
          </p>
          {selectedUrls.length === 0 ? (
            <p className="text-xs text-[var(--foreground-muted)] italic text-center py-4">
              {t("mediaPackEmpty")}
            </p>
          ) : (
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
              {selectedUrls.map((url, idx) => (
                <div
                  key={`selected-${idx}`}
                  draggable
                  onDragStart={() => handleDragStart(idx)}
                  onDragEnter={() => handleDragEnter(idx)}
                  onDragEnd={handleDragEnd}
                  onDragOver={(e) => e.preventDefault()}
                   className={`relative group aspect-square rounded-xl overflow-hidden border-2 cursor-grab active:cursor-grabbing transition-all select-none ${
                     draggingIdx === idx
                       ? "border-info-border opacity-40 scale-95"
                       : "border-[var(--border)] hover:border-info-border"
                  }`}
                >
                  {fileType === "video" ? (
                    <video src={url} className="w-full h-full object-cover pointer-events-none" />
                  ) : (
                    <Image src={url} alt={t("mediaPackFileAlt", { index: idx + 1 })} fill className="object-cover pointer-events-none" draggable={false} />
                  )}

                  {/* Order badge */}
                  <div className="absolute top-1 left-1 bg-info-text text-foreground text-[10px] font-black w-5 h-5 rounded-full flex items-center justify-center shadow pointer-events-none">
                    {idx + 1}
                  </div>

                  {/* Drag handle indicator */}
                  <div className="absolute top-1 right-6 opacity-0 group-hover:opacity-70 transition-opacity pointer-events-none">
                    <GripVertical className="w-3 h-3 text-foreground drop-shadow" />
                  </div>

                  {/* ✕ Remove button */}
                  <button
                    onClick={() => removeFromPost(idx)}
                    className="absolute top-1 right-1 w-5 h-5 rounded-full bg-error-text text-foreground flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all hover:brightness-110 hover:scale-110 shadow z-10 text-[10px] font-black leading-none"
                    title={t("mediaPackRemoveFromPost")}
                  >
                    ✕
                  </button>

                  {/* Bottom overlay */}
                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent p-1 opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none">
                    <p className="text-[8px] text-foreground text-center font-bold">{t("mediaPackDragToReorder")}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ── AVAILABLE POOL (removed / not yet added) ──────────────────── */}
        {removedUrls.length > 0 && (
          <div>
            <div className="h-px bg-[var(--border)] mb-4" />
            <p className="text-[10px] uppercase font-bold text-[var(--foreground-muted)] tracking-widest mb-3">
              {t("mediaPackAvailableHeading")}
            </p>
            <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 gap-3">
              {removedUrls.map((url, idx) => (
                <div
                  key={`available-${idx}`}
                  className="relative group aspect-square rounded-xl overflow-hidden border-2 border-dashed border-[var(--border)] opacity-50 hover:opacity-90 transition-all"
                >
                  {fileType === "video" ? (
                    <video src={url} className="w-full h-full object-cover pointer-events-none" />
                  ) : (
                    <Image src={url} alt={t("mediaPackAvailableAlt", { index: idx + 1 })} fill className="object-cover pointer-events-none" draggable={false} />
                  )}

                  {/* + Re-add button */}
                  <button
                    onClick={() => addToPost(url)}
                    className="absolute inset-0 flex items-center justify-center bg-black/50 opacity-0 group-hover:opacity-100 transition-all"
                    title={t("mediaPackAddToPost")}
                  >
                    <div className="w-8 h-8 rounded-full bg-success-text text-foreground flex items-center justify-center shadow-lg hover:brightness-110 hover:scale-110 transition-all">
                      <Plus className="w-4 h-4" />
                    </div>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Footer */}
        <div className="pt-1 border-t border-[var(--border)] flex items-center gap-2">
          <div className="w-1.5 h-1.5 rounded-full bg-success-text" />
          <p className="text-[10px] text-[var(--foreground-muted)]">
            {t.rich("mediaPackCarouselFooter", {
              count: selectedUrls.length,
              b: (chunks) => <span className="text-[var(--foreground)] font-bold">{chunks}</span>,
            })}
            {removedUrls.length > 0 && <span className="text-[var(--foreground-muted)]"> {t("mediaPackAvailablePoolCount", { count: removedUrls.length })}</span>}
          </p>
        </div>
      </div>
    </div>
  );
}
