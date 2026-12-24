import { describe, it, expect, vi, beforeEach } from 'vitest';
import sharp from 'sharp';

vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { generateImage, ImageGenerationError } from '../../domains/content/aiImage/imageGenerator';
import { toWebpWithinLimit } from '../../domains/content/aiImage/imageProcessing';

const PNG_B64 = Buffer.from('fake-png').toString('base64');
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body }) as any;
const fail = (status: number, message: string) => ({ ok: false, status, json: async () => ({ error: { message } }) }) as any;
const imageBody = { candidates: [{ content: { parts: [{ text: 'here' }, { inlineData: { mimeType: 'image/png', data: PNG_B64 } }] } }] };

describe('generateImage', () => {
  beforeEach(() => {
    process.env.GEMINI_IMAGE_API_KEY = 'test-key';
    process.env.AI_MODELS_IMAGE = 'model-a,model-b';
  });

  it('returns the image from the first model that works, falling back on errors', async () => {
    const fetchImpl = vi.fn()
      .mockResolvedValueOnce(fail(503, 'overloaded'))
      .mockResolvedValueOnce(ok(imageBody));
    const r = await generateImage({ prompt: 'a cat', aspectRatio: '1:1', fetchImpl });
    expect(r.model).toBe('model-b');
    expect(r.data.toString()).toBe('fake-png');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    const body = JSON.parse(fetchImpl.mock.calls[1][1].body);
    expect(body.generationConfig.imageConfig.aspectRatio).toBe('1:1');
  });

  it('sends the reference image before the prompt', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok(imageBody));
    await generateImage({ prompt: 'make it blue', aspectRatio: '4:5', reference: { data: Buffer.from('ref'), mimeType: 'image/jpeg' }, fetchImpl });
    const parts = JSON.parse(fetchImpl.mock.calls[0][1].body).contents[0].parts;
    expect(parts[0].inline_data.mime_type).toBe('image/jpeg');
    expect(parts[1].text).toBe('make it blue');
  });

  it('stops immediately with 503 when the key is rejected', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(fail(403, 'billing not enabled'));
    await expect(generateImage({ prompt: 'x', aspectRatio: '1:1', fetchImpl })).rejects.toMatchObject({ status: 503 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('returns 422 when the model safety filter blocks the prompt', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(ok({ promptFeedback: { blockReason: 'SAFETY' } }));
    await expect(generateImage({ prompt: 'x', aspectRatio: '1:1', fetchImpl })).rejects.toMatchObject({ status: 422 });
  });

  it('throws 503 after all models fail', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(fail(500, 'boom'));
    const err = await generateImage({ prompt: 'x', aspectRatio: '1:1', fetchImpl }).catch(e => e);
    expect(err).toBeInstanceOf(ImageGenerationError);
    expect(err.status).toBe(503);
    expect(err.attempts).toHaveLength(2);
  });

  it('is unavailable without a key', async () => {
    delete process.env.GEMINI_IMAGE_API_KEY;
    const saved = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    await expect(generateImage({ prompt: 'x', aspectRatio: '1:1', fetchImpl: vi.fn() })).rejects.toMatchObject({ status: 503 });
    if (saved) process.env.GEMINI_API_KEY = saved;
  });
});

describe('toWebpWithinLimit', () => {
  it('compresses a large noisy 2K image under the limit as WebP', async () => {
    const w = 2048, h = 2048;
    const raw = Buffer.alloc(w * h * 3);
    for (let i = 0; i < raw.length; i++) raw[i] = (i * 2654435761) >>> 24; // high-entropy noise
    const png = await sharp(raw, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
    const out = await toWebpWithinLimit(png, 950 * 1024);
    expect(out.bytes).toBeLessThanOrEqual(950 * 1024);
    const meta = await sharp(out.data).metadata();
    expect(meta.format).toBe('webp');
    expect(out.width).toBeGreaterThanOrEqual(512);
  }, 60_000);
});

describe('publicStorageUrl', () => {
  it('rewrites the backend internal storage URL onto the public gateway', async () => {
    process.env.PUBLIC_STORAGE_HOSTS = 'gateway.example.com,other.example.com';
    const { publicStorageUrl, validateStorageUrls } = await import('../../domains/content/libraryController');
    const out = publicStorageUrl('http://localhost:3010/storage/v1/object/public/media/library/ai/u1/x.webp');
    expect(out).toBe('https://gateway.example.com/storage/v1/object/public/media/library/ai/u1/x.webp');
    expect(publicStorageUrl(out)).toBe(out);
    expect(validateStorageUrls([out]).ok).toBe(true);
  }, 60_000);
});
