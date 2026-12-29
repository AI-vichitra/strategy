'use client';

import { useState, useRef, useEffect, Suspense, type ReactNode } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import styles from './page.module.css';
import BrandKitForm, { type BrandKit } from '../../components/BrandKitForm';
import ReferenceUpload, { type ReferenceDoc } from '../../components/ReferenceUpload';
import AlertModal from '../../components/AlertModal';
import { BUSINESS_MODELS, getIndustriesForModel } from '../../data/brandOptions';

// ── Target Market: structured region + city selection ───────────────────────
// Mirrors backend.schemas.brand.TargetMarket exactly. Region options and city
// lists are NEVER hardcoded here — they come from GET /target-market-config.
type TargetMarketRegion = 'local' | 'india' | 'us' | 'europe' | 'global' | 'other';

interface TargetMarket {
  region: TargetMarketRegion;
  cities: string[];
  custom_region?: string;
}

interface TargetMarketConfig {
  regions: { value: TargetMarketRegion; label: string }[];
  cities: Record<string, string[]>;
}

// Degraded fallback ONLY used when the config fetch fails — region options
// only (no curated city lists, since those must never be hardcoded here).
const TARGET_MARKET_FALLBACK_REGIONS: { value: TargetMarketRegion; label: string }[] = [
  { value: 'local', label: 'Local / City-specific' },
  { value: 'india', label: 'India' },
  { value: 'us', label: 'United States' },
  { value: 'europe', label: 'Europe' },
  { value: 'global', label: 'Global' },
  { value: 'other', label: 'Other' },
];

// ── Social Handles: multi-platform profile URLs ─────────────────────────────
// Mirrors backend.schemas.brand.SOCIAL_PLATFORMS exactly — never hardcoded
// independently of that closed set.
const SOCIAL_PLATFORMS = ['instagram', 'linkedin', 'x', 'youtube', 'facebook', 'tiktok'] as const;
type SocialPlatform = typeof SOCIAL_PLATFORMS[number];

const SOCIAL_PLATFORM_LABELS: Record<SocialPlatform, string> = {
  instagram: 'Instagram',
  linkedin: 'LinkedIn',
  x: 'X (Twitter)',
  youtube: 'YouTube',
  facebook: 'Facebook',
  tiktok: 'TikTok',
};

const SOCIAL_PLATFORM_ICONS: Record<SocialPlatform, ReactNode> = {
  instagram: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <defs>
        <radialGradient id="igIconGrad" cx="20%" cy="105%" r="130%">
          <stop offset="0%" stopColor="#fdf497" />
          <stop offset="10%" stopColor="#fdf497" />
          <stop offset="50%" stopColor="#fd5949" />
          <stop offset="70%" stopColor="#d6249f" />
          <stop offset="100%" stopColor="#285AEB" />
        </radialGradient>
      </defs>
      <rect width="24" height="24" rx="6" fill="url(#igIconGrad)" />
      <rect x="5.5" y="5.5" width="13" height="13" rx="3.5" stroke="#ffffff" strokeWidth="1.6" fill="none" />
      <circle cx="12" cy="12" r="3.2" stroke="#ffffff" strokeWidth="1.6" fill="none" />
      <circle cx="15.8" cy="8.2" r="0.9" fill="#ffffff" />
    </svg>
  ),
  linkedin: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="5" fill="#0A66C2" />
      <circle cx="7.5" cy="7.5" r="1.5" fill="#ffffff" />
      <rect x="6" y="10" width="3" height="8" rx="0.5" fill="#ffffff" />
      <path d="M11 10h2.8v1.2c.4-.7 1.4-1.4 2.7-1.4 2.6 0 3.5 1.5 3.5 4v4.2h-3V14.3c0-1-.4-1.8-1.5-1.8s-1.5.8-1.5 1.8V18H11V10z" fill="#ffffff" />
    </svg>
  ),
  x: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="5" fill="#000000" />
      <path d="M15.5 5.5h2l-4.4 5 5.2 6.9h-4l-3.2-4.2-3.6 4.2h-2l4.7-5.4L5.2 5.5h4.1l2.9 3.8 3.3-3.8zm-.7 10.7h1.1L8.5 6.6H7.3l7.5 9.6z" fill="#ffffff" />
    </svg>
  ),
  youtube: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="5" fill="#FF0000" />
      <path d="M10 8.5l5.5 3.5-5.5 3.5V8.5z" fill="#ffffff" />
    </svg>
  ),
  facebook: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="5" fill="#1877F2" />
      <path d="M15.5 12.5h-2.3V20h-3.1v-7.5H8.5V9.9h1.6V8.1c0-2.2 1.3-3.6 3.5-3.6 1 0 2 .1 2.2.1v2.5h-1.3c-1.1 0-1.4.5-1.4 1.3v1.5h2.7l-.3 2.6z" fill="#ffffff" />
    </svg>
  ),
  tiktok: (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <rect width="24" height="24" rx="5" fill="#000000" />
      <path d="M15.2 6.2c.7.9 1.7 1.5 2.8 1.6v2.2c-1.1 0-2.1-.4-2.8-1.1v4.8c0 2.4-1.9 4.3-4.3 4.3S6.6 16.1 6.6 13.7s1.9-4.3 4.3-4.3c.3 0 .7 0 1 .1v2.3c-.3-.1-.6-.2-1-.2-1.2 0-2.1.9-2.1 2.1s.9 2.1 2.1 2.1 2.2-.9 2.2-2.1V5h2.1z" fill="#ffffff" />
    </svg>
  ),
};

// Domains that identify a profile URL for each platform (first = canonical
// domain used when the user types a bare handle, e.g. "@brand").
const SOCIAL_PLATFORM_DOMAINS: Record<SocialPlatform, string[]> = {
  instagram: ['instagram.com'],
  linkedin: ['linkedin.com'],
  x: ['x.com', 'twitter.com'],
  youtube: ['youtube.com', 'youtu.be'],
  facebook: ['facebook.com', 'fb.com'],
  tiktok: ['tiktok.com'],
};

// Accepts a bare handle ("@brand" / "brand"), or a full URL, for the given
// platform's row. Returns a canonical https URL (query/fragment stripped, no
// trailing slash) or an error when the input's domain doesn't match the
// platform (e.g. a LinkedIn URL typed into the Instagram row).
function normalizeSocialHandleInput(platform: SocialPlatform, raw: string): { url: string; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: '', error: '' };

  const stripped = trimmed.replace(/^@/, '');
  const hasScheme = /^https?:\/\//i.test(stripped);
  const mentionsKnownDomain = SOCIAL_PLATFORM_DOMAINS[platform].some(d => stripped.toLowerCase().includes(d));
  const looksLikeUrl = hasScheme || /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(stripped) || mentionsKnownDomain;

  let urlObj: URL;
  try {
    if (looksLikeUrl) {
      urlObj = new URL(hasScheme ? stripped : `https://${stripped}`);
    } else {
      // Bare handle -> build a canonical URL on the platform's own domain.
      urlObj = new URL(`https://${SOCIAL_PLATFORM_DOMAINS[platform][0]}/${stripped.replace(/^\/+/, '')}`);
    }
  } catch {
    return { url: '', error: 'Enter a valid handle or URL.' };
  }

  const host = urlObj.hostname.toLowerCase().replace(/^www\./, '');
  const domainMatches = SOCIAL_PLATFORM_DOMAINS[platform].some(d => host === d || host.endsWith(`.${d}`));
  if (!domainMatches) {
    return { url: '', error: `This link isn't for ${SOCIAL_PLATFORM_LABELS[platform]}.` };
  }

  const path = urlObj.pathname.replace(/\/+$/, '');
  if (platform === 'instagram') {
    const username = path.slice(1).toLowerCase();
    const reserved = /^(about|accounts|api|challenge|developer|developers|direct|directory|explore|help|legal|login|oauth|p|popular|privacy|reel|reels|share|stories|tags|terms|tv|web)$/;
    if (!['instagram.com', 'm.instagram.com'].includes(host) || urlObj.username || urlObj.password ||
      urlObj.port || !/^[a-z0-9_][a-z0-9_.]{0,29}$/.test(username) ||
      username.includes('..') || username.endsWith('.') || reserved.test(username)) {
      return { url: '', error: 'Enter an Instagram username or profile link.' };
    }
    return { url: 'https://instagram.com/' + username, error: '' };
  }
  return { url: `https://${host}${path}`, error: '' };
}

// ── Brand Brief: structured 9-field brand summary ────────────────────────────
// Mirrors backend.schemas.brand.BRAND_BRIEF_KEYS exactly, including order.
const BRAND_BRIEF_KEYS = [
  'what_we_do',
  'positioning',
  'target_audience',
  'differentiators',
  'products_services',
  'tone_of_voice',
  'business_model',
  'proof_points',
  'market_context',
] as const;
type BrandBriefKey = typeof BRAND_BRIEF_KEYS[number];

type SetupStep = 'form' | 'loading' | 'confirm_competitors' | 'finalizing';
type DiscoveryStatus = 'ok' | 'empty' | 'failed';
type SocialSource = 'website' | 'discovery';
type SocialValues = Partial<Record<SocialPlatform, string>>;
type SocialSources = Partial<Record<SocialPlatform, SocialSource>>;
type BrandBrief = Partial<Record<BrandBriefKey, string>>;

interface ManualCompetitor {
  name: string;
  url?: string;
}

interface DiscoveredCompetitor {
  name?: string;
  website_url?: string;
  url?: string;
  handle?: string;
  verified?: boolean;
  source_url?: string;
  logo_url?: string;
}

interface Candidate {
  id: number;
  name: string;
  website_url: string;
  handle: string;
  source: 'discovery' | 'user';
  selected: boolean;
  verified?: boolean;
  source_url?: string;
  logo_url?: string;
}

interface DiscoveryResponse {
  candidates?: DiscoveredCompetitor[];
  brand_handle?: string;
  brand_logo_url?: string;
  tavily_error?: string;
  discovery_status?: DiscoveryStatus;
}

interface ExtractedSocialLinks {
  profiles?: SocialValues;
  source?: SocialSource;
}

interface AlertState {
  isOpen: boolean;
  title: string;
  message: string;
  variant: 'error' | 'info' | 'success';
}

interface BrandDetails {
  brand_name: string;
  website_url: string;
  category: string;
  industry: string;
  target_market?: TargetMarket;
  additional_notes?: string;
  reference_docs?: ReferenceDoc[];
}

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL ?? '';
const MIN_COMPETITORS = 3;
const MAX_COMPETITORS = 5;
const SOCIAL_EXTRACTION_TIMEOUT_MS = 36_000;
const SCROLL_OPTIONS: ScrollIntoViewOptions = { behavior: 'smooth', block: 'center' };

const STEP_SUBTITLES: Record<SetupStep, string> = {
  form: 'Fill in brand details to generate strategic intelligence',
  loading: 'Analysing brand and fetching competitor profiles',
  confirm_competitors: 'Confirm the competitor list for deep scraping',
  finalizing: 'Setting up your brand and starting research…',
};

function getAuthHeaders(json = false): Record<string, string> {
  const token = localStorage.getItem('access_token');
  const headers: Record<string, string> = {};
  if (json) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function postBrandRequest(path: string, body: object, signal: AbortSignal) {
  return fetch(`${API_BASE_URL}/api/brands/${path}`, {
    method: 'POST',
    headers: getAuthHeaders(true),
    body: JSON.stringify(body),
    signal,
  });
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong.';
}

function isValidWebsiteUrl(value: string): boolean {
  const trimmed = value.trim();
  if (!/^https?:\/\/[^/\s]/i.test(trimmed) || /[\s\\]/.test(trimmed)) return false;
  try {
    const url = new URL(trimmed);
    return (
      url.hostname.includes('.') &&
      url.hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label)) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

async function fetchBrandBrief(details: BrandDetails, signal: AbortSignal): Promise<BrandBrief> {
  try {
    const response = await postBrandRequest('generate-brief', details, signal);
    return response.ok ? await response.json() : {};
  } catch (error) {
    if (!signal.aborted) console.warn('Brand brief generation failed:', error);
    return {};
  }
}

async function extractSocialLinks(
  details: BrandDetails,
  signal: AbortSignal,
): Promise<ExtractedSocialLinks> {
  // Keep extraction bounded without cancelling the other discovery requests.
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal.aborted) abort();
  else signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, SOCIAL_EXTRACTION_TIMEOUT_MS);

  try {
    const params = new URLSearchParams({
      website_url: details.website_url.trim(),
      brand_name: details.brand_name.trim(),
      with_source: 'true',
      region: details.target_market?.custom_region || details.target_market?.region || '',
    });
    const response = await fetch(`${API_BASE_URL}/api/brands/extract-social-links?${params}`, {
      headers: getAuthHeaders(),
      signal: controller.signal,
    });
    return response.ok ? await response.json() : {};
  } catch (error) {
    if (!signal.aborted) console.warn('Social link extraction skipped:', error);
    return {};
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

function cleanBrandBrief(brief: BrandBrief, details: BrandDetails): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of BRAND_BRIEF_KEYS) {
    const value = brief?.[key];
    if (typeof value === 'string' && value.trim()) result[key] = value.trim();
  }
  if (!Object.keys(result).length) {
    const descriptor = details.industry || details.category;
    result.what_we_do = `${details.brand_name}${descriptor ? ` — ${descriptor}` : ''}`.trim();
  }
  return result;
}

interface CandidateCardProps {
  cand: Candidate;
  onToggle: (id: number) => void;
  onEditWebsite: (id: number, value: string) => void;
  onEditHandle: (id: number, value: string) => void;
  onRemove: (id: number) => void;
}

function CandidateCard({ cand, onToggle, onEditWebsite, onEditHandle, onRemove }: CandidateCardProps) {
  return (
    <div
      className={`${styles.candidateCard} ${cand.selected ? styles.candidateCardSelected : ''}`}
      onClick={() => onToggle(cand.id)}
    >
      <input
        type="checkbox"
        checked={cand.selected}
        onChange={() => onToggle(cand.id)}
        aria-label={`Select ${cand.name}`}
        className={styles.checkboxInput}
        onClick={(e) => e.stopPropagation()}
      />
      <div className={styles.candidateCompactBody}>
        <div className={styles.candidateCompactTop}>
          {cand.logo_url && (
            <img
              src={cand.logo_url.startsWith('/') ? `${API_BASE_URL}${cand.logo_url}` : cand.logo_url}
              alt={cand.name}
              className={styles.candidateLogoImg}
              onError={(e) => { e.currentTarget.style.display = 'none'; }}
            />
          )}
          <span className={styles.candidateName}>{cand.name}</span>
          {typeof cand.verified === 'boolean' && (
            <span className={`${styles.candidateSourceBadge} ${cand.verified ? styles.badgeVerified : styles.badgeUnverified}`}>
              {cand.verified ? 'Website verified' : 'Website unverified'}
            </span>
          )}
          <span className={`${styles.candidateSourceBadge} ${cand.source === 'user' ? styles.badgeUser : styles.badgeTavily}`}>
            {cand.source === 'user' ? 'Added by you' : 'Suggested'}
          </span>
        </div>
        <div
          className={styles.candidateCompactBottom}
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="url"
            value={cand.website_url}
            onChange={e => onEditWebsite(cand.id, e.target.value)}
            placeholder="Paste competitor URL"
            className={styles.candidateHandleInput}
            aria-label={`Website URL for ${cand.name}`}
          />

          {isValidWebsiteUrl(cand.website_url) && (
            <a
              href={cand.website_url.trim()}
              target="_blank"
              rel="noopener noreferrer"
              className={styles.candidateWebsiteLink}
              title="Open website"
              aria-label={`Open ${cand.name} website`}
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
                <polyline points="15 3 21 3 21 9" />
                <line x1="10" y1="14" x2="21" y2="3" />
              </svg>
            </a>
          )}
        </div>
        <input
          type="text"
          className={styles.candidateHandleInput}
          aria-label={`Instagram handle for ${cand.name}`}
          placeholder="Instagram @handle (optional)"
          value={cand.handle}
          onClick={event => event.stopPropagation()}
          onChange={event => onEditHandle(cand.id, event.target.value)}
        />
      </div>
      <button
        type="button"
        className={styles.removeCandidateBtn}
        onClick={(e) => {
          e.stopPropagation();
          onRemove(cand.id);
        }}
        title="Delete suggestion"
      >
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <polyline points="3 6 5 6 21 6" /><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
        </svg>
      </button>
    </div>
  );
}

function StrategySetupInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const isNewProject = searchParams.get('new') === 'true';

  // The initial authentication check and independent market config request.
  const [checkingFirstTime, setCheckingFirstTime] = useState(true);
  const [authToken, setAuthToken] = useState<string>();
  const [tmConfig, setTmConfig] = useState<TargetMarketConfig | null>(null);
  const [tmConfigFailed, setTmConfigFailed] = useState(false);

  // Form state
  const [step, setStep] = useState<SetupStep>('form');
  const [brandName, setBrandName] = useState('');
  const [websiteUrl, setWebsiteUrl] = useState('');
  const [category, setCategory] = useState('');
  const [industry, setIndustry] = useState('');
  const [additionalNotes, setAdditionalNotes] = useState('');
  const [referenceDocs, setReferenceDocs] = useState<ReferenceDoc[]>([]);
  const [brandKit, setBrandKit] = useState<BrandKit>({});
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Market selection
  const [tmRegion, setTmRegion] = useState<TargetMarketRegion | ''>('');
  const [tmCities, setTmCities] = useState<string[]>([]);
  const [tmCustomRegion, setTmCustomRegion] = useState('');
  const [tmCityInput, setTmCityInput] = useState('');
  const [tmError, setTmError] = useState('');
  const [confirmedTargetMarket, setConfirmedTargetMarket] = useState<TargetMarket | null>(null);

  // Manual and discovered competitors
  const [competitorName, setCompetitorName] = useState('');
  const [competitorUrl, setCompetitorUrl] = useState('');
  const [competitors, setCompetitors] = useState<ManualCompetitor[]>([]);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [newCompName, setNewCompName] = useState('');
  const [newCompWebsite, setNewCompWebsite] = useState('');
  const [tavilyError, setTavilyError] = useState('');
  const [discoveryStatus, setDiscoveryStatus] = useState<DiscoveryStatus | null>(null);
  const [maxSelectionFlash, setMaxSelectionFlash] = useState(false);

  // Social profiles
  const [socialHandles, setSocialHandles] = useState<SocialValues>({});
  const [socialHandlesFoundSource, setSocialHandlesFoundSource] = useState<SocialSources>({});
  const [socialHandlesFieldErrors, setSocialHandlesFieldErrors] = useState<SocialValues>({});
  const [socialHandlesError, setSocialHandlesError] = useState('');
  const [socialHandlesExtractedEmpty, setSocialHandlesExtractedEmpty] = useState(false);
  const [alertModal, setAlertModal] = useState<AlertState>({
    isOpen: false, title: '', message: '', variant: 'error',
  });

  const brandNameRef = useRef<HTMLInputElement>(null);
  const websiteUrlRef = useRef<HTMLInputElement>(null);
  const categoryRef = useRef<HTMLSelectElement>(null);
  const industryRef = useRef<HTMLSelectElement>(null);
  const targetMarketRef = useRef<HTMLDivElement>(null);
  const socialHandlesRef = useRef<HTMLDivElement>(null);
  const flashTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const briefPromiseRef = useRef<Promise<BrandBrief> | null>(null);
  const requestControllerRef = useRef<AbortController | null>(null);
  const submittingRef = useRef(false);
  const nextCandidateId = useRef(0);

  const apiBaseUrl = API_BASE_URL;
  const manualCompetitorsAtMax = competitors.length >= MAX_COMPETITORS;
  const selectedCandidateCount = candidates.filter(candidate => candidate.selected).length;
  const belowMinCompetitors = selectedCandidateCount < MIN_COMPETITORS;
  const selectionAtMax = selectedCandidateCount >= MAX_COMPETITORS;

  useEffect(() => {
    const controller = new AbortController();

    async function checkAuthentication() {
      const token = localStorage.getItem('access_token');
      setAuthToken(token ?? undefined);
      if (isNewProject) {
        setCheckingFirstTime(false);
        return;
      }
      if (!token) {
        router.push('/auth');
        return;
      }
      try {
        const response = await fetch(`${API_BASE_URL}/api/brands/`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          localStorage.removeItem('access_token');
          router.push('/auth');
        }
      } catch (error) {
        if (!controller.signal.aborted) console.error('Failed to check authentication:', error);
      } finally {
        if (!controller.signal.aborted) setCheckingFirstTime(false);
      }
    }

    void checkAuthentication();
    return () => controller.abort();
  }, [router, isNewProject]);

  useEffect(() => {
    const controller = new AbortController();

    async function loadTargetMarketConfig() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/brands/target-market-config`, {
          headers: getAuthHeaders(),
          signal: controller.signal,
        });
        if (!response.ok) throw new Error('target-market-config fetch failed');
        const data: TargetMarketConfig = await response.json();
        if (!controller.signal.aborted) setTmConfig(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('Failed to load target market config:', error);
        setTmConfigFailed(true);
      }
    }

    void loadTargetMarketConfig();
    return () => controller.abort();
  }, []);

  useEffect(() => {
    return () => {
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      requestControllerRef.current?.abort();
    };
  }, []);

  function showAlert(title: string, message: string, variant: AlertState['variant'] = 'error') {
    setAlertModal({ isOpen: true, title, message, variant });
  }

  function redirectToAuth() {
    localStorage.removeItem('access_token');
    router.push('/auth');
  }

  function getBrandDetails(targetMarket: TargetMarket | null): BrandDetails {
    return {
      brand_name: brandName,
      website_url: websiteUrl,
      category,
      industry,
      target_market: targetMarket || undefined,
      additional_notes: additionalNotes.trim() || undefined,
      reference_docs: referenceDocs.length ? referenceDocs : undefined,
    };
  }

  function handleSocialHandleChange(platform: SocialPlatform, value: string) {
    setSocialHandles(prev => ({ ...prev, [platform]: value }));
    setSocialHandlesFieldErrors(prev => ({ ...prev, [platform]: '' }));
    setSocialHandlesError('');
    setSocialHandlesFoundSource(prev => {
      if (!(platform in prev)) return prev;
      const next = { ...prev };
      delete next[platform];
      return next;
    });
  }

  function handleSocialHandleBlur(platform: SocialPlatform) {
    const { url, error } = normalizeSocialHandleInput(platform, socialHandles[platform] || '');
    setSocialHandlesFieldErrors(prev => ({ ...prev, [platform]: error }));
    if (!error) setSocialHandles(prev => ({ ...prev, [platform]: url }));
  }

  function validateCompetitorWebsite(name: string, value: string): boolean {
    if (!value.trim() || isValidWebsiteUrl(value)) return true;
    showAlert('Invalid website URL', `Enter a valid URL starting with https:// or http:// for ${name}, or leave it blank.`, 'info');
    return false;
  }

  function handleAddCompetitor() {
    const name = competitorName.trim();
    if (!name || manualCompetitorsAtMax) return;
    if (!validateCompetitorWebsite(name, competitorUrl)) return;
    setCompetitors(prev => prev.length >= MAX_COMPETITORS
      ? prev
      : [...prev, { name, url: competitorUrl.trim() || undefined }]);
    setCompetitorName('');
    setCompetitorUrl('');
  }

  function handleRemoveCompetitor(index: number) {
    setCompetitors(prev => prev.filter((_, i) => i !== index));
  }

  function handleTmRegionChange(value: TargetMarketRegion | '') {
    setTmRegion(value);
    setTmCities([]);
    setTmCustomRegion('');
    setTmCityInput('');
    setTmError('');
  }

  function handleToggleCuratedCity(city: string) {
    setTmCities(prev => prev.includes(city) ? prev.filter(c => c !== city) : [...prev, city]);
    setTmError('');
  }

  function handleAddCustomCity() {
    const city = tmCityInput.trim();
    if (!city) return;
    setTmCities(prev => prev.some(c => c.toLowerCase() === city.toLowerCase())
      ? prev
      : [...prev, city]);
    setTmCityInput('');
    setTmError('');
  }

  function handleRemoveCity(city: string) {
    setTmCities(prev => prev.filter(c => c !== city));
  }

  function buildTargetMarket(): TargetMarket | 'invalid' {
    if (!tmRegion) {
      setTmError('This field is mandatory');
      return 'invalid';
    }
    if (tmRegion === 'local' && !tmCities.length) {
      setTmError('Add at least one city for a local target market.');
      return 'invalid';
    }
    if (tmRegion === 'other' && !tmCustomRegion.trim() && !tmCities.length) {
      setTmError('Enter a custom region or add at least one city.');
      return 'invalid';
    }
    setTmError('');
    return {
      region: tmRegion,
      cities: tmRegion === 'global' ? [] : tmCities,
      ...(tmRegion === 'other' && tmCustomRegion.trim()
        ? { custom_region: tmCustomRegion.trim() }
        : {}),
    };
  }

  function handleAddConfirmedCompetitor() {
    const name = newCompName.trim();
    if (!name || selectionAtMax) return;
    const candidate: Candidate = {
      id: nextCandidateId.current++,
      name,
      website_url: newCompWebsite.trim(),
      handle: '',
      source: 'user',
      selected: true,
    };
    setCandidates(prev => prev.filter(c => c.selected).length >= MAX_COMPETITORS
      ? prev
      : [...prev, candidate]);
    setNewCompName('');
    setNewCompWebsite('');
  }

  function updateCandidate(id: number, patch: Partial<Pick<Candidate, 'website_url' | 'handle' | 'verified'>>) {
    setCandidates(prev => prev.map(candidate => candidate.id === id
      ? { ...candidate, ...patch }
      : candidate));
  }

  function handleEditWebsite(id: number, value: string) {
    updateCandidate(id, { website_url: value, verified: undefined });
  }

  function handleEditHandle(id: number, value: string) {
    updateCandidate(id, { handle: value });
  }

  function handleToggleCandidate(id: number) {
    const target = candidates.find(candidate => candidate.id === id);
    if (!target) return;
    if (!target.selected && selectionAtMax) {
      setMaxSelectionFlash(true);
      if (flashTimeoutRef.current) clearTimeout(flashTimeoutRef.current);
      flashTimeoutRef.current = setTimeout(() => setMaxSelectionFlash(false), 2000);
      return;
    }
    setCandidates(prev => {
      const current = prev.find(candidate => candidate.id === id);
      if (!current || (!current.selected && prev.filter(c => c.selected).length >= MAX_COMPETITORS)) {
        return prev;
      }
      return prev.map(candidate => candidate.id === id
        ? { ...candidate, selected: !candidate.selected }
        : candidate);
    });
  }

  function handleRemoveCandidate(id: number) {
    setCandidates(prev => prev.filter(candidate => candidate.id !== id));
  }

  function handleBackToForm() {
    requestControllerRef.current?.abort();
    requestControllerRef.current = null;
    briefPromiseRef.current = null;
    setStep('form');
  }

  function validateBasics(): boolean {
    const nextErrors: Record<string, string> = {};
    if (!brandName.trim()) nextErrors.brandName = 'This field is mandatory';
    if (!websiteUrl.trim()) nextErrors.websiteUrl = 'This field is mandatory';
    if (!category) nextErrors.category = 'This field is mandatory';
    if (!industry) nextErrors.industry = 'This field is mandatory';
    setErrors(nextErrors);

    if (nextErrors.brandName) brandNameRef.current?.scrollIntoView(SCROLL_OPTIONS);
    else if (nextErrors.websiteUrl) websiteUrlRef.current?.scrollIntoView(SCROLL_OPTIONS);
    else if (nextErrors.category) categoryRef.current?.scrollIntoView(SCROLL_OPTIONS);
    else if (nextErrors.industry) industryRef.current?.scrollIntoView(SCROLL_OPTIONS);

    return Object.keys(nextErrors).length === 0;
  }

  async function handleSubmit() {
    if (submittingRef.current || (step !== 'form' && step !== 'confirm_competitors')) return;
    if (!validateBasics()) return;
    const targetMarket = buildTargetMarket();
    if (targetMarket === 'invalid') {
      targetMarketRef.current?.scrollIntoView(SCROLL_OPTIONS);
      return;
    }

    const details = getBrandDetails(targetMarket);
    const finalCompetitors = [...competitors];
    if (competitorName.trim() && finalCompetitors.length < MAX_COMPETITORS) {
      if (!validateCompetitorWebsite(competitorName.trim(), competitorUrl)) return;
      finalCompetitors.push({ name: competitorName.trim(), url: competitorUrl.trim() || undefined });
    }

    submittingRef.current = true;
    requestControllerRef.current?.abort();
    const controller = new AbortController();
    requestControllerRef.current = controller;
    const { signal } = controller;
    setConfirmedTargetMarket(targetMarket);
    setStep('loading');

    // Generate the brief in parallel; await it only when the user confirms.
    briefPromiseRef.current = fetchBrandBrief(details, signal);

    try {
      // The search endpoint intentionally receives only its original fields.
      const [response, extracted] = await Promise.all([
        postBrandRequest('search-competitors', {
          brand_name: details.brand_name,
          website_url: details.website_url,
          category: details.category,
          industry: details.industry,
          target_market: details.target_market,
          user_competitors: finalCompetitors.map(c => ({ name: c.name, url: c.url || '' })),
        }, signal),
        extractSocialLinks(details, signal),
      ]);

      if (signal.aborted) return;
      if (response.status === 401) {
        controller.abort();
        redirectToAuth();
        return;
      }
      if (!response.ok) throw new Error('Failed to search competitors');
      const data: DiscoveryResponse = await response.json();
      if (signal.aborted) return;

      const prefill: SocialValues = {};
      const foundSource: SocialSources = {};
      for (const platform of SOCIAL_PLATFORMS) {
        const url = extracted.profiles?.[platform];
        if (url) {
          prefill[platform] = url;
          foundSource[platform] = extracted.source || 'website';
        }
      }
      if (!prefill.instagram && data.brand_handle) {
        prefill.instagram = `https://instagram.com/${data.brand_handle}`;
        foundSource.instagram = 'discovery';
      }

      const mapped: Candidate[] = (data.candidates || []).map((candidate, index) => ({
        id: nextCandidateId.current++,
        name: candidate.name || '',
        website_url: candidate.website_url || candidate.url || '',
        handle: candidate.handle || '',
        source: 'discovery',
        selected: index < MAX_COMPETITORS,
        verified: typeof candidate.verified === 'boolean' ? candidate.verified : undefined,
        source_url: candidate.source_url || undefined,
        logo_url: candidate.logo_url || undefined,
      }));

      setTavilyError(data.tavily_error || '');
      setDiscoveryStatus(data.discovery_status || null);
      setSocialHandles(prefill);
      setSocialHandlesFoundSource(foundSource);
      setSocialHandlesFieldErrors({});
      setSocialHandlesError('');
      setSocialHandlesExtractedEmpty(Object.keys(prefill).length === 0);
      if (data.brand_logo_url) {
        const logoUrl = data.brand_logo_url;
        setBrandKit(prev => prev.logo_url ? prev : { ...prev, logo_url: logoUrl });
      }
      setCandidates(mapped);
      setStep('confirm_competitors');
    } catch (error) {
      if (signal.aborted) return;
      controller.abort();
      console.error('Search competitors error:', error);
      showAlert('Search Error', `Error searching competitors: ${getErrorMessage(error)}`);
      setStep('form');
    } finally {
      submittingRef.current = false;
    }
  }

  function validateSocialHandles(): SocialValues | null {
    const canonical: SocialValues = {};
    const fieldErrors: SocialValues = {};
    for (const platform of SOCIAL_PLATFORMS) {
      const { url, error } = normalizeSocialHandleInput(platform, socialHandles[platform] || '');
      if (error) fieldErrors[platform] = error;
      else if (url) canonical[platform] = url;
    }

    setSocialHandlesFieldErrors(fieldErrors);
    const message = Object.keys(fieldErrors).length
      ? 'Fix the highlighted social handle(s) before continuing.'
      : !Object.keys(canonical).length
        ? 'Add at least one social profile link.'
        : '';
    setSocialHandlesError(message);
    if (message) {
      socialHandlesRef.current?.scrollIntoView(SCROLL_OPTIONS);
      return null;
    }
    return canonical;
  }

  async function handleFinalizeOnboarding() {
    if (submittingRef.current || step !== 'confirm_competitors') return;
    const selected = candidates.filter(candidate => candidate.selected);
    if (selected.length < MIN_COMPETITORS || selected.length > MAX_COMPETITORS) {
      showAlert('Selection Required', `Please select between ${MIN_COMPETITORS} and ${MAX_COMPETITORS} competitors to analyze.`, 'info');
      return;
    }

    // Normalize once and reuse the validated handles in the API payload.
    const selectedCompetitors: { name: string; website_url: string; handle: string; logo_url: string }[] = [];
    for (const candidate of selected) {
      const website = candidate.website_url.trim();
      if (!validateCompetitorWebsite(candidate.name, website)) return;
      const { url, error } = normalizeSocialHandleInput('instagram', candidate.handle);
      if (error) {
        showAlert('Invalid Instagram profile', `Check the Instagram handle for ${candidate.name} or leave it blank.`, 'info');
        return;
      }
      selectedCompetitors.push({
        name: candidate.name,
        website_url: website,
        handle: url.split('/').pop() || '',
        logo_url: candidate.logo_url || '',
      });
    }

    const canonicalSocialHandles = validateSocialHandles();
    if (!canonicalSocialHandles) return;

    const details = getBrandDetails(confirmedTargetMarket);
    const controller = requestControllerRef.current ?? new AbortController();
    requestControllerRef.current = controller;
    const { signal } = controller;
    submittingRef.current = true;
    setStep('finalizing');

    try {
      const brief = await (briefPromiseRef.current ?? fetchBrandBrief(details, signal));
      if (signal.aborted) return;
      const hasBrandKit = brandKit.logo_url || (brandKit.colors && Object.values(brandKit.colors).some(Boolean));
      const response = await postBrandRequest('confirm', {
        ...details,
        social_handles: canonicalSocialHandles,
        brand_brief: cleanBrandBrief(brief, details),
        selected_competitors: selectedCompetitors,
        brand_kit: hasBrandKit ? brandKit : null,
      }, signal);

      if (signal.aborted) return;
      if (response.status === 401) {
        controller.abort();
        redirectToAuth();
        return;
      }
      if (!response.ok) throw new Error('Failed to confirm brand setup');

      const brandData: { id: string | number } = await response.json();
      if (signal.aborted) return;
      localStorage.setItem('brand_config_id', String(brandData.id));
      router.push('/build');
    } catch (error) {
      if (signal.aborted) return;
      console.error('Final confirmation error:', error);
      showAlert('Confirmation Error', `Error confirming configuration: ${getErrorMessage(error)}`);
      setStep('confirm_competitors');
    } finally {
      submittingRef.current = false;
    }
  }

  if (checkingFirstTime) {
    return (
      <main className={styles.container} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', color: '#fff' }}>
        <p>Checking authentication and profile status...</p>
      </main>
    );
  }

  return (
    <main className={styles.container}>
      <div className={styles.header}>
        <h1 className={styles.title}>New Brand Research</h1>
        <p className={styles.subtitle}>
          {STEP_SUBTITLES[step]}
        </p>
      </div>

      <div className={styles.card}>
        {step === 'form' && (
          <div>
            <div className={styles.cardHeader}>
              <div className={styles.iconWrapper}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <circle cx="12" cy="12" r="10" /><line x1="2" y1="12" x2="22" y2="12" />
                  <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
                </svg>
              </div>
              <div>
                <h2 className={styles.cardTitle}>Brand Basics</h2>
                <p className={styles.cardSubtitle}>Tell us about your brand</p>
              </div>
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="brandName" className={styles.label}>Brand Name <span className={styles.required}>*</span></label>
              <input
                id="brandName"
                ref={brandNameRef}
                className={`${styles.input} ${errors.brandName ? styles.inputError : ''}`}
                value={brandName}
                onChange={e => { setBrandName(e.target.value); setErrors(p => ({ ...p, brandName: '' })); }}
                placeholder="e.g. StratAI"
              />
              {errors.brandName && <span className={styles.errorMsg}>{errors.brandName}</span>}
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="websiteUrl" className={styles.label}>Website URL <span className={styles.required}>*</span></label>
              <input
                id="websiteUrl"
                ref={websiteUrlRef}
                className={`${styles.input} ${errors.websiteUrl ? styles.inputError : ''}`}
                value={websiteUrl}
                onChange={e => { setWebsiteUrl(e.target.value); setErrors(p => ({ ...p, websiteUrl: '' })); }}
                placeholder="https://www.yourbrand.com/"
              />
              {errors.websiteUrl && <span className={styles.errorMsg}>{errors.websiteUrl}</span>}
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="category" className={styles.label}>Category <span className={styles.required}>*</span></label>
              <select
                id="category"
                ref={categoryRef}
                className={`${styles.select} ${errors.category ? styles.inputError : ''}`}
                value={category}
                onChange={e => { setCategory(e.target.value); setIndustry(''); setErrors(p => ({ ...p, category: '', industry: '' })); }}
              >
                <option value="">Select category...</option>
                {BUSINESS_MODELS.map(cat => (
                  <option key={cat} value={cat}>{cat}</option>
                ))}
              </select>
              {errors.category && <span className={styles.errorMsg}>{errors.category}</span>}
            </div>

            <div className={styles.formGroup}>
              <label htmlFor="industry" className={styles.label}>Industry <span className={styles.required}>*</span></label>
              <select
                id="industry"
                ref={industryRef}
                className={`${styles.select} ${errors.industry ? styles.inputError : ''}`}
                value={industry}
                onChange={e => { setIndustry(e.target.value); setErrors(p => ({ ...p, industry: '' })); }}
                disabled={!category}
              >
                <option value="">{category ? 'Select industry...' : 'Select category first…'}</option>
                {getIndustriesForModel(category).map(ind => (
                  <option key={ind} value={ind}>{ind}</option>
                ))}
              </select>
              {errors.industry && <span className={styles.errorMsg}>{errors.industry}</span>}
            </div>

            <div className={styles.formRow} ref={targetMarketRef}>
              <div className={styles.formGroup}>
                <label htmlFor="targetMarket" className={styles.label}>Target Market <span className={styles.required}>*</span></label>
                <select
                  id="targetMarket"
                  className={styles.select}
                  value={tmRegion}
                  onChange={e => handleTmRegionChange(e.target.value as TargetMarketRegion | '')}
                >
                  <option value="">Select target market...</option>
                  {(tmConfig?.regions || TARGET_MARKET_FALLBACK_REGIONS).map(r => (
                    <option key={r.value} value={r.value}>{r.label}</option>
                  ))}
                </select>

                {tmRegion === 'other' && (
                  <input
                    className={styles.input}
                    style={{ marginTop: '10px' }}
                    value={tmCustomRegion}
                    onChange={e => { setTmCustomRegion(e.target.value); setTmError(''); }}
                    placeholder="Specify target market (e.g. UAE)"
                  />
                )}

                {(tmRegion === 'india' || tmRegion === 'us' || tmRegion === 'europe') && tmConfig && !tmConfigFailed && (
                  <div className={styles.citySelectGrid} style={{ marginTop: '10px' }}>
                    {(tmConfig.cities[tmRegion] || []).map(city => (
                      <button
                        type="button"
                        key={city}
                        className={`${styles.cityPill} ${tmCities.includes(city) ? styles.cityPillActive : ''}`}
                        onClick={() => handleToggleCuratedCity(city)}
                      >
                        {city}
                      </button>
                    ))}
                  </div>
                )}

                {(tmRegion === 'local' || tmRegion === 'india' || tmRegion === 'us' || tmRegion === 'europe' || tmRegion === 'other') && (
                  <div className={styles.competitorRow} style={{ marginTop: '10px' }}>
                    <input
                      className={styles.input}
                      value={tmCityInput}
                      onChange={e => setTmCityInput(e.target.value)}
                      onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCustomCity(); } }}
                      placeholder={
                        tmRegion === 'local'
                          ? 'Type a city and press Enter (required, add 1 or more)'
                          : 'Add a city not in the list above (optional)'
                      }
                    />
                    <button type="button" className={styles.addBtn} onClick={handleAddCustomCity}>Add</button>
                  </div>
                )}

                {tmCities.length > 0 && tmRegion !== 'global' && (
                  <div className={styles.competitorsList}>
                    {tmCities.map(city => (
                      <div key={city} className={styles.competitorChip}>
                        <span className={styles.competitorChipText}>{city}</span>
                        <button
                          type="button"
                          className={styles.deleteChipBtn}
                          onClick={() => handleRemoveCity(city)}
                          title="Remove city"
                        >
                          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                            <line x1="18" y1="6" x2="6" y2="18" />
                            <line x1="6" y1="6" x2="18" y2="18" />
                          </svg>
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                {tmRegion === 'global' && (
                  <p className={styles.helpText}>Global target market — no city narrowing needed.</p>
                )}

                {tmConfigFailed && tmRegion && tmRegion !== 'global' && tmRegion !== 'local' && (
                  <p className={styles.helpText}>Couldn&apos;t load the curated city list — type city names manually above.</p>
                )}

                {tmError && <span className={styles.errorMsg}>{tmError}</span>}
              </div>
            </div>

            <div className={styles.formGroup}>
              <label className={styles.label}>Additional Notes / Guardrails (Optional)</label>
              <textarea
                className={styles.textarea}
                value={additionalNotes}
                onChange={e => setAdditionalNotes(e.target.value)}
                placeholder="Any intent, restrictions, or compliance rules the AI can't find online (e.g. 'Moving to premium positioning', 'BFSI — follow SEBI rules', 'Do not mention competitor X by name')."
                rows={3}
              />
            </div>

            <div className={styles.formGroup}>
              <ReferenceUpload
                value={referenceDocs}
                onChange={setReferenceDocs}
                apiBase={apiBaseUrl}
                authToken={authToken}
              />
            </div>

            <div className={styles.formGroup}>
              <BrandKitForm brandKit={brandKit} onChange={setBrandKit} apiBase={apiBaseUrl} authToken={authToken} />
            </div>

            <div className={styles.formGroup}>
              <label className={styles.label}>Competitors (Optional)</label>
              <div className={styles.competitorRow}>
                <input
                  className={styles.input}
                  placeholder="Competitor Name"
                  disabled={manualCompetitorsAtMax}
                  value={competitorName}
                  onChange={e => setCompetitorName(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCompetitor(); } }}
                />
                <input
                  className={styles.input}
                  placeholder="Website Link (Optional)"
                  value={competitorUrl}
                  onChange={e => setCompetitorUrl(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleAddCompetitor(); } }}
                  disabled={manualCompetitorsAtMax}
                />
                <button type="button" className={styles.addBtn} onClick={handleAddCompetitor} disabled={manualCompetitorsAtMax}>Add</button>
              </div>

              {competitors.length > 0 && (
                <div className={styles.competitorsList}>
                  {competitors.map((comp, idx) => (
                    <div key={idx} className={styles.competitorChip}>
                      <span className={styles.competitorChipText}>
                        {comp.name} {comp.url ? `(${comp.url})` : ''}
                      </span>
                      <button
                        type="button"
                        className={styles.deleteChipBtn}
                        onClick={() => handleRemoveCompetitor(idx)}
                        title="Remove competitor"
                      >
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="18" y1="6" x2="6" y2="18" />
                          <line x1="6" y1="6" x2="18" y2="18" />
                        </svg>
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <p className={styles.helpText}>
                {manualCompetitorsAtMax
                  ? `Maximum of ${MAX_COMPETITORS} competitors reached.`
                  : 'Press Enter in either field or click Add to save a competitor.'}
              </p>
            </div>

            <div className={styles.footer}>
              <button className={styles.backBtn} onClick={() => router.push('/strategy-setup')}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" />
                </svg>
                Back
              </button>
              <button className={styles.continueBtn} onClick={handleSubmit}>
                CONTINUE
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {step === 'loading' && (
          <div className={styles.loadingScreen}>
            <div className={styles.spinner} />
            <h3 className={styles.loadingText}>FETCHING YOUR COMPETITORS AND ANALYSING THE BRAND DETAILS</h3>
            <p className={styles.helpText} style={{ marginTop: '16px' }}>Tavily is looking up your market space and identifying official social media handles. Please wait...</p>
          </div>
        )}

        {step === 'confirm_competitors' && (
          <div>
            <div className={styles.cardHeader}>
              <div className={styles.iconWrapper}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                  <circle cx="9" cy="7" r="4" />
                  <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                  <path d="M16 3.13a4 4 0 0 1 0 7.75" />
                </svg>
              </div>
              <div>
                <h2 className={styles.cardTitle}>Review Competitors</h2>
                <p className={styles.confirmSectionSubtitle}>Select the competitors you want to include in your strategy analysis. You can also customize their Instagram handles.</p>
              </div>
            </div>

            {tavilyError && (
              <div className={styles.tavilyErrorBanner}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ flexShrink: 0 }}>
                  <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>
                  <strong>Tavily search unavailable</strong> — your API plan limit may have been reached.
                  Competitors could not be auto-discovered. You can manually add competitors below.
                </span>
              </div>
            )}

            {discoveryStatus === 'empty' && (
              <p className={styles.discoveryStatusNote}>
                No competitors found automatically. Please add at least 3 manually.
              </p>
            )}
            {discoveryStatus === 'failed' && (
              <div className={styles.discoveryWarningNote}>
                <span>Competitor search encountered an issue. Please add competitors manually or try again.</span>
                <button type="button" className={styles.retryDiscoveryBtn} onClick={handleSubmit}>
                  Retry
                </button>
              </div>
            )}

            <div className={styles.candidateGrid}>
              {candidates.length === 0 && (
                <div className={styles.noCandidatesMsg}>
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="#d1d5db" strokeWidth="1.5">
                    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
                  </svg>
                  <p>No competitors found automatically — add them manually below.</p>
                </div>
              )}

              {candidates.map(cand => (
                <CandidateCard
                  key={cand.id}
                  cand={cand}
                  onToggle={handleToggleCandidate}
                  onEditWebsite={handleEditWebsite}
                  onEditHandle={handleEditHandle}
                  onRemove={handleRemoveCandidate}
                />
              ))}
            </div>

            {belowMinCompetitors && (
              <p className={styles.minCompetitorsHelper}>
                At least {MIN_COMPETITORS} competitors required to continue
              </p>
            )}
            {selectionAtMax && (
              <p className={`${styles.minCompetitorsHelper} ${maxSelectionFlash ? styles.minCompetitorsHelperFlash : ''}`}>
                Maximum of {MAX_COMPETITORS} competitors selected
              </p>
            )}

            <div className={styles.addCandidateForm}>
              <h4 className={styles.addCandidateTitle}>Add Another Competitor</h4>
              <div className={styles.addCandidateFields}>
                <input
                  type="text"
                  placeholder="Competitor Name (e.g. Adidas)"
                  value={newCompName}
                  onChange={(e) => setNewCompName(e.target.value)}
                  className={styles.input}
                  disabled={selectionAtMax}
                />
                <input
                  type="text"
                  placeholder="Website URL (e.g. https://adidas.com)"
                  value={newCompWebsite}
                  onChange={(e) => setNewCompWebsite(e.target.value)}
                  className={styles.input}
                  disabled={selectionAtMax}
                />
                <button
                  type="button"
                  onClick={handleAddConfirmedCompetitor}
                  className={styles.addBtn}
                  disabled={selectionAtMax}
                >
                  Add
                </button>
              </div>
            </div>

            <div className={`${styles.formGroup} ${styles.socialHandlesSection}`} ref={socialHandlesRef}>
              <div className={styles.socialHandlesTitleRow}>
                <label className={styles.label} style={{ marginBottom: 0 }}>Social Handles</label>
                <div className={styles.infoTooltipWrapper}>
                  <button
                    type="button"
                    className={styles.infoTooltipBtn}
                    aria-label="Social handles information"
                  >
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                      <circle cx="12" cy="12" r="10" />
                      <line x1="12" y1="16" x2="12" y2="12" />
                      <line x1="12" y1="8" x2="12.01" y2="8" />
                    </svg>
                  </button>
                  <div className={styles.infoTooltipContent} role="tooltip">
                    We scanned your website for official profile links. Verify or correct what we found, and add any platform we missed — at least one is required.
                  </div>
                </div>
              </div>

              {socialHandlesExtractedEmpty && (
                <p className={styles.helpText}>
                  We couldn&apos;t automatically find any social links on your site. Please add at least one below.
                </p>
              )}

              <div className={styles.socialHandlesGrid}>
                {SOCIAL_PLATFORMS.map(platform => (
                  <div key={platform} className={styles.socialHandleRow}>
                    <div className={styles.socialHandleLabelRow}>
                      <span className={styles.socialHandleIcon}>{SOCIAL_PLATFORM_ICONS[platform]}</span>
                      <span className={styles.socialHandlePlatform}>{SOCIAL_PLATFORM_LABELS[platform]}</span>
                      {socialHandlesFoundSource[platform] && (
                        <span className={styles.foundBadge}>
                          {socialHandlesFoundSource[platform] === 'website' ? 'Found on your site' : 'Auto-detected'}
                        </span>
                      )}
                    </div>
                    <input
                      className={`${styles.input} ${socialHandlesFieldErrors[platform] ? styles.inputError : ''}`}
                      aria-label={SOCIAL_PLATFORM_LABELS[platform]}
                      value={socialHandles[platform] || ''}
                      onChange={e => handleSocialHandleChange(platform, e.target.value)}
                      onBlur={() => handleSocialHandleBlur(platform)}
                      placeholder={`@handle or https://${SOCIAL_PLATFORM_DOMAINS[platform][0]}/yourbrand`}
                    />
                    {socialHandlesFieldErrors[platform] && (
                      <span className={styles.errorMsg}>{socialHandlesFieldErrors[platform]}</span>
                    )}
                  </div>
                ))}
              </div>

              {socialHandlesError && <span className={styles.errorMsg}>{socialHandlesError}</span>}
            </div>

            <div className={styles.footer}>
              <button className={styles.backBtn} onClick={handleBackToForm}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" />
                </svg>
                Back
              </button>
              <button
                className={styles.continueBtn}
                onClick={handleFinalizeOnboarding}
                disabled={belowMinCompetitors}
                title={belowMinCompetitors ? `At least ${MIN_COMPETITORS} competitors required to continue` : undefined}
              >
                Confirm & Start Research
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
                </svg>
              </button>
            </div>
          </div>
        )}

        {step === 'finalizing' && (
          <div className={styles.loadingScreen}>
            <div className={styles.spinner} />
            <h3 className={styles.loadingText}>SETTING UP YOUR BRAND AND STARTING RESEARCH</h3>
            <p className={styles.helpText} style={{ marginTop: '16px' }}>Drafting your Brand Brief and launching the research pipeline. Please wait...</p>
          </div>
        )}
      </div>
      <AlertModal
        isOpen={alertModal.isOpen}
        title={alertModal.title}
        message={alertModal.message}
        variant={alertModal.variant}
        onClose={() => setAlertModal(a => ({ ...a, isOpen: false }))}
      />
    </main>
  );
}

export default function StrategySetup() {
  return (
    <Suspense fallback={
      <main className={styles.container} style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', color: '#fff' }}>
        <p>Loading setup...</p>
      </main>
    }>
      <StrategySetupInner />
    </Suspense>
  );
}
