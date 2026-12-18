// Single source of truth for the Category option list onboarding
// (brand-setup/page.tsx) and the agent-template form (AgentTemplateView)
// both render as pills/a select — kept here so a brand's stored `category`
// always has an exact string match to pre-select in the template form
// instead of the two option sets silently drifting apart.
export const BRAND_CATEGORIES = [
  'Real Estate',
  'Technology & Software',
  'Consumer Electronics',
  'SaaS (Software as a Service)',
  'Healthcare & Life Sciences',
  'E-commerce',
  'D2C (Direct-to-Consumer)',
  'Financial Services & Fintech',
  'Education & EdTech',
  'Retail',
  'Manufacturing & Industrial',
  'FMCG & Consumer Goods',
  'Hospitality & Events',
  'Travel & Tourism',
  'Media & Entertainment',
  'Automotive & Mobility',
  'Professional Services (B2B)',
  'Marketing & Advertising',
  'Wellness, Health & Fitness',
  'Food & Beverage',
  'Fashion & Beauty',
  'Non-Profit / NGO',
  'Other',
] as const;

// Mirrors backend.schemas.brand.TARGET_MARKET_CONFIG['regions'] exactly —
// onboarding itself sources this list dynamically from
// GET /api/brands/target-market-config rather than hardcoding it, but it's
// stable curated config, so the agent-template form (which has no reason to
// make that same network call just for 6 pills) mirrors it statically here.
// `value` is the canonical code stored in BrandConfig.target_market.region;
// `label` is what the template form shows/stores as its Target Audience
// region pill (that field has always been a plain display string, so the
// label — not the code — is what gets written to targetAudience.region).
export const TARGET_MARKET_REGIONS = [
  { value: 'local', label: 'Local / City-specific' },
  { value: 'india', label: 'India' },
  { value: 'us', label: 'United States' },
  { value: 'europe', label: 'Europe' },
  { value: 'global', label: 'Global' },
  { value: 'other', label: 'Other' },
] as const;

// ── Category/Industry split (Pass 1 — config only) ──────────────────────────
// BUSINESS_MODELS: the new "Category" meaning (B2B/B2C/D2C/etc.) — distinct
// from BRAND_CATEGORIES above, which conflates business model and sector.
export const BUSINESS_MODELS: string[] = ['B2B', 'B2C', 'D2C', 'B2B2C', 'Other'];

// ALL_INDUSTRIES: the new "Industry" meaning (sector) — the full catalog,
// used as the Industry dropdown's options when no business model is picked
// yet (or the model is unrecognized).
export const ALL_INDUSTRIES: string[] = [
  'Real Estate', 'Technology & Software', 'SaaS (Software as a Service)', 'Consumer Electronics',
  'Healthcare & Life Sciences', 'Financial Services & Fintech', 'Education & EdTech', 'Retail',
  'E-commerce', 'Manufacturing & Industrial', 'FMCG & Consumer Goods', 'Hospitality & Events',
  'Travel & Tourism', 'Media & Entertainment', 'Automotive & Mobility', 'Marketing & Advertising',
  'Wellness, Health & Fitness', 'Food & Beverage', 'Fashion & Beauty', 'Beauty & Personal Care',
  'Home & Living', 'Logistics & Supply Chain', 'Professional Services', 'Marketplace / Platform',
  'Non-Profit / NGO', 'Other',
];

// INDUSTRIES_BY_MODEL: narrows the Industry dropdown's options to the
// sectors plausible for a given business model — keeps the picker from
// showing, e.g., "D2C" brands a "Logistics & Supply Chain" sector option.
export const INDUSTRIES_BY_MODEL: Record<string, string[]> = {
  'B2B': [
    'SaaS (Software as a Service)', 'Technology & Software', 'Manufacturing & Industrial',
    'Professional Services', 'Financial Services & Fintech', 'Marketing & Advertising',
    'Healthcare & Life Sciences', 'Real Estate', 'Automotive & Mobility', 'Education & EdTech',
    'Logistics & Supply Chain', 'Media & Entertainment', 'Other',
  ],
  'B2C': [
    'FMCG & Consumer Goods', 'Fashion & Beauty', 'Food & Beverage', 'Consumer Electronics',
    'Retail', 'E-commerce', 'Wellness, Health & Fitness', 'Travel & Tourism', 'Hospitality & Events',
    'Healthcare & Life Sciences', 'Real Estate', 'Automotive & Mobility', 'Media & Entertainment',
    'Financial Services & Fintech', 'Education & EdTech', 'Other',
  ],
  'D2C': [
    'FMCG & Consumer Goods', 'Fashion & Beauty', 'Food & Beverage', 'Beauty & Personal Care',
    'Consumer Electronics', 'Wellness, Health & Fitness', 'Home & Living', 'E-commerce', 'Other',
  ],
  'B2B2C': [
    'Financial Services & Fintech', 'Healthcare & Life Sciences', 'Travel & Tourism', 'Retail',
    'Marketplace / Platform', 'Media & Entertainment', 'Education & EdTech', 'Real Estate', 'Other',
  ],
  'Other': ALL_INDUSTRIES,
};

// getIndustriesForModel: unknown/empty model falls back to the full catalog,
// so the Industry dropdown is never left empty.
export function getIndustriesForModel(model: string): string[] {
  return INDUSTRIES_BY_MODEL[model] ?? ALL_INDUSTRIES;
}
