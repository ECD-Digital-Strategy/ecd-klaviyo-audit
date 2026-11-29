/** Checks for the Add Client form, shared by the field-by-field (on blur) and
 * the on-save validation so both say the same thing. */

export type ClientFormFields = {
  company_name: string;
  email: string;
  website_url: string;
  api_key: string;
};

export type ClientFormErrors = Partial<Record<keyof ClientFormFields, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** "acme.com", "www.acme.com", "https://acme.com/shop": a host with a dot and no spaces. */
export function looksLikeWebsite(raw: string): boolean {
  const value = raw.trim();
  if (!value || /\s/.test(value)) return false;
  try {
    const url = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`);
    return /^[^.]+\.[a-z0-9-]{2,}/i.test(url.hostname) && !url.hostname.endsWith('.');
  } catch {
    return false;
  }
}

export function validateClientField(field: keyof ClientFormFields, value: string): string | undefined {
  const v = value.trim();
  switch (field) {
    case 'company_name':
      return v ? undefined : 'Add the company name.';
    case 'email':
      return !v || EMAIL_RE.test(v) ? undefined : 'Enter a full email address, like jane@company.com.';
    case 'website_url':
      return !v || looksLikeWebsite(v) ? undefined : 'Enter a website address, like acme.com.';
    case 'api_key':
      return !v || /^pk_[A-Za-z0-9]{10,}$/.test(v)
        ? undefined
        : 'That does not look like a private API key. Klaviyo private keys start with pk_.';
  }
}

export function validateClientForm(form: ClientFormFields): ClientFormErrors {
  const errors: ClientFormErrors = {};
  for (const field of Object.keys(form) as (keyof ClientFormFields)[]) {
    const error = validateClientField(field, form[field]);
    if (error) errors[field] = error;
  }
  return errors;
}
