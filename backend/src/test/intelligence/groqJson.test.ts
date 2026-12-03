import { describe, it, expect, vi } from 'vitest';

vi.mock('../../shared/logger', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

import { completeJson, extractJsonObject, AiJsonError } from '../../domains/intelligence/groqJson';

// Groq's 400 when JSON mode output is invalid, shaped like the OpenAI SDK's APIError.
function jsonValidateFailed(failedGeneration?: string) {
  const err: any = new Error('400 Failed to validate JSON. Please adjust your prompt. See \'failed_generation\' for more details.');
  err.status = 400;
  err.code = 'json_validate_failed';
  err.error = { message: err.message, code: 'json_validate_failed', ...(failedGeneration !== undefined ? { failed_generation: failedGeneration } : {}) };
  return err;
}
const ok = (content: string, tokens = 42) => ({ choices: [{ message: { content } }], usage: { total_tokens: tokens } });

function fakeGroq(...steps: Array<unknown>) {
  const create = vi.fn();
  for (const s of steps) {
    if (s instanceof Error) create.mockRejectedValueOnce(s);
    else create.mockResolvedValueOnce(s);
  }
  return { client: { chat: { completions: { create } } } as any, create };
}
const params = { model: 'openai/gpt-oss-120b', messages: [{ role: 'user' as const, content: 'caption' }], temperature: 0.8 };

describe('completeJson', () => {
  it('returns the JSON on a normal response (one call, JSON mode)', async () => {
    const { client, create } = fakeGroq(ok('{"universal":{"caption":"Hi"}}'));
    const r = await completeJson(client, params);
    expect(r.json).toEqual({ universal: { caption: 'Hi' } });
    expect(r.tokens).toBe(42);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].response_format).toEqual({ type: 'json_object' });
  });

  it('salvages the rejected generation when Groq returns json_validate_failed', async () => {
    const { client, create } = fakeGroq(jsonValidateFailed('Here you go:\n{"universal":{"caption":"Saved"}}'));
    const r = await completeJson(client, params);
    expect(r.json).toEqual({ universal: { caption: 'Saved' } });
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('retries at a lower temperature when the rejected generation is unusable', async () => {
    const { client, create } = fakeGroq(jsonValidateFailed('{"universal": {"caption": "cut off'), ok('{"ok":true}'));
    const r = await completeJson(client, params);
    expect(r.json).toEqual({ ok: true });
    expect(create).toHaveBeenCalledTimes(2);
    expect(create.mock.calls[1][0].temperature).toBe(0.3);
  });

  it('last resort: plain text without JSON mode, JSON extracted from fences', async () => {
    const { client, create } = fakeGroq(jsonValidateFailed(), jsonValidateFailed(), ok('```json\n{"last":"resort"}\n```'));
    const r = await completeJson(client, params);
    expect(r.json).toEqual({ last: 'resort' });
    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls[2][0].response_format).toBeUndefined();
  });

  it('gives up with a clean AiJsonError after all attempts', async () => {
    const { client } = fakeGroq(jsonValidateFailed(), jsonValidateFailed(), ok('not json at all'));
    await expect(completeJson(client, params)).rejects.toBeInstanceOf(AiJsonError);
    await expect(completeJson(fakeGroq(jsonValidateFailed(), jsonValidateFailed(), ok('nope')).client, params))
      .rejects.toThrow('The AI could not produce a valid result. Please try again.');
  });

  it('does not swallow other errors (auth, rate limit)', async () => {
    const authErr: any = new Error('401 Invalid API Key'); authErr.status = 401; authErr.code = 'invalid_api_key';
    const { client, create } = fakeGroq(authErr);
    await expect(completeJson(client, params)).rejects.toThrow('401 Invalid API Key');
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('extractJsonObject', () => {
  it('parses plain, fenced and surrounded JSON objects; rejects non-objects', () => {
    expect(extractJsonObject('{"a":1}')).toEqual({ a: 1 });
    expect(extractJsonObject('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(extractJsonObject('Sure! {"a":1} Hope it helps')).toEqual({ a: 1 });
    expect(extractJsonObject('[1,2]')).toBeNull();
    expect(extractJsonObject('')).toBeNull();
    expect(extractJsonObject('{"a": ')).toBeNull();
  });
});
