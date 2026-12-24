/**
 * aiImageController.ts — "Generate with AI" in Media Vault.
 *
 *   POST /api/v1/library/ai-image/generate  → moderate prompt, (optionally) enhance it,
 *        generate ONE high-quality image, compress to WebP, store it as a private-path
 *        draft under library/ai/<userId>/ and return its URL. Nothing is in the vault yet.
 *   POST /api/v1/library/ai-image/save      → the draft goes through ingestMediaAsset()
 *        (the same safety scan / Validation Desk / Review Queue / audit as uploads).
 *   POST /api/v1/library/ai-image/discard   → deletes the draft file.
 *
 * Drafts live under library/ai/<userId>/ so a user can only save or discard their own,
 * and the path marks the asset as AI-generated (Media Vault shows a badge).
 */

import { Response, NextFunction } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { AuthRequest } from '../../../shared/authMiddleware';
import { supabaseAdmin } from '../../../shared/supabase';
import { logger } from '../../../shared/logger';
import { createAuditEvent } from '../../../services/auditTrail.service';
import { moderate } from '../../../modules/safety/moderationService';
import { aiChat } from '../../../shared/ai/aiRouter';
import { validateStorageUrls, extractStoragePath, ingestMediaAsset, publicStorageUrl } from '../libraryController';
import { generateImage, ImageGenerationError, ASPECT_RATIOS } from './imageGenerator';
import { toWebpWithinLimit } from './imageProcessing';

const BUCKET = 'media';
const STYLES = ['none', 'photo', 'illustration', '3d', 'minimal', 'flat'] as const;
const STYLE_TEXT: Record<(typeof STYLES)[number], string> = {
  none: '',
  photo: 'Photorealistic, professional commercial photography, natural lighting, sharp focus.',
  illustration: 'High-quality digital illustration, clean lines, rich colours.',
  '3d': 'Polished 3D render, soft studio lighting, realistic materials.',
  minimal: 'Minimalist composition, generous negative space, simple shapes, refined palette.',
  flat: 'Flat vector graphic style, bold shapes, crisp edges, no gradients.',
};

const GenerateSchema = z.object({
  prompt: z.string().trim().min(3, 'Describe the image you want').max(2000, 'Prompt is too long (max 2000 characters)'),
  aspectRatio: z.enum(ASPECT_RATIOS).default('1:1'),
  style: z.enum(STYLES).default('none'),
  enhance: z.boolean().default(true),
  referenceUrl: z.string().url().optional(),
});

const draftPrefix = (userId: string) => `library/ai/${userId}/`;

/** The storage path of a draft URL, only if it belongs to this user's AI drafts. */
export function ownDraftPath(url: unknown, userId: string): string | null {
  if (typeof url !== 'string') return null;
  const check = validateStorageUrls([url]);
  if (!check.ok) return null;
  const path = extractStoragePath(url, BUCKET);
  if (!path || path.includes('..') || !path.startsWith(draftPrefix(userId))) return null;
  return path;
}

async function enhancePrompt(prompt: string, style: string): Promise<string> {
  try {
    const r = await aiChat({
      role: 'text_fast', label: 'image_prompt', temperature: 0.5, budgetMs: 15_000, maxTokens: 600,
      messages: [
        { role: 'system', content: [
          'You improve prompts for an AI image model that creates marketing visuals.',
          'Rewrite the user prompt into one detailed paragraph (max 120 words): subject, composition, setting, lighting, colour palette, mood and camera/lens or art style.',
          'Keep every concrete detail the user gave (brand names, text to render, colours, products). Do not add brand names, logos, people or claims the user did not ask for.',
          'If the user wants text in the image, keep it word-for-word in double quotes.',
          'Return only the rewritten prompt.',
        ].join('\n') },
        { role: 'user', content: `${prompt}${style ? `\nStyle: ${style}` : ''}` },
      ],
    });
    const text = r.content.replace(/^["'\s]+|["'\s]+$/g, '').trim();
    return text.length >= 10 ? text.slice(0, 3000) : prompt;
  } catch (err) {
    logger.warn({ err: (err as Error).message }, '[AIImage] Prompt enhancement failed — using the original prompt');
    return prompt;
  }
}

async function loadReference(url: string): Promise<{ data: Buffer; mimeType: string }> {
  const check = validateStorageUrls([url]);
  if (!check.ok) throw new ImageGenerationError('The reference image must be from your Media Vault.', 400);
  const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  const mimeType = (res.headers.get('content-type') || '').split(';')[0];
  if (!res.ok || !mimeType.startsWith('image/')) throw new ImageGenerationError('The reference image could not be loaded.', 400);
  const data = Buffer.from(await res.arrayBuffer());
  if (data.length > 15 * 1024 * 1024) throw new ImageGenerationError('The reference image is too large (max 15 MB).', 400);
  return { data, mimeType };
}

export const generateAiImage = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const startedAt = Date.now();
  try {
    const userId = req.user?.id;
    const workspaceId = req.user?.workspace_id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!workspaceId) return res.status(403).json({ error: 'Workspace context missing' });

    const parsed = GenerateSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0].message });
    const { prompt, aspectRatio, style, enhance, referenceUrl } = parsed.data;

    // 1. Prompt safety — before any model is called.
    const mod = await moderate({ content: prompt, workspaceId, subjectId: 'ai-image-generation' });
    if (!mod.safe) {
      await createAuditEvent({
        workspace_id: workspaceId, tenant_id: workspaceId,
        event_category: 'content_lifecycle', event_type: 'media.ai_image_prompt_blocked',
        event_title: 'AI image prompt blocked by safety policy',
        event_summary: mod.reason || 'Prompt failed content moderation',
        actor: { actor_id: userId, actor_type: 'human_user', actor_name: req.user?.full_name },
        object: { object_type: 'ai_image_prompt', object_id: mod.evidenceId, object_name: prompt.slice(0, 120) },
        risk_level: 'high', status: 'blocked', evidence_state: 'preserved', retention_class: 'STANDARD',
      } as any).catch(() => {});
      return res.status(422).json({ error: 'This prompt is not allowed by the content policy. Please rephrase it.', reason: mod.reason });
    }

    // 2. Prompt enhancement + style.
    const styleText = STYLE_TEXT[style];
    const finalPrompt = enhance
      ? await enhancePrompt(prompt, styleText)
      : [prompt, styleText].filter(Boolean).join('\n');

    // 3. Generate ONE image.
    const reference = referenceUrl ? await loadReference(referenceUrl) : undefined;
    const image = await generateImage({ prompt: finalPrompt, aspectRatio, reference });

    // 4. Web-ready WebP within the upload limit.
    const processed = await toWebpWithinLimit(image.data);

    // 5. Store as a draft (not in the vault until the user saves it).
    const path = `${draftPrefix(userId)}${Date.now()}-${uuidv4().slice(0, 8)}.webp`;
    const { error: upErr } = await supabaseAdmin.storage.from(BUCKET).upload(path, processed.data, {
      contentType: 'image/webp', cacheControl: '3600', upsert: false,
    });
    if (upErr) throw new Error(`Storage upload failed: ${upErr.message}`);
    const { data: { publicUrl: internalUrl } } = supabaseAdmin.storage.from(BUCKET).getPublicUrl(path);
    const publicUrl = publicStorageUrl(internalUrl);

    await createAuditEvent({
      workspace_id: workspaceId, tenant_id: workspaceId,
      event_category: 'content_lifecycle', event_type: 'media.ai_image_generated',
      event_title: 'AI image generated',
      event_summary: `${req.user?.full_name || 'A user'} generated an AI image (${aspectRatio}, ${image.model})`,
      actor: { actor_id: userId, actor_type: 'human_user', actor_name: req.user?.full_name },
      object: { object_type: 'ai_image_draft', object_id: path, object_name: prompt.slice(0, 120) },
      risk_level: 'low', status: 'success', evidence_state: 'preserved', retention_class: 'STANDARD',
      change: { field_changed: 'prompt', previous_value: prompt, new_value: finalPrompt, change_reason: `model=${image.model}; style=${style}; enhanced=${enhance}; reference=${!!referenceUrl}` },
    } as any).catch(err => logger.warn({ err }, '[AIImage] Audit write failed'));

    logger.info({ userId, model: image.model, ms: Date.now() - startedAt, bytes: processed.bytes, w: processed.width, h: processed.height }, '[AIImage] Generated');

    return res.json({
      success: true,
      data: {
        draft_url: publicUrl,
        width: processed.width,
        height: processed.height,
        size_bytes: processed.bytes,
        model: image.model,
        prompt_used: finalPrompt,
      },
    });
  } catch (err) {
    if (err instanceof ImageGenerationError) {
      return res.status(err.status).json({ success: false, error: err.message });
    }
    next(err);
  }
};

export const saveAiImage = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    const workspaceId = req.user?.workspace_id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    if (!workspaceId) return res.status(403).json({ error: 'Workspace context missing' });

    const { draftUrl, title, size_bytes } = req.body || {};
    const path = ownDraftPath(draftUrl, userId);
    if (!path) return res.status(400).json({ error: 'Unknown or invalid image draft.' });
    const cleanTitle = String(title || '').trim().slice(0, 200);
    if (!cleanTitle) return res.status(400).json({ error: 'A title is required.' });

    // Same governance pipeline as an upload (scan → vault / review / block).
    const asset = await ingestMediaAsset({
      title: cleanTitle,
      validatedUrls: [draftUrl],
      file_type: 'image/webp',
      userId,
      workspaceId,
      file_size_bytes: Number.isFinite(Number(size_bytes)) ? Number(size_bytes) : null,
    });
    return res.status(201).json({ success: true, data: asset });
  } catch (err) {
    next(err);
  }
};

export const discardAiImage = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const userId = req.user?.id;
    if (!userId) return res.status(401).json({ error: 'Unauthorized' });
    const path = ownDraftPath(req.body?.draftUrl, userId);
    if (!path) return res.status(400).json({ error: 'Unknown or invalid image draft.' });

    // Never delete a draft that has already been saved to the vault.
    const { data: saved } = await supabaseAdmin.from('media_library').select('id').eq('url', req.body.draftUrl).limit(1);
    if (saved && saved.length) return res.json({ success: true, kept: true });

    const { error } = await supabaseAdmin.storage.from(BUCKET).remove([path]);
    if (error) logger.warn({ err: error.message, path }, '[AIImage] Draft delete failed');
    return res.json({ success: true });
  } catch (err) {
    next(err);
  }
};
