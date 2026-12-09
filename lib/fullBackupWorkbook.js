// The full backup as an Excel file: one tab per table (every row, every
// column), plus "Costing sheet rows" with each costing sheet line on its
// own row so it is easy to read. Server-only.
import ExcelJS from 'exceljs';
import { TABLE_LABELS } from '@/lib/fullBackup';

const MAX_CELL = 32000; // Excel's limit is 32,767 characters per cell

function cellValue(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}… (cut – the full value is in the restore file)` : s;
  }
  if (typeof v === 'string' && v.length > MAX_CELL) return `${v.slice(0, MAX_CELL)}…`;
  return v;
}

function addSheet(wb, name, rows) {
  const ws = wb.addWorksheet(name.slice(0, 31));
  const cols = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  if (!cols.length) { ws.addRow(['(no data)']); return; }
  ws.columns = cols.map((k) => ({ header: k, key: k, width: Math.min(40, Math.max(10, k.length + 2)) }));
  for (const r of rows) {
    const o = {};
    for (const k of cols) o[k] = cellValue(r[k]);
    ws.addRow(o);
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}

export async function buildFullBackupWorkbook(backup) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'ACE';
  wb.created = new Date();

  // first tab: what is in the file
  const info = wb.addWorksheet('About this backup');
  info.columns = [{ header: 'Part', key: 'part', width: 34 }, { header: 'Rows', key: 'rows', width: 12 }];
  info.addRow({ part: `ACE backup made ${new Date(backup.created_at).toLocaleString('en-GB', { timeZone: 'Asia/Dubai' })} (UAE time)`, rows: '' });
  info.addRow({});
  for (const [t, n] of Object.entries(backup.counts || {})) info.addRow({ part: t === 'files' ? 'Uploaded project files (names only)' : (TABLE_LABELS[t] || t), rows: n });
  info.getRow(1).font = { bold: true };

  // costing sheet lines, one per row
  const lines = [];
  for (const s of backup.tables.costing_sheets || []) {
    for (const it of Array.isArray(s.items) ? s.items : []) {
      lines.push({
        project: s.project_name, quotation_no: s.quotation_no, revision: s.revision, quotation_date: s.quotation_date,
        type: it.type, qty: it.qty, make: it.make, code: it.code, model: it.model, description: it.description,
        make_oem: it.make_oem, oem_code: it.oem_code, offer_price: it.offer_price, offer_currency: it.offer_currency,
        exchange_rate: it.exchange_rate, customs_freight: it.customs_freight, markup: it.markup, sell_unit: it.sell_unit, remarks: it.remarks,
        image_path: it.image_path, sheet_id: s.id,
      });
    }
  }
  if (lines.length) addSheet(wb, 'Costing sheet rows', lines);

  for (const [t, rows] of Object.entries(backup.tables)) addSheet(wb, TABLE_LABELS[t] || t, rows);
  if (backup.files?.length) addSheet(wb, 'Uploaded files', backup.files);

  return Buffer.from(await wb.xlsx.writeBuffer());
}
