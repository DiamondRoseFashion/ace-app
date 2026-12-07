-- ============================================================
-- Price Chart (sidebar): one row per product
--   Sl No, Make, Model, Code, Price
-- and under each product its Purchase history
--   Date, Quotation reference, Unit rate, Qty
-- Same access as costing sheets (admin + costing_access people).
-- Safe to run more than once.
-- ============================================================
create table if not exists public.price_chart_items (
  id uuid primary key default gen_random_uuid(),
  make text,
  model text,
  code text,
  price numeric(14,2),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.price_chart_purchases (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.price_chart_items(id) on delete cascade,
  purchase_date date,
  quotation_ref text,
  unit_rate numeric(14,2),
  qty numeric(14,2),
  created_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists price_chart_purchases_item on public.price_chart_purchases (item_id);

alter table public.price_chart_items enable row level security;
alter table public.price_chart_purchases enable row level security;

drop policy if exists "costing access" on public.price_chart_items;
create policy "costing access" on public.price_chart_items for all
  using (public.has_costing_access()) with check (public.has_costing_access());

drop policy if exists "costing access" on public.price_chart_purchases;
create policy "costing access" on public.price_chart_purchases for all
  using (public.has_costing_access()) with check (public.has_costing_access());

-- Shows it's ready (0 the first time)
select count(*) as products_in_price_chart from public.price_chart_items;
