/**
 * Content protection for machine translation (spec §06 "Content protection").
 *
 * Protected spans (URLs, emails, @mentions, #hashtags, template variables,
 * monetary amounts, dates, numbers, allow-listed HTML tags, do-not-translate
 * glossary terms) are never sent to the model as translatable text.
 *
 * Two strategies:
 *  - 'placeholder': replace each span with a numbered marker the model is
 *    expected to copy through, then restore. Keeps sentence context.
 *  - 'segment'    : split the text at protected spans and translate only the
 *    text runs; spans are re-inserted verbatim. 100% preservation by
 *    construction, at some cost to fluency around the spans.
 * The orchestrator tries 'placeholder' and, if validation fails (missing,
 * duplicated or altered markers), falls back to 'segment' and warns.
 *
 * Translation never converts monetary amounts or numbers (spec §06).
 */

import { allIsoCodes } from '../../fx/iso4217';

export type SpanKind = 'URL' | 'EMAIL' | 'MENTION' | 'HASHTAG' | 'VARIABLE' | 'ICU' | 'MONEY' | 'PHONE' | 'DATE' | 'NUMBER' | 'EMOJI' | 'HTML_TAG' | 'TERM';

export interface ProtectedSpan {
  kind: SpanKind;
  value: string;
  /** Approved glossary target term to emit instead of `value` (TERM spans only). */
  replacement?: string;
  start: number;
  end: number;
}

export interface TermRule {
  term: string;
  replacement?: string;   // undefined → do-not-translate (pass through verbatim)
}

/** What must appear in the output for this span. */
export function outputValue(s: ProtectedSpan): string {
  return s.replacement ?? s.value;
}

// Allow-listed inline tags (attributes other than href on <a> are not allowed).
const HTML_TAG = /<\/?(?:b|i|em|strong|u|br|p|ul|ol|li|a(?:\s+href="https?:\/\/[^"\s<>]+")?)\s*\/?>/gi;

// Every Release 1 ISO 4217 code (fx catalogue) plus the common symbols.
const CURRENCY_CODES = allIsoCodes().sort((a, b) => b.length - a.length).join('|');
const CURRENCY_SYMBOLS = ['R\\$', 'A\\$', 'C\\$', 'S\\$', 'HK\\$', 'NZ\\$', 'US\\$', '\\$', '€', '£', '¥', '₹', '₩', '₦', '₵', '₺', '₱', '₫', '₪', '₽', 'zł', 'Kč', 'KSh', 'R(?=\\s?\\d)'].join('|');
// Group separators (comma, NBSP, narrow NBSP) count only when a digit follows: "$50," is "$50".
const AMOUNT = '-?\\d(?:\\d|[,\\u00a0\\u202f](?=\\d))*(?:\\.\\d+)?';

const PATTERNS: Array<{ kind: SpanKind; re: RegExp }> = [
  { kind: 'HTML_TAG', re: HTML_TAG },
  { kind: 'URL', re: /\bhttps?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/gi },
  { kind: 'URL', re: /\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"']*[^\s<>"'.,;:!?)\]])?/gi },
  { kind: 'EMAIL', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g },
  // ICU arguments with a format type: {count, number}, {d, date, short}, {n, plural, ...} heads.
  { kind: 'ICU', re: /\{\s*[\w.]+\s*,\s*(?:number|date|time|plural|select|selectordinal)\s*(?:,\s*[^{}]*)?\}/g },
  { kind: 'VARIABLE', re: /\{\{\s*[\w.]+\s*\}\}|\{[\w.]+\}|%\(?\w*\)?[sd]|\$\{[\w.]+\}/g },
  { kind: 'MENTION', re: /(?<![\w@])@[A-Za-z0-9_.]{1,64}/g },
  { kind: 'HASHTAG', re: /(?<![\w#&])#[\p{L}\p{N}_]{1,100}/gu },
  // Money before numbers so "INR 1,200" stays one value. Never converted (spec §06).
  { kind: 'MONEY', re: new RegExp(`(?<![A-Za-z0-9])(?:(?:${CURRENCY_SYMBOLS})\\s?|\\b(?:${CURRENCY_CODES})\\s?)${AMOUNT}|${AMOUNT}\\s?(?:\\b(?:${CURRENCY_CODES})\\b|€|zł|Kč)`, 'g') },
  // International phone numbers: +CC then 6–14 more digits with optional separators.
  { kind: 'PHONE', re: /(?<![\w+])\+\d{1,3}(?:[\s.-]?\(?\d{1,4}\)?){2,5}(?![\w])/g },
  { kind: 'DATE', re: /\b\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})?)?\b|\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b/g },
  { kind: 'NUMBER', re: /(?<![\p{L}\d])-?\d(?:\d|,(?=\d))*(?:\.\d+)?%?(?![\p{L}\d])/gu },
  // Emoji (incl. ZWJ sequences, skin tones, flags): small NMT models often drop them.
  { kind: 'EMOJI', re: /(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\p{Emoji_Modifier})?)*)+/gu },
];

function escapeRe(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Find non-overlapping protected spans; earlier patterns win (URL before NUMBER, etc.). */
export function findProtectedSpans(text: string, termRules: TermRule[] = []): ProtectedSpan[] {
  const found: ProtectedSpan[] = [];
  const taken = (s: number, e: number) => found.some(f => s < f.end && e > f.start);

  // Glossary do-not-translate terms first (longest first, whole-word, case-sensitive).
  const rules = termRules.filter(r => r.term.trim().length > 0).sort((a, b) => b.term.length - a.term.length);
  for (const rule of rules) {
    // Case-insensitive so 'zoikovertex' is protected like 'ZoikoVertex'; the source casing is kept.
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(rule.term)}(?![\\p{L}\\p{N}])`, 'giu');
    for (const m of text.matchAll(re)) {
      const s = m.index!, e = s + m[0].length;
      if (!taken(s, e)) found.push({ kind: 'TERM', value: m[0], ...(rule.replacement ? { replacement: rule.replacement } : {}), start: s, end: e });
    }
  }
  for (const { kind, re } of PATTERNS) {
    re.lastIndex = 0;
    for (const m of text.matchAll(re)) {
      const s = m.index!, e = s + m[0].length;
      if (m[0].trim() === '' || taken(s, e)) continue;
      found.push({ kind, value: m[0], start: s, end: e });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

/** Marker for span i. Digits inside brackets are copied verbatim by most NMT models; verified after. */
export function marker(i: number): string {
  return `[${i + 1}]`;
}

export interface PlaceholderEncoded {
  text: string;
  spans: ProtectedSpan[];
}

export function encodePlaceholders(text: string, spans: ProtectedSpan[]): PlaceholderEncoded {
  let out = '';
  let pos = 0;
  spans.forEach((s, i) => { out += text.slice(pos, s.start) + marker(i); pos = s.end; });
  out += text.slice(pos);
  return { text: out, spans };
}

export type DecodeResult = { ok: true; text: string } | { ok: false; problem: 'MISSING' | 'DUPLICATE' | 'UNEXPECTED'; markers: string[] };

/** Restore spans; fail if any marker is missing, duplicated, or unknown markers appear. */
export function decodePlaceholders(translated: string, spans: ProtectedSpan[]): DecodeResult {
  const seen = new Map<string, number>();
  for (const m of translated.matchAll(/\[(\d+)\]/g)) seen.set(m[0], (seen.get(m[0]) ?? 0) + 1);
  const expected = spans.map((_, i) => marker(i));
  const missing = expected.filter(m => !seen.has(m));
  if (missing.length) return { ok: false, problem: 'MISSING', markers: missing };
  const dup = expected.filter(m => (seen.get(m) ?? 0) > 1);
  if (dup.length) return { ok: false, problem: 'DUPLICATE', markers: dup };
  const extra = [...seen.keys()].filter(m => !expected.includes(m));
  if (extra.length) return { ok: false, problem: 'UNEXPECTED', markers: extra };
  // Single-pass restore so a span's own literal text (e.g. "[2]") is never re-substituted.
  const byMarker = new Map(spans.map((s, i) => [marker(i), outputValue(s)]));
  const out = translated.replace(/\[(\d+)\]/g, (match) => byMarker.get(match) ?? match);
  return { ok: true, text: out };
}

export interface SegmentPlan {
  parts: Array<{ kind: 'TEXT'; text: string; leading: string; trailing: string } | { kind: 'SPAN'; span: ProtectedSpan }>;
}

/** Split at spans; whitespace around text runs is kept outside the model call. */
export function planSegments(text: string, spans: ProtectedSpan[]): SegmentPlan {
  const parts: SegmentPlan['parts'] = [];
  let pos = 0;
  const pushText = (raw: string) => {
    if (!raw) return;
    const m = raw.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
    parts.push({ kind: 'TEXT', leading: m[1], text: m[2], trailing: m[3] });
  };
  for (const s of spans) { pushText(text.slice(pos, s.start)); parts.push({ kind: 'SPAN', span: s }); pos = s.end; }
  pushText(text.slice(pos));
  return { parts };
}

/** Text runs that actually need the model (contain at least one letter). */
export function translatableRuns(plan: SegmentPlan): string[] {
  return plan.parts.flatMap(p => (p.kind === 'TEXT' && /\p{L}/u.test(p.text) ? [p.text] : []));
}

export function assembleSegments(plan: SegmentPlan, translatedRuns: string[]): string {
  let k = 0;
  return plan.parts.map(p => {
    if (p.kind === 'SPAN') return outputValue(p.span);
    if (!/\p{L}/u.test(p.text)) return p.leading + p.text + p.trailing;
    return p.leading + (translatedRuns[k++] ?? '') + p.trailing;
  }).join('');
}

/** Final check: every protected span's required output value appears at least as often as it was protected. */
export function verifyPreserved(output: string, spans: ProtectedSpan[]): { ok: boolean; missing: string[] } {
  const count = (hay: string, needle: string) => hay.split(needle).length - 1;
  const need = new Map<string, number>();
  for (const s of spans) need.set(outputValue(s), (need.get(outputValue(s)) ?? 0) + 1);
  const missing = [...need].filter(([v, n]) => count(output, v) < n).map(([v]) => v);
  return { ok: missing.length === 0, missing };
}

const INVENTION_KINDS: SpanKind[] = ['URL', 'EMAIL', 'MONEY', 'PHONE'];

/**
 * Values the model introduced that were not in the source. URLs, emails, money
 * and phone numbers are high-risk (a hallucinated link or amount), so any
 * invented one fails the output; invented plain numbers/dates only warn.
 */
export function findInventedValues(source: string, output: string): { fatal: string[]; warn: string[] } {
  const have = new Set(findProtectedSpans(source).map(s => s.value));
  const fatal: string[] = [];
  const warn: string[] = [];
  for (const s of findProtectedSpans(output)) {
    if (have.has(s.value)) continue;
    if (INVENTION_KINDS.includes(s.kind)) fatal.push(s.value);
    else if (s.kind === 'NUMBER' || s.kind === 'DATE') warn.push(s.value);
  }
  return { fatal, warn };
}

/** Sentence-ish split for long text so each model call stays within its window. Keeps order. */
export function splitParagraphs(text: string): string[] {
  return text.split(/(\n{2,})/);
}
