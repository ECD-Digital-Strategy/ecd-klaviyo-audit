// A client's ECD Connectors brand and its Klaviyo and Shopify connections there, through the connectors_client edge
// function. Existing clients' Klaviyo and Shopify credentials live in ECD Connectors; prospects and companies it
// doesn't hold keep a pasted key or a stored store connection. No token ever reaches the browser.
import { supabase } from './supabase';

/** ECD Connectors itself, where a store or a Klaviyo account is connected by hand. */
export const ECD_CONNECTORS_URL = 'https://connectors.ecdigitalstrategy.com';

export type ConnectorsBrand = {
  id: string;
  name: string;
  website: string | null;
  status: string;
  /** The brand's connection status as ECD Connectors lists it, or null without one. */
  klaviyo: string | null;
  shopify: string | null;
};

export type ConnectionStanding =
  | { state: 'working' | 'needs_attention' | 'not_connected'; status: string | null; name: string | null; shopDomain: string | null; scopes: string[] }
  | { error: string };

export type ClientConnectors = {
  linked: { brand_id: string; brand_name: string | null; website?: string | null } | null;
  /** Linked just now, by the website. */
  auto_linked: boolean;
  /** Why nothing is linked, or what went wrong, in words. */
  note: string | null;
  klaviyo?: ConnectionStanding | null;
  shopify?: ConnectionStanding | null;
  /** Flags set because a connection is working. */
  flags?: { klaviyo_connected?: boolean; shopify_connected?: boolean };
};

async function call<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('connectors_client', { body });
  if (error) throw error;
  if (data?.ok !== true) throw new Error(data?.error?.message ?? 'ECD Connectors could not be reached.');
  return data as T;
}

/** The client's link (made now when one brand has its website and it is not a prospect) and its two connections. */
export function clientConnectors(clientId: string): Promise<ClientConnectors> {
  return call<ClientConnectors>({ action: 'status', client_id: clientId });
}

/** The same, answering in note why nothing was linked. */
export function findConnectorsBrand(clientId: string): Promise<ClientConnectors> {
  return call<ClientConnectors>({ action: 'find', client_id: clientId });
}

/** Pick, change or clear (null) the client's brand. */
export function linkConnectorsBrand(clientId: string, brandId: string | null): Promise<ClientConnectors> {
  return call<ClientConnectors>({ action: 'link', client_id: clientId, brand_id: brandId });
}

/** Every ECD Connectors brand, by name. */
export async function listConnectorsBrands(): Promise<ConnectorsBrand[]> {
  return (await call<{ brands: ConnectorsBrand[] }>({ action: 'brands' })).brands;
}

/** The one brand on this website, for a client not saved yet, or null. */
export async function matchConnectorsBrand(websiteUrl: string): Promise<ConnectorsBrand | null> {
  return (await call<{ brand: ConnectorsBrand | null }>({ action: 'match', website_url: websiteUrl })).brand;
}

/** A one-time page (7 days) where someone at the brand signs in to Klaviyo. Making one withdraws earlier ones. */
export function klaviyoConnectLink(clientId: string): Promise<{ url: string; expires_at: string }> {
  return call<{ url: string; expires_at: string }>({ action: 'connect_link', client_id: clientId });
}

/** A connection's state in words, as ECD Connectors' screens say it. */
export function standingLabel(s: ConnectionStanding | null | undefined): string {
  if (!s) return 'Unknown';
  if ('error' in s) return 'Could not check';
  if (s.state === 'working') return 'Working';
  if (s.state === 'needs_attention') return 'Needs attention';
  return 'Not connected';
}
