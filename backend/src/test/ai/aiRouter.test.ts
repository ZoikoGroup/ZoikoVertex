import { describe, it, expect, vi, beforeEach } from 'vitest';

// Fake OpenAI-compatible providers: behaviour per "provider:model" is set per test.
const { behaviour, live, calls } = vi.hoisted(() => ({
  behaviour: new Map<string, (params: any) => any>(),
  live: { groq: null as Set<string> | null, gemini: null as Set<string> | null },
  calls: [] as string[],
}));

vi.mock('openai', () => {
  class FakeOpenAI {
    provider: 'groq' | 'gemini';
    constructor(opts: { baseURL: string }) { this.provider = opts.baseURL.includes('groq') ? 'groq' : 'gemini'; }
    chat = { completions: { create: async (params: any) => {
      const id = `${this.provider}:${params.model}`;
      calls.push(id);
      const fn = behaviour.get(id);
      if (!fn) { const e: any = new Error(`404 The model ${params.model} does not exist`); e.status = 404; throw e; }
      return fn(params);
    } } };
    models = { list: () => {
      const set = live[this.provider];
      if (!set) throw Object.assign(new Error('list failed'), { status: 500 });
      return (async function* () { for (const id of set) yield { id }; })();
    } };
  }
  return { default: FakeOpenAI };
});
vi.mock('../../config/env', () => ({ env: { GROQ_API_KEY: 'gk', GEMINI_API_KEY: 'gm' } }));
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import {
  aiChat, aiJson, aiCompletion, aiCandidates, classifyAiError, refreshModelHealth,
  AiUnavailableError, __resetAiRouterForTests,
} from '../../shared/ai/aiRouter';
import { AiJsonError } from '../../domains/intelligence/groqJson';

const ok = (content: string) => () => ({ choices: [{ message: { content } }], usage: { total_tokens: 7 } });
const fail = (status: number, message: string) => () => { const e: any = new Error(message); e.status = status; throw e; };
const msg = [{ role: 'user' as const, content: 'hi' }];

beforeEach(() => {
  behaviour.clear(); calls.length = 0; live.groq = null; live.gemini = null;
  delete process.env.AI_MODELS_TEXT; delete process.env.AI_MODELS_VISION; delete process.env.AI_MODELS_TEXT_FAST;
  __resetAiRouterForTests();
});

describe('aiChat routing and fallback', () => {
  it('uses the first model when it works', async () => {
    behaviour.set('groq:openai/gpt-oss-120b', ok('hello'));
    const r = await aiChat({ role: 'text', messages: msg });
    expect(r).toMatchObject({ content: 'hello', provider: 'groq', model: 'openai/gpt-oss-120b', tokens: 7 });
    expect(calls).toEqual(['groq:openai/gpt-oss-120b']);
  });

  it('falls back past a retired model and remembers to skip it', async () => {
    process.env.AI_MODELS_TEXT = 'groq:llama-3.3-70b-versatile,groq:openai/gpt-oss-20b';
    behaviour.set('groq:openai/gpt-oss-20b', ok('fallback'));
    expect((await aiChat({ role: 'text', messages: msg })).content).toBe('fallback');
    expect(calls).toEqual(['groq:llama-3.3-70b-versatile', 'groq:openai/gpt-oss-20b']);

    calls.length = 0;
    await aiChat({ role: 'text', messages: msg });
    expect(calls).toEqual(['groq:openai/gpt-oss-20b']); // retired model skipped now
  });

  it('crosses providers: Groq rate-limited → Gemini answers', async () => {
    process.env.AI_MODELS_TEXT = 'groq:openai/gpt-oss-120b,gemini:gemini-2.5-flash';
    behaviour.set('groq:openai/gpt-oss-120b', fail(429, 'Rate limit reached'));
    behaviour.set('gemini:gemini-2.5-flash', ok('from gemini'));
    const r = await aiChat({ role: 'text', messages: msg });
    expect(r.provider).toBe('gemini');
  });

  it('a rejected API key skips every model of that provider', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a,groq:b,gemini:g';
    behaviour.set('groq:a', fail(401, 'Invalid API Key'));
    behaviour.set('groq:b', ok('should not be called'));
    behaviour.set('gemini:g', ok('gemini'));
    expect((await aiChat({ role: 'text', messages: msg })).content).toBe('gemini');
    calls.length = 0;
    await aiChat({ role: 'text', messages: msg });
    expect(calls).toEqual(['gemini:g']);
  });

  it('an empty answer counts as a failure and moves on', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a,groq:b';
    behaviour.set('groq:a', ok(''));
    behaviour.set('groq:b', ok('real answer'));
    expect((await aiChat({ role: 'text', messages: msg })).content).toBe('real answer');
  });

  it('strips <think> reasoning blocks from answers', async () => {
    process.env.AI_MODELS_VISION = 'groq:qwen/qwen3.8-27b';
    behaviour.set('groq:qwen/qwen3.8-27b', ok('<think>colour analysis…</think>Red'));
    expect((await aiChat({ role: 'vision', messages: msg })).content).toBe('Red');
  });

  it('throws AiUnavailableError with every attempt when all models fail', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a,gemini:b';
    behaviour.set('groq:a', fail(503, 'over capacity'));
    behaviour.set('gemini:b', fail(500, 'internal'));
    const err = await aiChat({ role: 'text', messages: msg }).catch(e => e);
    expect(err).toBeInstanceOf(AiUnavailableError);
    expect(err.attempts.map((a: any) => a.model)).toEqual(['groq:a', 'gemini:b']);
    expect(err.message).toBe('The AI service is temporarily unavailable. Please try again in a moment.');
  });

  it('still tries blocked models if every model is blocked (no failing without trying)', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a';
    behaviour.set('groq:a', fail(503, 'down'));
    await aiChat({ role: 'text', messages: msg }).catch(() => {});
    behaviour.set('groq:a', ok('back'));
    calls.length = 0;
    expect((await aiChat({ role: 'text', messages: msg })).content).toBe('back');
  });
});

describe('JSON answers', () => {
  it('aiJson returns the parsed object', async () => {
    behaviour.set('groq:openai/gpt-oss-120b', ok('{"caption":"Hi"}'));
    const { data, result } = await aiJson({ role: 'text', messages: msg });
    expect(data).toEqual({ caption: 'Hi' });
    expect(result.model).toBe('openai/gpt-oss-120b');
  });

  it('moves to the next model when one cannot produce valid JSON', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a,gemini:b';
    behaviour.set('groq:a', ok('not json'));
    behaviour.set('gemini:b', ok('{"ok":true}'));
    expect((await aiJson({ role: 'text', messages: msg })).data).toEqual({ ok: true });
  });

  it('AiJsonError when no model produces JSON', async () => {
    process.env.AI_MODELS_TEXT = 'groq:a';
    behaviour.set('groq:a', ok('never json'));
    await expect(aiJson({ role: 'text', messages: msg })).rejects.toBeInstanceOf(AiJsonError);
  });

  it('aiCompletion keeps the chat.completions response shape', async () => {
    behaviour.set('groq:openai/gpt-oss-120b', ok('{"a":1}'));
    const r = await aiCompletion('text', { messages: msg, temperature: 0, response_format: { type: 'json_object' } });
    expect(r.choices[0].message.content).toBe('{"a":1}');
    expect(r.usage.total_tokens).toBe(7);
    expect(r.model).toBe('groq:openai/gpt-oss-120b');
  });
});

describe('configuration and health', () => {
  it('env override replaces the defaults (provider:model list)', () => {
    process.env.AI_MODELS_VISION = 'gemini:gemini-9-flash, groq:new-vision ,bogus:x';
    expect(aiCandidates('vision')).toEqual([
      { provider: 'gemini', model: 'gemini-9-flash' },
      { provider: 'groq', model: 'new-vision' },
    ]);
  });

  it('health check marks configured models that the provider no longer lists as retired and skips them', async () => {
    process.env.AI_MODELS_TEXT = 'groq:old-model,groq:openai/gpt-oss-20b';
    live.groq = new Set(['openai/gpt-oss-20b']);
    live.gemini = new Set(['gemini-2.5-flash']);
    const h = await refreshModelHealth();
    expect(h.roles.text).toEqual([
      { model: 'groq:old-model', status: 'retired' },
      { model: 'groq:openai/gpt-oss-20b', status: 'live' },
    ]);
    behaviour.set('groq:openai/gpt-oss-20b', ok('fine'));
    await aiChat({ role: 'text', messages: msg });
    expect(calls).toEqual(['groq:openai/gpt-oss-20b']); // retired one never called
  });

  it('health check reports "unknown" (and blocks nothing) if a provider list cannot be read', async () => {
    process.env.AI_MODELS_TEXT = 'groq:openai/gpt-oss-120b';
    const h = await refreshModelHealth();
    expect(h.roles.text[0].status).toBe('unknown');
  });

  it('classifies provider errors', () => {
    const e = (status: number | undefined, message: string, code?: string) => Object.assign(new Error(message), { status, code });
    expect(classifyAiError(e(404, 'not found'))).toBe('model_unavailable');
    expect(classifyAiError(e(400, 'The model `x` has been decommissioned', 'model_decommissioned'))).toBe('model_unavailable');
    expect(classifyAiError(e(429, 'rate limit'))).toBe('transient');
    expect(classifyAiError(e(503, 'over capacity'))).toBe('transient');
    expect(classifyAiError(e(undefined, 'fetch failed'))).toBe('transient');
    expect(classifyAiError(e(401, 'Invalid API Key'))).toBe('auth');
    expect(classifyAiError(e(400, 'messages too long'))).toBe('bad_request');
  });
});
