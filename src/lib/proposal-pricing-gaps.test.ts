/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { proposalPricingGaps } from './proposal-pricing';
import type { ProposalLineItem } from './types';

function item(partial: Partial<ProposalLineItem> & Pick<ProposalLineItem, 'name'>): ProposalLineItem {
  return {
    id: `li-${partial.name}`,
    proposal_id: 'p1',
    template_slug: null,
    description: '',
    content: '',
    one_time_price: null,
    one_time_label: null,
    monthly_price: null,
    monthly_label: null,
    image_url: null,
    display_order: 0,
    ...partial,
  } as ProposalLineItem;
}

describe('proposalPricingGaps', () => {
  it('ignores lines with a numeric price', () => {
    expect(proposalPricingGaps([item({ name: 'Setup', one_time_price: 1500 }), item({ name: 'Retainer', monthly_price: 3000 })])).toEqual([]);
  });

  it('lists label-only lines with what the client sees', () => {
    expect(proposalPricingGaps([item({ name: 'Klaviyo', monthly_label: "Pending Zak's confirmation" })])).toEqual([
      { name: 'Klaviyo', shows: "Pending Zak's confirmation" },
    ]);
  });

  it('lists lines with neither price nor label, in display order', () => {
    const gaps = proposalPricingGaps([
      item({ name: 'B', display_order: 2 }),
      item({ name: 'A', display_order: 1, one_time_price: 0 }),
    ]);
    expect(gaps.map(g => g.name)).toEqual(['A', 'B']);
    expect(gaps[0].shows).toBeNull();
  });
});
