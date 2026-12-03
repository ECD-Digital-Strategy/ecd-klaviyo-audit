-- Proposal lines carry a quantity for Chronos (Emil, 2026-12-03; Zak: "add a fifth field, units, on each feed line, as a
-- plain number (20 web hours -> units: 20)"). Set by the proposal assistant for unit-based catalog items (web hours,
-- flows, pages, launches); null otherwise. The feed below is the live crm_proposal_feed plus the one 'units' line.

alter table public.proposal_line_items add column if not exists units numeric check (units is null or units > 0);
comment on column public.proposal_line_items.units is 'Quantity the line sells in its catalog item''s unit (e.g. 20 web hours); null when the item has no unit.';

create or replace function public.crm_proposal_feed(p_key text)
 returns jsonb
 language plpgsql
 stable security definer
 set search_path to 'public'
as $function$
begin
  if p_key is null
     or encode(sha256(convert_to(p_key, 'UTF8')), 'hex')
        <> '5e292481aa9f258585fe2292c57888874c090849d8122b90cf4e30fb4f507e3c' then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return jsonb_build_object(
    'proposals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id,
        'proposal_number', p.proposal_number,
        'title', p.title,
        'status', p.status,
        'client_id', p.client_id,
        'created_at', p.created_at,
        'sent_at', p.sent_at,
        'first_viewed_at', p.first_viewed_at,
        'last_client_view_at', v.last_at,
        'client_view_count', coalesce(v.n, 0),
        'client_signed_at', p.client_signed_at,
        'won_at', p.won_at,
        'lost_at', p.lost_at,
        'lost_reason', p.lost_reason,
        'valid_until', p.valid_until,
        'updated_at', p.updated_at
      ) order by p.created_at)
      from proposals p
      left join lateral (
        select max(e.created_at) as last_at, count(*) as n
        from proposal_events e
        where e.proposal_id = p.id and e.event_type = 'viewed' and e.actor = 'client'
      ) v on true
    ), '[]'::jsonb),
    'clients', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'company_name', c.company_name,
        'website_url', c.website_url,
        'hubspot_company_id', c.hubspot_company_id
      ) order by c.created_at)
      from clients c
    ), '[]'::jsonb),
    'fee_lines', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', li.id,
        'proposal_id', li.proposal_id,
        'display_order', li.display_order,
        'created_at', li.created_at,
        'name', li.name,
        'description', li.description,
        'template_slug', li.template_slug,
        'xero_service_key', li.xero_service_key,
        'one_time_price', li.one_time_price,
        'one_time_label', li.one_time_label,
        'monthly_price', li.monthly_price,
        'monthly_label', li.monthly_label,
        'xero_item_one_time', li.xero_item_one_time,
        'xero_item_monthly', li.xero_item_monthly,
        'optional', li.optional,
        'client_selected', li.client_selected,
        -- ECD Hub 0457 (Chronos line item matching, slice 2 of 5): the line's catalog pick, read by sales.proposal_prices_upsert
        'chronos_item_key', li.catalog_item_key,
        'chronos_template_version', li.template_version_id,
        'ad_spend_band', li.option_key,
        'custom_reason', li.custom_reason,
        -- Hub line item matching follow-up (Zak, 2026-12-03): the quantity, a plain number; anything else is ignored
        'units', li.units
      ) order by li.proposal_id, li.display_order, li.created_at)
      from proposal_line_items li
      -- An optional line the client did not take when signing was never sold.
      where not (li.optional and li.client_selected is false)
    ), '[]'::jsonb),
    'money', coalesce((
      select jsonb_agg(jsonb_build_object(
        'proposal_id', p.id,
        'discount_type', p.discount_type,
        'discount_value', p.discount_value,
        'discount_applies_to', p.discount_applies_to,
        'discount_label', p.discount_label,
        'countersigned_at', p.countersigned_at,
        'xero_invoiced_at', p.xero_invoiced_at,
        'xero_invoice_number', p.xero_invoice_number,
        'xero_invoices', coalesce((
          select jsonb_agg(jsonb_build_object(
            'kind', i->>'kind', 'id', i->>'id', 'number', i->>'number', 'status', i->>'status',
            'date', i->>'date', 'due_date', i->>'due_date', 'total', i->'total'
          ) order by o)
          from jsonb_array_elements(case when jsonb_typeof(p.xero_invoices) = 'array' then p.xero_invoices else '[]'::jsonb end)
               with ordinality as x(i, o)
        ), '[]'::jsonb),
        'signed_totals', s.totals,
        'signed_totals_at', s.at,
        'payment_terms', coalesce((
          select jsonb_agg(jsonb_build_object('title', b->>'title', 'content', b->>'content') order by o)
          from jsonb_array_elements(case when jsonb_typeof(p.content_blocks) = 'array' then p.content_blocks else '[]'::jsonb end)
               with ordinality as e(b, o)
          where coalesce(b->>'title', '') ~* '(payment|fee|billing|invoic|pricing|\mterms\M|timeline)'
        ), '[]'::jsonb)
      ) order by p.created_at)
      from proposals p
      -- The totals proposal_sign recomputed server-side and froze into the client's signing event.
      left join lateral (
        select e.metadata->'totals' as totals, e.created_at as at
        from proposal_events e
        where e.proposal_id = p.id and e.event_type = 'signed' and e.actor = 'client'
          and jsonb_typeof(e.metadata->'totals') = 'object'
        order by e.created_at desc
        limit 1
      ) s on true
    ), '[]'::jsonb)
  );
end;
$function$;
