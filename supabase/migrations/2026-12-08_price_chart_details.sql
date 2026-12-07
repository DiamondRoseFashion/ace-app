-- ============================================================
-- Price Chart: same headings as the costing item pop-up
--  • products added by hand get Type, Wattage, Lumen, Dimension,
--    CCT, Housing, Diffuser, IP, LED Driver, Image and Description
--  • purchase history can also be added to products that come from
--    the costing sheets (product_key instead of item_id)
-- Safe to run more than once.
-- ============================================================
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

-- Shows it's ready
select count(*) as products_added_by_hand from public.price_chart_items;
