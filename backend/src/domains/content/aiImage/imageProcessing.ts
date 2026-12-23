/**
 * imageProcessing.ts — turns the model's image into a web-ready WebP that fits
 * the storage upload limit, keeping as much quality as possible:
 * high quality first, then lower quality, then a smaller size.
 */

import sharp from 'sharp';

/** Default 950 KB: the storage gateway currently rejects request bodies over 1 MB. */
export const MAX_IMAGE_BYTES = Number(process.env.AI_IMAGE_MAX_BYTES) || 950 * 1024;

export interface ProcessedImage { data: Buffer; width: number; height: number; bytes: number; quality: number }

export async function toWebpWithinLimit(input: Buffer, maxBytes = MAX_IMAGE_BYTES): Promise<ProcessedImage> {
  const meta = await sharp(input).metadata();
  const fullWidth = meta.width || 2048;
  for (const scale of [1, 0.85, 0.7, 0.55, 0.4]) {
    const width = Math.max(512, Math.round(fullWidth * scale));
    for (const quality of [92, 85, 78, 70, 62]) {
      const { data, info } = await sharp(input)
        .rotate()
        .resize({ width: Math.min(width, fullWidth), withoutEnlargement: true })
        .webp({ quality, effort: 5, smartSubsample: true })
        .toBuffer({ resolveWithObject: true });
      if (data.length <= maxBytes) return { data, width: info.width, height: info.height, bytes: data.length, quality };
    }
  }
  throw new Error('Could not compress the generated image under the upload limit');
}
