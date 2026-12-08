-- ============================================================
-- Item List ⇄ costing sheet: one-time move
-- Products made with "＋ Add product" on the Item List are added to the
-- costing sheet product list ("Create an item"), so their Code appears in
-- the costing sheet Code dropdown. From now on the app keeps them linked.
--  • One Code = one product: a code already in the product list is NOT
--    joined – those are listed at the end so you can decide.
--  • Products without a Code can't go in the dropdown – listed too.
--  • Rows already in costing sheets are not touched.
-- Safe to run more than once.
-- ============================================================
alter table public.costing_items add column if not exists make text;
-- a product added by hand points to ITS product-list entry
alter table public.price_chart_items
  add column if not exists catalog_id uuid references public.costing_items(id) on delete set null;

insert into public.costing_items
  (code, make, model, item_type, housing, diffuser, image_path, wattages, lumens, dimensions, ccts, ips, created_by)
select distinct on (lower(btrim(p.code)))
  btrim(p.code), p.make, p.model, p.item_type, p.housing, p.diffuser, p.image_path,
  case when nullif(btrim(p.wattage), '') is null then '{}' else array[btrim(p.wattage)] end,
  case when nullif(btrim(p.lumen), '') is null then '{}' else array[btrim(p.lumen)] end,
  case when nullif(btrim(p.dimension), '') is null then '{}' else array[btrim(p.dimension)] end,
  case when nullif(btrim(p.cct), '') is null then '{}' else array[btrim(p.cct)] end,
  case when nullif(btrim(p.ip), '') is null then '{}' else array[btrim(p.ip)] end,
  p.created_by
from public.price_chart_items p
where p.source = 'manual' and p.deleted_at is null and nullif(btrim(p.code), '') is not null
  and not exists (select 1 from public.costing_items c where lower(btrim(c.code)) = lower(btrim(p.code)))
order by lower(btrim(p.code)), p.created_at;

-- link each moved product to its entry (same Code and same Model)
update public.price_chart_items p set catalog_id = c.id
from public.costing_items c
where p.source = 'manual' and p.catalog_id is null and p.deleted_at is null
  and lower(btrim(c.code)) = lower(btrim(p.code))
  and lower(coalesce(btrim(c.model), '')) = lower(coalesce(btrim(p.model), ''));

-- Products added by hand that still need your decision (empty = all done)
select p.make, p.code, p.model,
       case when nullif(btrim(p.code), '') is null then 'No Code – add a Code with Edit'
            else 'Code already in the product list – change the Code with Edit if it is a different product' end as note
from public.price_chart_items p
where p.source = 'manual' and p.deleted_at is null and p.catalog_id is null
  and (nullif(btrim(p.code), '') is null
       or exists (select 1 from public.costing_items c
                  where lower(btrim(c.code)) = lower(btrim(p.code))
                    and lower(coalesce(btrim(c.model), '')) <> lower(coalesce(btrim(p.model), ''))));
