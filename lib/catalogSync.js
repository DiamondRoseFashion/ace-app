// Item List ⇄ costing sheet product list ("Create an item", costing_items).
// One Code = one product in the costing sheet Code dropdown.
//  • ＋ Add product on the Item List also creates the product-list entry,
//    so the code appears in the costing sheet dropdown.
//  • Editing a product added by hand updates that entry the same way.
//  • Editing a product that came from a costing sheet fills in / corrects
//    the entry's Make, Model, Type, Housing, Diffuser and Image (only the
//    boxes that have something in them), and adds its choices.
// Rows already saved in costing sheets are never changed.
import { addTo } from './costingItems';

const clean = (v) => String(v ?? '').replace(/\s+/g, ' ').trim();
const low = (v) => clean(v).toLowerCase();
const LIST_OF = { wattage: 'wattages', lumen: 'lumens', dimension: 'dimensions', cct: 'ccts', ip: 'ips' };
const SINGLE = ['make', 'model', 'item_type', 'housing', 'diffuser', 'image_path'];

export const findByCode = (catalog, code) => (low(code) ? (catalog || []).find((c) => low(c.code) === low(code)) || null : null);

// What to write to the product list for a saved Item List product.
//   mode 'manual' → the entry follows the form exactly (code too)
//   mode 'sheet'  → only filled-in boxes are copied; the code is not changed
// → { action: 'none' | 'insert' | 'update', id?, row?, conflict? }
//   linkId: the entry a hand-added product is linked to (never guessed by code)
export function planCatalog({ catalog, form, oldCode, mode, linkId }) {
  const newCode = clean(form.code);
  const existing = mode === 'manual'
    ? (linkId ? (catalog || []).find((c) => c.id === linkId) || null : null)
    : findByCode(catalog, oldCode) || findByCode(catalog, newCode);
  if (!newCode && !existing) return { action: 'none' };

  // the new code already belongs to another product-list entry
  const other = findByCode(catalog, newCode);
  if (mode === 'manual' && other && other.id !== existing?.id) return { action: 'none', conflict: other };

  const row = {};
  for (const k of SINGLE) {
    const v = clean(form[k]);
    if (mode === 'manual') row[k] = v || null;
    else if (v) row[k] = v;
  }
  for (const [k, list] of Object.entries(LIST_OF)) {
    const v = clean(form[k]);
    const base = existing?.[list] || [];
    row[list] = v ? addTo(base, v) : base;
  }
  if (mode === 'manual') row.code = newCode;
  row.updated_at = new Date().toISOString();

  if (existing) return { action: 'update', id: existing.id, row };
  return { action: 'insert', row: { ...row, code: newCode } };
}

export async function saveCatalog(supabase, plan) {
  if (plan.action === 'insert') return supabase.from('costing_items').insert(plan.row).select('id').maybeSingle();
  if (plan.action === 'update') return supabase.from('costing_items').update(plan.row).eq('id', plan.id);
  return { error: null };
}

export function catalogError(error) {
  if (!error) return '';
  if (error.code === '23505') return 'That Code is already in the product list. Please use a different Code.';
  if (/make/.test(error.message || '')) return 'Linking to the costing sheet needs a one-time database update ("costing items make"). Please ask your admin.';
  return `Saved on the Item List, but the costing sheet product list couldn't be updated: ${error.message}`;
}
