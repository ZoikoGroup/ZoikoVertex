/**
 * imageGenerator.ts — text-to-image (and edit-from-reference) via Google's Gemini
 * image models. One high-quality image per request.
 *
 * Models are tried in order; a retired / unavailable / rate-limited model falls
 * through to the next. Override without code via env:
 *   AI_MODELS_IMAGE="gemini-3-pro-image,gemini-3.1-flash-image"
 * Key: GEMINI_IMAGE_API_KEY (a paid, billing-enabled key — image models are not on
 * the free tier) falling back to GEMINI_API_KEY.
 *
 * The whole call (all fallbacks) stays inside a time budget so the HTTP request
 * finishes before Cloudflare (100 s) cuts the connection.
 */

import { logger } from '../../../shared/logger';

export const ASPECT_RATIOS = ['1:1', '4:5', '9:16', '16:9', '3:4', '4:3'] as const;
export type AspectRatio = (typeof ASPECT_RATIOS)[number];

// Best quality first. "gemini-3-pro-image" renders up to 4K with the strongest
// text rendering / prompt following; the flash models are faster fallbacks.
const DEFAULT_MODELS = 'gemini-3-pro-image,gemini-3.1-flash-image,gemini-2.5-flash-image';
const API = 'https://generativelanguage.googleapis.com/v1beta/models';
const BUDGET_MS = Number(process.env.AI_IMAGE_BUDGET_MS) || 75_000;

export function imageModels(): string[] {
  return (process.env.AI_MODELS_IMAGE || DEFAULT_MODELS).split(',').map(s => s.trim()).filter(Boolean);
}

export function imageApiKey(): string {
  return process.env.GEMINI_IMAGE_API_KEY || process.env.GEMINI_API_KEY || '';
}

export class ImageGenerationError extends Error {
  constructor(message: string, readonly status: number, readonly attempts: Array<{ model: string; error: string }> = []) {
    super(message);
    this.name = 'ImageGenerationError';
  }
}

export interface GeneratedImage {
  data: Buffer;
  mimeType: string;
  model: string;
  /** Text the model returned alongside the image (if any). */
  note?: string;
}

/** Only these models support the imageSize option (1K / 2K / 4K). */
const supportsImageSize = (model: string) => /pro-image|3\.1-flash-image/.test(model);

export async function generateImage(params: {
  prompt: string;
  aspectRatio: AspectRatio;
  reference?: { data: Buffer; mimeType: string };
  /** Injected for tests. */
  fetchImpl?: typeof fetch;
}): Promise<GeneratedImage> {
  const key = imageApiKey();
  if (!key) throw new ImageGenerationError('Image generation is not configured (no Gemini API key).', 503);
  const doFetch = params.fetchImpl ?? fetch;
  const deadline = Date.now() + BUDGET_MS;
  const attempts: Array<{ model: string; error: string }> = [];

  for (const model of imageModels()) {
    const left = deadline - Date.now();
    if (left < 10_000) { attempts.push({ model, error: 'skipped: time budget exhausted' }); break; }

    const parts: Array<Record<string, unknown>> = [];
    if (params.reference) {
      parts.push({ inline_data: { mime_type: params.reference.mimeType, data: params.reference.data.toString('base64') } });
    }
    parts.push({ text: params.prompt });

    const body = {
      contents: [{ role: 'user', parts }],
      generationConfig: {
        responseModalities: ['IMAGE', 'TEXT'],
        imageConfig: {
          aspectRatio: params.aspectRatio,
          ...(supportsImageSize(model) ? { imageSize: '2K' } : {}),
        },
      },
    };

    try {
      const res = await doFetch(`${API}/${encodeURIComponent(model)}:generateContent`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(left),
      });
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const message = json?.error?.message || `HTTP ${res.status}`;
        // Auth / billing problems are the same for every model — stop and say so.
        if (res.status === 401 || res.status === 403 || /billing|API key not valid|permission/i.test(message)) {
          logger.error({ model, status: res.status, message }, '[AIImage] Gemini rejected the key (needs a paid / billing-enabled key?)');
          throw new ImageGenerationError('Image generation is not available: the Gemini key was rejected. A billing-enabled key is required.', 503, [...attempts, { model, error: message }]);
        }
        attempts.push({ model, error: message });
        logger.warn({ model, status: res.status, message }, '[AIImage] Model failed — trying the next one');
        continue;
      }

      const candidate = json?.candidates?.[0];
      const outParts: any[] = candidate?.content?.parts || [];
      const img = outParts.find(p => p?.inlineData?.data || p?.inline_data?.data);
      if (!img) {
        const blocked = json?.promptFeedback?.blockReason || candidate?.finishReason;
        if (blocked && /SAFETY|PROHIBITED|BLOCK|IMAGE_SAFETY|RECITATION/i.test(String(blocked))) {
          // The model's safety filter declined — another model will decline too.
          throw new ImageGenerationError('This prompt was declined by the image model\'s safety filter. Please rephrase it.', 422, [...attempts, { model, error: String(blocked) }]);
        }
        attempts.push({ model, error: `no image returned (${blocked || 'empty'})` });
        continue;
      }
      const inline = img.inlineData || img.inline_data;
      const note = outParts.map(p => p?.text).filter(Boolean).join(' ').trim() || undefined;
      return { data: Buffer.from(inline.data, 'base64'), mimeType: inline.mimeType || inline.mime_type || 'image/png', model, note };
    } catch (err) {
      if (err instanceof ImageGenerationError) throw err;
      const message = (err as Error)?.name === 'TimeoutError' ? 'timed out' : (err as Error)?.message || String(err);
      attempts.push({ model, error: message });
      logger.warn({ model, err: message }, '[AIImage] Model call failed — trying the next one');
    }
  }

  logger.error({ attempts }, '[AIImage] All image models failed');
  throw new ImageGenerationError('Image generation is temporarily unavailable. Please try again in a moment.', 503, attempts);
}
