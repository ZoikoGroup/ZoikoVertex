import { describe, it, expect, vi } from 'vitest';
import { RULES, ruleFor, enforcePlatform, isCompliant, charCount, shortenCaption, rulesPromptLines } from '../../domains/intelligence/platformRules';
import { applyCaptionRules } from '../../domains/intelligence/captionCompliance';

const ALL = ['Instagram', 'Facebook', 'X', 'LinkedIn', 'Threads', 'Pinterest', 'YouTube'];
const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

describe('platform rules — automatic fixes', () => {
  it('moves inline hashtags out of the caption and de-duplicates them', () => {
    const r = enforcePlatform(RULES.instagram, { caption: `${words(25)} #Launch #launch #Tech!`, hashtags: ['launch', '#App'] }, { emojis: true });
    expect(r.item.caption).not.toMatch(/#/);
    expect(r.item.hashtags).toEqual(['#launch', '#App', '#Tech']);
  });

  it('caps hashtags at the platform maximum', () => {
    const r = enforcePlatform(RULES.x, { caption: words(15), hashtags: ['a1', 'b2', 'c3', 'd4'] }, { emojis: true });
    expect(r.item.hashtags).toHaveLength(2);
  });

  it('shortens an over-long caption within the range, at a sentence or word boundary', () => {
    const long = 'This launch changes everything for our users. ' + words(40);
    const r = enforcePlatform(RULES.facebook, { caption: long, hashtags: ['#a'] }, { emojis: true });
    expect(charCount(r.item.caption)).toBeLessThanOrEqual(120);
    expect(charCount(r.item.caption)).toBeGreaterThanOrEqual(40);
    expect(r.violations).toEqual([]);
  });

  it('removes emojis when emojis are disabled', () => {
    const r = enforcePlatform(RULES.facebook, { caption: 'Big news 🚀🎉 for everyone who has been waiting for this ✨ moment!', hashtags: ['#a'] }, { emojis: false });
    expect(r.item.caption).not.toMatch(/\p{Extended_Pictographic}/u);
  });

  it('reports what cannot be fixed automatically', () => {
    const r = enforcePlatform(RULES.linkedin, { caption: 'Too short.', hashtags: [] }, { emojis: true });
    expect(r.violations).toHaveLength(2);
  });

  it('counts an emoji as one character', () => {
    expect(charCount('🚀ab')).toBe(3);
    expect(charCount(shortenCaption('🚀'.repeat(50), 10))).toBeLessThanOrEqual(10);
  });

  it('the prompt is generated from the enforced table', () => {
    expect(rulesPromptLines().join('\n')).toContain('X: 1-2 hashtags. Caption length: 70-120');
  });

  it('knows Twitter as X', () => {
    expect(ruleFor('Twitter')?.name).toBe('X');
  });
});

describe('applyCaptionRules', () => {
  it('uses the AI rewrite for failing platforms only', async () => {
    const repair = vi.fn(async (failing: any[]) => {
      expect(failing.map(f => f.rule.name)).toEqual(['LinkedIn']);
      return { LinkedIn: { caption: words(30), hashtags: ['#a1', '#b2', '#c3'] } };
    });
    const out = await applyCaptionRules(
      { platforms: { X: { caption: words(15), hashtags: ['#x1'] }, LinkedIn: { caption: 'short', hashtags: [] } } },
      { platforms: ['X', 'LinkedIn'], topic: 'launching application tomorrow', emojis: true, repair },
    );
    expect(repair).toHaveBeenCalledTimes(1);
    expect(out.report.rewritten).toEqual(['LinkedIn']);
    expect(isCompliant(RULES.linkedin, out.platforms.LinkedIn)).toBe(true);
  });

  it('guarantees compliance when the model and the rewrite both fail', async () => {
    const out = await applyCaptionRules(
      { universal: { caption: 'We are launching our new application tomorrow. Get ready for a faster, simpler way to work.', hashtags: ['#Launch'] },
        platforms: { Instagram: { caption: 'Hi', hashtags: [] }, LinkedIn: { caption: '', hashtags: [] } } },
      { platforms: ['Instagram', 'LinkedIn', 'X'], topic: 'launching application tomorrow', emojis: true, repair: async () => { throw new Error('AI down'); } },
    );
    for (const name of ['Instagram', 'LinkedIn', 'X']) {
      expect(isCompliant(ruleFor(name)!, out.platforms[name])).toBe(true);
    }
    expect(out.report.finalized.sort()).toEqual(['Instagram', 'LinkedIn', 'X']);
  });

  it('only returns requested platforms with rules (YouTube has none)', async () => {
    const out = await applyCaptionRules({ platforms: {} }, { platforms: ['YouTube', 'Threads'], topic: 'news', emojis: true });
    expect(Object.keys(out.platforms)).toEqual(['Threads']);
  });

  // Fuzz: whatever a model returns, every requested platform comes out compliant.
  it('random model output is always compliant (5000 runs)', async () => {
    let seed = 42;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const pick = <T,>(a: T[]) => a[Math.floor(rand() * a.length)];
    const pieces = ['Launch day!', '🚀', '#Tag', '#tag', 'Big news.', 'word', 'This is a sentence about the product?', '\n', '  ', '#123', '##double', 'é ü 漢字', 'A really long sentence that keeps going and going without a stop'];
    const text = () => Array.from({ length: Math.floor(rand() * 60) }, () => pick(pieces)).join(' ');
    const tags = () => Array.from({ length: Math.floor(rand() * 9) }, () => pick(['#a', 'b', '#Launch', '#launch', '', '#with space', '#😀', '#' + 'x'.repeat(40), '#Tech']));

    for (let i = 0; i < 5000; i++) {
      const platforms: Record<string, any> = {};
      for (const p of ALL) if (rand() > 0.3) platforms[pick([p, p.toLowerCase()])] = { caption: text(), hashtags: tags() };
      const out = await applyCaptionRules(
        { universal: rand() > 0.5 ? { caption: text(), hashtags: tags() } : undefined, platforms },
        { platforms: ALL, topic: pick(['', 'launch', 'launching application tomorrow']), emojis: rand() > 0.5,
          repair: rand() > 0.5 ? async () => ({ Instagram: { caption: text(), hashtags: tags() } }) : undefined },
      );
      for (const name of Object.keys(out.platforms)) {
        const rule = ruleFor(name)!;
        expect(isCompliant(rule, out.platforms[name]), `${name}: ${JSON.stringify(out.platforms[name])}`).toBe(true);
      }
      expect(Object.keys(out.platforms).sort()).toEqual(['Facebook', 'Instagram', 'LinkedIn', 'Pinterest', 'Threads', 'X']);
    }
  }, 60_000);
});
