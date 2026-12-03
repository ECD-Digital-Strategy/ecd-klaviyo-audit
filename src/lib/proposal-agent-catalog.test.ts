import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabase', () => ({ supabase: {} }));
vi.mock('./db', () => ({ listRevenueOpportunityTemplates: async () => [] }));

import { catalogLineFields } from './proposal-agent';
import type { RevenueOpportunityTemplate } from './types';

const tpl = (over: Partial<RevenueOpportunityTemplate>): RevenueOpportunityTemplate =>
  ({ slug: 'full-impl', name: 'Full Implementation', xero_service_key: 'retention', xero_item_one_time: '1222', xero_item_monthly: '1213', ...over }) as RevenueOpportunityTemplate;
const catalog = new Map([['full-impl', tpl({})], ['web-hours', tpl({ slug: 'web-hours', xero_service_key: 'website', xero_item_one_time: null, xero_item_monthly: null })]]);

// Saving an AI-written line (2026-12-01, Zak's line item matching): the catalog link and its Xero coding go on the
// line, or a custom line keeps its reason and links nothing.
describe('catalogLineFields', () => {
  it('links a catalog line and copies the Xero coding for the prices it has', () => {
    expect(catalogLineFields({ catalog_slug: 'full-impl', custom_reason: null, one_time_price: 5000, monthly_price: null }, catalog)).toEqual({
      template_slug: 'full-impl',
      catalog_item_key: null,
      template_version_id: null,
      option_key: null,
      custom_reason: null,
      xero_service_key: 'retention',
      xero_item_one_time: '1222',
    });
  });

  it('copies the monthly item only when the line has a monthly price', () => {
    const f = catalogLineFields({ catalog_slug: 'full-impl', one_time_price: 5000, monthly_price: 2000 }, catalog);
    expect([f.xero_item_one_time, f.xero_item_monthly]).toEqual(['1222', '1213']);
  });

  it('a custom line keeps its reason and no link', () => {
    expect(catalogLineFields({ catalog_slug: null, custom_reason: 'One-off video — holiday', one_time_price: 900, monthly_price: null }, catalog)).toEqual({
      template_slug: null,
      catalog_item_key: null,
      template_version_id: null,
      option_key: null,
      units: null,
      custom_reason: 'One-off video, holiday',
    });
  });

  it('a slug the catalog no longer has links nothing rather than a broken link', () => {
    expect(catalogLineFields({ catalog_slug: 'retired', one_time_price: 1, monthly_price: null }, catalog).template_slug).toBeNull();
  });

  it('a catalog item with no Xero items still links and sets the department', () => {
    expect(catalogLineFields({ catalog_slug: 'web-hours', one_time_price: 150, monthly_price: null }, catalog)).toEqual({
      template_slug: 'web-hours',
      catalog_item_key: null,
      template_version_id: null,
      option_key: null,
      custom_reason: null,
      xero_service_key: 'website',
    });
  });
});

// The Hub catalog (2026-12-02, Zak's line item matching): the server stamps the key, template version and department.
describe('catalogLineFields with a Hub pick', () => {
  it('saves what Chronos matches on, the band and the department, and no local template link', () => {
    expect(catalogLineFields({
      catalog_slug: 'paid_social', catalog_item_key: 'paid_social', template_version_id: 'v-ps', ad_spend_band: 'band:5K-10K',
      xero_service_key: 'paid_ads', custom_reason: null, one_time_price: null, monthly_price: 2000,
    }, catalog)).toEqual({
      template_slug: null, catalog_item_key: 'paid_social', template_version_id: 'v-ps', option_key: 'band:5K-10K', units: null,
      custom_reason: null, xero_service_key: 'paid_ads',
    });
  });

  it('a custom line clears every catalog field and keeps its reason', () => {
    expect(catalogLineFields({ catalog_slug: null, custom_reason: 'one-off shoot', one_time_price: 900, monthly_price: null }, catalog)).toEqual({
      template_slug: null, catalog_item_key: null, template_version_id: null, option_key: null, units: null, custom_reason: 'one-off shoot',
    });
  });
});

describe('catalogLineFields units', () => {
  it('saves the quantity on a Hub pick sold in units', () => {
    expect(catalogLineFields({ catalog_slug: 'web_hours', catalog_item_key: 'web_hours', template_version_id: 'v-web', units: 20, one_time_price: 3500, monthly_price: null }, catalog).units).toBe(20);
  });
});
