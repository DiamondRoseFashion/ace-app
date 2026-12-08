// "Download full backup" in Settings (owner, admin, manager only):
// every ACE table, every row.
//   GET            → Excel file (easy to read)
//   GET ?format=json → restore file (exact copy, used to put data back)
import { NextResponse } from 'next/server';
import { adminClient } from '@/lib/pushServer';
import { MANAGEMENT_ROLES } from '@/lib/dataAccess';
import { buildFullBackup } from '@/lib/fullBackup';
import { buildFullBackupWorkbook } from '@/lib/fullBackupWorkbook';
import { localDateKey } from '@/lib/reminderSchedule';
import { logEvent } from '@/lib/monitor';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
export const maxDuration = 60;

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export async function GET(req) {
  const admin = adminClient();
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!token) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { data: { user } = {}, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !user) return NextResponse.json({ error: 'Not authenticated' }, { status: 401 });
  const { data: me } = await admin.from('profiles').select('role, full_name').eq('id', user.id).maybeSingle();
  if (!MANAGEMENT_ROLES.includes(me?.role)) return NextResponse.json({ error: 'Only the owner, admins and managers can download the full backup.' }, { status: 403 });

  try {
    const backup = await buildFullBackup(admin);
    backup.made_by = me?.full_name || user.email;
    const day = localDateKey(Date.now());
    await logEvent(admin, { level: 'info', source: 'backup', message: `Full backup downloaded by ${backup.made_by}` });
    if (new URL(req.url).searchParams.get('format') === 'json') {
      return new NextResponse(JSON.stringify(backup), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="ACE-restore-file-${day}.json"` },
      });
    }
    const buffer = await buildFullBackupWorkbook(backup);
    return new NextResponse(buffer, {
      status: 200,
      headers: { 'Content-Type': XLSX, 'Content-Disposition': `attachment; filename="ACE-full-backup-${day}.xlsx"` },
    });
  } catch (e) {
    return NextResponse.json({ error: `The backup couldn't be made: ${e.message}` }, { status: 500 });
  }
}
