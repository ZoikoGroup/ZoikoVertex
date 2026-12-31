import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fallbackCampaignSpend } from '../../domains/campaigns/spendAggregation';

describe('fallbackCampaignSpend (insights double-count fix)', () => {
  it('reproduces the old bug scenario and counts the Meta campaign once', () => {
    // After a live write-back the old code left: campaign=120, CAMPAIGN boost (same Meta id)=120.
    const campaign = { meta_campaign_id: 'mc1', spend_recorded: 120 };
    const boosts = [{ meta_campaign_id: 'mc1', spend_recorded: 120 }];
    const oldTotal = boosts.reduce((s, b) => s + b.spend_recorded, 0) + campaign.spend_recorded;
    expect(oldTotal).toBe(240);                                    // old behaviour: doubled
    expect(fallbackCampaignSpend(campaign, boosts)).toEqual({ spend: 120, spend_decimal: '120.00', duplicate_boosts_excluded: 1 });
  });

  it('adds separate boosts (different Meta campaigns, Google) exactly once', () => {
    const r = fallbackCampaignSpend({ meta_campaign_id: 'mc1', spend_recorded: '100.10' }, [
      { meta_campaign_id: 'mc1', spend_recorded: '100.10' },
      { meta_campaign_id: 'mc2', spend_recorded: '0.2' },
      { meta_campaign_id: null, spend_recorded: '0.1' },
    ]);
    expect(r.spend).toBe(100.4);   // exact decimal: 100.10 + 0.2 + 0.1
    expect(r.spend_decimal).toBe('100.40');
  });

  it('rounds to the campaign currency minor units, half-even (JPY 0, KWD 3), never assuming 2', () => {
    expect(fallbackCampaignSpend({ meta_campaign_id: null, spend_recorded: '1000.5' }, [], 0)).toMatchObject({ spend: 1000, spend_decimal: '1000' });
    expect(fallbackCampaignSpend({ meta_campaign_id: null, spend_recorded: '1001.5' }, [], 0)).toMatchObject({ spend_decimal: '1002' });
    expect(fallbackCampaignSpend({ meta_campaign_id: null, spend_recorded: '1.2345' }, [{ spend_recorded: '0.0001' }], 3)).toMatchObject({ spend_decimal: '1.235' });
  });

  it('uses the matching boost when the campaign row has no spend yet', () => {
    expect(fallbackCampaignSpend({ meta_campaign_id: 'mc1', spend_recorded: null }, [
      { meta_campaign_id: 'mc1', spend_recorded: 55 }, { meta_campaign_id: 'mc1', spend_recorded: 50 },
    ]).spend).toBe(55);
  });

  it('campaign without a Meta campaign: campaign figure + all boosts', () => {
    expect(fallbackCampaignSpend({ meta_campaign_id: null, spend_recorded: 10 }, [
      { meta_campaign_id: 'b1', spend_recorded: 5 }, { spend_recorded: 'garbage' },
    ]).spend).toBe(15);
  });

  it('live write-back only touches boost rows for the same Meta campaign (static check)', () => {
    const src = readFileSync(join(__dirname, '../../domains/campaigns/adsController.ts'), 'utf8');
    const block = src.slice(src.indexOf('// Also sync into the boost row(s)'), src.indexOf('// Also sync into the boost row(s)') + 900);
    expect(block).toMatch(/\.eq\('meta_campaign_id', meta_campaign_id\)/);
    expect(src).toMatch(/fallbackCampaignSpend\(campaign as any, blist as any, minorUnits\)/);
    expect(src).not.toMatch(/totals\.spend \+ parseFloat\(String\(campaign\.spend_recorded/);
  });
});
