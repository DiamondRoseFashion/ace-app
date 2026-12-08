'use client';

// Item List (sidebar): every product with the same headings as the
// costing item pop-up – Make, Code, Model, Type, Wattage, Lumen,
// Dimension, CCT, Housing, Diffuser, IP, LED Driver, Image, Description –
// and its Price. Each product has a Purchase history (Date, Quotation
// reference, Unit rate, Qty).
// Every product used in a costing sheet is saved here by the database
// (and kept, even if the sheet is deleted later); more can be added by
// hand. See lib/priceChart.js. Same access as costing
// sheets (admin + costing_access people).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabaseClient';
import Sidebar from '@/components/Sidebar';
import DateInput from '@/components/DateInput';
import ItemPicker from '@/components/ItemPicker';
import Icon from '@/components/Icon';
import { money } from '@/lib/costing';
import { fmtDate } from '@/lib/dates';
import { shrinkToLimit } from '@/lib/shrinkImage';
import { LED_DRIVERS, buildDescription } from '@/lib/costingItems';
import { buildProducts } from '@/lib/priceChart';
import { planCatalog, saveCatalog, catalogError } from '@/lib/catalogSync';

const BUCKET = 'costing-images';

// the table columns (Sl No, Image and the buttons are added around these)
const COLS = [
  { k: 'make', label: 'Make', w: '5.5%' },
  { k: 'code', label: 'Code', w: '7%', mono: true },
  { k: 'model', label: 'Model', w: '5.5%' },
  { k: 'item_type', label: 'Type', w: '8%' },
  { k: 'wattage', label: 'Wattage', w: '4.5%' },
  { k: 'lumen', label: 'Lumen', w: '5%' },
  { k: 'dimension', label: 'Dimension', w: '7%' },
  { k: 'cct', label: 'CCT', w: '4.5%' },
  { k: 'housing', label: 'Housing', w: '6.5%' },
  { k: 'diffuser', label: 'Diffuser', w: '5%' },
  { k: 'ip', label: 'IP', w: '3.5%' },
  { k: 'driver', label: 'LED Driver', w: '4.5%' },
];

const blankForm = {
  make: '', code: '', model: '', item_type: '', wattage: '', lumen: '', dimension: '', cct: '',
  housing: '', diffuser: '', ip: '', driver: '', image_path: '', price: '',
};
const blankBuy = () => ({ purchase_date: new Date().toISOString().slice(0, 10), quotation_ref: '', unit_rate: '', qty: '' });
const parseNum = (v) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const txt = (v) => String(v ?? '').trim() || null;
const qtyText = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }));
const priceText = (n, cur) => (n === null || n === undefined ? '—' : `${cur || 'AED'} ${money(Number(n))}`);
const formDescription = (f) => buildDescription(
  { item_type: f.item_type, housing: f.housing, diffuser: f.diffuser },
  { wattage: f.wattage, lumen: f.lumen, dimension: f.dimension, cct: f.cct, ip: f.ip, driver: f.driver },
);

// Supabase hands back at most 1000 rows at a time: fetch every page
async function fetchAll(make) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await make().range(from, from + 999);
    if (error) return { data: out, error };
    out.push(...(data || []));
    if (!data || data.length < 1000) return { data: out, error: null };
  }
}

export default function PriceChartPage() {
  const router = useRouter();
  const sbRef = useRef(null);
  if (!sbRef.current) sbRef.current = createClient();
  const supabase = sbRef.current;

  const [state, setState] = useState('loading'); // loading | ok | denied | missing
  const [src, setSrc] = useState({ items: [], catalog: [], purchases: [] });
  const [urls, setUrls] = useState({}); // image path → signed link
  const [filters, setFilters] = useState({});
  const [search, setSearch] = useState(''); // searches every column (and the purchase history)
  const [openKey, setOpenKey] = useState(null); // product whose history is open
  const [buyForm, setBuyForm] = useState(blankBuy);
  const [formFor, setFormFor] = useState(null); // 'new' | a hand-added product
  const [pickerFor, setPickerFor] = useState(null); // a product whose item is being edited
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load(sync = false) {
    // re-check every costing sheet so no product is ever missed
    if (sync) {
      const { error } = await supabase.rpc('price_chart_sync');
      if (error) setErr('The Item List needs a one-time database update ("price chart capture"). Please ask your admin.');
    }
    const [it, cat, bu] = await Promise.all([
      fetchAll(() => supabase.from('price_chart_items').select('*').order('created_at')),
      fetchAll(() => supabase.from('costing_items').select('*').order('code')),
      fetchAll(() => supabase.from('price_chart_purchases').select('*').order('purchase_date', { ascending: false })),
    ]);
    if (it.error || bu.error) { setState('missing'); return false; }
    setSrc({ items: it.data, catalog: cat.error ? [] : cat.data, purchases: bu.data });
    return true;
  }

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      const { data: ok, error } = await supabase.rpc('has_costing_access');
      if (error) { setState('missing'); return; }
      if (!ok) { setState('denied'); return; }
      if (await load(true)) setState('ok');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const products = useMemo(() => buildProducts(src).map((p, i) => ({ ...p, sl: i + 1 })), [src]);

  // signed links for the pictures (the bucket is private)
  useEffect(() => {
    const need = [...new Set(products.map((p) => p.image_path).filter((x) => x && !urls[x]))];
    if (!need.length) return;
    supabase.storage.from(BUCKET).createSignedUrls(need, 60 * 60 * 6).then(({ data }) => {
      const add = {};
      for (const d of data || []) if (d?.signedUrl && d.path) add[d.path] = d.signedUrl;
      setUrls((u) => ({ ...u, ...add }));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products]);

  const shown = useMemo(() => {
    const active = Object.entries(filters).filter(([, v]) => v.trim());
    // every word typed in the big search box must appear somewhere in the product
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    if (!active.length && !words.length) return products;
    const priceOf = (p) => (p.price === null ? '' : `${p.currency} ${money(Number(p.price))} ${p.price}`);
    return products.filter((p) => {
      const colsOk = active.every(([k, v]) => {
        const val = k === 'price' ? priceOf(p) : String(p[k] || '');
        return val.toLowerCase().includes(v.trim().toLowerCase());
      });
      if (!colsOk || !words.length) return colsOk;
      const all = [
        p.sl, ...COLS.map((c) => p[c.k]), p.description, priceOf(p),
        ...p.history.flatMap((h) => [h.ref, h.project]),
      ].join(' ').toLowerCase();
      return words.every((w) => all.includes(w));
    });
  }, [products, filters, search]);
  const nActive = Object.values(filters).filter((v) => v.trim()).length + (search.trim() ? 1 : 0);
  const anyFilter = nActive > 0;

  function toggleHistory(key) {
    setErr('');
    setOpenKey((o) => (o === key ? null : key));
    setBuyForm(blankBuy());
  }

  async function addBuy(p) {
    const unit_rate = parseNum(buyForm.unit_rate);
    const qty = parseNum(buyForm.qty);
    if (Number.isNaN(unit_rate) || Number.isNaN(qty)) { setErr('The unit rate and qty must be numbers.'); return; }
    if (!txt(buyForm.quotation_ref) && unit_rate === null && qty === null) { setErr('Please fill in the quotation reference, unit rate or qty.'); return; }
    setBusy(true); setErr('');
    const link = p.id ? { item_id: p.id } : { product_key: p.key };
    const { error } = await supabase.from('price_chart_purchases').insert({
      ...link, purchase_date: buyForm.purchase_date || null, quotation_ref: txt(buyForm.quotation_ref), unit_rate, qty,
    });
    setBusy(false);
    if (error) { setErr(/product_key|constraint/i.test(error.message) ? 'The Item List needs a one-time database update ("price chart details"). Please ask your admin.' : `Couldn't add: ${error.message}`); return; }
    setBuyForm(blankBuy());
    load();
  }

  async function deleteBuy(id) {
    setBusy(true); setErr('');
    const { error } = await supabase.from('price_chart_purchases').delete().eq('id', id);
    setBusy(false);
    if (error) { setErr(`Couldn't delete: ${error.message}`); return; }
    load();
  }

  // Delete: an item from the costing sheets is hidden (its history is kept,
  // and it comes back if used in a new costing sheet); one added by hand
  // or a product-list code not used yet is removed for good.
  async function deleteProduct(p) {
    setBusy(true); setErr('');
    let res;
    if (p.source === 'sheet') {
      const { data: { user } } = await supabase.auth.getUser();
      res = await supabase.from('price_chart_items').update({ deleted_at: new Date().toISOString(), deleted_by: user?.id || null }).eq('id', p.id);
    } else if (p.source === 'catalog') {
      res = await supabase.from('costing_items').delete().eq('id', p.catalogId);
    } else {
      res = await supabase.from('price_chart_items').delete().eq('id', p.id);
      const usedBySheet = src.items.some((x) => x.source === 'sheet' && !x.deleted_at && String(x.code || '').trim().toLowerCase() === String(p.code || '').trim().toLowerCase());
      if (!res.error && p.catalogId && !usedBySheet) await supabase.from('costing_items').delete().eq('id', p.catalogId);
    }
    const { error } = res;
    if (error && /deleted_at|deleted_by/.test(error.message)) {
      setBusy(false); setConfirmDel(null);
      setErr('Delete needs a one-time database update. Please ask your admin to run the "item list delete" update in Supabase.');
      return;
    }
    setBusy(false); setConfirmDel(null);
    if (error) { setErr(`Couldn't delete: ${error.message}`); return; }
    if (openKey === p.key) setOpenKey(null);
    load();
  }

  function edit(p) {
    setErr(''); setConfirmDel(null);
    if (p.id) { setFormFor(p); return; } // a saved product
    setPickerFor(p); // a product-list code not used in a sheet yet
  }

  if (state !== 'ok') {
    const text = {
      loading: 'Loading…',
      denied: 'The Item List is not turned on for your account. Please ask your admin.',
      missing: 'The Item List needs a one-time database update. Please ask your admin to run the "price chart" update in Supabase.',
    }[state];
    return (
      <div className="shell">
        <Sidebar active="price-chart" />
        <div className="main"><div className="card"><div className={state === 'loading' ? 'hint' : 'notice err'} style={{ margin: 0 }}>{text}</div></div></div>
      </div>
    );
  }

  const nCols = COLS.length + 5; // Sl No, Image, Description, Price, buttons
  const pickerItem = pickerFor ? src.catalog.find((c) => c.id === pickerFor.catalogId) || null : null;

  return (
    <div className="shell">
      <Sidebar active="price-chart" />
      <div className="main">
        <div className="page-header">
          <div>
            <div className="eyebrow">Item List</div>
            <h1 style={{ fontSize: 28, marginTop: 4 }}>Item List</h1>
          </div>
          <div className="header-actions">
            <button type="button" className="btn btn-primary" onClick={() => { setErr(''); setFormFor('new'); }}>＋ Add product</button>
          </div>
        </div>

        <input
          type="text"
          className="pc-bigsearch"
          placeholder="Search every column…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Search the item list"
        />

        <div className="card pc-card">
          <div className="pc-top">
            <span className="pc-count">{shown.length} of {products.length} product{products.length === 1 ? '' : 's'}</span>
            {anyFilter && <button type="button" className="td-link" onClick={() => { setFilters({}); setSearch(''); }}>Clear filters ({nActive})</button>}
            <span className="pc-hint">Every product used in a costing sheet is added here by itself and kept.</span>
          </div>
          {err && <div className="notice err" style={{ margin: '0 0 12px' }}>{err}</div>}

          <div className="pc-wrap">
            <table className="pc-table">
              <colgroup>
                <col style={{ width: '3%' }} />
                {COLS.map((c) => <col key={c.k} style={{ width: c.w }} />)}
                <col style={{ width: '5%' }} /><col style={{ width: '10.5%' }} /><col style={{ width: '6%' }} /><col style={{ width: '7%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>Sl No</th>
                  {COLS.map((c) => <th key={c.k}>{c.label}</th>)}
                  <th>Image</th><th>Description</th><th className="pc-num">Price</th><th />
                </tr>
                <tr className="pc-filters">
                  <th />
                  {COLS.map((c) => (
                    <th key={c.k}>
                      <input value={filters[c.k] || ''} onChange={(e) => setFilters((f) => ({ ...f, [c.k]: e.target.value }))} placeholder="Filter" aria-label={`Filter ${c.label}`} />
                    </th>
                  ))}
                  <th />
                  <th><input value={filters.description || ''} onChange={(e) => setFilters((f) => ({ ...f, description: e.target.value }))} placeholder="Filter" aria-label="Filter Description" /></th>
                  <th><input value={filters.price || ''} onChange={(e) => setFilters((f) => ({ ...f, price: e.target.value }))} placeholder="Filter" aria-label="Filter Price" /></th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr><td colSpan={nCols} className="pc-empty">{products.length ? 'No product matches the filters.' : 'No products yet. They appear here when they are used in a costing sheet, or press “＋ Add product”.'}</td></tr>
                )}
                {shown.map((p) => {
                  const open = openKey === p.key;
                  return (
                    <Fragment key={p.key}>
                      <tr className={open ? 'pc-open' : ''}>
                        <td className="pc-sl">{p.sl}</td>
                        {COLS.map((c) => <td key={c.k} className={c.mono ? 'mono' : ''} title={p[c.k] || ''}>{p[c.k] || '—'}</td>)}
                        <td className="pc-imgcell">
                          {p.image_path
                            ? (urls[p.image_path]
                              // eslint-disable-next-line @next/next/no-img-element
                              ? <img src={urls[p.image_path]} alt={p.model || p.code || 'Product'} />
                              : <span className="pc-img-wait">…</span>)
                            : '—'}
                        </td>
                        <td className="pc-desc" title={p.description}>{p.description || '—'}</td>
                        <td className="pc-num">{priceText(p.price, p.currency)}</td>
                        <td className="pc-actions pc-rowbtns">
                          {confirmDel === p.key ? (
                            <>
                              <span className="pc-del-q">Delete this item?</span>
                              <button type="button" className="btn btn-danger" onClick={() => deleteProduct(p)} disabled={busy}>Yes, delete</button>
                              <button type="button" className="btn btn-ghost" onClick={() => setConfirmDel(null)}>Cancel</button>
                            </>
                          ) : (
                            <>
                              <button type="button" className="btn btn-ghost" onClick={() => toggleHistory(p.key)} aria-expanded={open} title="Purchase history">
                                <Icon name="clock" size={13} className="ii" />History{p.history.length ? ` ${p.history.length}` : ''}
                              </button>
                              <button type="button" className="btn btn-ghost" onClick={() => edit(p)} title="Edit item" aria-label="Edit item">
                                <Icon name="pencil" size={13} className="ii" />Edit
                              </button>
                              <button type="button" className="btn btn-ghost danger-text" onClick={() => { setConfirmDel(p.key); setErr(''); }} title="Delete this item" aria-label="Delete">
                                <Icon name="trash" size={13} className="ii" />Delete
                              </button>
                            </>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className="pc-history-row">
                          <td colSpan={nCols}>
                            <div className="pc-history">
                              <div className="pc-history-title">Purchase history{p.code ? ` · ${p.code}` : ''}</div>
                              <table className="pc-sub">
                                <colgroup><col style={{ width: 150 }} /><col /><col style={{ width: 160 }} /><col style={{ width: 100 }} /><col style={{ width: 120 }} /></colgroup>
                                <thead><tr><th>Date</th><th>Quotation reference</th><th className="pc-num">Unit rate</th><th className="pc-num">Qty</th><th /></tr></thead>
                                <tbody>
                                  {p.history.map((h) => (
                                    <tr key={h.id}>
                                      <td>{h.date ? fmtDate(h.date) : '—'}</td>
                                      <td>{h.ref || '—'}{h.project && <span className="pc-proj"> · {h.project}</span>}</td>
                                      <td className="pc-num">{priceText(h.unit_rate, h.currency)}</td>
                                      <td className="pc-num">{qtyText(h.qty) || '—'}</td>
                                      <td className="pc-actions">
                                        {h.auto
                                          ? <Link className="td-link" href={`/costing/${h.sheetId}`}>Costing sheet</Link>
                                          : <button type="button" className="btn btn-ghost danger-text" onClick={() => deleteBuy(h.id)} disabled={busy} title="Delete" aria-label="Delete"><Icon name="trash" size={14} className="ii only" /></button>}
                                      </td>
                                    </tr>
                                  ))}
                                  <tr className="pc-edit">
                                    <td><DateInput value={buyForm.purchase_date} onChange={(e) => setBuyForm({ ...buyForm, purchase_date: e.target.value })} aria-label="Date" /></td>
                                    <td><input value={buyForm.quotation_ref} onChange={(e) => setBuyForm({ ...buyForm, quotation_ref: e.target.value })} placeholder="Quotation reference" aria-label="Quotation reference" /></td>
                                    <td><input className="pc-num" inputMode="decimal" value={buyForm.unit_rate} onChange={(e) => setBuyForm({ ...buyForm, unit_rate: e.target.value })} placeholder="AED 0.00" aria-label="Unit rate" /></td>
                                    <td><input className="pc-num" inputMode="decimal" value={buyForm.qty} onChange={(e) => setBuyForm({ ...buyForm, qty: e.target.value })} placeholder="0" aria-label="Qty" onKeyDown={(e) => { if (e.key === 'Enter') addBuy(p); }} /></td>
                                    <td className="pc-actions"><button type="button" className="btn btn-primary" onClick={() => addBuy(p)} disabled={busy}>Add</button></td>
                                  </tr>
                                </tbody>
                              </table>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {formFor && (
        <ProductForm
          supabase={supabase}
          product={formFor === 'new' ? null : formFor}
          catalog={src.catalog}
          imageUrl={formFor !== 'new' && formFor.image_path ? urls[formFor.image_path] : ''}
          onCancel={() => setFormFor(null)}
          onSaved={() => { setFormFor(null); load(); }}
        />
      )}
      {pickerFor && (
        <ItemPicker
          supabase={supabase}
          code={pickerFor.code}
          item={pickerItem}
          initialPick={{ wattage: pickerFor.wattage, lumen: pickerFor.lumen, dimension: pickerFor.dimension, cct: pickerFor.cct, ip: pickerFor.ip, driver: pickerFor.driver }}
          startEditing
          withMake
          onCancel={() => setPickerFor(null)}
          onDone={() => { setPickerFor(null); load(); }}
        />
      )}
    </div>
  );
}

// Add / edit a product by hand
function ProductForm({ supabase, product, catalog, imageUrl, onCancel, onSaved }) {
  const [form, setForm] = useState(() => (product
    ? { ...blankForm, ...Object.fromEntries(Object.keys(blankForm).map((k) => [k, product[k] ?? ''])), price: product.ownPrice ?? '' }
    : blankForm));
  // the description follows the details until it is typed in by hand
  const [desc, setDesc] = useState(product?.description || '');
  const [autoDesc, setAutoDesc] = useState(!product?.description);
  const [img, setImg] = useState(imageUrl || '');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const fileRef = useRef(null);
  const set = (patch) => { setForm((f) => ({ ...f, ...patch })); setErr(''); };
  useEffect(() => { if (autoDesc) setDesc(formDescription(form)); }, [form, autoDesc]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !saving) onCancel(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [saving, onCancel]);

  async function uploadImage(file) {
    if (!file || !/^image\//.test(file.type || '')) { setErr('That is not an image.'); return; }
    setUploading(true); setErr('');
    try {
      const blob = await shrinkToLimit(file, 300 * 1024);
      const id = (crypto.randomUUID && crypto.randomUUID()) || String(Date.now());
      const path = `products/${id}.jpg`;
      const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: 'image/jpeg', upsert: false });
      if (error) throw error;
      set({ image_path: path });
      setImg(URL.createObjectURL(blob));
    } catch (e) {
      setErr(`The image couldn't be uploaded: ${e.message || 'please try again'}.`);
    }
    setUploading(false);
  }

  async function save() {
    const price = parseNum(form.price);
    if (Number.isNaN(price)) { setErr('The price isn\'t a valid number.'); return; }
    const mode = product?.source === 'sheet' ? 'sheet' : 'manual';
    if (mode === 'manual' && !txt(form.code)) { setErr('Please enter the Code. It is how this product appears in the costing sheet Code list.'); return; }
    if (!txt(form.make) && !txt(form.model) && !txt(form.code)) { setErr('Please fill in at least the Make, Model or Code.'); return; }

    // the matching entry in the costing sheet product list
    const plan = planCatalog({ catalog, form, oldCode: product?.code, mode, linkId: product?.catalogId });
    if (plan.conflict) {
      const c = plan.conflict;
      setErr(`The code "${txt(form.code)}" is already in the costing sheet product list${c.model || c.item_type ? ` (${[c.model, c.item_type].filter(Boolean).join(', ')})` : ''}. Use Edit on that item, or choose a different Code.`);
      return;
    }

    const payload = { updated_at: new Date().toISOString(), price, description: txt(desc) };
    for (const k of Object.keys(blankForm)) if (k !== 'price') payload[k] = txt(form[k]);
    setSaving(true); setErr('');

    // a new product: the product-list entry first (so a taken code stops it before anything is saved)
    if (!product || (mode === 'manual' && plan.action === 'insert')) {
      const c = await saveCatalog(supabase, plan);
      if (c.error) { setSaving(false); setErr(catalogError(c.error)); return; }
      if (mode === 'manual' && c.data?.id) payload.catalog_id = c.data.id; // linked to its product-list entry
    }
    const res = product
      ? await supabase.from('price_chart_items').update(payload).eq('id', product.id)
      : await supabase.from('price_chart_items').insert(payload);
    if (res.error) {
      setSaving(false);
      setErr(/catalog_id/i.test(res.error.message)
        ? 'Linking to the costing sheet needs a one-time database update ("item list to costing"). Please ask your admin.'
        : /column|item_type|schema/i.test(res.error.message)
        ? 'The Item List needs a one-time database update ("price chart details"). Please ask your admin.'
        : `Couldn't save: ${res.error.message}`);
      return;
    }
    if (product && !(mode === 'manual' && plan.action === 'insert')) {
      const c = await saveCatalog(supabase, plan);
      if (c.error) { setSaving(false); setErr(catalogError(c.error)); return; }
    }
    setSaving(false);
    onSaved();
  }

  const field = (k, label, placeholder) => (
    <label className="ip-field">
      <span>{label}</span>
      <input value={form[k] || ''} onChange={(e) => set({ [k]: e.target.value })} placeholder={placeholder} />
    </label>
  );

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && !saving) onCancel(); }}>
      <div className="card modal ip-modal" role="dialog" aria-modal="true" aria-label={product ? 'Edit item' : 'Add product'}>
        <div className="modal-head">
          <div>
            <h2>{product ? 'Edit item' : 'Add product'}</h2>
            <div className="ip-code">
              {product?.source === 'sheet'
                ? 'From the costing sheets · Make, Model, Type, Housing, Diffuser, Image and new choices also update the costing sheet product list'
                : 'Also saved in the costing sheet product list, so the Code appears in the costing sheet'}
            </div>
          </div>
          <button type="button" className="reminder-x" aria-label="Close" onClick={onCancel} disabled={saving}>✕</button>
        </div>
        <div className="ip-grid">
          {field('make', 'Make', 'e.g. FRATER')}
          {field('code', 'Code', 'e.g. WPCA-060+EM')}
          {field('model', 'Model', 'e.g. Caliber')}
          {field('item_type', 'Type', 'e.g. LED Weatherproof')}
          {field('wattage', 'Wattage', 'e.g. 52W')}
          {field('lumen', 'Lumen', 'e.g. 120lm/W')}
          {field('dimension', 'Dimension', 'e.g. 1500×85×75 mm')}
          {field('cct', 'CCT', 'e.g. 4000K')}
          {field('housing', 'Housing', 'e.g. Polycarbonate')}
          {field('diffuser', 'Diffuser', 'e.g. PC Opal')}
          {field('ip', 'IP', 'e.g. IP66')}
          <label className="ip-field">
            <span>LED Driver</span>
            <select value={form.driver || ''} onChange={(e) => set({ driver: e.target.value })}>
              <option value="">— None —</option>
              {LED_DRIVERS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
          </label>
          <label className="ip-field">
            <span>Price (AED){product?.source === 'sheet' ? ' – leave empty to use the latest unit rate' : ''}</span>
            <input inputMode="decimal" value={form.price} onChange={(e) => set({ price: e.target.value })} placeholder="0.00" />
          </label>
          <div className="ip-field">
            <span>Image</span>
            <div className="ip-img-row">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {form.image_path && img && <img className="ip-img" src={img} alt="" />}
              <div
                className={`cs-drop ip-drop${uploading ? ' busy' : ''}`}
                tabIndex={0}
                role="button"
                aria-label="Paste an image with Ctrl+V, or press Enter to choose a file"
                onPaste={(e) => {
                  const f = [...(e.clipboardData?.items || [])].find((x) => x.type.startsWith('image/'))?.getAsFile();
                  if (f) { e.preventDefault(); uploadImage(f); }
                }}
                onDoubleClick={() => fileRef.current?.click()}
                onKeyDown={(e) => { if (e.key === 'Enter') fileRef.current?.click(); }}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) uploadImage(f); }}
              >
                {uploading ? <span>Uploading…</span> : <><span>{form.image_path ? 'Change: click, then' : 'Click, then'}</span><b>Ctrl+V</b></>}
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadImage(f); }} />
              </div>
              {form.image_path && <button type="button" className="td-link" onClick={() => { set({ image_path: '' }); setImg(''); }}>Remove image</button>}
            </div>
          </div>
        </div>
        <label className="ip-preview pc-desc-edit">
          <span>
            Description
            {!autoDesc && <button type="button" className="td-link" onClick={() => setAutoDesc(true)}>Make from the details</button>}
          </span>
          <textarea rows={3} value={desc} onChange={(e) => { setDesc(e.target.value); setAutoDesc(false); }} placeholder="Fill in the details and the description is made for you" />
        </label>
        {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
        <div className="modal-actions">
          <span style={{ flex: 1 }} />
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={saving}>Cancel</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={saving || uploading}>{saving ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
