"use client";

import { useState, useRef, useCallback, useEffect } from "react";
import * as tus from "tus-js-client";
import {
  Upload, FileText, CheckCircle2, AlertCircle,
  Loader2, Image as ImageIcon, Video as VideoIcon,
  ArrowRight, ShieldCheck, X, Play, Film, FileImage,
  CloudUpload, Plus, RotateCcw, ArrowLeft, MessageSquare,
  Music,
} from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useRouter, useSearchParams } from "next/navigation";
import Image from "next/image";
import { api } from "@/lib/api";
import { useTranslations } from "next-intl";

type UploadT = ReturnType<typeof useTranslations>;

import { TUS_THRESHOLD_BYTES, TUS_CHUNK_BYTES, MAX_IMAGE_MB, MAX_VIDEO_MB, MAX_AUDIO_MB, mediaSizeProblem } from "@/lib/uploadLimits";

interface FileEntry {
  file: File;
  previewUrl: string;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  publicUrl?: string;
  error?: string;
}

interface ExistingMedia {
  url: string;
  type: 'image' | 'video';
  kept: boolean; // false = user removed it, new file replaces it
}

interface ReviewItem {
  id: string;
  title: string;
  content_snapshot: { urls?: string[]; file_type?: string; copy?: string };
  notes?: { id: string; note_body: string; created_at: string }[];
}

function isVideo(file: File) { return file.type.startsWith('video/'); }
function isAudio(file: File) { return file.type.startsWith('audio/'); }
function isVideoUrl(url: string) { return /\.(mp4|mov|webm|ogg|avi)(\?|$)/i.test(url); }
function formatMB(bytes: number) { return (bytes / (1024 * 1024)).toFixed(1); }

function validateFile(file: File, t: UploadT): string | null {
  // Limits and checks come from the shared helper (lib/uploadLimits); only the wording is translated.
  const problem = mediaSizeProblem(file);
  if (!problem) return null;
  switch (problem.kind) {
    case 'video': return t('videoTooLarge', { max: problem.max, size: problem.size });
    case 'audio': return t('audioTooLarge', { max: problem.max, size: problem.size });
    case 'image': return t('imageTooLarge', { max: problem.max, size: problem.size });
    default: return t('unsupportedType');
  }
}

/**
 * Verifies a file is a genuine image by sniffing its magic bytes — catches
 * corrupted files and non-images renamed with an image extension (the browser
 * infers image/* from the extension, so validateFile alone can't tell).
 * Fails OPEN on read errors so it never blocks a legitimate file.
 */
async function isValidImageFile(file: File): Promise<boolean> {
  try {
    const buf = new Uint8Array(await file.slice(0, 65536).arrayBuffer());
    if (buf.length < 12) return false;
    const ascii = (s: number, e: number) => String.fromCharCode(...Array.from(buf.slice(s, e)));
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return true;          // jpeg
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return true; // png
    if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return true;          // gif
    if (buf[0] === 0x42 && buf[1] === 0x4d) return true;                              // bmp
    if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return true;              // webp
    if ((buf[0] === 0x49 && buf[1] === 0x49 && buf[2] === 0x2a && buf[3] === 0x00) ||
        (buf[0] === 0x4d && buf[1] === 0x4d && buf[2] === 0x00 && buf[3] === 0x2a)) return true; // tiff
    if (/^ftyp(heic|heif|heix|hevc|mif1|avif|avis)/.test(ascii(4, 12))) return true; // heif/avif
    const head = new TextDecoder().decode(buf.slice(0, 512)).trim().toLowerCase();
    if (head.includes('<svg') || (head.startsWith('<?xml') && head.includes('svg'))) return true; // svg
    return false;
  } catch {
    return true; // fail open on read error
  }
}

export default function CreatorUploadPage() {
  const t = useTranslations("libraryUpload");
  const router = useRouter();
  const searchParams = useSearchParams();
  const reviewItemId = searchParams.get('review_item_id');

  // Edit-mode state
  const [reviewItem, setReviewItem] = useState<ReviewItem | null>(null);
  const [reviewNotes, setReviewNotes] = useState<{ id: string; note_body: string; created_at: string }[]>([]);
  const [existingMedia, setExistingMedia] = useState<ExistingMedia[]>([]);
  const [loadingReviewItem, setLoadingReviewItem] = useState(!!reviewItemId);

  // Upload state
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [isDragging, setIsDragging] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [validationErrors, setValidationErrors] = useState<string[]>([]);
  const dropRef = useRef<HTMLDivElement>(null);

  const isEditMode = !!reviewItemId;

  // Load review item data when in edit mode
  useEffect(() => {
    if (!reviewItemId) return;
    Promise.all([
      api.get(`/api/v1/review-queue/items/${reviewItemId}`),
      api.get(`/api/v1/review-queue/items/${reviewItemId}/notes`),
    ]).then(([itemRes, notesRes]) => {
      if (itemRes?.item || itemRes?.data) {
        const item: ReviewItem = itemRes.item || itemRes.data;
        setReviewItem(item);
        setTitle(item.title || "");
        const urls: string[] = item.content_snapshot?.urls || [];
        setExistingMedia(urls.map(url => ({
          url,
          type: isVideoUrl(url) ? 'video' : 'image',
          kept: true,
        })));
      }
      if (notesRes?.data) {
        setReviewNotes(notesRes.data);
      }
    }).catch(() => {}).finally(() => setLoadingReviewItem(false));
  }, [reviewItemId]);

  const addFiles = useCallback((incoming: File[]) => {
    const errors: string[] = [];
    const valid: FileEntry[] = [];
    for (const file of incoming) {
      const err = validateFile(file, t);
      if (err) { errors.push(`${file.name}: ${err}`); continue; }
      valid.push({ file, previewUrl: URL.createObjectURL(file), progress: 0, status: 'pending' });
    }
    setValidationErrors(errors);
    setEntries(prev => [...prev, ...valid]);
  }, [t]);

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.length) addFiles(Array.from(e.target.files));
    e.target.value = '';
  };

  const removeEntry = (idx: number) => {
    setEntries(prev => {
      URL.revokeObjectURL(prev[idx].previewUrl);
      return prev.filter((_, i) => i !== idx);
    });
  };

  const removeExisting = (idx: number) => {
    setExistingMedia(prev => prev.map((m, i) => i === idx ? { ...m, kept: false } : m));
  };

  const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); setIsDragging(true); };
  const handleDragLeave = () => setIsDragging(false);
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    addFiles(Array.from(e.dataTransfer.files));
  };

  const uploadSingleFile = async (idx: number, file: File, userId: string): Promise<string> => {
    const ext = file.name.split('.').pop();
    const path = `library/${userId}/${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;

    if (file.size > TUS_THRESHOLD_BYTES) {
      // ── Large file: TUS resumable upload (chunks of 6 MB, auto-retries) ──────
      // Supabase's standard /storage/v1/object endpoint caps at ~6 MB per request.
      // The resumable endpoint handles files up to 5 GB on Pro plans.
      // Must use *.storage.supabase.co to bypass Kong proxy body-size limits.
      await new Promise<void>((resolve, reject) => {
        supabase.auth.getSession().then(({ data: sessionData }) => {
          const token = sessionData?.session?.access_token;
          if (!token) { reject(new Error(t('notAuthenticated'))); return; }

          const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
          const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
          // Use dedicated storage hostname (*.storage.supabase.co) to bypass Kong proxy body-size limits
          // Fall back to the generic API hostname for local/self-hosted Supabase
          const isManagedSupabase = supabaseUrl.includes('.supabase.co');
          const storageEndpoint = isManagedSupabase
            ? `https://${supabaseUrl.replace(/^https?:\/\//, '').split('.')[0]}.storage.supabase.co/storage/v1/upload/resumable`
            : `${supabaseUrl}/storage/v1/upload/resumable`;
          const upload = new tus.Upload(file, {
            endpoint: storageEndpoint,
            retryDelays: [0, 3000, 5000, 10000, 20000],
            headers: {
              authorization: `Bearer ${token}`,
              apikey: supabaseAnonKey,
              'x-upsert': 'true',
            },
            uploadDataDuringCreation: true, // Official Supabase TUS example requires this
            removeFingerprintOnSuccess: true,
            metadata: {
              bucketName: 'media',
              objectName: path,
              contentType: file.type,
              cacheControl: '3600',
            },
            chunkSize: TUS_CHUNK_BYTES,
            onError: (err) => reject(new Error(t('uploadFailedWith', { error: String((err as Error).message ?? err) }))),
            onProgress: (uploaded, total) => {
              const pct = Math.round((uploaded / total) * 95); // cap at 95 until onSuccess
              setEntries(prev => prev.map((e, i) => i === idx ? { ...e, progress: pct } : e));
            },
            onSuccess: () => resolve(),
          });
          upload.start();
        }).catch(reject);
      });
    } else {
      // ── Small file: standard SDK upload ───────────────────────────────────────
      const { error: upErr } = await supabase.storage
        .from('media')
        .upload(path, file, { upsert: true, cacheControl: '3600', contentType: file.type });

      if (upErr) {
        throw new Error(t('uploadFailedWith', { error: (upErr as { message?: string }).message ?? t('unknownError') }));
      }
    }

    const { data: { publicUrl } } = supabase.storage.from('media').getPublicUrl(path);
    setEntries(prev => prev.map((e, i) => i === idx ? { ...e, progress: 100, status: 'done', publicUrl } : e));
    return publicUrl;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const keptUrls = existingMedia.filter(m => m.kept).map(m => m.url);
    const hasMedia = entries.length > 0 || keptUrls.length > 0;

    if (!hasMedia || !title.trim()) {
      setMessage({ type: 'error', text: t('needFileAndTitle') });
      return;
    }

    setIsUploading(true);
    setMessage(null);

    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error(t('notAuthenticated'));

      setEntries(prev => prev.map(e => ({ ...e, status: 'uploading' as const })));

      const newUrls: string[] = [];
      for (let i = 0; i < entries.length; i++) {
        try {
          const f = entries[i].file;
          // Block corrupted / fake images before they reach storage.
          if (f.type.startsWith('image/') && !(await isValidImageFile(f))) {
            const msg = t('invalidImage');
            setEntries(prev => prev.map((e, j) => j === i ? { ...e, status: 'error', error: msg } : e));
            throw new Error(`${f.name}: ${msg}`);
          }
          const url = await uploadSingleFile(i, entries[i].file, user.id);
          newUrls.push(url);
        } catch (uploadErr) {
          const msg = uploadErr instanceof Error ? uploadErr.message : t('uploadFailed');
          setEntries(prev => prev.map((e, j) => j === i ? { ...e, status: 'error', error: msg } : e));
          throw new Error(msg);
        }
      }

      const finalUrls = [...keptUrls, ...newUrls];

      if (isEditMode && reviewItemId) {
        // Replace media + resubmit to review queue
        await api.post(`/api/v1/review-queue/items/${reviewItemId}/action`, {
          action: 'resubmit',
          new_urls: finalUrls,
        });
        setMessage({ type: 'success', text: t('resubmitted') });
        setTimeout(() => router.push('/returned'), 1500);
      } else {
        // Normal library upload
        const hasVideo = entries.some(e => isVideo(e.file));
        const hasImage = entries.some(e => e.file.type.startsWith('image/'));
        const hasAudio = entries.some(e => isAudio(e.file));
        const fileType = (hasVideo || hasImage) && hasAudio
          ? 'mixed'
          : hasVideo && hasImage
            ? 'mixed'
            : hasVideo ? 'video'
            : hasAudio ? 'audio'
            : 'image';
        const totalSizeBytes = entries.reduce((acc, e) => acc + e.file.size, 0);

        const result = await api.post('/api/v1/library/upload', {
          title: title.trim(),
          urls: newUrls,
          file_type: fileType,
          file_size_bytes: totalSizeBytes,
          description: description.trim() || undefined,
        });

        if (result?.success === false || result?.error) {
          throw new Error(typeof result.error === 'string' ? result.error : t('registrationFailed'));
        }

        const n = entries.length;
        if (result?.status === 'pending_review') {
          setMessage({ type: 'success', text: t('sentToReview', { count: n }) });
        } else if (result?.status === 'blocked') {
          setMessage({ type: 'error', text: t('flagged', { count: n }) });
        } else {
          setMessage({ type: 'success', text: t('uploaded', { count: n }) });
        }
        setTitle(""); setDescription(""); setEntries([]); setValidationErrors([]);
      }
    } catch (err) {
      setMessage({ type: 'error', text: err instanceof Error ? err.message : t('uploadFailedRetry') });
    } finally {
      setIsUploading(false);
    }
  };

  const imageCount = entries.filter(e => e.file.type.startsWith('image/')).length;
  const videoCount = entries.filter(e => isVideo(e.file)).length;
  const audioCount = entries.filter(e => isAudio(e.file)).length;
  const keptCount = existingMedia.filter(m => m.kept).length;

  if (loadingReviewItem) {
    return (
      <div className="max-w-4xl mx-auto p-4 sm:p-8 flex items-center justify-center py-32">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--foreground-muted)]" />
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto p-4 sm:p-8">
      {/* Header */}
      <div className="mb-8">
        {isEditMode && (
          <button
            onClick={() => router.push('/returned')}
            className="flex items-center gap-1.5 text-xs text-[var(--foreground-muted)] hover:text-[var(--foreground)] mb-4 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {t('backToReturned')}
          </button>
        )}
        <h1 className="text-3xl font-bold text-[var(--foreground)] mb-2">
          {isEditMode ? t('titleEdit') : t('titleCreate')}
        </h1>
        <p className="text-[var(--foreground-muted)]">
          {isEditMode
            ? t('subtitleEdit')
            : t('subtitleCreate')}
        </p>
        {!isEditMode && (
          <div className="flex items-center gap-3 mt-3 flex-wrap">
            <span className="flex items-center gap-1.5 text-xs text-[var(--foreground-muted)] bg-[var(--surface)] px-3 py-1.5 rounded-full border border-[var(--border)]">
              <FileImage className="w-3.5 h-3.5 text-sky-400" /> {t('imagesUpTo', { max: MAX_IMAGE_MB })}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-[var(--foreground-muted)] bg-[var(--surface)] px-3 py-1.5 rounded-full border border-[var(--border)]">
              <Film className="w-3.5 h-3.5 text-violet-400" /> {t('videosUpTo', { max: MAX_VIDEO_MB })}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-[var(--foreground-muted)] bg-[var(--surface)] px-3 py-1.5 rounded-full border border-[var(--border)]">
              <Music className="w-3.5 h-3.5 text-emerald-400" /> {t('audioUpTo', { max: MAX_AUDIO_MB })}
            </span>
          </div>
        )}
      </div>

      {/* Reviewer notes banner (edit mode only) */}
      {isEditMode && reviewNotes.length > 0 && (
        <div className="mb-6 p-4 rounded-2xl border border-orange-500/20 bg-orange-500/5">
          <div className="flex items-center gap-2 mb-2">
            <MessageSquare className="w-4 h-4 text-orange-400" />
            <span className="text-sm font-semibold text-orange-400">{t('reviewerNotes')}</span>
          </div>
          <ul className="space-y-1.5">
            {reviewNotes.map(n => (
              <li key={n.id} className="text-sm text-[var(--foreground)]">{n.note_body}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="bg-[var(--card)]/50 border border-[var(--border)] rounded-3xl p-4 sm:p-8 backdrop-blur-xl">
        <form onSubmit={handleSubmit} className="space-y-6">

          {/* Title */}
          <div>
            <label className="block text-sm font-medium text-[var(--foreground)] mb-2">
              {t('assetTitle')} <span className="text-error-text">*</span>
            </label>
            <div className="relative">
              <FileText className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--foreground-muted)]" />
              <input
                type="text"
                value={title}
                onChange={e => setTitle(e.target.value)}
                placeholder={t('titlePlaceholder')}
                className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-2xl py-4 pl-12 pr-4 text-[var(--foreground)] focus:ring-2 focus:ring-info-text transition-all outline-none"
                required
              />
            </div>
          </div>

          {/* Description (normal mode only) */}
          {!isEditMode && (
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-2">
                {t('description')} <span className="text-[var(--foreground-muted)] font-normal">{t('optional')}</span>
              </label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder={t('descriptionPlaceholder')}
                rows={2}
                className="w-full bg-[var(--surface)] border border-[var(--border)] rounded-2xl py-3 px-4 text-[var(--foreground)] focus:ring-2 focus:ring-info-text transition-all outline-none resize-none text-sm"
              />
            </div>
          )}

          {/* Existing media (edit mode) */}
          {isEditMode && existingMedia.length > 0 && (
            <div>
              <label className="block text-sm font-medium text-[var(--foreground)] mb-2">
                {t('currentMedia')}
                <span className="text-xs font-normal text-[var(--foreground-muted)] ml-2">
                  {t('currentMediaHint')}
                </span>
              </label>
              <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                {existingMedia.map((media, idx) => (
                  <div
                    key={idx}
                    className={`relative aspect-video rounded-xl overflow-hidden border transition-all group/existing ${
                      media.kept
                        ? 'border-[var(--border)] bg-black/60'
                        : 'border-red-500/40 bg-red-500/5 opacity-40'
                    }`}
                  >
                    {media.type === 'video' ? (
                      <video src={media.url} className="w-full h-full object-cover opacity-70" muted preload="metadata" />
                    ) : (
                      <Image src={media.url} alt={t('currentMediaAlt')} fill className="object-cover opacity-80" unoptimized />
                    )}

                    {media.kept ? (
                      <button
                        type="button"
                        onClick={() => removeExisting(idx)}
                        className="absolute top-2 right-2 w-6 h-6 rounded-full bg-red-500 text-white flex items-center justify-center opacity-0 group-hover/existing:opacity-100 transition-all shadow-lg"
                        title={t('removeMedia')}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    ) : (
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="text-xs font-semibold text-red-400 bg-black/60 px-2 py-1 rounded">{t('removed')}</span>
                        <button
                          type="button"
                          onClick={() => setExistingMedia(prev => prev.map((m, i) => i === idx ? { ...m, kept: true } : m))}
                          className="absolute bottom-2 right-2 text-[10px] text-[var(--foreground-muted)] hover:text-[var(--foreground)] underline"
                        >
                          {t('undo')}
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Drop Zone */}
          <div>
            <label className="block text-sm font-medium text-[var(--foreground)] mb-2">
              {isEditMode ? t('newMedia') : t('mediaFiles')}{' '}
              {!isEditMode && <span className="text-error-text">*</span>}
              {isEditMode && (
                <span className="text-xs font-normal text-[var(--foreground-muted)] ml-2">
                  {keptCount > 0 ? t('optionalReplacement') : t('requiredReplacement')}
                </span>
              )}
            </label>

            <div
              ref={dropRef}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={`relative border-2 border-dashed rounded-3xl transition-all ${
                isDragging
                  ? 'border-info-border bg-info-text/5 scale-[1.01]'
                  : entries.length === 0
                    ? 'border-[var(--border)] bg-[var(--surface)] hover:border-info-border/50 hover:bg-info-text/5'
                    : 'border-success-border/40 bg-success-text/5'
              }`}
            >
              {entries.length === 0 && (
                <label className="block p-14 text-center cursor-pointer">
                  <input type="file" multiple onChange={handleFileInput} accept="image/*,video/*,audio/*" className="sr-only" />
                  <div className="flex flex-col items-center">
                    <div className="w-16 h-16 bg-[var(--card)] rounded-2xl flex items-center justify-center mb-4 border border-[var(--border)]">
                      {isDragging ? <CloudUpload className="w-7 h-7 text-info-text" /> : <Upload className="w-7 h-7 text-[var(--foreground-muted)]" />}
                    </div>
                    <p className="text-[var(--foreground)] font-semibold mb-1">
                      {isDragging ? t('dropHere') : t('dragOrBrowse')}
                    </p>
                    <p className="text-[var(--foreground-muted)] text-sm">{t('dropHintLimits', { image: MAX_IMAGE_MB, video: MAX_VIDEO_MB })}</p>
                    <div className="flex gap-3 mt-4 flex-wrap justify-center">
                      <span className="flex items-center gap-1.5 text-xs bg-sky-500/10 text-sky-400 px-3 py-1.5 rounded-full border border-sky-500/20">
                        <ImageIcon className="w-3.5 h-3.5" /> {t('chipImages')}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs bg-violet-500/10 text-violet-400 px-3 py-1.5 rounded-full border border-violet-500/20">
                        <VideoIcon className="w-3.5 h-3.5" /> {t('chipVideos')}
                      </span>
                      <span className="flex items-center gap-1.5 text-xs bg-emerald-500/10 text-emerald-400 px-3 py-1.5 rounded-full border border-emerald-500/20">
                        <Music className="w-3.5 h-3.5" /> {t('chipAudio')}
                      </span>
                    </div>
                  </div>
                </label>
              )}

              {entries.length > 0 && (
                <div className="p-4">
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-4">
                    {entries.map((entry, idx) => (
                      <div key={idx} className="relative aspect-video rounded-xl overflow-hidden bg-black/60 border border-[var(--border)] group/thumb">
                        {isVideo(entry.file) ? (
                          <>
                            <video src={entry.previewUrl} className="w-full h-full object-cover opacity-70" muted preload="metadata" />
                            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                              <div className="w-10 h-10 bg-black/60 rounded-full flex items-center justify-center backdrop-blur-sm">
                                <Play className="w-4 h-4 text-foreground fill-white ml-0.5" />
                              </div>
                            </div>
                          </>
                        ) : isAudio(entry.file) ? (
                          <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-br from-emerald-900/60 to-black/80 gap-2 p-2">
                            <div className="w-10 h-10 bg-emerald-500/20 rounded-full flex items-center justify-center border border-emerald-500/30">
                              <Music className="w-5 h-5 text-emerald-400" />
                            </div>
                            <audio src={entry.previewUrl} controls className="w-full h-7 opacity-80" preload="metadata" />
                          </div>
                        ) : (
                          <Image src={entry.previewUrl} alt={t('previewAlt', { index: idx + 1 })} fill className="object-cover opacity-80" unoptimized />
                        )}
                        <div className={`absolute top-2 left-2 flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold backdrop-blur-sm ${
                          isVideo(entry.file) ? 'bg-violet-600/80 text-foreground' : isAudio(entry.file) ? 'bg-emerald-600/80 text-foreground' : 'bg-sky-600/80 text-foreground'
                        }`}>
                          {isVideo(entry.file) ? <Film className="w-2.5 h-2.5" /> : isAudio(entry.file) ? <Music className="w-2.5 h-2.5" /> : <ImageIcon className="w-2.5 h-2.5" />}
                          {isVideo(entry.file) ? t('badgeVideo') : isAudio(entry.file) ? t('badgeAudio') : t('badgeImage')}
                        </div>
                        {!isUploading && (
                          <button
                            type="button"
                            onClick={() => removeEntry(idx)}
                            className="absolute top-2 right-2 w-6 h-6 rounded-full bg-error-text text-foreground flex items-center justify-center opacity-0 group-hover/thumb:opacity-100 transition-all hover:scale-110 shadow-lg z-10"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                        {entry.status === 'uploading' && (
                          <div className="absolute inset-x-0 bottom-0">
                            <div className="h-1.5 bg-black/40 overflow-hidden">
                              <div className="h-full bg-info-text animate-pulse" style={{ width: '100%' }} />
                            </div>
                            <div className="bg-black/60 backdrop-blur text-center text-[10px] text-foreground py-1">{t('uploadingThumb')}</div>
                          </div>
                        )}
                        {entry.status === 'done' && (
                          <div className="absolute inset-0 bg-success-text/20 flex items-center justify-center">
                            <CheckCircle2 className="w-6 h-6 text-success-text" />
                          </div>
                        )}
                        {entry.status === 'error' && (
                          <div className="absolute inset-0 bg-error-text/20 flex items-center justify-center">
                            <AlertCircle className="w-5 h-5 text-error-text" />
                          </div>
                        )}
                        <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 to-transparent p-2 opacity-0 group-hover/thumb:opacity-100 transition-opacity pointer-events-none">
                          <p className="text-[10px] text-foreground truncate font-medium">{entry.file.name}</p>
                          <p className="text-[9px] text-white/60">{formatMB(entry.file.size)} MB</p>
                        </div>
                      </div>
                    ))}

                    {!isUploading && (
                      <label className="relative aspect-video rounded-xl border-2 border-dashed border-[var(--border)] hover:border-info-border bg-[var(--surface)] hover:bg-info-text/5 transition-all cursor-pointer flex flex-col items-center justify-center gap-2 group/add">
                        <input type="file" multiple onChange={handleFileInput} accept="image/*,video/*,audio/*" className="sr-only" />
                        <Plus className="w-6 h-6 text-[var(--foreground-muted)] group-hover/add:text-info-text transition-colors" />
                        <span className="text-xs text-[var(--foreground-muted)] group-hover/add:text-info-text transition-colors font-medium">{t('addMore')}</span>
                      </label>
                    )}
                  </div>

                  <div className="flex items-center justify-between px-2">
                    <div className="flex items-center gap-3 text-sm">
                      {imageCount > 0 && (
                        <span className="flex items-center gap-1.5 text-sky-400">
                          <ImageIcon className="w-3.5 h-3.5" /> {t('imageCount', { count: imageCount })}
                        </span>
                      )}
                      {videoCount > 0 && (
                        <span className="flex items-center gap-1.5 text-violet-400">
                          <Film className="w-3.5 h-3.5" /> {t('videoCount', { count: videoCount })}
                        </span>
                      )}
                      {audioCount > 0 && (
                        <span className="flex items-center gap-1.5 text-emerald-400">
                          <Music className="w-3.5 h-3.5" /> {t('audioCount', { count: audioCount })}
                        </span>
                      )}
                    </div>
                    <span className="text-xs text-[var(--foreground-muted)]">{t('hoverToRemove')}</span>
                  </div>
                </div>
              )}
            </div>

            {validationErrors.length > 0 && (
              <div className="mt-3 space-y-1">
                {validationErrors.map((err, i) => (
                  <p key={i} className="text-xs text-error-text flex items-center gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 flex-shrink-0" /> {err}
                  </p>
                ))}
              </div>
            )}
          </div>

          {/* Status message */}
          {message && (
            <div className={`p-4 rounded-2xl flex items-center gap-3 ${
              message.type === 'success'
                ? 'bg-success-text/10 text-success-text border border-success-border/20'
                : 'bg-error-text/10 text-error-text border border-error-border/20'
            }`}>
              {message.type === 'success' ? <CheckCircle2 className="w-5 h-5 flex-shrink-0" /> : <AlertCircle className="w-5 h-5 flex-shrink-0" />}
              <p className="text-sm font-medium">{message.text}</p>
            </div>
          )}

          {/* Submit */}
          <button
            type="submit"
            disabled={isUploading || (!title.trim()) || (entries.length === 0 && keptCount === 0)}
            className={`w-full py-4 rounded-2xl font-bold flex items-center justify-center gap-2 transition-all ${
              isUploading || !title.trim() || (entries.length === 0 && keptCount === 0)
                ? 'bg-[var(--surface)] text-[var(--foreground-muted)] cursor-not-allowed'
                : isEditMode
                  ? 'bg-gradient-to-r from-orange-600 to-amber-600 text-white hover:shadow-lg hover:shadow-orange-500/20 active:scale-[0.98]'
                  : 'bg-gradient-to-r from-indigo-600 to-violet-600 text-foreground hover:shadow-lg hover:shadow-info-text/20 active:scale-[0.98]'
            }`}
          >
            {isUploading ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                {entries.length > 0
                  ? t('uploadingProgress', { done: entries.filter(e => e.status === 'done').length, total: entries.length })
                  : t('resubmitting')}
              </>
            ) : isEditMode ? (
              <>
                <RotateCcw className="w-5 h-5" />
                {entries.length > 0 ? t('updateAndResubmit') : t('resubmit')}
              </>
            ) : (
              <>
                <ShieldCheck className="w-5 h-5" />
                {entries.length > 0 ? t('uploadFiles', { count: entries.length }) : t('uploadToLibrary')}
              </>
            )}
          </button>
        </form>
      </div>

      {!isEditMode && (
        <div className="mt-6 flex items-center justify-center gap-4 text-[var(--foreground-muted)] text-sm">
          <p>{t('visibleToManagers')}</p>
          <span>•</span>
          <button
            onClick={() => router.push('/library')}
            className="text-info-text hover:text-info-text transition-colors flex items-center gap-1"
          >
            {t('viewLibrary')} <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
