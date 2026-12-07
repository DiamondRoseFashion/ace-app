// Price Chart: the product list, built from
//  1. every costing sheet row (automatic) – one product per
//     Make + Code + Description; each costing sheet it is used in is a
//     purchase-history line (date, quotation reference, unit rate, qty).
//     For a project only its LATEST revision counts (R1 replaces R0), so
//     the same quotation isn't counted twice.
//  2. product-list codes ("Create an item") not used in a sheet yet
//  3. products added by hand on the Price Chart page
// Extra history lines typed on the Price Chart page are added on top.
import { buildDescription, VARIANT_FIELDS } from './costingItems';

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const low = (v) => clean(v).toLowerCase();
const numOrNull = (v) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};
const revNo = (r) => { const m = /^R(\d+)$/i.exec(clean(r)); return m ? Number(m[1]) : -1; };

export const autoKey = (make, code, description) => `auto:${low(make)}|${low(code)}|${low(description)}`;

// the latest revision of each project's costing sheets
export function latestSheets(sheets) {
  const best = new Map();
  for (const s of sheets || []) {
    const cur = best.get(s.project_id);
    const better = !cur
      || revNo(s.revision) > revNo(cur.revision)
      || (revNo(s.revision) === revNo(cur.revision) && String(s.created_at) > String(cur.created_at));
    if (better) best.set(s.project_id, s);
  }
  return [...best.values()];
}

const quoteRef = (s) => [clean(s.quotation_no), clean(s.revision)].filter(Boolean).join(' ');

export function buildProducts({ sheets = [], catalog = [], manual = [], purchases = [] }) {
  const byCode = new Map(catalog.map((c) => [low(c.code), c]));
  const products = new Map();

  // 1. costing sheet rows
  for (const s of latestSheets(sheets)) {
    const date = s.quotation_date || String(s.updated_at || s.created_at || '').slice(0, 10) || null;
    for (const it of Array.isArray(s.items) ? s.items : []) {
      const code = clean(it.code);
      const make = clean(it.make);
      const description = clean(it.description);
      if (!code && !make && !clean(it.model) && !description) continue; // not a product row
      const key = autoKey(make, code, description);
      const cat = byCode.get(low(code));
      const spec = it.spec && typeof it.spec === 'object' ? it.spec : {};
      if (!products.has(key)) {
        products.set(key, {
          key, source: 'sheet', catalogId: cat?.id || null,
          make, code,
          model: clean(it.model) || clean(cat?.model),
          item_type: clean(cat?.item_type),
          wattage: clean(spec.wattage), lumen: clean(spec.lumen), dimension: clean(spec.dimension),
          cct: clean(spec.cct), ip: clean(spec.ip), driver: clean(spec.driver),
          housing: clean(cat?.housing), diffuser: clean(cat?.diffuser),
          image_path: clean(it.image_path) || clean(cat?.image_path),
          description,
          history: [],
        });
      }
      const p = products.get(key);
      if (!p.image_path && clean(it.image_path)) p.image_path = clean(it.image_path);
      p.history.push({
        id: `${s.id}:${it.id || p.history.length}`, auto: true,
        date, ref: quoteRef(s), project: clean(s.project_name),
        unit_rate: numOrNull(it.offer_price), currency: clean(it.offer_currency) || 'AED',
        qty: numOrNull(it.qty), sheetId: s.id,
      });
    }
  }

  // 2. product-list codes not used in any sheet yet
  const usedCodes = new Set([...products.values()].map((p) => low(p.code)).filter(Boolean));
  for (const c of catalog) {
    if (usedCodes.has(low(c.code))) continue;
    const join = (list) => (list || []).join(' / ');
    const key = `item:${c.id}`;
    products.set(key, {
      key, source: 'catalog', catalogId: c.id,
      make: '', code: clean(c.code), model: clean(c.model), item_type: clean(c.item_type),
      wattage: join(c.wattages), lumen: join(c.lumens), dimension: join(c.dimensions), cct: join(c.ccts), ip: join(c.ips), driver: '',
      housing: clean(c.housing), diffuser: clean(c.diffuser), image_path: clean(c.image_path),
      description: buildDescription(c, Object.fromEntries(VARIANT_FIELDS.map((f) => [f.key, (c[f.list] || [])[0] || '']))),
      history: [],
    });
  }

  // 3. added by hand
  for (const m of manual) {
    const key = `manual:${m.id}`;
    products.set(key, {
      key, source: 'manual', manualId: m.id, catalogId: null,
      make: clean(m.make), code: clean(m.code), model: clean(m.model), item_type: clean(m.item_type),
      wattage: clean(m.wattage), lumen: clean(m.lumen), dimension: clean(m.dimension), cct: clean(m.cct),
      ip: clean(m.ip), driver: clean(m.driver), housing: clean(m.housing), diffuser: clean(m.diffuser),
      image_path: clean(m.image_path), description: clean(m.description),
      manualPrice: numOrNull(m.price),
      history: [],
    });
  }

  // history typed on the Price Chart page
  for (const b of purchases) {
    const key = b.item_id ? `manual:${b.item_id}` : b.product_key;
    const p = products.get(key);
    if (!p) continue;
    p.history.push({
      id: b.id, auto: false, date: b.purchase_date, ref: clean(b.quotation_ref), project: '',
      unit_rate: numOrNull(b.unit_rate), currency: 'AED', qty: numOrNull(b.qty),
    });
  }

  const list = [...products.values()];
  for (const p of list) {
    p.history.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    // Price = the price typed for a hand-added product, otherwise the latest unit rate
    const latest = p.history.find((h) => h.unit_rate !== null);
    if (p.manualPrice !== undefined && p.manualPrice !== null) { p.price = p.manualPrice; p.currency = 'AED'; }
    else if (latest) { p.price = latest.unit_rate; p.currency = latest.currency; }
    else { p.price = null; p.currency = 'AED'; }
  }
  list.sort((a, b) => low(a.make).localeCompare(low(b.make)) || low(a.code).localeCompare(low(b.code)) || low(a.description).localeCompare(low(b.description)));
  return list;
}
