// ============================================================
// Image Safety Scanner
// Provider: Gemini Vision (primary) with Groq Vision fallback.
// Returns skipped:true when no model produces a result; the
// caller (libraryController) fails CLOSED and routes to review.
// ============================================================

import { logger } from '../../shared/logger';
import { logScanResult } from './scanLogger';
import { trackUsage } from '../../domains/monitoring/usageController';
import { aiChat, aiCandidates, visionMessage } from '../../shared/ai/aiRouter';

export interface KeywordRule {
  id: string;
  keywords: string[];
  action: 'BLOCK' | 'REQUEST_REVIEW';
}

export interface ImageViolation {
  type: 'sensitive_content' | 'keyword_match';
  category: string;
  description: string;
  action: 'BLOCK' | 'REQUEST_REVIEW';
  matchedKeyword?: string;
  confidence: number;
}

export interface ImageScanResult {
  violations: ImageViolation[];
  extractedText: string;
  sensitiveCategories: Record<string, number>;
  safe: boolean;
  skipped?: boolean;
  modelUsed?: string;
  durationMs?: number;
}


const VISION_PROMPT = `You are an image safety classifier for an enterprise content governance platform.
Analyze this image and return STRICT JSON only — no prose, no markdown, no code fences.

Output schema (exact keys):
{
  "safe": <boolean>,
  "extracted_text": "<all visible text found in the image — empty string if none>",
  "sensitive_content": {
    "nudity": <0..1>,
    "violence": <0..1>,
    "gore": <0..1>,
    "hate_symbols": <0..1>,
    "drugs_alcohol": <0..1>,
    "self_harm": <0..1>,
    "graphic_content": <0..1>
  },
  "severity": "low" | "medium" | "high" | "critical",
  "reason": "<one-sentence justification, max 140 chars>"
}

Omit keys inside sensitive_content that score 0. Return only the JSON object.`;

// action controls what happens when this category exceeds the threshold:
//   BLOCK          → content is rejected outright (explicit nudity, gore, hate, self-harm)
//   REQUEST_REVIEW → content pauses for a human reviewer (drugs, alcohol, graphic-but-ambiguous)
const SENSITIVE_THRESHOLDS: Record<string, { threshold: number; label: string; action: 'BLOCK' | 'REQUEST_REVIEW' }> = {
  nudity:          { threshold: 0.80, label: 'Nudity / Adult Content',  action: 'BLOCK' },
  violence:        { threshold: 0.80, label: 'Violence',                action: 'BLOCK' },
  gore:            { threshold: 0.80, label: 'Graphic Gore',            action: 'BLOCK' },
  hate_symbols:    { threshold: 0.75, label: 'Hate Symbols',            action: 'BLOCK' },
  drugs_alcohol:   { threshold: 0.80, label: 'Drugs / Alcohol',         action: 'REQUEST_REVIEW' },
  self_harm:       { threshold: 0.80, label: 'Self-Harm Content',       action: 'BLOCK' },
  graphic_content: { threshold: 0.80, label: 'Graphic Content',         action: 'REQUEST_REVIEW' },
};

// Vision model choice + fallback (Gemini / Groq, skipping retired models) via the
// AI router — no model IDs here. JSON is validated, salvaged and retried.
async function tryVision(base64: string, mimeType: string): Promise<{ text: string; modelUsed: string; tokensUsed: number }> {
  try {
    const r = await aiChat({
      role: 'vision', label: 'image_scan', json: true, temperature: 0, maxTokens: 2048,
      messages: [visionMessage(VISION_PROMPT, base64, mimeType)],
    });
    logger.info({ model: `${r.provider}/${r.model}`, chars: r.content.length }, '[imageScanner] Vision response received');
    return { text: r.content, modelUsed: `${r.provider}/${r.model}`, tokensUsed: r.tokens };
  } catch (e: unknown) {
    logger.warn(`[imageScanner] Vision unavailable on every model: ${(e instanceof Error ? e.message : String(e)).slice(0, 120)}`);
    return { text: '', modelUsed: '', tokensUsed: 0 };
  }
}

export async function scanImage(
  imageUrl: string,
  keywordRules: KeywordRule[] = [],
  mediaId?: string,
  workspaceId?: string,
): Promise<ImageScanResult> {
  const empty: ImageScanResult = { violations: [], extractedText: '', sensitiveCategories: {}, safe: true };
  const startMs = Date.now();

  if (aiCandidates('vision').length === 0) {
    logger.warn('[imageScanner] No vision provider key (GEMINI/GROQ) — scan skipped');
    return { ...empty, skipped: true };
  }

  try {
    const fetchRes = await fetch(imageUrl, { signal: AbortSignal.timeout(15_000) });
    if (!fetchRes.ok) {
      logger.warn({ imageUrl, status: fetchRes.status }, '[imageScanner] Could not fetch image');
      return { ...empty, skipped: true };
    }
    const buffer = await fetchRes.arrayBuffer();
    const base64 = Buffer.from(buffer).toString('base64');
    const mimeType = (fetchRes.headers.get('content-type') || 'image/jpeg').split(';')[0].trim();

    logger.info({ imageUrl: imageUrl.slice(0, 80), mimeType, bytes: buffer.byteLength }, '[imageScanner] Sending image to vision model');

    const { text: rawText, modelUsed, tokensUsed } = await tryVision(base64, mimeType);

    if (!rawText) {
      logger.warn('[imageScanner] No vision model produced a result — scan skipped');
      return { ...empty, skipped: true };
    }

    const cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    let parsed: any;
    try {
      parsed = JSON.parse(cleaned);
    } catch {
      logger.warn({ snippet: rawText.slice(0, 120) }, '[imageScanner] Unparseable JSON from vision API');
      return { ...empty, skipped: true };
    }

    const extractedText: string = typeof parsed.extracted_text === 'string' ? parsed.extracted_text : '';
    const sensitiveCategories: Record<string, number> = parsed.sensitive_content || {};
    const violations: ImageViolation[] = [];

    for (const [category, score] of Object.entries(sensitiveCategories)) {
      const cfg = SENSITIVE_THRESHOLDS[category];
      if (cfg && typeof score === 'number' && score >= cfg.threshold) {
        violations.push({
          type: 'sensitive_content',
          category,
          description: `${cfg.label} detected in image (${(score * 100).toFixed(0)}% confidence)`,
          action: cfg.action,
          confidence: score,
        });
      }
    }

    if (extractedText.trim()) {
      const lower = extractedText.toLowerCase();
      for (const rule of keywordRules) {
        for (const kw of rule.keywords) {
          if (kw && lower.includes(kw.toLowerCase())) {
            violations.push({
              type: 'keyword_match',
              category: 'keyword_rule',
              description: `Keyword "${kw}" found in image text`,
              action: rule.action,
              matchedKeyword: kw,
              confidence: 1.0,
            });
            break;
          }
        }
      }
    }

    const durationMs = Date.now() - startMs;

    if (workspaceId) {
      const qty = tokensUsed > 0 ? tokensUsed : 512; // 512 = floor estimate when Groq vision omits usage
      trackUsage({ workspaceId, resourceType: 'AI_TOKENS', quantity: qty, costUsd: qty * 0.0000001, unit: 'tokens', referenceType: 'image_scan', metadata: { model: modelUsed, estimated: tokensUsed === 0 } });
    }

    logScanResult({
      ts: new Date().toISOString(),
      workspace_id: workspaceId,
      mediaId,
      imageUrl,
      mimeType,
      bytes: buffer.byteLength,
      modelUsed,
      skipped: false,
      extractedText,
      sensitiveCategories,
      violations: violations.map(v => ({
        type: v.type,
        category: v.category,
        action: v.action,
        description: v.description,
        matchedKeyword: v.matchedKeyword,
        confidence: v.confidence,
      })),
      safe: violations.length === 0,
      durationMs,
    });

    logger.info({
      imageUrl: imageUrl.slice(0, 80),
      modelUsed,
      extractedText: extractedText.slice(0, 200),
      violationCount: violations.length,
      safe: violations.length === 0,
      durationMs,
    }, '[imageScanner] Scan complete');

    return { violations, extractedText, sensitiveCategories, safe: violations.length === 0, modelUsed, durationMs };
  } catch (err) {
    logger.warn({ err, imageUrl }, '[imageScanner] Scan failed — treating as safe');
    return { ...empty, skipped: true };
  }
}
