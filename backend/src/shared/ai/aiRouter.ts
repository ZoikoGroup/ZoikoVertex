/**
 * aiRouter.ts — one place that decides which AI model answers a request.
 *
 * Why: model IDs used to be hard-coded in ~30 places. Providers retire models every
 * few weeks (Groq retired every vision model and llama-3.3-70b; Google retired
 * gemini-1.5-flash), and each retirement silently broke whatever feature named it.
 *
 * How:
 *  - Callers ask for a ROLE ('text' | 'text_fast' | 'vision'), never a model ID.
 *  - Each role has an ordered list of candidates across providers (Groq → Claude →
 *    Gemini). Groq and Gemini are called through the OpenAI-compatible API; Claude
 *    through Anthropic's SDK (shared/ai/anthropicProvider). A provider without a
 *    key is skipped, so Claude is only used once ANTHROPIC_API_KEY is set.
 *  - aiChat() tries the candidates in order. A retired / unknown model is skipped for
 *    hours; a rate-limited or failing one for a minute; a provider with a bad key for
 *    a few minutes. One provider retiring a model no longer breaks a feature.
 *  - Lists are overridable without code via env, e.g.
 *      AI_MODELS_VISION="groq:qwen/qwen3.8-27b,gemini:gemini-2.5-flash"
 *  - A health monitor reads both providers' live model lists at boot and twice a day,
 *    skips retired models up front and logs an error naming them — early warning
 *    before users hit it. GET /api/v1/ai/models/health shows the current state.
 *  - json: true goes through completeJson (salvage / retry invalid JSON).
 */

import OpenAI from 'openai';
import { env } from '../../config/env';
import { logger } from '../logger';
import { completeJson, extractJsonObject, AiJsonError } from '../../domains/intelligence/groqJson';
import { anthropicChat, anthropicLiveModels, __resetAnthropicClientForTests } from './anthropicProvider';

export type AiProvider = 'groq' | 'gemini' | 'anthropic';
type OpenAiCompatProvider = Exclude<AiProvider, 'anthropic'>;
const PROVIDERS: AiProvider[] = ['groq', 'gemini', 'anthropic'];
export type AiRole = 'text' | 'text_fast' | 'vision';

export interface AiCandidate { provider: AiProvider; model: string }

// Defaults — verified live 2026-12-03. Edit via env (see ENV_KEYS), not here, when
// providers change their lineup. "*-latest" aliases are Google-maintained and move to
// the newest stable model automatically, so they are kept last as a safety net.
const DEFAULTS: Record<AiRole, string> = {
  text:      'groq:openai/gpt-oss-120b,groq:openai/gpt-oss-20b,anthropic:claude-opus-5-5,gemini:gemini-2.5-flash,gemini:gemini-flash-latest',
  text_fast: 'groq:openai/gpt-oss-20b,groq:openai/gpt-oss-120b,anthropic:claude-opus-5-5,gemini:gemini-2.5-flash-lite,gemini:gemini-flash-lite-latest',
  vision:    'gemini:gemini-2.5-flash,groq:qwen/qwen3.8-27b,anthropic:claude-opus-5-5,gemini:gemini-flash-latest',
};
const ENV_KEYS: Record<AiRole, string> = {
  text: 'AI_MODELS_TEXT', text_fast: 'AI_MODELS_TEXT_FAST', vision: 'AI_MODELS_VISION',
};

const BASE_URL: Record<OpenAiCompatProvider, string> = {
  groq:   'https://api.groq.com/openai/v1',
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai/',
};
const apiKey = (p: AiProvider) =>
  (p === 'groq' ? env.GROQ_API_KEY : p === 'gemini' ? env.GEMINI_API_KEY : env.ANTHROPIC_API_KEY) || '';

function parseList(raw: string): AiCandidate[] {
  return raw.split(',').map(s => s.trim()).filter(Boolean).flatMap(entry => {
    const i = entry.indexOf(':');
    const provider = (i > 0 ? entry.slice(0, i) : 'groq').trim() as AiProvider;
    const model = (i > 0 ? entry.slice(i + 1) : entry).trim();
    if (!model || !PROVIDERS.includes(provider)) {
      logger.warn({ entry }, '[AI] Ignoring invalid model entry (use provider:model)');
      return [];
    }
    return [{ provider, model }];
  });
}

/** Ordered candidates for a role: env override, else defaults; providers without a key are dropped. */
export function aiCandidates(role: AiRole): AiCandidate[] {
  const configured = parseList(process.env[ENV_KEYS[role]] || DEFAULTS[role]);
  return configured.filter(c => !!apiKey(c.provider));
}

/** First candidate currently usable for a role — for logging / usage metadata. */
export function primaryModel(role: AiRole): string {
  const c = aiCandidates(role).find(x => !isBlocked(x)) || aiCandidates(role)[0];
  return c ? `${c.provider}:${c.model}` : 'none';
}

// ── Clients ───────────────────────────────────────────────────────────────────

const clients = new Map<OpenAiCompatProvider, OpenAI>();
function client(p: OpenAiCompatProvider): OpenAI {
  let c = clients.get(p);
  if (!c) {
    c = new OpenAI({ apiKey: apiKey(p), baseURL: BASE_URL[p], timeout: 45_000, maxRetries: 0 });
    clients.set(p, c);
  }
  return c;
}

// ── Temporary blocks (circuit breaker) ────────────────────────────────────────

const blockedUntil = new Map<string, { until: number; reason: string }>();
const key = (c: AiCandidate) => `${c.provider}:${c.model}`;
const providerKey = (p: AiProvider) => `${p}:*`;

function isBlocked(c: AiCandidate): boolean {
  const now = Date.now();
  for (const k of [key(c), providerKey(c.provider)]) {
    const b = blockedUntil.get(k);
    if (b && b.until > now) return true;
  }
  return false;
}
function block(k: string, ms: number, reason: string) {
  blockedUntil.set(k, { until: Date.now() + ms, reason });
}

const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;

export type AiErrorKind = 'model_unavailable' | 'transient' | 'auth' | 'bad_request';

/** Classifies a provider error so the router knows whether / how long to skip a model. */
export function classifyAiError(err: unknown): AiErrorKind {
  const e = err as any;
  const status: number | undefined = e?.status ?? e?.response?.status;
  const code = String(e?.code ?? e?.error?.code ?? '');
  const msg = String(e?.message ?? e?.error?.message ?? '');
  if (status === 404 || /model_not_found|model_decommissioned|decommission|does not exist|not found|no longer (supported|available)|deprecated|is not supported/i.test(`${code} ${msg}`)) {
    return 'model_unavailable';
  }
  if (status === 401 || status === 403 || /invalid api key|permission/i.test(msg)) return 'auth';
  if (status === 429 || (status !== undefined && status >= 500) || status === undefined || /timeout|ECONN|ETIMEDOUT|fetch failed|overloaded|capacity/i.test(msg)) {
    return 'transient';
  }
  return 'bad_request';
}

// ── Chat ──────────────────────────────────────────────────────────────────────

export interface AiChatOptions {
  role:         AiRole;
  messages:     OpenAI.Chat.Completions.ChatCompletionMessageParam[];
  temperature?: number;
  maxTokens?:   number;
  /** Require a JSON object answer (validated, salvaged, retried). */
  json?:        boolean;
  /** Short label for logs, e.g. 'caption'. */
  label?:       string;
  /** Total time for this call across all fallbacks (ms). Default AI_REQUEST_BUDGET_MS. */
  budgetMs?:    number;
}

export interface AiChatResult {
  content:  string;
  json?:    Record<string, unknown>;
  provider: AiProvider;
  model:    string;
  tokens:   number;
}

export class AiUnavailableError extends Error {
  readonly status = 503;
  constructor(public readonly attempts: Array<{ model: string; error: string }>) {
    super('The AI service is temporarily unavailable. Please try again in a moment.');
    this.name = 'AiUnavailableError';
  }
}

/** Removes reasoning blocks some models (e.g. Qwen) put in the answer text. */
function stripReasoning(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

/**
 * Time budget for one aiChat call across ALL fallbacks. Requests sit behind
 * Cloudflare (100 s) and the gateway proxy, so a slow model plus fallbacks must
 * finish well before that, or the browser gets a cut connection and no error.
 */
const REQUEST_BUDGET_MS = Number(process.env.AI_REQUEST_BUDGET_MS) || 55_000;
/** One model may use at most this much of the budget, leaving time for fallbacks. */
const PER_MODEL_TIMEOUT_MS = Number(process.env.AI_PER_MODEL_TIMEOUT_MS) || 25_000;

export async function aiChat(opts: AiChatOptions): Promise<AiChatResult> {
  const deadline = Date.now() + Math.min(opts.budgetMs ?? REQUEST_BUDGET_MS, REQUEST_BUDGET_MS);
  const all = aiCandidates(opts.role);
  if (all.length === 0) {
    throw new AiUnavailableError([{ model: opts.role, error: 'No AI provider key configured (GROQ_API_KEY / GEMINI_API_KEY)' }]);
  }
  // Prefer candidates that aren't blocked; if every one is blocked, try them anyway
  // (a block is a guess — better to try than to fail without trying).
  const usable = all.filter(c => !isBlocked(c));
  const order = usable.length ? usable : all;
  const attempts: Array<{ model: string; error: string }> = [];
  let jsonFailures = 0;
  const rejectedProviders = new Set<AiProvider>(); // bad key → skip its other models in this request too
  // A provider whose model could not produce valid JSON (after its own retries) is
  // skipped for the rest of this request: its sibling models behave the same and would
  // spend the time budget the next provider (e.g. Claude) needs.
  const jsonFailedProviders = new Set<AiProvider>();

  for (const c of order) {
    if (rejectedProviders.has(c.provider) || jsonFailedProviders.has(c.provider)) continue;
    const label = key(c);
    const left = deadline - Date.now();
    if (left < 3_000) {
      attempts.push({ model: label, error: 'skipped: AI time budget exhausted' });
      break;
    }
    const timeout = Math.min(PER_MODEL_TIMEOUT_MS, left);
    try {
      if (c.provider === 'anthropic') {
        // Claude: one call; for JSON, one more (still inside the budget) if the
        // answer was not a JSON object.
        for (let attempt = 0; ; attempt++) {
          const r = await anthropicChat({
            apiKey: apiKey('anthropic'), model: c.model, messages: opts.messages,
            maxTokens: opts.maxTokens, json: opts.json, timeoutMs: Math.min(timeout, deadline - Date.now()),
          });
          if (!opts.json) return { content: r.content, provider: c.provider, model: c.model, tokens: r.tokens };
          const json = extractJsonObject(r.content);
          if (json) return { content: JSON.stringify(json), json, provider: c.provider, model: c.model, tokens: r.tokens };
          if (attempt >= 1 || deadline - Date.now() < 5_000) throw new AiJsonError();
          logger.warn({ model: label }, '[AI] Claude answer was not a JSON object — retrying once');
        }
      }
      if (opts.json) {
        const r = await completeJson(client(c.provider), {
          model: c.model, messages: opts.messages, temperature: opts.temperature ?? 0.7, maxTokens: opts.maxTokens,
          timeoutMs: timeout, deadline,
        });
        return { content: r.text, json: r.json, provider: c.provider, model: c.model, tokens: r.tokens };
      }
      const res = await client(c.provider).chat.completions.create({
        model: c.model,
        messages: opts.messages,
        ...(opts.temperature !== undefined ? { temperature: opts.temperature } : {}),
        ...(opts.maxTokens !== undefined ? { max_tokens: opts.maxTokens } : {}),
      }, { timeout });
      const content = stripReasoning(res.choices[0]?.message?.content || '');
      if (!content) throw Object.assign(new Error('Empty response'), { status: 502 });
      return { content, provider: c.provider, model: c.model, tokens: res.usage?.total_tokens ?? 0 };
    } catch (err) {
      if (err instanceof AiJsonError) {
        jsonFailures++;
        jsonFailedProviders.add(c.provider);
        attempts.push({ model: label, error: err.message });
        continue; // this model can't produce valid JSON for the prompt — try the next one
      }
      const kind = classifyAiError(err);
      const message = (err as Error)?.message || String(err);
      attempts.push({ model: label, error: message });
      if (kind === 'model_unavailable') {
        block(label, 6 * HOUR, message);
        logger.error({ model: label, role: opts.role, err: message }, '[AI] Model unavailable (retired / unknown) — skipping it for 6h. Update the model list (AI_MODELS_*).');
      } else if (kind === 'auth') {
        block(providerKey(c.provider), 10 * MINUTE, message);
        rejectedProviders.add(c.provider);
        logger.error({ provider: c.provider, err: message }, '[AI] Provider rejected the API key — skipping provider for 10 min');
      } else if (kind === 'transient') {
        block(label, MINUTE, message);
        logger.warn({ model: label, role: opts.role, err: message }, '[AI] Transient error — trying the next model');
      } else {
        logger.warn({ model: label, role: opts.role, err: message, label: opts.label }, '[AI] Request rejected by this model — trying the next model');
      }
    }
  }

  if (opts.json && jsonFailures === attempts.length) throw new AiJsonError();
  logger.error({ role: opts.role, label: opts.label, attempts }, '[AI] All models failed');
  throw new AiUnavailableError(attempts);
}

/** aiChat + parse JSON; convenience for callers that only want the object. */
export async function aiJson<T = Record<string, unknown>>(opts: Omit<AiChatOptions, 'json'>): Promise<{ data: T; result: AiChatResult }> {
  const result = await aiChat({ ...opts, json: true });
  const data = (result.json ?? extractJsonObject(result.content)) as T | null;
  if (!data) throw new AiJsonError();
  return { data, result };
}

/** Builds a vision message (text + base64 image) in the OpenAI-compatible format both providers accept. */
export function visionMessage(text: string, imageBase64: string, mime = 'image/jpeg'): OpenAI.Chat.Completions.ChatCompletionMessageParam {
  const data = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
  return {
    role: 'user',
    content: [
      { type: 'text', text },
      { type: 'image_url', image_url: { url: `data:${mime};base64,${data}` } },
    ],
  };
}

// ── Health monitor ────────────────────────────────────────────────────────────

export interface ModelHealth {
  checkedAt: string | null;
  roles: Record<AiRole, Array<{ model: string; status: 'live' | 'retired' | 'unknown' | 'blocked'; note?: string }>>;
}

let lastHealth: ModelHealth = { checkedAt: null, roles: { text: [], text_fast: [], vision: [] } };

async function liveModels(p: AiProvider): Promise<Set<string> | null> {
  try {
    if (p === 'anthropic') return await anthropicLiveModels(apiKey('anthropic'));
    const ids = new Set<string>();
    for await (const m of client(p).models.list()) ids.add(String(m.id).replace(/^models\//, ''));
    return ids;
  } catch (err) {
    logger.warn({ provider: p, err: (err as Error).message }, '[AI] Could not list provider models');
    return null;
  }
}

/** Reads both providers' live model lists, blocks retired candidates, logs a warning listing them. */
export async function refreshModelHealth(): Promise<ModelHealth> {
  const providers = [...new Set((['text', 'text_fast', 'vision'] as AiRole[]).flatMap(r => aiCandidates(r).map(c => c.provider)))];
  const live = new Map<AiProvider, Set<string> | null>();
  await Promise.all(providers.map(async p => live.set(p, await liveModels(p))));

  const roles = { text: [], text_fast: [], vision: [] } as ModelHealth['roles'];
  const retired: string[] = [];
  for (const role of Object.keys(roles) as AiRole[]) {
    const cands = aiCandidates(role);
    for (const c of cands) {
      const set = live.get(c.provider);
      let status: 'live' | 'retired' | 'unknown' | 'blocked' = set ? (set.has(c.model) ? 'live' : 'retired') : 'unknown';
      if (status === 'retired') {
        block(key(c), 13 * HOUR, 'Not in provider model list');
        retired.push(`${role} → ${key(c)}`);
      } else if (status === 'live' && isBlocked(c)) {
        status = 'blocked';
      }
      roles[role].push({ model: key(c), status, ...(status === 'blocked' ? { note: blockedUntil.get(key(c))?.reason } : {}) });
    }
    const usable = roles[role].filter(m => m.status === 'live' || m.status === 'unknown').length;
    if (cands.length && usable === 0) {
      logger.error({ role }, `[AI] No usable model for role "${role}" — set ${ENV_KEYS[role]}`);
    }
  }
  if (retired.length) {
    logger.error({ retired }, '[AI] Configured AI models are retired by the provider and will be skipped. Update AI_MODELS_* in .env.');
  }
  lastHealth = { checkedAt: new Date().toISOString(), roles };
  return lastHealth;
}

export function getModelHealth(): ModelHealth {
  return lastHealth;
}

let monitorStarted = false;
/** Checks at boot and every 12 hours. */
export function startModelHealthMonitor(): void {
  if (monitorStarted) return;
  monitorStarted = true;
  refreshModelHealth().catch(err => logger.warn({ err }, '[AI] Initial model health check failed'));
  setInterval(() => {
    refreshModelHealth().catch(err => logger.warn({ err }, '[AI] Model health check failed'));
  }, 12 * HOUR).unref?.();
}

/** Test hook. */
export function __resetAiRouterForTests(): void {
  blockedUntil.clear();
  clients.clear();
  __resetAnthropicClientForTests();
  lastHealth = { checkedAt: null, roles: { text: [], text_fast: [], vision: [] } };
}

/**
 * Drop-in replacement for `client.chat.completions.create({ model, ... })` at existing
 * call sites: same params (minus `model`), same response shape for
 * `.choices[0].message.content` and `.usage.total_tokens`. The role picks the model;
 * `response_format: { type: 'json_object' }` turns on validated / salvaged JSON.
 */
export async function aiCompletion(
  role: AiRole,
  params: {
    messages:         OpenAI.Chat.Completions.ChatCompletionMessageParam[];
    temperature?:     number;
    max_tokens?:      number;
    response_format?: { type: string };
  },
): Promise<{ model: string; choices: Array<{ message: { role: 'assistant'; content: string } }>; usage: { total_tokens: number } }> {
  const r = await aiChat({
    role,
    messages:    params.messages,
    temperature: params.temperature,
    maxTokens:   params.max_tokens,
    json:        params.response_format?.type === 'json_object',
  });
  return {
    model:   `${r.provider}:${r.model}`,
    choices: [{ message: { role: 'assistant', content: r.content } }],
    usage:   { total_tokens: r.tokens },
  };
}

/** True when at least one AI provider key is configured for the role. */
export function aiConfigured(role: AiRole = 'text'): boolean {
  return aiCandidates(role).length > 0;
}
