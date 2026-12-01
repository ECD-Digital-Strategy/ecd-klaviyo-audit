import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, Save } from 'lucide-react';
import TopBar from '../components/layout/TopBar';
import { KlaviyoApiKeyHelpTrigger } from '../components/klaviyo/KlaviyoApiKeyHelpModal';
import { IndustrySelectWithCustom } from '../components/ui/IndustrySelect';
import Button from '../components/ui/Button';
import { Field, Input, Textarea } from '../components/ui/Field';
import { useModalControls, useModalDirty } from '../components/ui/modal-context';
import { useAuth } from '../contexts/AuthContext';
import { createClient, ensureClientCreator, findClientByCompanyName, updateClient } from '../lib/db';
import { validateClientField, validateClientForm, type ClientFormErrors, type ClientFormFields } from '../lib/client-form';

import { supabase } from '../lib/supabase';
import { linkConnectorsBrand, matchConnectorsBrand, type ConnectorsBrand } from '../lib/connectors';

type NewClientProps = { asModal?: boolean };

const EMPTY = {
  name: '',
  company_name: '',
  email: '',
  industry: '',
  notes: '',
  website_url: '',
  api_key: '',
};

type FormState = typeof EMPTY;

export default function NewClient({ asModal }: NewClientProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const modal = useModalControls();
  const [form, setForm] = useState<FormState>(EMPTY);
  const [errors, setErrors] = useState<ClientFormErrors>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');
  // The ECD Connectors brand on this website, if exactly one. Its Klaviyo comes from ECD Connectors, so no key is
  // pasted for it; the new client is linked to it on save.
  const [brandMatch, setBrandMatch] = useState<ConnectorsBrand | null>(null);
  const matchedFor = useRef('');

  // Anything typed: closing the popup now asks before throwing it away.
  const dirty = !saved && Object.values(form).some(v => v.trim() !== '');
  useModalDirty(dirty);

  const updateField = (field: keyof FormState, value: string) => {
    setForm(prev => ({ ...prev, [field]: value }));
    // Once a field has shown an error, re-check it as they type so it clears
    // the moment it is right.
    if (field in errors) {
      setErrors(prev => ({ ...prev, [field]: validateClientField(field as keyof ClientFormFields, value) }));
    }
  };

  /** Look the website up in ECD Connectors when they leave the field. Best effort: no answer keeps the key field. */
  const lookUpBrand = (website: string) => {
    const url = website.trim();
    if (url === matchedFor.current) return;
    matchedFor.current = url;
    if (!url) {
      setBrandMatch(null);
      return;
    }
    matchConnectorsBrand(url)
      .then(found => {
        if (matchedFor.current !== url) return;
        setBrandMatch(found);
        if (found) setForm(prev => ({ ...prev, api_key: '' }));
      })
      .catch(() => { if (matchedFor.current === url) setBrandMatch(null); });
  };

  /** Checked when they leave a field: not while typing, not only on save. */
  const checkField = (field: keyof ClientFormFields) => {
    const message = validateClientField(field, form[field]);
    setErrors(prev => ({ ...prev, [field]: message }));
  };

  const leave = () => {
    if (modal) modal.requestClose();
    else navigate('/clients');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    const found = validateClientForm(form);
    setErrors(found);
    if (Object.values(found).some(Boolean)) return;
    try {
      setSaving(true);
      const companyName = form.company_name.trim();
      const apiKey = brandMatch ? '' : form.api_key.trim();
      const existing = await findClientByCompanyName(companyName);
      if (existing) {
        throw new Error(`A client named “${existing.company_name}” already exists. Open that client to run a new audit.`);
      }
      const payload = await ensureClientCreator(user, {
        name: form.name.trim() || companyName,
        company_name: companyName,
        email: form.email.trim(),
        website_url: form.website_url.trim(),
        industry: form.industry,
        esp_platform: 'Klaviyo',
        api_key_placeholder: '',
        notes: form.notes.trim(),
      });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let created = await createClient(payload as any);

      if (apiKey) {
        try {
          const { data, error: fnErr } = await supabase.functions.invoke('klaviyo_connect_client', {
            body: { client_id: created.id, api_key: apiKey },
          });
          if (fnErr) throw fnErr;
          if (data?.ok !== true) throw new Error(data?.error?.message ?? 'Failed to connect Klaviyo');

          const klaviyoWebsite = typeof data?.account?.websiteUrl === 'string' ? data.account.websiteUrl : '';
          if (klaviyoWebsite.trim() && !created.website_url?.trim()) {
            created = await updateClient(created.id, { website_url: klaviyoWebsite });
          }
        } catch (connectErr) {
          // Best-effort rollback so we don't leave behind disconnected clients.
          try {
            await supabase.from('clients').delete().eq('id', created.id);
          } catch {
            // ignore rollback failures
          }
          throw connectErr;
        }
      }

      if (brandMatch) {
        // Non-fatal: the client exists either way, and its page can pick the brand again.
        await linkConnectorsBrand(created.id, brandMatch.id).catch(() => undefined);
      }

      setSaved(true);
      navigate('/clients');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create client');
    } finally {
      setSaving(false);
    }
  };

  const body = (
    <div className={asModal ? 'p-5' : 'p-4 md:p-8 max-w-3xl'}>
      {!asModal && (
        <button
          type="button"
          onClick={leave}
          className="flex items-center gap-1.5 text-sm text-gray-500 hover:text-gray-700 mb-6 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Clients
        </button>
      )}

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <div className="bg-white rounded-xl p-6 card-shadow space-y-5">
          <h2 className="text-base font-semibold text-gray-900">Client Information</h2>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field label="Company Name" required error={errors.company_name}>
              {p => (
                <Input
                  {...p}
                  type="text"
                  value={form.company_name}
                  onChange={e => updateField('company_name', e.target.value)}
                  onBlur={() => checkField('company_name')}
                  placeholder="Acme Co."
                  autoComplete="organization"
                />
              )}
            </Field>
            <div>
              <span className="mb-1 block text-sm font-medium text-gray-700">Industry</span>
              <IndustrySelectWithCustom value={form.industry} onValueChange={v => updateField('industry', v)} />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <Field
              label="Contact Name"
              hint="Defaults to the company name if left blank. Used as the recipient name on proposals."
            >
              {p => (
                <Input
                  {...p}
                  type="text"
                  value={form.name}
                  onChange={e => updateField('name', e.target.value)}
                  placeholder="Jane Smith"
                  autoComplete="name"
                />
              )}
            </Field>
            <Field
              label="Contact Email"
              error={errors.email}
              hint="Used as the default recipient when sending proposals to this client."
            >
              {p => (
                <Input
                  {...p}
                  type="email"
                  value={form.email}
                  onChange={e => updateField('email', e.target.value)}
                  onBlur={() => checkField('email')}
                  placeholder="jane@company.com"
                  autoComplete="email"
                />
              )}
            </Field>
          </div>

          <Field
            label="Website URL"
            error={errors.website_url}
            hint="Used for the client favicon across the app. Klaviyo can fill this in when you connect an API key below, but add it here if their Klaviyo account has no website on file."
          >
            {p => (
              <Input
                {...p}
                type="text"
                inputMode="url"
                value={form.website_url}
                onChange={e => updateField('website_url', e.target.value)}
                onBlur={() => {
                  checkField('website_url');
                  lookUpBrand(form.website_url);
                }}
                placeholder="acme.com"
                autoComplete="url"
              />
            )}
          </Field>

          <Field label="Notes">
            {p => (
              <Textarea
                {...p}
                value={form.notes}
                onChange={e => updateField('notes', e.target.value)}
                rows={3}
                placeholder="Any relevant notes about this client..."
              />
            )}
          </Field>
        </div>

        {brandMatch ? (
          <div className="bg-white rounded-xl p-6 card-shadow">
            <h2 className="text-base font-semibold text-gray-900">API Connection</h2>
            <p className="text-sm text-gray-500 mt-1">
              <span className="font-medium text-gray-900">{brandMatch.name}</span> is in ECD Connectors, so its Klaviyo and
              Shopify come from there and no key is pasted here. The client is linked to it when you save; connect or
              reconnect Klaviyo from the client page.
            </p>
          </div>
        ) : (
        <div className="bg-white rounded-xl p-6 card-shadow">
          <h2 className="text-base font-semibold text-gray-900">
            API Connection <span className="font-normal text-gray-400">(optional)</span>
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Connect a Klaviyo Private API key to run audits for this client, or skip it to just track proposals
            or other non-audit work. You can connect Klaviyo later from the client page.
          </p>
          <Field
            className="mt-4"
            label="Klaviyo Private API Key"
            error={errors.api_key}
            aside={
              <KlaviyoApiKeyHelpTrigger className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-brand-primary transition-colors hover:text-brand-primary-dark hover:underline" />
            }
          >
            {p => (
              <Input
                {...p}
                type="password"
                value={form.api_key}
                onChange={e => updateField('api_key', e.target.value)}
                onBlur={() => checkField('api_key')}
                className="font-mono"
                placeholder="pk_... (optional)"
                autoComplete="off"
              />
            )}
          </Field>
        </div>
        )}

        <div className="flex flex-wrap items-center justify-end gap-3">
          {error && (
            <div role="alert" className="mr-auto text-sm text-red-600 bg-red-50 px-4 py-2.5 rounded-lg">
              {error}
            </div>
          )}
          <Button variant="ghost" onClick={leave}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} loadingText="Saving…" icon={<Save className="w-4 h-4" />}>
            Save Client
          </Button>
        </div>
      </form>
    </div>
  );

  if (asModal) return body;

  return (
    <div>
      <TopBar title="Add Client" subtitle="Create a new client profile" />
      <div className="animate-fade-in">{body}</div>
    </div>
  );
}
