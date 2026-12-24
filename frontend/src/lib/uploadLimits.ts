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

/** Returns an error message when the file is too large (or unsupported), otherwise null. */
export function mediaSizeError(file: { size: number; type: string }): string | null {
  const t = file.type || "";
  if (t.startsWith("video/")) {
    if (file.size > MAX_VIDEO_MB * MB) return `This video is ${formatMB(file.size)} MB. Videos can be up to ${MAX_VIDEO_MB} MB.`;
  } else if (t.startsWith("image/")) {
    if (file.size > MAX_IMAGE_MB * MB) return `This image is ${formatMB(file.size)} MB. Images can be up to ${MAX_IMAGE_MB} MB.`;
  } else if (t.startsWith("audio/")) {
    if (file.size > MAX_AUDIO_MB * MB) return `This audio file is ${formatMB(file.size)} MB. Audio can be up to ${MAX_AUDIO_MB} MB.`;
  } else {
    return "Only images, videos and audio files are supported.";
  }
  return null;
}
