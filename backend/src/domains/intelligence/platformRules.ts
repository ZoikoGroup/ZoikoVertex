/**
 * platformRules.ts — the per-platform caption rules, enforced in code.
 *
 * The AI is asked to follow these rules, but a model can ignore them, and every
 * model (Groq, Claude, Gemini) follows them a little differently. So every
 * generated caption goes through enforcement before it reaches the user:
 *
 *   1. enforcePlatform()  — safe automatic fixes: hashtags moved out of the
 *      caption, normalised, de-duplicated, capped; over-long captions shortened at
 *      a sentence / word boundary; emojis removed when disabled.
 *      Returns what it could NOT fix (caption too short, too few hashtags).
 *   2. (caller) one targeted AI rewrite of only the failing platforms.
 *   3. finalizePlatform() — guaranteed last step: tops up hashtags from the other
 *      platforms' / the topic, lengthens a short caption with sentences from the
 *      other generated captions, then re-applies every limit.
 *
 * The same RULES table renders the prompt text (rulesPromptLines), so the prompt
 * and the enforcement can never disagree.
 */

export interface PlatformRule {
  /** Canonical name used in the AI JSON contract. */
  name: string;
  minChars: number;
  maxChars: number;
  minTags: number;
  maxTags: number;
}

export const RULES: Record<string, PlatformRule> = {
  instagram: { name: 'Instagram', minChars: 125, maxChars: 300, minTags: 3, maxTags: 5 },
  x:         { name: 'X',         minChars: 70,  maxChars: 120, minTags: 1, maxTags: 2 },
  threads:   { name: 'Threads',   minChars: 100, maxChars: 300, minTags: 0, maxTags: 1 },
  linkedin:  { name: 'LinkedIn',  minChars: 150, maxChars: 400, minTags: 3, maxTags: 5 },
  facebook:  { name: 'Facebook',  minChars: 40,  maxChars: 120, minTags: 1, maxTags: 3 },
  pinterest: { name: 'Pinterest', minChars: 100, maxChars: 200, minTags: 0, maxTags: 3 },
};

/** The cross-platform "universal" caption: no length range, at most 5 hashtags. */
const UNIVERSAL_MAX_TAGS = 5;
const MAX_TAG_LENGTH = 30;

const ALIASES: Record<string, string> = { twitter: 'x', 'x (twitter)': 'x', 'x/twitter': 'x' };

export function ruleFor(platform: string): PlatformRule | null {
  const k = String(platform || '').trim().toLowerCase();
  return RULES[ALIASES[k] ?? k] ?? null;
}

/** Prompt lines generated from RULES — keeps the prompt identical to what is enforced. */
export function rulesPromptLines(): string[] {
  return Object.values(RULES).map(r => {
    const tags = r.minTags === r.maxTags ? `${r.maxTags}` : `${r.minTags}-${r.maxTags}`;
    return `- ${r.name}: ${tags} hashtags. Caption length: ${r.minChars}-${r.maxChars} characters (hashtags not counted).`;
  });
}

export interface CaptionItem { caption: string; hashtags: string[] }

/** Characters as users and platforms count them (code points, so an emoji is one). */
export const charCount = (s: string) => Array.from(s).length;

const INLINE_TAG = /(^|[\s(])#([\p{L}\p{N}_]+)/gu;
const EMOJI_CLASS = '[\\p{Extended_Pictographic}\\u{1F1E6}-\\u{1F1FF}\\u{1F3FB}-\\u{1F3FF}\\u200D\\uFE0F]';
const EMOJI_ALL = new RegExp(EMOJI_CLASS, 'gu');
const HAS_EMOJI = new RegExp(EMOJI_CLASS, 'u');
const HAS_INLINE_TAG = /(^|[\s(])#[\p{L}\p{N}_]+/u;

export function normalizeHashtag(raw: unknown): string | null {
  const body = String(raw ?? '').replace(/^#+/, '').replace(/[^\p{L}\p{N}_]/gu, '');
  if (!body || charCount(body) > MAX_TAG_LENGTH || /^\d+$/.test(body)) return null;
  return `#${body}`;
}

function uniqueTags(tags: Array<string | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    if (!t) continue;
    const k = t.toLowerCase();
    if (!seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

function tidy(text: string): string {
  return text
    .split('\n')
    .map(l => l.replace(/[ \t]{2,}/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Removes inline hashtags from the caption and returns them. */
export function pullInlineHashtags(caption: string): { caption: string; tags: string[] } {
  const tags: string[] = [];
  const stripped = caption.replace(INLINE_TAG, (_m, lead: string, body: string) => {
    tags.push(`#${body}`);
    return lead;
  });
  return { caption: tidy(stripped), tags };
}

/**
 * Shortens text to at most `max` characters: at the last sentence end that keeps it
 * at least `min` long, else at a word boundary with an ellipsis, else a hard cut.
 */
export function shortenCaption(text: string, max: number, min = 0): string {
  if (charCount(text) <= max) return text;
  const chars = Array.from(text);
  const head = chars.slice(0, max).join('');
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '), head.lastIndexOf('\n'));
  if (sentenceEnd > 0) {
    const cut = head.slice(0, sentenceEnd + 1).trim();
    if (charCount(cut) >= Math.max(min, 1)) return cut;
  }
  const room = Array.from(text).slice(0, max - 1).join('');
  const space = room.lastIndexOf(' ');
  const base = (space > 0 && charCount(room.slice(0, space)) >= Math.max(min - 1, 1) ? room.slice(0, space) : room)
    .replace(/[\s,;:–—-]+$/u, '');
  return `${base}…`;
}

export interface EnforceResult {
  item: CaptionItem;
  /** Problems the automatic fixes could not solve. Empty = compliant. */
  violations: string[];
  /** What was changed, for logs. */
  fixes: string[];
}

/** Step 1: automatic, safe fixes. */
export function enforcePlatform(rule: PlatformRule, input: Partial<CaptionItem> | undefined, opts: { emojis: boolean }): EnforceResult {
  const fixes: string[] = [];
  let caption = String(input?.caption ?? '');

  const pulled = pullInlineHashtags(caption);
  if (pulled.tags.length) fixes.push(`moved ${pulled.tags.length} inline hashtag(s)`);
  caption = pulled.caption;

  if (!opts.emojis && HAS_EMOJI.test(caption)) {
    caption = tidy(caption.replace(EMOJI_ALL, ''));
    fixes.push('removed emojis (disabled)');
  }

  let tags = uniqueTags([...(Array.isArray(input?.hashtags) ? input!.hashtags : []), ...pulled.tags].map(normalizeHashtag));
  if (tags.length > rule.maxTags) {
    fixes.push(`hashtags ${tags.length} → ${rule.maxTags}`);
    tags = tags.slice(0, rule.maxTags);
  }

  if (charCount(caption) > rule.maxChars) {
    const before = charCount(caption);
    caption = shortenCaption(caption, rule.maxChars, rule.minChars);
    fixes.push(`caption ${before} → ${charCount(caption)} chars`);
  }

  const violations: string[] = [];
  const len = charCount(caption);
  if (len < rule.minChars) violations.push(`caption is ${len} characters; it must be ${rule.minChars}-${rule.maxChars}`);
  if (tags.length < rule.minTags) violations.push(`has ${tags.length} hashtag(s); it needs ${rule.minTags}-${rule.maxTags}`);

  return { item: { caption, hashtags: tags }, violations, fixes };
}

export function isCompliant(rule: PlatformRule, item: CaptionItem): boolean {
  const len = charCount(item.caption);
  return len >= rule.minChars && len <= rule.maxChars
    && item.hashtags.length >= rule.minTags && item.hashtags.length <= rule.maxTags
    && item.hashtags.every(t => normalizeHashtag(t) === t)
    && !HAS_INLINE_TAG.test(item.caption);
}

function sentencesOf(text: string): string[] {
  return (text.match(/[^.!?\n]+[.!?]*/g) || []).map(s => s.trim()).filter(s => charCount(s) > 3);
}

/** Neutral closing lines — last resort only; they make no claims about the product. */
const CLOSERS = [
  'Stay tuned for more updates.',
  'Follow us so you do not miss what comes next.',
  'Share this with someone who would find it useful.',
  'Let us know your thoughts in the comments.',
  'Thank you for being part of our community.',
  'More details are coming soon.',
];

const FALLBACK_TAGS = ['#NewPost', '#Update', '#Announcement', '#Community', '#StayTuned'];

/**
 * Step 3: guaranteed compliance. Uses material from the same generation (other
 * platforms' captions and hashtags) and the topic — never invents claims.
 */
export function finalizePlatform(
  rule: PlatformRule,
  item: CaptionItem,
  pool: { captions: string[]; hashtags: string[]; topic: string; category?: string },
  opts: { emojis: boolean },
): CaptionItem {
  // Measure the cleaned text: whitespace cleanup can only shrink it.
  let caption = tidy(item.caption);
  let tags = [...item.hashtags];

  if (tags.length < rule.minTags) {
    const topicTags = String(pool.topic || '')
      .split(/\s+/)
      .filter(w => charCount(w.replace(/[^\p{L}\p{N}]/gu, '')) >= 4)
      .map(w => w.charAt(0).toUpperCase() + w.slice(1));
    const candidates = [...pool.hashtags, ...(pool.category ? [pool.category] : []), ...topicTags, ...FALLBACK_TAGS].map(normalizeHashtag);
    tags = uniqueTags([...tags, ...candidates]).slice(0, rule.minTags);
  }

  if (charCount(caption) < rule.minChars) {
    const have = new Set(sentencesOf(caption).map(s => s.toLowerCase()));
    for (const source of pool.captions) {
      for (const s of sentencesOf(pullInlineHashtags(source).caption)) {
        if (charCount(caption) >= rule.minChars) break;
        if (have.has(s.toLowerCase())) continue;
        have.add(s.toLowerCase());
        caption = caption ? `${caption} ${s}` : s;
      }
      if (charCount(caption) >= rule.minChars) break;
    }
    if (charCount(caption) < rule.minChars && pool.topic) {
      const topicLine = `${pool.topic.trim().replace(/[.!?]*$/, '')}.`;
      while (charCount(caption) < rule.minChars && !caption.toLowerCase().includes(topicLine.toLowerCase())) {
        caption = caption ? `${caption} ${topicLine}` : topicLine;
      }
    }
    for (const line of CLOSERS) {
      if (charCount(caption) >= rule.minChars) break;
      if (!caption.includes(line)) caption = caption ? `${caption} ${line}` : line;
    }
  }

  // Re-apply every limit; if cleanup left it short, keep adding closers until it fits.
  let result = enforcePlatform(rule, { caption, hashtags: tags }, opts).item;
  for (const line of CLOSERS) {
    if (charCount(result.caption) >= rule.minChars) break;
    if (result.caption.includes(line)) continue;
    result = enforcePlatform(rule, { caption: `${result.caption} ${line}`.trim(), hashtags: result.hashtags }, opts).item;
  }
  return result;
}

/** Universal caption: hashtags out of the text, normalised, at most 5. */
export function enforceUniversal(input: Partial<CaptionItem> | undefined, opts: { emojis: boolean }): CaptionItem {
  const pulled = pullInlineHashtags(String(input?.caption ?? ''));
  let caption = pulled.caption;
  if (!opts.emojis) caption = tidy(caption.replace(EMOJI_ALL, ''));
  const tags = uniqueTags([...(Array.isArray(input?.hashtags) ? input!.hashtags : []), ...pulled.tags].map(normalizeHashtag)).slice(0, UNIVERSAL_MAX_TAGS);
  return { caption, hashtags: tags };
}
