/**
 * anthropicProvider.ts — Claude as a provider for the AI router.
 *
 * The router speaks the OpenAI chat format (Groq / Gemini are OpenAI-compatible).
 * Claude is called through Anthropic's official SDK, so this file converts the
 * router's messages to the Messages API and the answer back to plain text.
 *
 * Request shape (Claude Opus 5.5):
 *  - no `temperature` (removed on this model, a 400 if sent);
 *  - thinking is always on; `output_config.effort: 'low'` keeps short generation
 *    tasks (captions, classification) fast and cheap;
 *  - refusal fallbacks are on (`fallbacks: 'default'`): if a safety classifier
 *    declines, Anthropic re-runs the request on a suitable model in the same call.
 *    A final `stop_reason: 'refusal'` is surfaced as an error so the router moves on.
 */

import Anthropic from '@anthropic-ai/sdk';
import type OpenAI from 'openai';

let anthropicClient: Anthropic | null = null;
let anthropicClientKey = '';

export function anthropicClientFor(apiKey: string): Anthropic {
  if (!anthropicClient || anthropicClientKey !== apiKey) {
    // maxRetries 0: the router owns retries / fallback and the time budget.
    anthropicClient = new Anthropic({ apiKey, maxRetries: 0 });
    anthropicClientKey = apiKey;
  }
  return anthropicClient;
}

/** Test hook. */
export function __resetAnthropicClientForTests(): void {
  anthropicClient = null;
  anthropicClientKey = '';
}

type ChatMessage = OpenAI.Chat.Completions.ChatCompletionMessageParam;

function textOf(content: ChatMessage['content']): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(p => (p && (p as { type?: string }).type === 'text' ? (p as { text: string }).text : '')).join('\n');
}

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

function toContentBlocks(content: ChatMessage['content']): Anthropic.Beta.BetaContentBlockParam[] {
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  const blocks: Anthropic.Beta.BetaContentBlockParam[] = [];
  for (const part of (content || []) as Array<Record<string, any>>) {
    if (part?.type === 'text' && part.text) {
      blocks.push({ type: 'text', text: String(part.text) });
    } else if (part?.type === 'image_url') {
      const url: string = part.image_url?.url || '';
      const m = /^data:([^;]+);base64,(.+)$/s.exec(url);
      if (m) {
        const media = (IMAGE_TYPES as readonly string[]).includes(m[1]) ? (m[1] as ImageType) : 'image/jpeg';
        blocks.push({ type: 'image', source: { type: 'base64', media_type: media, data: m[2] } });
      } else if (url) {
        blocks.push({ type: 'image', source: { type: 'url', url } });
      }
    }
  }
  return blocks.length ? blocks : [{ type: 'text', text: '' }];
}

/** OpenAI-style messages → Claude `system` + alternating user/assistant `messages`. */
export function toAnthropicRequest(messages: ChatMessage[]): {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
} {
  const system: string[] = [];
  const out: Anthropic.Beta.BetaMessageParam[] = [];
  for (const m of messages) {
    if (m.role === 'system' || m.role === 'developer') {
      system.push(textOf(m.content));
      continue;
    }
    const role: 'user' | 'assistant' = m.role === 'assistant' ? 'assistant' : 'user';
    const blocks = toContentBlocks(m.content as ChatMessage['content']);
    const last = out[out.length - 1];
    if (last && last.role === role && Array.isArray(last.content)) {
      (last.content as Anthropic.Beta.BetaContentBlockParam[]).push(...blocks);
    } else {
      out.push({ role, content: blocks });
    }
  }
  // The conversation must start with a user turn.
  if (!out.length || out[0].role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: 'Begin.' }] });
  return { system: system.filter(Boolean).join('\n\n'), messages: out };
}

export interface AnthropicChatResult { content: string; tokens: number; model: string }

export async function anthropicChat(params: {
  apiKey:    string;
  model:     string;
  messages:  ChatMessage[];
  maxTokens?: number;
  json?:     boolean;
  timeoutMs: number;
}): Promise<AnthropicChatResult> {
  const { system, messages } = toAnthropicRequest(params.messages);
  const jsonRule = 'Respond with exactly one valid JSON object and nothing else - no prose, no code fences.';
  const response = await anthropicClientFor(params.apiKey).beta.messages.create(
    {
      model:         params.model,
      max_tokens:    params.maxTokens ?? 16000,
      ...(system || params.json ? { system: [system, params.json ? jsonRule : ''].filter(Boolean).join('\n\n') } : {}),
      messages,
      output_config: { effort: 'low' },
      betas:         ['server-side-fallback-2026-07-01'],
      fallbacks:     'default',
    },
    { timeout: params.timeoutMs },
  );

  if (response.stop_reason === 'refusal') {
    throw Object.assign(new Error('Claude declined this request (refusal)'), { status: 422 });
  }
  const text = response.content
    .map(b => (b.type === 'text' ? b.text : ''))
    .join('')
    .trim();
  if (!text) throw Object.assign(new Error('Empty response'), { status: 502 });
  const usage = response.usage;
  return {
    content: text,
    tokens:  (usage?.input_tokens ?? 0) + (usage?.output_tokens ?? 0),
    model:   response.model || params.model,
  };
}

/** Live Claude model ids, for the router's health monitor (free endpoint). */
export async function anthropicLiveModels(apiKey: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for await (const m of anthropicClientFor(apiKey).models.list()) ids.add(m.id);
  return ids;
}
