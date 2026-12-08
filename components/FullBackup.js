'use client';

// Settings → Backup (owner, admin, manager): download a full copy of
// every ACE table – an Excel file to read, and a restore file that can
// put the data back exactly. ACE also saves a copy by itself every night.
import { useState } from 'react';
import Icon from '@/components/Icon';

export default function FullBackup({ supabase }) {
  const [busy, setBusy] = useState(''); // 'xlsx' | 'json' | ''
  const [msg, setMsg] = useState(null);

  async function download(kind) {
    setBusy(kind); setMsg(null);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch(`/api/full-backup${kind === 'json' ? '?format=json' : ''}`, {
        headers: { Authorization: `Bearer ${session?.access_token || ''}` },
      });
      if (!res.ok) {
        let text = 'The backup could not be made. Please try again.';
        try { text = (await res.json()).error || text; } catch { /* not json */ }
        setMsg({ ok: false, text });
        return;
      }
      const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') || '')?.[1]
        || (kind === 'json' ? 'ACE-restore-file.json' : 'ACE-full-backup.xlsx');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url; a.download = name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setMsg({ ok: true, text: `Downloaded ${name}. Keep it in a safe folder (e.g. OneDrive).` });
    } catch {
      setMsg({ ok: false, text: 'The backup could not be downloaded. Please check the internet and try again.' });
    } finally {
      setBusy('');
    }
  }

  return (
    <section className="card set-card" aria-label="Backup">
      <div className="modal-head"><h2>Full backup</h2></div>
      <div className="hint" style={{ marginBottom: 14 }}>
        A copy of <strong>all ACE data</strong>: projects, contacts, quotations, costing sheets, quotation PDF details,
        the product list, the Item List and its history, meetings, to-dos, support notes, team and settings.
        Pictures and uploaded files are listed by name only.
      </div>

      <div className="fb-row">
        <div>
          <strong>Excel backup</strong>
          <span>One tab for each part, easy to open and read.</span>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => download('xlsx')} disabled={!!busy}>
          <Icon name="download" size={15} className="ii" />{busy === 'xlsx' ? 'Preparing…' : 'Download Excel'}
        </button>
      </div>
      <div className="fb-row">
        <div>
          <strong>Restore file</strong>
          <span>An exact copy used to put data back if something is ever lost. Keep it with the Excel file.</span>
        </div>
        <button type="button" className="btn btn-ghost" onClick={() => download('json')} disabled={!!busy}>
          <Icon name="download" size={15} className="ii" />{busy === 'json' ? 'Preparing…' : 'Download restore file'}
        </button>
      </div>

      {msg && <div className={msg.ok ? 'notice ok' : 'notice err'} style={{ marginTop: 12 }}>{msg.text}</div>}

      <div className="set-divider" />
      <div className="hint">
        <strong>Also automatic:</strong> ACE saves a full copy by itself every night at 2:00 AM and keeps the last 14 nights.
        Downloading one here once a week gives you your own copy as well. The file contains prices – keep it private.
      </div>
    </section>
  );
}
