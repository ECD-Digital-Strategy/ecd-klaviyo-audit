import type {
  AccountHealthSectionConfig,
  AttributionModelSectionConfig,
  CampaignsSectionConfig,
  DeliverabilitySnapshotSectionConfig,
  EmailDesignSectionConfig,
  DirectMailSectionConfig,
  ExecutiveSummarySectionConfig,
  FlowsSectionConfig,
  RevenueSummarySectionConfig,
  SegmentationSectionConfig,
  SignupFormsSectionConfig,
} from './types';

/**
 * Defaults registry for the Flows section.
 *
 * These mirror the hardcoded constants in the report sub-components so the
 * resolver can supply the same values PublicReport used to render before any
 * overrides were introduced. When a field is omitted, the consuming component
 * still owns its own internal default (e.g. a sub-component's "Assessment"
 * column header), so this registry intentionally covers only overridable copy.
 */

import { DEFAULT_FLOWS_HEALTH_BENCHMARKS } from '../benchmarks';

export { DEFAULT_FLOWS_HEALTH_BENCHMARKS };

export const DEFAULT_FLOWS_VISIBLE_ROWS = 2;

const DEFAULT_KEY_FINDINGS_BLOCK = {
  hidden: false,
  title: 'Key Findings',
  subtitle: 'Priority gaps to discuss in this section',
} as const;

export const DEFAULT_FLOWS_SECTION: FlowsSectionConfig = {
  hidden: false,
  sectionNumber: '03',
  sectionTitle: 'Flows',
  sectionSubtitle: undefined,
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    narrative: {
      hidden: false,
      currentTitle: 'Current State',
      optimizedTitle: 'Optimized State',
    },
    healthScore: {
      hidden: false,
      title: 'Overall Flow Health Score',
      subtitle: undefined,
      benchmarks: {
        openRateLow: DEFAULT_FLOWS_HEALTH_BENCHMARKS.openRateLow,
        openRateHigh: DEFAULT_FLOWS_HEALTH_BENCHMARKS.openRateHigh,
        clickRateLow: DEFAULT_FLOWS_HEALTH_BENCHMARKS.clickRateLow,
        clickRateHigh: DEFAULT_FLOWS_HEALTH_BENCHMARKS.clickRateHigh,
        revenueTiers: [...DEFAULT_FLOWS_HEALTH_BENCHMARKS.revenueTiers],
      },
    },
    revenueBreakdown: {
      hidden: false,
      title: 'Revenue Breakdown by Flow',
    },
    flowTable: {
      hidden: false,
      title: 'Flow Performance Details',
      subtitleOverride: undefined,
      defaultVisibleRows: DEFAULT_FLOWS_VISIBLE_ROWS,
    },
    inventoryTable: {
      hidden: false,
      title: 'Full Flow Inventory',
    },
    rubric: {
      hidden: false,
      title: 'Core Flows Matrix',
    },
  },
};

// -----------------------------------------------------------------------------
// Account Health (section 02)
// -----------------------------------------------------------------------------

export const DEFAULT_ACCOUNT_HEALTH_SECTION: AccountHealthSectionConfig = {
  hidden: true,
  sectionNumber: '02',
  sectionTitle: 'Account Health Score',
  sectionSubtitle: undefined,
  blocks: {
    healthScoreTable: {
      hidden: false,
      title: undefined,
      subtitle: undefined,
    },
  },
};

// -----------------------------------------------------------------------------
// Deliverability Snapshot (section 04)
// -----------------------------------------------------------------------------

export const DEFAULT_DELIVERABILITY_SNAPSHOT_SECTION: DeliverabilitySnapshotSectionConfig = {
  hidden: false,
  sectionNumber: '04',
  sectionTitle: 'Deliverability',
  sectionSubtitle: undefined,
  key_findings: { items: [], items_hidden: [] },
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
  },
};

// -----------------------------------------------------------------------------
// Attribution Model
// -----------------------------------------------------------------------------

export const DEFAULT_ATTRIBUTION_MODEL_SECTION: AttributionModelSectionConfig = {
  hidden: false,
  sectionNumber: undefined,
  sectionTitle: 'Attribution Model',
  sectionSubtitle: undefined,
  screenshot_url: null,
  key_findings: { items: [], items_hidden: [] },
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
  },
};

// -----------------------------------------------------------------------------
// Segmentation (section 05)
// -----------------------------------------------------------------------------

export const DEFAULT_SEGMENTATION_SECTION: SegmentationSectionConfig = {
  hidden: false,
  sectionNumber: '04',
  sectionTitle: 'Segments',
  sectionSubtitle: undefined,
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    narrative: {
      hidden: false,
      currentTitle: 'Current State',
      optimizedTitle: 'Optimized State',
    },
    rubric: {
      hidden: false,
      title: undefined,
    },
    segmentTable: {
      hidden: false,
      title: 'Segment inventory',
      subtitle: 'Full Klaviyo segment list. Open it if you need every segment, not just recent campaign audiences.',
    },
  },
};

// -----------------------------------------------------------------------------
// Signup Forms (section 05)
// -----------------------------------------------------------------------------

export const DEFAULT_SIGNUP_FORMS_SECTION: SignupFormsSectionConfig = {
  hidden: false,
  sectionNumber: '05',
  sectionTitle: 'Signup Forms',
  sectionSubtitle: undefined,
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    narrative: {
      hidden: false,
      currentTitle: 'Current State',
      optimizedTitle: 'Optimized State',
    },
    rubric: {
      hidden: false,
      title: undefined,
    },
    formTable: {
      hidden: false,
      title: 'Signup form inventory',
      subtitle: 'Reference list from Klaviyo. Open it if you need the full breakdown.',
    },
  },
};

// -----------------------------------------------------------------------------
// Campaigns (section 06)
// -----------------------------------------------------------------------------

export const DEFAULT_CAMPAIGNS_SECTION: CampaignsSectionConfig = {
  hidden: false,
  sectionNumber: '06',
  sectionTitle: 'Campaigns',
  sectionSubtitle: undefined,
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    narrative: {
      hidden: false,
      currentTitle: 'Current State',
      optimizedTitle: 'Optimized State',
    },
    rubric: {
      hidden: false,
      title: undefined,
    },
    campaignTable: {
      hidden: false,
      title: 'Campaign inventory',
      subtitle: 'Reference list from Klaviyo. Open it if you need the full breakdown.',
    },
  },
};

// -----------------------------------------------------------------------------
// Email Design (section 07)
// -----------------------------------------------------------------------------

export const DEFAULT_EMAIL_DESIGN_SECTION: EmailDesignSectionConfig = {
  hidden: false,
  sectionNumber: '07',
  sectionTitle: 'Email Design',
  sectionSubtitle: undefined,
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    comparison: {
      hidden: false,
      title: undefined,
      subtitle: 'Side-by-side comparison of a recent campaign email and an ECD-designed benchmark for your industry.',
    },
  },
};

// -----------------------------------------------------------------------------
// Direct Mail (PostPilot companion). The klaviyo_direct_mail function hides it
// on the audits that fail its gate, so it is visible by default here.
// -----------------------------------------------------------------------------

export const DEFAULT_DIRECT_MAIL_SECTION: DirectMailSectionConfig = {
  hidden: false,
  sectionNumber: '08',
  sectionTitle: 'Direct Mail',
  sectionSubtitle: 'Reaching the profiles email cannot',
  blocks: {
    keyFindings: { ...DEFAULT_KEY_FINDINGS_BLOCK },
    narrative: {
      hidden: false,
      currentTitle: 'What email cannot reach',
      optimizedTitle: 'Direct mail as the last step of every flow',
    },
    gap: { hidden: false, title: 'The gap', subtitle: 'What email cannot reach, and what a postcard can.' },
    pairings: { hidden: false, title: 'Flow pairings', subtitle: 'A postcard at the end of each flow you already run.' },
    budget: { hidden: false, title: 'Recommended starting budget', subtitle: '0.5% of trailing 30-day revenue, then scale on measured results.' },
    plan: { hidden: false, title: 'How it runs' },
    proof: { hidden: false, title: 'Proof', subtitle: 'Published, brand-specific results. Not benchmarks.' },
  },
};

// -----------------------------------------------------------------------------
// Revenue Summary / Opportunity (section 08)
// -----------------------------------------------------------------------------

export const DEFAULT_REVENUE_SUMMARY_DISCLAIMER =
  'Revenue estimates use industry benchmarks and your account metrics. Actual results depend on execution, seasonality, offers, ' +
  'and list health. Figures represent opportunity, not guaranteed outcomes.';

export const DEFAULT_REVENUE_SUMMARY_SECTION: RevenueSummarySectionConfig = {
  hidden: false,
  sectionNumber: '08',
  sectionTitle: 'Revenue Opportunity',
  sectionSubtitle: undefined,
  blocks: {
    metrics: {
      hidden: false,
      title: undefined,
    },
    totalBanner: {
      hidden: false,
      title: 'Total identified opportunity',
      subtitle: 'Additional email-attributed revenue identified in this audit',
      disclaimer: DEFAULT_REVENUE_SUMMARY_DISCLAIMER,
    },
    addOns: {
      hidden: false,
      title: 'Recommended Klaviyo Add-Ons',
      subtitle: 'ECD services and Klaviyo add-ons selected for this audit.',
      items: [],
    },
    timeline: {
      hidden: true,
      title: 'Implementation Timeline',
      subtitle: 'Suggested rollout order. Work through each phase before moving to the next.',
    },
    investmentSummary: {
      hidden: false,
      title: 'Investment Summary',
      subtitle: 'ECD implementation and retainer fees for services discussed in this audit.',
    },
  },
};

// -----------------------------------------------------------------------------
// Executive Summary / Hero (section 01)
// -----------------------------------------------------------------------------

export const DEFAULT_EXECUTIVE_SUMMARY_SECTION: ExecutiveSummarySectionConfig = {
  hidden: false,
  sectionNumber: '01',
  sectionTitle: 'Executive Summary',
  sectionSubtitle: undefined,
  blocks: {
    hero: {
      hidden: true,
      headline: undefined,
      intro: undefined,
      eyebrow: undefined,
    },
    accountSnapshot: {
      hidden: false,
      title: 'Account Snapshot',
      subtitle: undefined,
    },
    strengths: {
      hidden: false,
      title: "What's Working",
      subtitle: undefined,
    },
    findings: {
      hidden: false,
      title: 'General Key Findings',
      subtitle: undefined,
    },
    identifiedOpportunity: {
      hidden: false,
      title: 'Identified opportunity',
      subtitle: undefined,
    },
  },
};

/** Display order for executive summary blocks (Account Snapshot → What's Working → Key Findings). */
export const EXECUTIVE_SUMMARY_BLOCK_ORDER = ['accountSnapshot', 'strengths', 'findings'] as const;
