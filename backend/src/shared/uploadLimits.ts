/**
 * Media upload limits (keep in sync with frontend/src/lib/uploadLimits.ts).
 *
 * Storage has one global cap (250 MB, same for images and videos in the "media" bucket),
 * so the per-type limits are enforced here using the stored object's real size.
 */

import { logger } from './logger';

const MB = 1024 * 1024;
export const MAX_IMAGE_BYTES = 100 * MB;
export const MAX_VIDEO_BYTES = 250 * MB;
export const MAX_AUDIO_BYTES = 50 * MB;
/** Must not exceed the storage service's global FILE_SIZE_LIMIT (262144000 on the VM). */
export const MEDIA_BUCKET_LIMIT_BYTES = 250 * MB;

export function maxBytesFor(contentType: string): number | null {
  const t = (contentType || '').toLowerCase();
  if (t.startsWith('video/')) return MAX_VIDEO_BYTES;
  if (t.startsWith('image/')) return MAX_IMAGE_BYTES;
  if (t.startsWith('audio/')) return MAX_AUDIO_BYTES;
  return null;
}

/**
 * Checks each stored file against its type's limit using a HEAD request
 * (real Content-Length / Content-Type, not what the browser claimed).
 * Returns a user-facing error, or null when everything is within limits.
 * If the size cannot be read, the file is not blocked (storage still enforces its global cap).
 */
export async function storedSizeError(urls: string[], fetchImpl: typeof fetch = fetch): Promise<string | null> {
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000) });
      if (!res.ok) continue;
      const size = Number(res.headers.get('content-length'));
      const type = res.headers.get('content-type') || '';
      const max = maxBytesFor(type);
      if (!max || !Number.isFinite(size) || size <= 0) continue;
      if (size > max) {
        const kind = type.startsWith('video/') ? 'Videos' : type.startsWith('image/') ? 'Images' : 'Audio files';
        return `This file is ${(size / MB).toFixed(1)} MB. ${kind} can be up to ${max / MB} MB.`;
      }
    } catch (err) {
      logger.warn({ err: (err as Error).message }, '[uploadLimits] Could not read stored file size');
    }
  }
  return null;
}
