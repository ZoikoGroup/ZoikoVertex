import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { storedSizeError, maxBytesFor, MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from '../../shared/uploadLimits';

const MB = 1024 * 1024;
const head = (type: string, size: number) => new Response(null, { status: 200, headers: { 'content-type': type, 'content-length': String(size) } });

describe('upload limits', () => {
  it('limits by type: images 100 MB, videos 250 MB', () => {
    expect(maxBytesFor('image/png')).toBe(100 * MB);
    expect(maxBytesFor('video/mp4')).toBe(250 * MB);
    expect(maxBytesFor('application/pdf')).toBeNull();
  });

  it('accepts files exactly at the limit and rejects one byte over', async () => {
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('image/jpeg', MAX_IMAGE_BYTES)))).toBeNull();
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('image/jpeg', MAX_IMAGE_BYTES + 1)))).toMatch(/Images can be up to 100 MB/);
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('video/mp4', MAX_VIDEO_BYTES)))).toBeNull();
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('video/mp4', MAX_VIDEO_BYTES + 1)))).toMatch(/Videos can be up to 250 MB/);
  });

  it('a 150 MB video is fine but a 150 MB image is not', async () => {
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('video/mp4', 150 * MB)))).toBeNull();
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(head('image/png', 150 * MB)))).not.toBeNull();
  });

  it('does not block when the size cannot be read', async () => {
    expect(await storedSizeError(['u'], vi.fn().mockRejectedValue(new Error('net')))).toBeNull();
    expect(await storedSizeError(['u'], vi.fn().mockResolvedValue(new Response(null, { status: 404 })))).toBeNull();
  });
});
