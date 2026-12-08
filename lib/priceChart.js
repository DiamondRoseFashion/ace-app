// Price Chart: the product list.
//  1. Saved products (price_chart_items). Every product used in a costing
//     sheet is saved there BY THE DATABASE whenever a sheet is saved
//     (see the "price chart capture" update), and kept for good, even if
//     the row, sheet or project is deleted later. Products added by hand
//     are saved there too.
//  2. Product-list codes ("Create an item") not used in a sheet yet.
// Purchase history lines are attached to their product.
import { buildDescription, VARIANT_FIELDS } from './costingItems';

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const low = (v) => clean(v).toLowerCase();
const numOrNull = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};
const FIELDS = ['make', 'code', 'model', 'item_type', 'wattage', 'lumen', 'dimension', 'cct', 'housing', 'diffuser', 'ip', 'driver', 'image_path', 'description'];

export function buildProducts({ items = [], catalog = [], purchases = [] }) {
  const products = new Map();

  for (const it of items) {
    if (it.deleted_at) continue; // deleted on the Item List (kept in the database)
    const p = { key: `pc:${it.id}`, id: it.id, source: it.source === 'sheet' ? 'sheet' : 'manual', catalogId: it.catalog_id || null, history: [], ownPrice: numOrNull(it.price) };
    for (const f of FIELDS) p[f] = clean(it[f]);
    products.set(p.key, p);
  }

  const usedCodes = new Set(items.map((x) => low(x.code)).filter(Boolean));
  for (const c of catalog) {
    if (usedCodes.has(low(c.code))) continue;
    const join = (list) => (list || []).join(' / ');
    const key = `item:${c.id}`;
    products.set(key, {
      key, id: null, source: 'catalog', catalogId: c.id, history: [], ownPrice: null,
      make: clean(c.make), code: clean(c.code), model: clean(c.model), item_type: clean(c.item_type),
      wattage: join(c.wattages), lumen: join(c.lumens), dimension: join(c.dimensions), cct: join(c.ccts), ip: join(c.ips), driver: '',
      housing: clean(c.housing), diffuser: clean(c.diffuser), image_path: clean(c.image_path),
      description: buildDescription(c, Object.fromEntries(VARIANT_FIELDS.map((f) => [f.key, (c[f.list] || [])[0] || '']))),
    });
  }

  for (const b of purchases) {
    const p = products.get(b.item_id ? `pc:${b.item_id}` : b.product_key);
    if (!p) continue;
    p.history.push({
      id: b.id, auto: !!b.auto, sheetId: b.sheet_id || null,
      date: b.purchase_date, ref: clean(b.quotation_ref), project: clean(b.project_name),
      unit_rate: numOrNull(b.unit_rate), currency: clean(b.currency) || 'AED', qty: numOrNull(b.qty),
    });
  }

  const list = [...products.values()];
  for (const p of list) {
    p.history.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    // Price = a price typed on the Price Chart, otherwise the latest unit rate
    const latest = p.history.find((h) => h.unit_rate !== null);
    if (p.ownPrice !== null) { p.price = p.ownPrice; p.currency = 'AED'; }
    else if (latest) { p.price = latest.unit_rate; p.currency = latest.currency; }
    else { p.price = null; p.currency = 'AED'; }
  }
  list.sort((a, b) => low(a.make).localeCompare(low(b.make)) || low(a.code).localeCompare(low(b.code)) || low(a.description).localeCompare(low(b.description)));
  return list;
}
