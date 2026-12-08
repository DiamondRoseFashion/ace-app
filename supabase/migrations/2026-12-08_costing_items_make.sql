-- ============================================================
-- Price Chart: products from the "Create an item" list get a Make
-- (so it can be filled in with Edit on the Price Chart).
-- Safe to run more than once.
-- ============================================================
alter table public.costing_items add column if not exists make text;

select count(*) as items_in_product_list from public.costing_items;
