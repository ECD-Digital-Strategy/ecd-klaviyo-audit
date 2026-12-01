import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Globe,
  Loader2,
  Mail,
  Sparkles,
} from 'lucide-react';
import TopBar from '../components/layout/TopBar';
import { useModalDirty } from '../components/ui/modal-context';
import AuditWizardStepper from '../components/audit/AuditWizardStepper';
import ClientSearchSelect from '../components/audit/ClientSearchSelect';
import { useAuth } from '../contexts/AuthContext';
import { createAudit, createAuditSections, createClient, ensureClientCreator, findClientByCompanyName, listClients, updateAudit, updateClient, listRevenueOpportunityTemplates, uploadReportScreenshot } from '../lib/db';
import { resolveRevenueOpportunityContent } from '../lib/revenue-opportunity-content';
import type { Audit, AuditType, Client, RevenueOpportunityAddOnItem, RevenueOpportunityTemplate } from '../lib/types';
import { KLAVIYO_AUDIT_SECTION_KEYS, WEB_AUDIT_SECTION_KEYS } from '../lib/audit-sections';
import { canUseWebAudits } from '../lib/web-audit-access';
import { OpenUrlButton } from '../components/ui/OpenUrlButton';
import { IndustrySelectWithCustom } from '../components/ui/IndustrySelect';
import { KlaviyoApiKeyHelpTrigger } from '../components/klaviyo/KlaviyoApiKeyHelpModal';
import WebStoreAccess from '../components/web/WebStoreAccess';
import ImageUploadZone from '../components/ui/ImageUploadZone';
import { supabase } from '../lib/supabase';

type StepKey = 'type' | 'prospect' | 'klaviyo_connection' | 'web_setup' | 'attribution' | 'line_items';

type WizardStep = { key: StepKey; label: string; description: string };

// The wizard now only gathers setup data and creates a DRAFT audit; the client
// context (AI-assisted) and the actual run happen in the audit workspace.
const KLAVIYO_STEPS: WizardStep[] = [
  { key: 'type', label: 'Audit Type', description: 'Klaviyo or Web' },
  { key: 'prospect', label: 'Prospect Details', description: 'Basic information' },
  { key: 'klaviyo_connection', label: 'API Connection', description: 'Connect Klaviyo data' },
  { key: 'attribution', label: 'Attribution Model', description: 'Optional screenshot' },
  { key: 'line_items', label: 'Line Items', description: 'Optional add-ons' },
];

const WEB_STEPS: WizardStep[] = [
  { key: 'type', label: 'Audit Type', description: 'Klaviyo or Web' },
  { key: 'prospect', label: 'Prospect Details', description: 'Basic information' },
  { key: 'web_setup', label: 'Website', description: 'Pages and store access' },
  { key: 'line_items', label: 'Line Items', description: 'Optional add-ons' },
];

type NewAuditProps = { asModal?: boolean };

/** A Klaviyo private API key: "pk_" and then the key itself. */
function looksLikeKlaviyoKey(value: string): boolean {
  return /^pk_[A-Za-z0-9]{10,}$/.test(value.trim());
}

/** Best-effort guess of a store's *.myshopify.com domain from its public URL,
 * e.g. https://www.powerplanter.com -> powerplanter.myshopify.com. Editable. */
function guessShopifyDomain(url: string): string {
  const raw = (url || '').trim();
  if (!raw) return '';
  const host = raw.replace(/^https?:\/\//i, '').replace(/^www\./i, '').split('/')[0].trim().toLowerCase();
  if (!host) return '';
  if (host.endsWith('.myshopify.com')) return host;
  const label = host.split('.')[0];
  return label ? `${label}.myshopify.com` : '';
}

/** Detect the real *.myshopify.com domain from the live storefront (the naive
 * guess above is often wrong, e.g. power-planter-augers.myshopify.com). */
async function detectShopifyDomain(url: string): Promise<string | null> {
  if (!url.trim()) return null;
  try {
    const { data } = await supabase.functions.invoke<any>('shopify_detect_domain', { body: { websiteUrl: url } });
    const d = data?.domain;
    return typeof d === 'string' && d ? d : null;
  } catch {
    return null;
  }
}

/** Which product and collection page this audit would capture.
 *
 * The same resolution the capture does, asked before anything runs, so the
 * pages are visible and changeable here rather than discovered in the finished
 * report. Answering also PINS them: the capture picks a collection at random,
 * so two audits of one store could otherwise cover different collections. */
async function detectAuditPages(
  websiteUrl: string,
  clientId: string,
): Promise<{ product: string | null; collection: string | null } | null> {
  if (!websiteUrl.trim()) return null;
  try {
    const { data } = await supabase.functions.invoke<any>('web_capture_screenshots', {
      body: { action: 'detect', website_url: websiteUrl, client_id: clientId || undefined },
    });
    if (!data?.ok) return null;
    return {
      product: typeof data.product === 'string' ? data.product : null,
      collection: typeof data.collection === 'string' ? data.collection : null,
    };
  } catch {
    return null;
  }
}

export default function NewAudit({ asModal }: NewAuditProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const webAuditsLocked = !canUseWebAudits(user);
  const [step, setStep] = useState(0);
  const [auditType, setAuditType] = useState<AuditType | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  // Once a type is picked there is setup to lose: closing the popup asks first.
  // Not while creating, which navigates away on success.
  useModalDirty(auditType !== null && !analyzing);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    clientId: '',
    clientName: '',
    companyName: '',
    industry: '',
    apiKey: '',
    clientSellsSubscriptions: false,
    selectedAddOnSlugs: [] as string[],
    // Web audit fields
    websiteUrl: '',
    productUrl: '',
    collectionUrl: '',
    cartUrl: '',
    shopifyDomain: '',
    shopifyClientId: '',
    shopifyClientSecret: '',
  });
  // 'installed' reuses the offline token from the app already installed on the
  // store (works cross-org); 'credentials' uses a Dev Dashboard app's Client
  // ID + secret (same-org only).

  const [attributionScreenshot, setAttributionScreenshot] = useState<File | null>(null);
  const [attributionPreviewUrl, setAttributionPreviewUrl] = useState<string | null>(null);

  const [clients, setClients] = useState<Client[]>([]);
  const [revenueTemplates, setRevenueTemplates] = useState<RevenueOpportunityTemplate[]>([]);
  // Store access, reported by the step itself. The wizard only needs to know
  // whether the audit can include performance data, and whether running without
  // it was an actual decision.
  const [storeConnected, setStoreConnected] = useState(false);
  // Whether the store domain shown was READ from the storefront or is still the
  // naive guess off the website host. The two disagree often (powerplanter.com is
  // power-planter-augers.myshopify.com), and an install against the wrong domain
  // simply fails, so the step says which one it is holding.
  const [domainVerified, setDomainVerified] = useState(false);
  const [proceedWithoutStore, setProceedWithoutStore] = useState(false);

  // What the page detection is doing, so the fields do not just sit blank while
  // three network calls resolve behind them.
  const [detectingPages, setDetectingPages] = useState(false);
  const [pagesDetected, setPagesDetected] = useState(false);
  const [pageDetectFailed, setPageDetectFailed] = useState(false);
  // And whether the store connection check is still running. Both feed the
  // Continue button: stepping past this screen mid-verification means the audit
  // is created against pages and a store that had not been settled yet.
  const [storeChecking, setStoreChecking] = useState(false);
  // Which values WE filled, so a later detection may replace them but anything
  // typed by hand is never touched.
  const autoPagesRef = useRef({ product: '', collection: '' });

  const selectedClient = form.clientId ? clients.find(c => c.id === form.clientId) : undefined;
  // A client linked to an ECD Connectors brand reads Klaviyo through it: no key is pasted for it here, and the audit
  // says in words if its connection there needs attention.
  const linkedToConnectors = Boolean(selectedClient?.connectors_brand_id);
  const hasSavedKlaviyoConnection = Boolean((selectedClient as any)?.klaviyo_connected) || linkedToConnectors;
  const hasSavedShopifyConnection = Boolean(selectedClient?.shopify_connected);

  const steps = auditType === 'web' ? WEB_STEPS : KLAVIYO_STEPS;
  const stepKey: StepKey = steps[Math.min(step, steps.length - 1)].key;

  // Prefill the Shopify store domain guess when landing on the web setup step,
  // covering the case where the website URL was pre-filled from an existing
  // client (no blur event fires). Never overwrites a value already present.
  // Fill the store-domain field from the website URL: an instant naive guess,
  // then an async upgrade to the real *.myshopify.com domain read from the live
  // storefront. Never clobbers a value the user typed. Runs on step arrival and
  // on website-field blur (not per keystroke).
  const prefillShopifyDomain = (url: string) => {
    if (hasSavedShopifyConnection) return;
    const guess = guessShopifyDomain(url);
    if (!guess) return;
    setForm(prev => {
      if (prev.shopifyDomain.trim()) return prev;
      autoDomainRef.current = guess;
      return { ...prev, shopifyDomain: guess };
    });
    void detectShopifyDomain(url).then(real => {
      if (!real) return;
      setForm(prev => {
        if (prev.shopifyDomain.trim() && prev.shopifyDomain !== autoDomainRef.current) return prev;
        autoDomainRef.current = real;
        setDomainVerified(true);
        return { ...prev, shopifyDomain: real };
      });
    });
  };

  useEffect(() => {
    if (stepKey !== 'web_setup') return;
    prefillShopifyDomain(form.websiteUrl);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey, hasSavedShopifyConnection]);

  /** Fill the product and collection fields with the pages this audit would
   *  actually capture. Never clobbers a URL typed by hand. */
  const prefillAuditPages = (url: string, clientId: string) => {
    if (!url.trim()) return;
    setDetectingPages(true);
    setPageDetectFailed(false);
    void detectAuditPages(url, clientId).then(found => {
      setDetectingPages(false);
      if (!found || (!found.product && !found.collection)) {
        setPageDetectFailed(true);
        return;
      }
      setPagesDetected(true);
      setForm(prev => {
        const next = { ...prev };
        // Replace only a field that is empty, or one we filled ourselves.
        if (found.product && (!prev.productUrl.trim() || prev.productUrl === autoPagesRef.current.product)) {
          next.productUrl = found.product;
          autoPagesRef.current.product = found.product;
        }
        if (found.collection && (!prev.collectionUrl.trim() || prev.collectionUrl === autoPagesRef.current.collection)) {
          next.collectionUrl = found.collection;
          autoPagesRef.current.collection = found.collection;
        }
        return next;
      });
    });
  };

  // Resolve on arrival at the step and whenever the homepage changes. Debounced
  // rather than per keystroke: each run is three network calls against the
  // storefront, and typing a URL would otherwise fire one per character.
  useEffect(() => {
    if (stepKey !== 'web_setup') return;
    const url = form.websiteUrl.trim();
    if (!url) {
      // Nothing to resolve, so nothing is outstanding. Without this the flag
      // could stay raised after the field is cleared.
      setDetectingPages(false);
      return;
    }
    // Raised BEFORE the debounce, not just when the request goes out: the gap
    // was 600ms in which Continue was still live, which is long enough to land
    // on this step and click straight past the verification.
    setDetectingPages(true);
    const t = window.setTimeout(() => prefillAuditPages(url, form.clientId), 600);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stepKey, form.websiteUrl, form.clientId]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const c = await listClients();
        if (!cancelled) setClients(c);
      } catch {
        // ignore; audit can still create new client
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Only surface services for the chosen audit type (plus 'both').
        const templates = await listRevenueOpportunityTemplates({ activeOnly: true, auditType: auditType ?? undefined });
        if (!cancelled) setRevenueTemplates(templates);
      } catch {
        if (!cancelled) setRevenueTemplates([]);
      }
    })();
    return () => { cancelled = true; };
  }, [auditType]);

  useEffect(() => {
    if (!attributionScreenshot) {
      setAttributionPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(attributionScreenshot);
    setAttributionPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [attributionScreenshot]);

  // If opened from a client detail, preselect that client.
  useEffect(() => {
    const st = location.state as any;
    const preClientId = (st?.clientId ?? '').toString();
    if (!preClientId) return;
    if (form.clientId) return;
    if (!clients.length) return; // wait until clients load
    handleClientSelect(preClientId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, form.clientId, location.state]);

  // Back from Shopify's install page (?resume_web=<client id>): the round trip
  // is a full page load, so without this the wizard came back empty at step 1
  // and the connection looked like it was never saved. Reopen the web audit on
  // that client at the Website step, where the store check runs again. The
  // install outcome params are left for that step to read.
  const resumedRef = useRef(false);
  useEffect(() => {
    if (resumedRef.current || webAuditsLocked) return;
    const params = new URLSearchParams(location.search);
    const resumeClientId = params.get('resume_web');
    if (!resumeClientId || !clients.length) return;
    resumedRef.current = true;
    params.delete('resume_web');
    const qs = params.toString();
    // Through the router, keeping its state: that state is what makes this the
    // popup rather than a bare page.
    navigate(location.pathname + (qs ? `?${qs}` : ''), { replace: true, state: location.state });
    if (!clients.some(c => c.id === resumeClientId)) return;
    setAuditType('web');
    handleClientSelect(resumeClientId);
    setStep(WEB_STEPS.findIndex(s => s.key === 'web_setup'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clients, location.search, webAuditsLocked]);

  const updateField = (field: string, value: string | number) => {
    setForm(prev => ({ ...prev, [field]: value }));
  };


  const handleClientSelect = (clientId: string) => {
    const client = clients.find(c => c.id === clientId);
    if (client) {
      setForm(prev => ({
        ...prev,
        clientId,
        clientName: client.name,
        companyName: client.company_name,
        industry: client.industry ?? '',
        apiKey: '',
        websiteUrl: prev.websiteUrl || client.website_url || '',
        clientSellsSubscriptions: prev.clientSellsSubscriptions,
        selectedAddOnSlugs: prev.selectedAddOnSlugs,
      }));
    }
  };

  // If a client already has a saved Klaviyo connection, don't keep an API key in local state.
  useEffect(() => {
    if (hasSavedKlaviyoConnection && form.apiKey) {
      setForm(prev => ({ ...prev, apiKey: '' }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasSavedKlaviyoConnection]);

  const mountedRef = useRef(true);
  // Guards against a double-submit (rapid double-click / re-entrancy) creating two audits.
  const submittingRef = useRef(false);
  // Tracks the last domain WE auto-filled, so storefront detection can upgrade the
  // naive guess without clobbering a value the user typed themselves.
  const autoDomainRef = useRef('');

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);



  // Create a DRAFT audit (client + audit row + sections + persisted connections)
  // and open its workspace. Context and the actual run happen there.
  /** The add-on picker is shown on BOTH wizard branches, so both must persist it.
   * The web branch used to collect the toggles and drop them on the floor, which
   * left the report with no Customer Agent / Customer Hub section to show. */
  const buildAddOnLayout = (): Record<string, unknown> => {
    const items: RevenueOpportunityAddOnItem[] = revenueTemplates
      .filter(template => form.selectedAddOnSlugs.includes(template.slug))
      .map((template, index) => ({
        template_slug: template.slug,
        name: template.name,
        description: template.description || undefined,
        content: template.content || resolveRevenueOpportunityContent(template),
        bullets: [],
        revenue_monthly: 0,
        one_time_price: template.one_time_price ?? null,
        one_time_label: template.one_time_label ?? null,
        monthly_price: template.monthly_price ?? null,
        monthly_label: template.monthly_label ?? null,
        display_order: template.display_order ?? (index + 1) * 10,
        is_hidden: false,
        highlighted: false,
      }));
    return items.length > 0 ? { revenue_summary: { blocks: { addOns: { items } } } } : {};
  };

  /**
   * The client record for this form, created if it does not exist yet.
   *
   * Store access needs one before Shopify is involved at all: the merchant
   * approves an install and the token has to land against a client, and coming
   * back from Shopify to discover there was nowhere to put it would waste their
   * approval.
   */
  const ensureClientRecord = async (): Promise<string> => {
    if (form.clientId) return form.clientId;
    const existing = await findClientByCompanyName(form.companyName);
    if (existing) {
      setForm(prev => ({ ...prev, clientId: existing.id }));
      return existing.id;
    }
    const created = await createClient(await ensureClientCreator(user, {
      name: form.clientName || form.companyName,
      company_name: form.companyName,
      website_url: form.websiteUrl,
      industry: form.industry,
      esp_platform: 'Klaviyo',
      api_key_placeholder: '',
      notes: '',
    }) as Omit<Client, 'id' | 'created_at'>);
    setClients(prev => [created, ...prev]);
    setForm(prev => ({ ...prev, clientId: created.id }));
    return created.id;
  };

  const createDraftKlaviyo = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setAnalyzing(true);
    try {
      let clientId = form.clientId;
      if (!clientId) {
        const existing = await findClientByCompanyName(form.companyName);
        if (existing) {
          clientId = existing.id;
        } else {
          const created = await createClient(await ensureClientCreator(user, {
            name: form.clientName || form.companyName,
            company_name: form.companyName,
            website_url: '',
            industry: form.industry,
            esp_platform: 'Klaviyo',
            api_key_placeholder: '',
            notes: '',
          }) as Omit<Client, 'id' | 'created_at'>);
          clientId = created.id;
        }
      } else if (form.industry) {
        const updated = await updateClient(clientId, { industry: form.industry });
        setClients(prev => prev.map(c => (c.id === updated.id ? updated : c)));
      }

      const initialLayout = buildAddOnLayout();
      const audit = await createAudit({
        client_id: clientId,
        title: `${form.companyName} - Klaviyo Audit`,
        status: 'draft',
        audit_method: 'api' as Audit['audit_method'],
        list_size: 0,
        aov: 0,
        monthly_traffic: 0,
        total_revenue_opportunity: 0,
        executive_summary: '',
        created_by: user?.id || '',
        show_recommendations: true,
        layout: Object.keys(initialLayout).length > 0 ? initialLayout : undefined,
      } as any);

      if (attributionScreenshot) {
        try {
          const url = await uploadReportScreenshot(attributionScreenshot, 'attribution');
          await updateAudit(audit.id, {
            layout: { ...initialLayout, attribution_model: { sectionTitle: 'Attribution Model', screenshot_url: url } },
          });
        } catch { /* optional */ }
      }

      await createAuditSections(audit.id, [...KLAVIYO_AUDIT_SECTION_KEYS]);
      // Pass a one-time entered key so the workspace's first run can store the
      // connection; if a connection is already saved, form.apiKey is empty.
      if (mountedRef.current) navigate(`/audits/${audit.id}`, { state: { klaviyoApiKey: form.apiKey || undefined } });
    } catch (e: unknown) {
      setAnalyzing(false);
      submittingRef.current = false;
      setError(e instanceof Error ? e.message : 'Failed to create audit');
    }
  };

  const createDraftWeb = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setError('');
    setAnalyzing(true);
    let shopifyWarning = '';
    try {
      let clientId = form.clientId;
      if (!clientId) {
        const existing = await findClientByCompanyName(form.companyName);
        if (existing) {
          clientId = existing.id;
        } else {
          const created = await createClient(await ensureClientCreator(user, {
            name: form.clientName || form.companyName,
            company_name: form.companyName,
            website_url: form.websiteUrl.trim(),
            industry: form.industry,
            esp_platform: 'Shopify',
            api_key_placeholder: '',
            notes: '',
          }) as Omit<Client, 'id' | 'created_at'>);
          clientId = created.id;
        }
      } else {
        const patch: Record<string, string> = {};
        if (form.industry) patch.industry = form.industry;
        if (form.websiteUrl.trim() && !selectedClient?.website_url) patch.website_url = form.websiteUrl.trim();
        if (Object.keys(patch).length > 0) {
          const updated = await updateClient(clientId, patch);
          setClients(prev => prev.map(c => (c.id === updated.id ? updated : c)));
        }
      }

      const webLayout = buildAddOnLayout();
      const audit = await createAudit({
        client_id: clientId,
        title: `${form.companyName} - Web Audit`,
        status: 'draft',
        audit_type: 'web',
        layout: Object.keys(webLayout).length > 0 ? webLayout : undefined,
        audit_method: 'screenshot' as Audit['audit_method'],
        list_size: 0,
        aov: 0,
        monthly_traffic: 0,
        total_revenue_opportunity: 0,
        executive_summary: '',
        created_by: user?.id || '',
        show_recommendations: true,
      } as any);

      await createAuditSections(audit.id, [...WEB_AUDIT_SECTION_KEYS]);

      // The store is normally connected on the previous step, either by installing
      // the app here or through ECD Connectors. This is the last-chance pickup for
      // a store ECD Connectors holds for this client's brand but that was never
      // linked to this client, so coming straight back from there still works.
      const canTryPromoPickup = Boolean(form.shopifyDomain.trim()) && !proceedWithoutStore;
      if (!hasSavedShopifyConnection && !storeConnected && canTryPromoPickup) {
        // Non-fatal. The audit and its sections already exist by this point, and
        // Shopify is optional for a web audit (the screenshots do not need it).
        // Throwing here used to abandon a perfectly good audit and leave an
        // orphan draft behind on every retry.
        try {
          const { data: connData, error: connErr } = await supabase.functions.invoke<any>('shopify_connect_client', {
            body: { client_id: clientId, shop_domain: form.shopifyDomain, use_installed_app: true, website_url: form.websiteUrl },
          });
          if (connErr) throw new Error(connErr.message);
          if (!connData?.ok) throw new Error(connData?.error?.message || 'Shopify connection failed');
        } catch (e) {
          console.error('Shopify connection failed while creating the web audit', e);
          shopifyWarning = e instanceof Error ? e.message : 'Shopify connection failed';
        }
      }

      if (mountedRef.current) {
        navigate(`/audits/${audit.id}`, shopifyWarning ? { state: { shopifyWarning } } : undefined);
      }
    } catch (e: unknown) {
      setAnalyzing(false);
      submittingRef.current = false;
      setError(e instanceof Error ? e.message : 'Failed to create web audit');
    }
  };

  const canProceed = () => {
    if (stepKey === 'type') return auditType !== null;
    if (stepKey === 'prospect') return form.companyName;
    // Klaviyo private keys start with pk_: catching a pasted public key or a
    // stray value here beats a draft audit that fails on its first run.
    if (stepKey === 'klaviyo_connection') return hasSavedKlaviyoConnection || looksLikeKlaviyoKey(form.apiKey);
    if (stepKey === 'web_setup') {
      const hasWebsite = /^(https?:\/\/)?[^\s.]+\.[^\s]{2,}/i.test(form.websiteUrl.trim());
      // A connection, or a deliberate decision to go without one. Store data is
      // the difference between an audit with a performance section and one
      // without, so it is worth one tick rather than being discovered later.
      const storeSettled = storeConnected || hasSavedShopifyConnection || proceedWithoutStore;
      return hasWebsite && storeSettled;
    }
    return true;
  };

  /** Why Continue is greyed out, in words, so nobody has to guess. */
  const blockedReason = (): string | null => {
    if (canProceed()) return null;
    if (stepKey === 'prospect') return 'Add the company name to continue.';
    if (stepKey === 'klaviyo_connection') {
      return form.apiKey.trim()
        ? 'That does not look like a private API key. Klaviyo private keys start with pk_.'
        : 'Paste the Klaviyo private API key to continue.';
    }
    if (stepKey === 'web_setup') {
      const hasWebsite = /^(https?:\/\/)?[^\s.]+\.[^\s]{2,}/i.test(form.websiteUrl.trim());
      if (!form.websiteUrl.trim()) return 'Add the website address to continue.';
      if (!hasWebsite) return 'Enter a full website address, like https://store.com.';
      return 'Connect the store, or tick "Run the audit without store data".';
    }
    return null;
  };

  /** The website step is still working something out: the pages this audit will
   *  capture, or whether we can reach the store. Continue waits for both. */
  const verifyingWebSetup = stepKey === 'web_setup' && (detectingPages || storeChecking);

  const body = (
    <div className={asModal ? 'p-5' : 'p-8 max-w-4xl'}>
      <style>{``}</style>
      {/* Leaving the wizard only: moving between steps is the Back button at
          the bottom, so there are not two back controls on one screen. */}
      {!asModal && step === 0 && (
        <button
          onClick={() => navigate('/audits')}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Audits
        </button>
      )}

        <div className="bg-white rounded-xl p-5 card-shadow mb-8">
          {/* Until a type is picked the remaining steps are unknown (Klaviyo has
              five, Web four), so only the first one shows. */}
          <AuditWizardStepper steps={auditType ? steps : steps.slice(0, 1)} currentStep={step} />
        </div>

        {stepKey === 'type' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-5 animate-slide-up mx-auto w-full max-w-2xl">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">What kind of audit is this?</h2>
              <p className="text-sm text-gray-500 mt-1">The wizard adapts to the audit type you pick.</p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <button
                type="button"
                onClick={() => { setAuditType('klaviyo'); setError(''); setStep(1); }}
                className={`text-left rounded-xl border-2 p-5 transition-colors ${
                  auditType === 'klaviyo'
                    ? 'border-brand-primary bg-brand-primary/5'
                    : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <div className={`w-10 h-10 rounded-lg flex items-center justify-center mb-3 ${auditType === 'klaviyo' ? 'gradient-bg' : 'bg-gray-100'}`}>
                  <Mail className={`w-5 h-5 ${auditType === 'klaviyo' ? 'text-white' : 'text-gray-500'}`} />
                </div>
                <p className="text-sm font-semibold text-gray-900">Klaviyo Audit</p>
                <p className="text-xs text-gray-500 mt-1">
                  Email marketing audit from live Klaviyo data: flows, campaigns, segments, forms, and deliverability.
                </p>
              </button>
              <button
                type="button"
                disabled={webAuditsLocked}
                onClick={() => { if (webAuditsLocked) return; setAuditType('web'); setError(''); setStep(1); }}
                aria-disabled={webAuditsLocked}
                title={webAuditsLocked ? 'Web audits are a work in progress' : undefined}
                className={`text-left rounded-xl border-2 p-5 transition-colors ${
                  webAuditsLocked
                    ? 'border-gray-200 bg-gray-50 opacity-70 cursor-not-allowed'
                    : auditType === 'web'
                      ? 'border-brand-primary bg-brand-primary/5'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                }`}
              >
                <div className="flex items-center gap-2 mb-3">
                  <div className={`w-10 h-10 rounded-lg flex items-center justify-center ${auditType === 'web' && !webAuditsLocked ? 'gradient-bg' : 'bg-gray-100'}`}>
                    <Globe className={`w-5 h-5 ${auditType === 'web' && !webAuditsLocked ? 'text-white' : 'text-gray-500'}`} />
                  </div>
                  {webAuditsLocked && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                      Work in progress
                    </span>
                  )}
                </div>
                <p className="text-sm font-semibold text-gray-900">Web Audit</p>
                <p className="text-xs text-gray-500 mt-1">
                  {webAuditsLocked
                    ? 'Web audits are still being built and are not available yet.'
                    : 'Website audit with desktop and mobile screenshots of key pages, plus optional Shopify backend metrics.'}
                </p>
              </button>
            </div>
          </div>
        )}

        {stepKey === 'prospect' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-5 animate-slide-up mx-auto w-full max-w-2xl">
            <h2 className="text-lg font-semibold text-gray-900">Prospect Details</h2>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Select Existing Client</label>
              <ClientSearchSelect
                clients={clients}
                value={form.clientId}
                onSelect={handleClientSelect}
                onClear={() => setForm(prev => ({ ...prev, clientId: '' }))}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="na-company" className="block text-sm font-medium text-gray-700 mb-1">Company Name <span className="text-red-500" aria-hidden>*</span></label>
                <input
                  id="na-company"
                  required
                  aria-required="true"
                  type="text"
                  value={form.companyName}
                  onChange={e => updateField('companyName', e.target.value)}
                  className="w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                  placeholder="Acme Co."
                />
              </div>
              <div>
                <label htmlFor="na-contact" className="block text-sm font-medium text-gray-700 mb-1">Contact Name</label>
                <input
                  id="na-contact"
                  type="text"
                  value={form.clientName}
                  onChange={e => updateField('clientName', e.target.value)}
                  className="w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                  placeholder="John Doe"
                />
              </div>
            </div>

              <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Industry</label>
              <IndustrySelectWithCustom value={form.industry} onValueChange={v => updateField('industry', v)} />
            </div>
          </div>
        )}

        {stepKey === 'web_setup' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-6 animate-slide-up mx-auto w-full max-w-2xl">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Website</h2>
              <p className="text-sm text-gray-500 mt-1 max-w-2xl">
                We capture desktop and mobile screenshots of the pages below. Product, collection, and cart URLs are optional but recommended.
              </p>
            </div>

            <div className="space-y-3">
              <div>
                <label htmlFor="na-website" className="block text-sm font-medium text-gray-700 mb-1">Website URL (homepage) <span className="text-red-500" aria-hidden>*</span></label>
                <div className="relative">
                  <input
                    id="na-website"
                    required
                    aria-required="true"
                    type="url"
                    value={form.websiteUrl}
                    onChange={e => updateField('websiteUrl', e.target.value)}
                    onBlur={() => prefillShopifyDomain(form.websiteUrl)}
                    className="w-full px-3 py-2.5 pr-9 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                    placeholder="https://store.com"
                  />
                  <OpenUrlButton url={form.websiteUrl} label="Open the homepage in a new tab" />
                </div>
                <p className="mt-1.5 text-xs text-gray-500">
                  {detectingPages
                    ? 'Finding the product and collection pages this audit will capture…'
                    : pagesDetected
                      ? 'These are the exact pages this audit will capture. Swap either one below if you would rather use a different page.'
                      : pageDetectFailed
                        ? "We could not read this store's pages automatically. Set the product and collection URLs below, or leave them blank and the capture will try again."
                        : "We'll automatically detect and screenshot the product, collection, and cart pages. Override them below if needed."}
                </p>
              </div>

              {/* Open from the start: these are the pages the audit will
                  capture, not an optional extra to go looking for. */}
              <details className="group border border-gray-200 rounded-lg" open>
                <summary className="cursor-pointer list-none flex items-center justify-between px-3.5 py-2.5 text-sm font-medium text-gray-800 [&::-webkit-details-marker]:hidden">
                  <span>{pagesDetected ? 'Pages this audit will capture' : 'Override detected pages'}</span>
                  <span className="text-xs text-gray-400 font-normal">
                    {detectingPages ? 'Detecting…' : pagesDetected ? 'Editable' : 'Optional'}
                  </span>
                </summary>
                <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-gray-100">
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Product page URL</label>
                    <div className="relative">
                      <input
                        type="url"
                        value={form.productUrl}
                        onChange={e => updateField('productUrl', e.target.value)}
                        className="w-full px-3 py-2 pr-9 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                        placeholder="https://store.com/products/…"
                      />
                      <OpenUrlButton url={form.productUrl} label="Open this product page in a new tab" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Collection page URL</label>
                    <div className="relative">
                      <input
                        type="url"
                        value={form.collectionUrl}
                        onChange={e => updateField('collectionUrl', e.target.value)}
                        className="w-full px-3 py-2 pr-9 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                        placeholder="https://store.com/collections/…"
                      />
                      <OpenUrlButton url={form.collectionUrl} label="Open this collection page in a new tab" />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-gray-600 mb-1">Cart URL</label>
                    <div className="relative">
                      <input
                        type="url"
                        value={form.cartUrl}
                        onChange={e => updateField('cartUrl', e.target.value)}
                        className="w-full px-3 py-2 pr-9 border border-gray-200 rounded-lg text-sm focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                        placeholder="Leave blank to capture the slide-cart drawer"
                      />
                      {/* Usually blank, and then there is nothing to open: the
                          affordance renders itself away. */}
                      <OpenUrlButton url={form.cartUrl} label="Open this cart page in a new tab" />
                    </div>
                    <p className="mt-1 text-xs text-gray-400">
                      Nothing to detect here: the capture adds an item and photographs whatever
                      the theme opens, drawer or page.
                    </p>
                  </div>
                </div>
              </details>
            </div>

            <div className="border-t border-gray-100 pt-5">
              <WebStoreAccess
                clientId={form.clientId}
                companyName={form.companyName}
                websiteUrl={form.websiteUrl}
                shopDomain={form.shopifyDomain}
                onShopDomainChange={v => { updateField('shopifyDomain', v); setDomainVerified(false); }}
                domainVerified={domainVerified}
                ensureClient={ensureClientRecord}
                onConnectedChange={setStoreConnected}
                onCheckingChange={setStoreChecking}
                proceedWithoutStore={proceedWithoutStore}
                onProceedWithoutStoreChange={setProceedWithoutStore}
              />
            </div>
          </div>
        )}

        {stepKey === 'klaviyo_connection' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-5 animate-slide-up mx-auto w-full max-w-2xl">
            <h2 className="text-lg font-semibold text-gray-900">API Connection</h2>
            {hasSavedKlaviyoConnection ? (
              <div className="text-sm text-emerald-800 bg-emerald-50 border border-emerald-100 px-4 py-3 rounded-lg">
                {linkedToConnectors
                  ? 'This client’s Klaviyo comes from ECD Connectors. We’ll use that connection automatically; connect or reconnect it from the client page.'
                  : 'This client is already connected to Klaviyo. We’ll use the saved connection automatically.'}
              </div>
            ) : (
            <div>
                <div className="mb-1 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <label htmlFor="na-klaviyo-key" className="block text-sm font-medium text-gray-700">Klaviyo Private API Key <span className="text-red-500" aria-hidden>*</span></label>
                  <KlaviyoApiKeyHelpTrigger className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-brand-primary transition-colors hover:text-brand-primary-dark hover:underline" />
                </div>
              <input
                id="na-klaviyo-key"
                aria-required="true"
                type="password"
                value={form.apiKey}
                onChange={e => updateField('apiKey', e.target.value)}
                className="w-full px-3 py-2.5 border border-gray-200 rounded-lg text-sm font-mono focus:outline-none focus:border-brand-primary focus:ring-1 focus:ring-brand-primary/20"
                placeholder="pk_xxxxxxxxxxxxxxxxxxxx"
              />
            </div>
            )}
            <div className="bg-blue-50 border border-blue-100 rounded-lg p-4 text-sm text-blue-800">
              <p className="font-medium mb-1">What we'll fetch:</p>
              <ul className="text-xs text-blue-700 space-y-1">
                <li>Account overview and key metrics</li>
                <li>Active flows and their performance</li>
                <li>Recent campaign data</li>
                <li>Segments and list information</li>
                <li>Form performance data</li>
              </ul>
            </div>
          </div>
        )}

        {stepKey === 'attribution' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-5 animate-slide-up mx-auto w-full max-w-2xl">
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Attribution Model</h2>
                <p className="text-sm text-gray-500 mt-1 max-w-2xl">
                  Optional. Upload a screenshot of the client&apos;s Klaviyo attribution settings. It will appear as a dedicated section in the report.
                </p>
              </div>
              <button
                type="button"
                onClick={() => { setError(''); setStep(step + 1); }}
                className="text-sm text-brand-primary font-medium hover:underline whitespace-nowrap"
              >
                Skip this step
              </button>
            </div>
            <ImageUploadZone
              previewUrl={attributionPreviewUrl}
              previewAlt="Attribution model screenshot preview"
              label="Add attribution screenshot"
              onFile={file => setAttributionScreenshot(file)}
              onRemove={
                attributionScreenshot
                  ? () => setAttributionScreenshot(null)
                  : undefined
              }
            />
          </div>
        )}

        {stepKey === 'line_items' && (
          <div className="bg-white rounded-xl p-6 card-shadow space-y-4 animate-slide-up mx-auto w-full max-w-2xl">
            {/* No skip control here. Selecting nothing IS skipping, and this is
                the last step, so the old button incremented past the end of the
                wizard and the view clamped straight back to this screen: it read
                as a broken button rather than a way out. */}
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Line Items</h2>
              <p className="text-sm text-gray-500 mt-1">
                Optional. Select predefined revenue opportunities to include in the report. You can edit their copy and value later in the Line Item Catalog.
              </p>
            </div>

            {revenueTemplates.length > 0 ? (
              <div className="space-y-2">
                {revenueTemplates.map(template => {
                  const checked = form.selectedAddOnSlugs.includes(template.slug);
                  return (
                    <div
                      key={template.id}
                      className={`rounded-lg border px-3 py-2.5 transition-colors ${
                        checked ? 'border-brand-primary/30 bg-brand-primary/5' : 'border-gray-100 bg-white'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 pr-2">
                          <p className="text-sm font-medium text-gray-800">{template.name}</p>
                          {template.description && (
                            <p className="text-xs text-gray-500 mt-0.5">{template.description}</p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            onClick={() => {
                              setForm(prev => {
                                const current = prev.selectedAddOnSlugs;
                                const next = checked
                                  ? current.filter(slug => slug !== template.slug)
                                  : [...current, template.slug];
                                return { ...prev, selectedAddOnSlugs: next };
                              });
                            }}
                            className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors ${checked ? 'bg-brand-primary' : 'bg-gray-200'}`}
                          >
                            <span className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow-sm ring-0 transition-transform ${checked ? 'translate-x-4' : 'translate-x-0'}`} />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-gray-400">No predefined line items available. Add them in the Line Item Catalog.</p>
            )}
          </div>
        )}

        {/* The wizard set this state but never rendered it, so a failed create
            looked like the button doing nothing at all. It sits by the buttons
            rather than at the top, which is off-screen on the later steps. */}
        {error && (
          <div className="mt-6 mx-auto w-full max-w-2xl rounded-lg border border-red-200 bg-red-50 px-4 py-3">
            <p className="text-sm font-medium text-red-800">{error}</p>
          </div>
        )}

        <div className="flex items-center mt-6 mx-auto w-full max-w-2xl">
          {step > 0 ? (
            <button
              onClick={() => { setError(''); setStep(step - 1); }}
              disabled={analyzing}
              className="flex items-center gap-2 px-4 py-2.5 border border-gray-200 text-gray-700 text-sm font-medium rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-40"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
          ) : <span />}
          {step >= steps.length - 1 ? (
            <button
              onClick={() => { void (auditType === 'web' ? createDraftWeb() : createDraftKlaviyo()); }}
              disabled={!canProceed() || analyzing}
              className="ml-auto flex items-center gap-2 px-6 py-2.5 gradient-bg text-white text-sm font-medium rounded-lg hover:opacity-90 transition-opacity disabled:opacity-40"
            >
              {analyzing ? <><Loader2 className="w-4 h-4 animate-spin" /> Creating…</> : <><Sparkles className="w-4 h-4" /> Create audit</>}
            </button>
          ) : (
            <button
              onClick={() => { setStep(step + 1); }}
              disabled={!canProceed() || verifyingWebSetup}
              className="ml-auto flex items-center gap-2 px-6 py-2.5 gradient-bg text-white text-sm font-medium rounded-lg hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {verifyingWebSetup ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Verifying…</>
              ) : (
                <>Continue<ArrowRight className="w-4 h-4" /></>
              )}
            </button>
          )}
        </div>
        {!verifyingWebSetup && !analyzing && blockedReason() && (
          <p className="mt-2 mx-auto w-full max-w-2xl text-right text-xs text-gray-500" role="status">
            {blockedReason()}
          </p>
        )}
      </div>
  );

  if (asModal) return body;

  return (
    <div>
      <TopBar title="New Audit" subtitle="Create a new audit" />
      <div className="animate-fade-in">{body}</div>
    </div>
  );
}
