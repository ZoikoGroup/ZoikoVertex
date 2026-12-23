import { describe, it, expect, vi, beforeEach } from 'vitest';

// Claude as the backup provider: tried after Groq, before Gemini.

const { groqBehaviour, claude, calls, keys } = vi.hoisted(() => ({
  groqBehaviour: new Map<string, () => any>(),
  claude: { respond: null as null | ((params: any) => any), lastParams: null as any, lastOptions: null as any },
  calls: [] as string[],
  keys: { GROQ_API_KEY: 'gk', GEMINI_API_KEY: 'gm', ANTHROPIC_API_KEY: 'ak' as string | undefined },
}));

vi.mock('openai', () => {
  class FakeOpenAI {
    provider: string;
    constructor(opts: { baseURL: string }) { this.provider = opts.baseURL.includes('groq') ? 'groq' : 'gemini'; }
    chat = { completions: { create: async (params: any) => {
      const id = `${this.provider}:${params.model}`;
      calls.push(id);
      const fn = groqBehaviour.get(id);
      if (!fn) { const e: any = new Error('503 overloaded'); e.status = 503; throw e; }
      return fn();
    } } };
    models = { list: () => (async function* () { /* none */ })() };
  }
  return { default: FakeOpenAI };
});

vi.mock('@anthropic-ai/sdk', () => {
  class FakeAnthropic {
    beta = { messages: { create: async (params: any, options: any) => {
      calls.push(`anthropic:${params.model}`);
      claude.lastParams = params; claude.lastOptions = options;
      if (!claude.respond) { const e: any = new Error('503 overloaded'); e.status = 503; throw e; }
      return claude.respond(params);
    } } };
    models = { list: () => (async function* () { yield { id: 'claude-opus-5-5' }; })() };
  }
  return { default: FakeAnthropic };
});

vi.mock('../../config/env', () => ({ env: keys }));
vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { aiChat, aiCandidates, AiUnavailableError, __resetAiRouterForTests } from '../../shared/ai/aiRouter';
import { toAnthropicRequest } from '../../shared/ai/anthropicProvider';

const claudeText = (text: string, stop = 'end_turn') => () => ({
  model: 'claude-opus-5-5', stop_reason: stop,
  content: [{ type: 'text', text }], usage: { input_tokens: 10, output_tokens: 5 },
});
const msg = [{ role: 'system' as const, content: 'be brief' }, { role: 'user' as const, content: 'hi' }];

beforeEach(() => {
  groqBehaviour.clear(); calls.length = 0;
  claude.respond = null; claude.lastParams = null; claude.lastOptions = null;
  keys.ANTHROPIC_API_KEY = 'ak';
  delete process.env.AI_MODELS_TEXT;
  __resetAiRouterForTests();
});

describe('Claude fallback', () => {
  it('order is Groq → Claude → Gemini', () => {
    expect(aiCandidates('text').map(c => c.provider)).toEqual(['groq', 'groq', 'anthropic', 'gemini', 'gemini']);
  });

  it('when every Groq model fails, Claude answers', async () => {
    claude.respond = claudeText('from claude');
    const r = await aiChat({ role: 'text', messages: msg });
    expect(r).toMatchObject({ content: 'from claude', provider: 'anthropic', model: 'claude-opus-5-5', tokens: 15 });
    expect(calls).toEqual(['groq:openai/gpt-oss-120b', 'groq:openai/gpt-oss-20b', 'anthropic:claude-opus-5-5']);
  });

  it('Groq working → Claude is never called', async () => {
    groqBehaviour.set('groq:openai/gpt-oss-120b', () => ({ choices: [{ message: { content: 'groq ok' } }], usage: { total_tokens: 3 } }));
    expect((await aiChat({ role: 'text', messages: msg })).provider).toBe('groq');
    expect(calls.some(c => c.startsWith('anthropic'))).toBe(false);
  });

  it('sends a valid Claude request: system prompt, low effort, refusal fallbacks, no temperature, a timeout', async () => {
    claude.respond = claudeText('ok');
    await aiChat({ role: 'text', messages: msg, temperature: 0.9 });
    expect(claude.lastParams.system).toBe('be brief');
    expect(claude.lastParams.messages).toEqual([{ role: 'user', content: [{ type: 'text', text: 'hi' }] }]);
    expect(claude.lastParams.output_config).toEqual({ effort: 'low' });
    expect(claude.lastParams.fallbacks).toBe('default');
    expect(claude.lastParams.betas).toEqual(['server-side-fallback-2026-07-01']);
    expect(claude.lastParams).not.toHaveProperty('temperature');
    expect(claude.lastOptions.timeout).toBeGreaterThan(0);
  });

  it('JSON: retries Claude once when the answer is not JSON, then returns the object', async () => {
    let n = 0;
    claude.respond = () => claudeText(n++ === 0 ? 'sure! here you go' : 'Here: {"a": 1}')();
    const r = await aiChat({ role: 'text', messages: msg, json: true });
    expect(r.json).toEqual({ a: 1 });
    expect(n).toBe(2);
  });

  it('JSON: when a Groq model cannot produce JSON, the other Groq model is skipped and Claude answers', async () => {
    groqBehaviour.set('groq:openai/gpt-oss-120b', () => ({ choices: [{ message: { content: 'not json at all' } }], usage: { total_tokens: 1 } }));
    groqBehaviour.set('groq:openai/gpt-oss-20b', () => ({ choices: [{ message: { content: 'also not json' } }], usage: { total_tokens: 1 } }));
    claude.respond = claudeText('{"ok": true}');
    const r = await aiChat({ role: 'text', messages: msg, json: true });
    expect(r).toMatchObject({ provider: 'anthropic', json: { ok: true } });
    expect(calls.filter(c => c === 'groq:openai/gpt-oss-20b')).toHaveLength(0);
  });

  it('a final refusal moves on to Gemini', async () => {
    claude.respond = claudeText('', 'refusal');
    groqBehaviour.set('gemini:gemini-2.5-flash', () => ({ choices: [{ message: { content: 'gemini ok' } }], usage: { total_tokens: 2 } }));
    const r = await aiChat({ role: 'text', messages: msg });
    expect(r.provider).toBe('gemini');
  });

  it('no ANTHROPIC_API_KEY → Claude is skipped entirely', async () => {
    keys.ANTHROPIC_API_KEY = undefined;
    __resetAiRouterForTests();
    expect(aiCandidates('text').some(c => c.provider === 'anthropic')).toBe(false);
    await expect(aiChat({ role: 'text', messages: msg })).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

describe('toAnthropicRequest', () => {
  it('merges system messages, keeps turn order, converts data-URL images', () => {
    const r = toAnthropicRequest([
      { role: 'system', content: 'A' },
      { role: 'system', content: 'B' },
      { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] },
    ] as any);
    expect(r.system).toBe('A\n\nB');
    expect(r.messages[0].content).toEqual([
      { type: 'text', text: 'look' },
      { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } },
    ]);
  });
});
