/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';
import { looksLikeWebsite, validateClientField, validateClientForm } from './client-form';

describe('looksLikeWebsite', () => {
  it('accepts common forms', () => {
    for (const v of ['acme.com', 'www.acme.co.uk', 'https://acme.com/shop', 'http://shop.acme.io']) {
      expect(looksLikeWebsite(v)).toBe(true);
    }
  });
  it('rejects text that is not an address', () => {
    for (const v of ['not a url at all', 'acme', 'acme.', 'https://', '']) {
      expect(looksLikeWebsite(v)).toBe(false);
    }
  });
});

describe('validateClientField', () => {
  it('treats a company name of only spaces as empty', () => {
    expect(validateClientField('company_name', '   ')).toBeTruthy();
    expect(validateClientField('company_name', ' Acme ')).toBeUndefined();
  });
  it('lets optional fields stay empty', () => {
    expect(validateClientField('email', '')).toBeUndefined();
    expect(validateClientField('website_url', '  ')).toBeUndefined();
    expect(validateClientField('api_key', '')).toBeUndefined();
  });
  it('checks email and key formats when given', () => {
    expect(validateClientField('email', 'jane@')).toBeTruthy();
    expect(validateClientField('email', 'jane@acme.com')).toBeUndefined();
    expect(validateClientField('api_key', 'abc')).toBeTruthy();
    expect(validateClientField('api_key', 'pk_0123456789abcdef')).toBeUndefined();
  });
});

describe('validateClientForm', () => {
  it('returns only the fields with problems', () => {
    expect(validateClientForm({ company_name: '', email: 'x', website_url: 'acme.com', api_key: '' })).toEqual({
      company_name: 'Add the company name.',
      email: 'Enter a full email address, like jane@company.com.',
    });
  });
});
