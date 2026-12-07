'use client';

// Price Chart (sidebar): a list of products – Sl No, Make, Model, Code,
// Price – and under each product its Purchase history (Date, Quotation
// reference, Unit rate, Qty). Same access as costing sheets
// (admin + costing_access people).
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabaseClient';
import Sidebar from '@/components/Sidebar';
import DateInput from '@/components/DateInput';
import Icon from '@/components/Icon';
import { money } from '@/lib/costing';
import { fmtDate } from '@/lib/dates';

const blankItem = { make: '', model: '', code: '', price: '' };
const blankBuy = () => ({ purchase_date: new Date().toISOString().slice(0, 10), quotation_ref: '', unit_rate: '', qty: '' });
const num = (v) => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : NaN;
};
const txt = (v) => String(v ?? '').trim() || null;
const qtyText = (n) => (n === null || n === undefined ? '' : Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 }));

export default function PriceChartPage() {
  const router = useRouter();
  const sbRef = useRef(null);
  if (!sbRef.current) sbRef.current = createClient();
  const supabase = sbRef.current;

  const [state, setState] = useState('loading'); // loading | ok | denied | missing
  const [items, setItems] = useState([]);
  const [buys, setBuys] = useState([]);
  const [search, setSearch] = useState('');
  const [editId, setEditId] = useState(null); // 'new' or an item id
  const [form, setForm] = useState(blankItem);
  const [openId, setOpenId] = useState(null); // item whose purchase history is open
  const [buyForm, setBuyForm] = useState(blankBuy);
  const [confirmDel, setConfirmDel] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function load() {
    const [it, bu] = await Promise.all([
      supabase.from('price_chart_items').select('*').order('created_at', { ascending: true }),
      supabase.from('price_chart_purchases').select('*').order('purchase_date', { ascending: false }),
    ]);
    if (it.error || bu.error) { setState('missing'); return false; }
    setItems(it.data || []);
    setBuys(bu.data || []);
    return true;
  }

  useEffect(() => {
    (async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.push('/login'); return; }
      const { data: ok, error } = await supabase.rpc('has_costing_access');
      if (error) { setState('missing'); return; }
      if (!ok) { setState('denied'); return; }
      if (await load()) setState('ok');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.map((it, i) => ({ ...it, sl: i + 1 }));
    if (!q) return list;
    return list.filter((it) => [it.make, it.model, it.code].some((v) => String(v || '').toLowerCase().includes(q)));
  }, [items, search]);

  const buysOf = (id) => buys.filter((b) => b.item_id === id);

  function startEdit(it) {
    setErr(''); setConfirmDel(null);
    if (it === 'new') { setEditId('new'); setForm(blankItem); return; }
    setEditId(it.id);
    setForm({ make: it.make || '', model: it.model || '', code: it.code || '', price: it.price ?? '' });
  }

  async function saveItem() {
    const price = num(form.price);
    if (Number.isNaN(price)) { setErr('The price isn\'t a valid number.'); return; }
    if (!txt(form.make) && !txt(form.model) && !txt(form.code)) { setErr('Please fill in at least the Make, Model or Code.'); return; }
    const payload = { make: txt(form.make), model: txt(form.model), code: txt(form.code), price, updated_at: new Date().toISOString() };
    setBusy(true); setErr('');
    const res = editId === 'new'
      ? await supabase.from('price_chart_items').insert(payload)
      : await supabase.from('price_chart_items').update(payload).eq('id', editId);
    setBusy(false);
    if (res.error) { setErr(`Couldn't save: ${res.error.message}`); return; }
    setEditId(null);
    load();
  }

  async function deleteItem(id) {
    setBusy(true); setErr('');
    const { error } = await supabase.from('price_chart_items').delete().eq('id', id);
    setBusy(false); setConfirmDel(null);
    if (error) { setErr(`Couldn't delete: ${error.message}`); return; }
    if (openId === id) setOpenId(null);
    load();
  }

  function toggleHistory(id) {
    setErr('');
    setOpenId((o) => (o === id ? null : id));
    setBuyForm(blankBuy());
  }

  async function addBuy(itemId) {
    const unit_rate = num(buyForm.unit_rate);
    const qty = num(buyForm.qty);
    if (Number.isNaN(unit_rate) || Number.isNaN(qty)) { setErr('The unit rate and qty must be numbers.'); return; }
    if (!buyForm.purchase_date && !txt(buyForm.quotation_ref) && unit_rate === null && qty === null) return;
    setBusy(true); setErr('');
    const { error } = await supabase.from('price_chart_purchases').insert({
      item_id: itemId, purchase_date: buyForm.purchase_date || null, quotation_ref: txt(buyForm.quotation_ref), unit_rate, qty,
    });
    setBusy(false);
    if (error) { setErr(`Couldn't add: ${error.message}`); return; }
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

  if (state !== 'ok') {
    const text = {
      loading: 'Loading…',
      denied: 'The Price Chart is not turned on for your account. Please ask your admin.',
      missing: 'The Price Chart needs a one-time database update. Please ask your admin to run the "price chart" update in Supabase.',
    }[state];
    return (
      <div className="shell">
        <Sidebar active="price-chart" />
        <div className="main"><div className="card"><div className={state === 'loading' ? 'hint' : 'notice err'} style={{ margin: 0 }}>{text}</div></div></div>
      </div>
    );
  }

  const editRow = (key) => (
    <tr key={key} className="pc-edit">
      <td className="pc-sl">{editId === 'new' ? items.length + 1 : shown.find((x) => x.id === editId)?.sl}</td>
      <td><input value={form.make} onChange={(e) => setForm({ ...form, make: e.target.value })} placeholder="Make" aria-label="Make" autoFocus /></td>
      <td><input value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} placeholder="Model" aria-label="Model" /></td>
      <td><input value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} placeholder="Code" aria-label="Code" /></td>
      <td><input className="pc-num" inputMode="decimal" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} placeholder="0.00" aria-label="Price" onKeyDown={(e) => { if (e.key === 'Enter') saveItem(); }} /></td>
      <td className="pc-actions">
        <button type="button" className="btn btn-primary btn-sm" onClick={saveItem} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setEditId(null); setErr(''); }} disabled={busy}>Cancel</button>
      </td>
    </tr>
  );

  return (
    <div className="shell">
      <Sidebar active="price-chart" />
      <div className="main">
        <div className="page-header">
          <div>
            <div className="eyebrow">Price Chart</div>
            <h1 style={{ fontSize: 28, marginTop: 4 }}>Price Chart</h1>
          </div>
          <div className="header-actions">
            <button type="button" className="btn btn-primary" onClick={() => startEdit('new')} disabled={editId === 'new'}>＋ Add product</button>
          </div>
        </div>

        <div className="card pc-card">
          <label className="mt-search pc-search">
            <Icon name="search" size={15} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search make, model or code" aria-label="Search" />
          </label>
          {err && <div className="notice err" style={{ margin: '0 0 12px' }}>{err}</div>}

          <div className="pc-wrap">
            <table className="pc-table">
              <colgroup><col style={{ width: 64 }} /><col /><col /><col /><col style={{ width: 150 }} /><col style={{ width: 250 }} /></colgroup>
              <thead>
                <tr><th>Sl No</th><th>Make</th><th>Model</th><th>Code</th><th className="pc-num">Price (AED)</th><th /></tr>
              </thead>
              <tbody>
                {shown.length === 0 && editId !== 'new' && (
                  <tr><td colSpan={6} className="pc-empty">{items.length ? 'No product matches your search.' : 'No products yet. Press “＋ Add product” to add the first one.'}</td></tr>
                )}
                {shown.map((it) => {
                  if (editId === it.id) return editRow(it.id);
                  const history = buysOf(it.id);
                  const open = openId === it.id;
                  return (
                    <Fragment key={it.id}>
                      <tr className={open ? 'pc-open' : ''}>
                        <td className="pc-sl">{it.sl}</td>
                        <td>{it.make || '—'}</td>
                        <td>{it.model || '—'}</td>
                        <td className="mono">{it.code || '—'}</td>
                        <td className="pc-num">{it.price === null ? '—' : money(Number(it.price))}</td>
                        <td className="pc-actions">
                          {confirmDel === it.id ? (
                            <>
                              <button type="button" className="btn btn-danger btn-sm" onClick={() => deleteItem(it.id)} disabled={busy}>Yes, delete</button>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => setConfirmDel(null)}>Cancel</button>
                            </>
                          ) : (
                            <>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => toggleHistory(it.id)} aria-expanded={open}>
                                <Icon name="clock" size={14} className="ii" />History{history.length ? ` (${history.length})` : ''}
                              </button>
                              <button type="button" className="btn btn-ghost btn-sm" onClick={() => startEdit(it)} title="Edit"><Icon name="pencil" size={14} className="ii only" /></button>
                              <button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => { setConfirmDel(it.id); setErr(''); }} title="Delete"><Icon name="trash" size={14} className="ii only" /></button>
                            </>
                          )}
                        </td>
                      </tr>
                      {open && (
                        <tr className="pc-history-row">
                          <td />
                          <td colSpan={5}>
                            <div className="pc-history">
                              <div className="pc-history-title">Purchase history</div>
                              <table className="pc-sub">
                                <colgroup><col style={{ width: 150 }} /><col /><col style={{ width: 140 }} /><col style={{ width: 100 }} /><col style={{ width: 80 }} /></colgroup>
                                <thead><tr><th>Date</th><th>Quotation reference</th><th className="pc-num">Unit rate</th><th className="pc-num">Qty</th><th /></tr></thead>
                                <tbody>
                                  {history.map((b) => (
                                    <tr key={b.id}>
                                      <td>{b.purchase_date ? fmtDate(b.purchase_date) : '—'}</td>
                                      <td>{b.quotation_ref || '—'}</td>
                                      <td className="pc-num">{b.unit_rate === null ? '—' : money(Number(b.unit_rate))}</td>
                                      <td className="pc-num">{qtyText(b.qty) || '—'}</td>
                                      <td className="pc-actions"><button type="button" className="btn btn-ghost btn-sm danger-text" onClick={() => deleteBuy(b.id)} disabled={busy} title="Delete"><Icon name="trash" size={14} className="ii only" /></button></td>
                                    </tr>
                                  ))}
                                  <tr className="pc-edit">
                                    <td><DateInput value={buyForm.purchase_date} onChange={(e) => setBuyForm({ ...buyForm, purchase_date: e.target.value })} aria-label="Date" /></td>
                                    <td><input value={buyForm.quotation_ref} onChange={(e) => setBuyForm({ ...buyForm, quotation_ref: e.target.value })} placeholder="Quotation reference" aria-label="Quotation reference" /></td>
                                    <td><input className="pc-num" inputMode="decimal" value={buyForm.unit_rate} onChange={(e) => setBuyForm({ ...buyForm, unit_rate: e.target.value })} placeholder="0.00" aria-label="Unit rate" /></td>
                                    <td><input className="pc-num" inputMode="decimal" value={buyForm.qty} onChange={(e) => setBuyForm({ ...buyForm, qty: e.target.value })} placeholder="0" aria-label="Qty" onKeyDown={(e) => { if (e.key === 'Enter') addBuy(it.id); }} /></td>
                                    <td className="pc-actions"><button type="button" className="btn btn-primary btn-sm" onClick={() => addBuy(it.id)} disabled={busy}>Add</button></td>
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
                {editId === 'new' && editRow('new')}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
