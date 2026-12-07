-- ============================================================
-- Price Chart: every product used in a costing sheet is SAVED in the
-- Price Chart by the database itself, and kept for good.
--  • Every time a costing sheet is saved (any revision), each product
--    row (Make + Code + Description) is added if it isn't there yet.
--  • Each project's use of it is one purchase-history line (date,
--    quotation reference, unit rate, currency, qty). A newer revision
--    updates its project's line; an older one never overwrites it.
--  • Deleting a row, a sheet or even a project later does NOT remove
--    the product or its history from the Price Chart.
--  • Products already in the costing sheets are added straight away.
-- Needs "price chart" first (it includes "price chart details").
-- Safe to run more than once.
-- ============================================================

-- ---------- columns (incl. "price chart details") ----------
alter table public.price_chart_items
  add column if not exists item_type text,
  add column if not exists wattage text,
  add column if not exists lumen text,
  add column if not exists dimension text,
  add column if not exists cct text,
  add column if not exists housing text,
  add column if not exists diffuser text,
  add column if not exists ip text,
  add column if not exists driver text,
  add column if not exists image_path text,
  add column if not exists description text;

alter table public.price_chart_purchases
  add column if not exists product_key text,
  alter column item_id drop not null;

alter table public.price_chart_purchases drop constraint if exists price_chart_purchases_one_product;
alter table public.price_chart_purchases add constraint price_chart_purchases_one_product
  check (item_id is not null or product_key is not null);
create index if not exists price_chart_purchases_key on public.price_chart_purchases (product_key);

alter table public.price_chart_items
  add column if not exists product_key text,
  add column if not exists source text not null default 'manual';
create unique index if not exists price_chart_items_key on public.price_chart_items (product_key);

alter table public.price_chart_purchases
  add column if not exists sheet_id uuid,
  add column if not exists sheet_item_id text,
  add column if not exists project_id uuid,
  add column if not exists project_name text,
  add column if not exists rev_no int,
  add column if not exists currency text,
  add column if not exists auto boolean not null default false;
create unique index if not exists price_chart_purchases_sheet_line
  on public.price_chart_purchases (item_id, project_id, sheet_item_id);

-- ---------- helpers ----------
create or replace function public.pc_clean(v text)
returns text language sql immutable as $$
  select nullif(regexp_replace(btrim(coalesce(v, '')), '\s+', ' ', 'g'), '');
$$;

create or replace function public.pc_num(v text)
returns numeric language sql immutable as $$
  select case when replace(btrim(coalesce(v, '')), ',', '') ~ '^-?\d*\.?\d+$'
              then replace(btrim(v), ',', '')::numeric end;
$$;

-- ---------- copy one sheet's products into the Price Chart ----------
create or replace function public.price_chart_capture_sheet(s public.costing_sheets)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  r jsonb;
  n int := 0;
  v_make text; v_code text; v_model text; v_desc text; v_key text;
  v_item uuid;
  v_rev int;
  cat public.costing_items%rowtype;
begin
  if s.items is null or jsonb_typeof(s.items) <> 'array' then return; end if;
  v_rev := case when s.revision ~* '^\s*R\d+\s*$' then substring(s.revision from '\d+')::int else -1 end;

  for r in select * from jsonb_array_elements(s.items) loop
    n := n + 1;
    begin
      v_make  := pc_clean(r->>'make');
      v_code  := pc_clean(r->>'code');
      v_model := pc_clean(r->>'model');
      v_desc  := pc_clean(r->>'description');
      -- a product row = it names something
      if v_make is null and v_code is null and v_model is null and v_desc is null
         and pc_clean(r->>'oem_code') is null and pc_clean(r->>'make_oem') is null then
        continue;
      end if;
      v_key := lower(coalesce(v_make, '')) || '|' || lower(coalesce(v_code, '')) || '|' || lower(coalesce(v_desc, ''));

      cat := null;
      if v_code is not null then
        select * into cat from costing_items where lower(btrim(code)) = lower(v_code) limit 1;
      end if;

      insert into price_chart_items as p
        (product_key, source, make, code, model, item_type, wattage, lumen, dimension, cct,
         housing, diffuser, ip, driver, image_path, description, created_by)
      values
        (v_key, 'sheet', v_make, v_code, coalesce(v_model, pc_clean(cat.model)), pc_clean(cat.item_type),
         pc_clean(r->'spec'->>'wattage'), pc_clean(r->'spec'->>'lumen'), pc_clean(r->'spec'->>'dimension'),
         pc_clean(r->'spec'->>'cct'), pc_clean(cat.housing), pc_clean(cat.diffuser),
         pc_clean(r->'spec'->>'ip'), pc_clean(r->'spec'->>'driver'),
         coalesce(pc_clean(r->>'image_path'), pc_clean(cat.image_path)), v_desc, s.created_by)
      on conflict (product_key) do update set
        -- only fill what is still empty: changes made on the Price Chart stay
        model      = coalesce(p.model, excluded.model),
        item_type  = coalesce(p.item_type, excluded.item_type),
        wattage    = coalesce(p.wattage, excluded.wattage),
        lumen      = coalesce(p.lumen, excluded.lumen),
        dimension  = coalesce(p.dimension, excluded.dimension),
        cct        = coalesce(p.cct, excluded.cct),
        housing    = coalesce(p.housing, excluded.housing),
        diffuser   = coalesce(p.diffuser, excluded.diffuser),
        ip         = coalesce(p.ip, excluded.ip),
        driver     = coalesce(p.driver, excluded.driver),
        image_path = coalesce(p.image_path, excluded.image_path)
      returning p.id into v_item;

      insert into price_chart_purchases as h
        (item_id, auto, sheet_id, sheet_item_id, project_id, project_name, rev_no,
         purchase_date, quotation_ref, unit_rate, currency, qty, created_by)
      values
        (v_item, true, s.id, coalesce(pc_clean(r->>'id'), 'row' || n), s.project_id, pc_clean(s.project_name), v_rev,
         coalesce(s.quotation_date, s.updated_at::date, s.created_at::date),
         pc_clean(concat_ws(' ', pc_clean(s.quotation_no), pc_clean(s.revision))),
         pc_num(r->>'offer_price'), coalesce(pc_clean(r->>'offer_currency'), 'AED'), pc_num(r->>'qty'), s.created_by)
      on conflict (item_id, project_id, sheet_item_id) do update set
        sheet_id = excluded.sheet_id, project_name = excluded.project_name, rev_no = excluded.rev_no,
        purchase_date = excluded.purchase_date, quotation_ref = excluded.quotation_ref,
        unit_rate = excluded.unit_rate, currency = excluded.currency, qty = excluded.qty
      where coalesce(h.rev_no, -1) <= coalesce(excluded.rev_no, -1); -- an older revision never overwrites a newer one
    exception when others then
      -- never stop a costing sheet from saving; the Price Chart page re-checks every sheet when opened
      raise warning 'price chart: row % of sheet % skipped: %', n, s.id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function public.price_chart_capture_sheet(public.costing_sheets) from public, anon, authenticated;

-- ---------- on every costing sheet save ----------
create or replace function public.price_chart_capture_trg()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.price_chart_capture_sheet(new);
  return new;
end;
$$;
drop trigger if exists price_chart_capture on public.costing_sheets;
create trigger price_chart_capture after insert or update on public.costing_sheets
  for each row execute function public.price_chart_capture_trg();

-- ---------- re-check every sheet (the Price Chart page calls this when opened) ----------
create or replace function public.price_chart_sync()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare s public.costing_sheets;
begin
  if not public.has_costing_access() then return; end if;
  for s in select * from costing_sheets order by created_at loop
    perform public.price_chart_capture_sheet(s);
  end loop;
end;
$$;
revoke all on function public.price_chart_sync() from public, anon;
grant execute on function public.price_chart_sync() to authenticated;

-- ---------- add everything already in the costing sheets ----------
do $$
declare s public.costing_sheets;
begin
  for s in select * from public.costing_sheets order by created_at loop
    perform public.price_chart_capture_sheet(s);
  end loop;
end $$;

-- history typed earlier on the Price Chart for a costing-sheet product
update public.price_chart_purchases h set item_id = p.id
from public.price_chart_items p
where h.item_id is null and h.product_key = 'auto:' || p.product_key;

-- Shows the result
select
  (select count(*) from public.price_chart_items where source = 'sheet') as products_from_costing_sheets,
  (select count(*) from public.price_chart_purchases where auto) as history_lines_from_costing_sheets;
