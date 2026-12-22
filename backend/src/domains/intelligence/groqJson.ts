/**
 * groqJson.ts
 *
 * Reliable "answer with a JSON object" calls to Groq (OpenAI-compatible API).
 *
 * In JSON mode Groq validates the model's output and rejects the whole response with
 * 400 `json_validate_failed` when it isn't valid JSON — which openai/gpt-oss models do
 * now and then (truncated object, unescaped quote in a caption). Without handling,
 * one bad sample surfaced to the user as "400 Failed to validate JSON".
 *
 * completeJson:
 *   1. JSON mode at the requested temperature
 *   2. on json_validate_failed: salvage the model's attempt from `failed_generation`
 *   3. retry JSON mode at a lower temperature
 *   4. last resort: no JSON mode, extract the object from the text
 *   5. still nothing → AiJsonError (a clean, user-facing "please try again")
 * Any other error (auth, rate limit, network) is rethrown unchanged.
 */

import type OpenAI from 'openai';
import { logger } from '../../shared/logger';

/** Thrown when the model could not produce valid JSON after all attempts. */
export class AiJsonError extends Error {
  readonly status = 502;
  constructor(message = 'The AI could not produce a valid result. Please try again.') {
    super(message);
    this.name = 'AiJsonError';
  }
}

/** Parses a JSON object from model text: plain JSON, ```json fences, or text around it. */
export function extractJsonObject(text: string | null | undefined): Record<string, unknown> | null {
  if (!text) return null;
  const t = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  const asObject = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null);
  try { return asObject(JSON.parse(t)); } catch { /* fall through */ }
  const start = t.indexOf('{');
  const end = t.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return asObject(JSON.parse(t.slice(start, end + 1))); } catch { /* not recoverable */ }
  }
  return null;
}

/** If err is Groq's json_validate_failed, returns the rejected generation (may be undefined). */
function jsonValidateFailure(err: unknown): { failedGeneration?: string } | null {
  const e = err as any;
  const body = e?.error?.error ?? e?.error ?? {};
  const code = e?.code ?? body?.code;
  const isJsonFail = code === 'json_validate_failed' || /failed to validate json/i.test(String(e?.message ?? ''));
  if (!isJsonFail) return null;
  return { failedGeneration: body?.failed_generation ?? e?.failed_generation };
}

export interface CompleteJsonParams {
  model:       string;
  messages:    OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  temperature: number;
  maxTokens?:  number;
  /** Per-call timeout (ms). Each HTTP call is cut off after this. */
  timeoutMs?:  number;
  /** Absolute deadline (Date.now() ms). No new retry starts after it. */
  deadline?:   number;
}

export interface CompleteJsonResult {
  json:   Record<string, unknown>;
  /** The object re-serialised — always valid JSON. */
  text:   string;
  tokens: number;
}

export async function completeJson(groq: Pick<OpenAI, 'chat'>, params: CompleteJsonParams): Promise<CompleteJsonResult> {
  const calmer = Math.min(params.temperature, 0.3);
  const attempts: Array<{ jsonMode: boolean; temperature: number; label: string }> = [
    { jsonMode: true,  temperature: params.temperature, label: 'json mode' },
    { jsonMode: true,  temperature: calmer,             label: 'json mode, lower temperature' },
    { jsonMode: false, temperature: calmer,             label: 'plain text, extract JSON' },
  ];

  for (const attempt of attempts) {
    const left = params.deadline !== undefined ? params.deadline - Date.now() : Infinity;
    if (left < 2_000) throw Object.assign(new Error('AI time budget exhausted (timeout)'), { status: 504 });
    const timeout = Math.min(params.timeoutMs ?? Infinity, left);
    const messages = attempt.jsonMode
      ? params.messages
      : [...params.messages, { role: 'system' as const, content: 'Respond with exactly one valid JSON object and nothing else.' }];
    try {
      const completion = await groq.chat.completions.create({
        model: params.model,
        messages,
        temperature: attempt.temperature,
        ...(params.maxTokens !== undefined ? { max_tokens: params.maxTokens } : {}),
        ...(attempt.jsonMode ? { response_format: { type: 'json_object' as const } } : {}),
      }, Number.isFinite(timeout) ? { timeout } : undefined);
      const json = extractJsonObject(completion.choices[0]?.message?.content);
      if (json) return { json, text: JSON.stringify(json), tokens: completion.usage?.total_tokens ?? 0 };
      logger.warn({ model: params.model, attempt: attempt.label }, '[AI] Response was not a JSON object — retrying');
    } catch (err) {
      const failure = jsonValidateFailure(err);
      if (!failure) throw err; // auth / rate limit / network — not ours to retry here
      const salvaged = extractJsonObject(failure.failedGeneration);
      if (salvaged) {
        logger.warn({ model: params.model, attempt: attempt.label }, '[AI] json_validate_failed — salvaged the rejected generation');
        return { json: salvaged, text: JSON.stringify(salvaged), tokens: 0 };
      }
      logger.warn({ model: params.model, attempt: attempt.label }, '[AI] json_validate_failed — retrying');
    }
  }
  throw new AiJsonError();
}
