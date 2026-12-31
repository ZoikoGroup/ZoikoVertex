/**
 * Media upload limits — one place for the whole app (keep in sync with
 * backend/src/shared/uploadLimits.ts).
 *
 * Server side (Dec 2026): gateway accepts 300 MB per request, storage 250 MB per file.
 * Storage has a single global cap, so the per-type limits below are enforced here and in the backend.
 */

export const MAX_IMAGE_MB = 100;
export const MAX_VIDEO_MB = 250;
export const MAX_AUDIO_MB = 50;

/** Files above this go through resumable (TUS) upload, in chunks of TUS_CHUNK_BYTES. */
export const TUS_THRESHOLD_BYTES = 6 * 1024 * 1024;
/** 6 MB: Supabase's documented chunk size, well under Cloudflare's 100 MB per-request limit. */
export const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

const MB = 1024 * 1024;
const formatMB = (bytes: number) => (bytes / MB).toFixed(1);

/** Why a file cannot be uploaded (too large for its type, or an unsupported type), otherwise null.
 *  Structured so a translated UI can word the message; {@link mediaSizeError} is the English one. */
export function mediaSizeProblem(
  file: { size: number; type: string },
): { kind: "video" | "image" | "audio"; size: string; max: number } | { kind: "unsupported" } | null {
  const t = file.type || "";
  if (t.startsWith("video/")) {
    if (file.size > MAX_VIDEO_MB * MB) return { kind: "video", size: formatMB(file.size), max: MAX_VIDEO_MB };
  } else if (t.startsWith("image/")) {
    if (file.size > MAX_IMAGE_MB * MB) return { kind: "image", size: formatMB(file.size), max: MAX_IMAGE_MB };
  } else if (t.startsWith("audio/")) {
    if (file.size > MAX_AUDIO_MB * MB) return { kind: "audio", size: formatMB(file.size), max: MAX_AUDIO_MB };
  } else {
    return { kind: "unsupported" };
  }
  return null;
}

/** Returns an error message when the file is too large (or unsupported), otherwise null. */
export function mediaSizeError(file: { size: number; type: string }): string | null {
  const p = mediaSizeProblem(file);
  if (!p) return null;
  switch (p.kind) {
    case "video": return `This video is ${p.size} MB. Videos can be up to ${p.max} MB.`;
    case "image": return `This image is ${p.size} MB. Images can be up to ${p.max} MB.`;
    case "audio": return `This audio file is ${p.size} MB. Audio can be up to ${p.max} MB.`;
    default: return "Only images, videos and audio files are supported.";
  }
}
