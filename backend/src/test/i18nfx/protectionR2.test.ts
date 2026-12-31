/** Protected-token coverage and invented-value detection (second pass). */
import { describe, it, expect } from 'vitest';
import { findProtectedSpans, findInventedValues, verifyPreserved, encodePlaceholders, decodePlaceholders } from '../../domains/localization/translation/protection';
import { listCurrencies } from '../../domains/fx/currencyCatalog';

const kinds = (t: string) => findProtectedSpans(t).map(s => [s.kind, s.value]);

describe('protected tokens', () => {
  it('protects an amount in every Release 1 currency code, both orders', () => {
    const codes = listCurrencies().map(c => c.code);
    expect(codes).toHaveLength(32);
    for (const c of codes) {
      expect(kinds(`Pay ${c} 1,250.50 today`)).toContainEqual(['MONEY', `${c} 1,250.50`]);
      expect(kinds(`Pay 99 ${c} today`)).toContainEqual(['MONEY', `99 ${c}`]);
    }
  });

  it('protects common currency symbols but not letters inside words', () => {
    for (const v of ['$40', 'R$ 12,50', '€9.99', '₹1,200', '₺300', 'zł 15', 'KSh 500', 'R 250', '¥1000']) {
      expect(kinds(`Total ${v} now`)).toContainEqual(['MONEY', v]);
    }
    expect(kinds('READY FOR 5 days').some(([k]) => k === 'MONEY')).toBe(false);
  });

  it('protects phone numbers as one value', () => {
    expect(kinds('Call +91 98765 43210 or +1 (415) 555-0100.')).toEqual([
      ['PHONE', '+91 98765 43210'], ['PHONE', '+1 (415) 555-0100'],
    ]);
  });

  it('protects emoji including ZWJ sequences, skin tones and flags', () => {
    const t = 'Launch day 🚀 team 👩🏽‍💻 in 🇮🇳!';
    expect(kinds(t).filter(([k]) => k === 'EMOJI').map(([, v]) => v)).toEqual(['🚀', '👩🏽‍💻', '🇮🇳']);
  });

  it('protects ICU arguments and simple variables', () => {
    expect(kinds('You have {count, number} new and {name} waiting')).toEqual([
      ['ICU', '{count, number}'], ['VARIABLE', '{name}'],
    ]);
  });

  it('glossary terms match case-insensitively and keep the source casing', () => {
    const spans = findProtectedSpans('Try zoikovertex and ZOIKOVERTEX', [{ term: 'ZoikoVertex' }]);
    expect(spans.map(s => [s.kind, s.value])).toEqual([['TERM', 'zoikovertex'], ['TERM', 'ZOIKOVERTEX']]);
  });

  it('round-trips every new kind through placeholders and verifies preservation', () => {
    const src = 'Pay KWD 12.500 by +965 2222 3333 🚀 for {n, number} seats';
    const spans = findProtectedSpans(src);
    const enc = encodePlaceholders(src, spans);
    const dec = decodePlaceholders(enc.text.replace('Pay', 'ادفع'), spans);
    expect(dec.ok).toBe(true);
    if (dec.ok) expect(verifyPreserved(dec.text, spans).ok).toBe(true);
  });
});

describe('invented values', () => {
  it('flags URLs, emails, money and phone numbers absent from the source as fatal', () => {
    const r = findInventedValues('Visit our site today', 'Visit https://evil.example today, pay $50, mail a@b.co, call +44 20 7946 0000');
    expect(r.fatal).toEqual(expect.arrayContaining(['https://evil.example', '$50', 'a@b.co', '+44 20 7946 0000']));
  });

  it('only warns on invented plain numbers, and accepts values present in the source', () => {
    expect(findInventedValues('Order 48213 ships', 'الطلب 48213 يشحن')).toEqual({ fatal: [], warn: [] });
    expect(findInventedValues('Order ships soon', 'Order 7 ships soon')).toEqual({ fatal: [], warn: ['7'] });
  });
});
