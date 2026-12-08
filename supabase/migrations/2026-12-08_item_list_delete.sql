-- ============================================================
-- Item List: Delete
--  • Items from the costing sheets are HIDDEN when deleted (their
--    purchase history stays in the database), so the automatic adding
--    doesn't bring them straight back.
--  • A deleted item comes back by itself if it is used again in a
--    new costing sheet line, so no new product is ever lost.
--  • Items added by hand, and product-list codes not used in a sheet
--    yet, are removed for good (that is done from the page).
-- Needs "price chart capture" first. Safe to run more than once.
-- ============================================================
alter table public.price_chart_items
  add column if not exists deleted_at timestamptz,
  add column if not exists deleted_by uuid references public.profiles(id) on delete set null;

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
  v_new boolean;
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
      where coalesce(h.rev_no, -1) <= coalesce(excluded.rev_no, -1) -- an older revision never overwrites a newer one
      returning (xmax = 0) into v_new;

      -- a deleted item comes back when it is used in a NEW costing sheet line
      if v_new then
        update price_chart_items set deleted_at = null, deleted_by = null
        where id = v_item and deleted_at is not null;
      end if;
    exception when others then
      -- never stop a costing sheet from saving; the Price Chart page re-checks every sheet when opened
      raise warning 'price chart: row % of sheet % skipped: %', n, s.id, sqlerrm;
    end;
  end loop;
end;
$$;
revoke all on function public.price_chart_capture_sheet(public.costing_sheets) from public, anon, authenticated;

-- Shows it's ready
select count(*) filter (where deleted_at is null) as items_shown,
       count(*) filter (where deleted_at is not null) as items_deleted
from public.price_chart_items;
