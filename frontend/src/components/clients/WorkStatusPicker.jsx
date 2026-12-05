// ---------------------------------------------------------------------------
// A CLIENT'S WORK STATUS, SET FROM WHERE YOU ARE (founder 2026-12-01: "status ikkadey pettukuney laaga pettu" - on the Clients list row).
// saveWorkStatus is the one way to save it (the client's Follow-ups uses it too): choosing No requirement or Stopped while jobs are still
// open lists those jobs and asks to close them (founder: "modular ki requirement ledhu, so no req ani pedthuntey theeskovatledu");
// the server (utils/clientFollowLog.js setStatus) closes them only on that yes. The BDE team and Admins may set it; the server checks.
// ---------------------------------------------------------------------------
import { useState } from 'react';
import api from '../../api';

export const WORK_STATUS_CHOICES = ['Running', 'On hold', 'Stopped', 'No requirement'];

// -> { ok: true, message } | { ok: false, cancelled: true } | { ok: false, error }
export async function saveWorkStatus(clientId, status) {
  try {
    await api.put('/client-followlog/status', { clientId, status });
    return { ok: true, message: status ? `Work status: ${status}.` : 'Work status cleared.' };
  } catch (e) {
    const d = (e.response && e.response.data) || {};
    if (d.code === 'OPEN_REQUIREMENTS') {
      if (!window.confirm(d.error)) return { ok: false, cancelled: true };
      try {
        await api.put('/client-followlog/status', { clientId, status, closeOpen: true });
        return { ok: true, message: `${(d.open || []).length} requirement(s) closed. Work status: ${status}.` };
      } catch (e2) { return { ok: false, error: (e2.response && e2.response.data && e2.response.data.error) || 'That did not save. Please try again.' }; }
    }
    return { ok: false, error: d.error || 'That did not save. Please try again.' };
  }
}

export default function WorkStatusPicker({ c, onSaved, onError }) {
  const [busy, setBusy] = useState(false);
  const pick = async (v) => {
    setBusy(true);
    const r = await saveWorkStatus(c.id, v);
    setBusy(false);
    // the new status shows at once (founder 2026-12-05: 'status maarusthuntey quick ga change avvatledhu'): onSaved gets the status picked
    if (r.ok) { if (onSaved) onSaved(`${c.name}: ${r.message}`, v || null); } else if (!r.cancelled && onError) onError(r.error);
  };
  return (
    <select className="input clrole-status-pick" style={{ width: 'auto', minWidth: 140, marginTop: 4, padding: '2px 6px', fontSize: 12.5 }} disabled={busy}
      aria-label={`Work status of ${c.name}`} title="Set the work status here" value="" onChange={(e) => { if (e.target.value) pick(e.target.value === '__clear' ? '' : e.target.value); }}>
      <option value="">{busy ? 'Saving…' : `Work status: ${c.deskStatus || 'Not set'} ▾`}</option>
      {WORK_STATUS_CHOICES.filter((w) => w !== c.deskStatus).map((w) => <option key={w} value={w}>{`Set ${w}`}</option>)}
      {c.deskStatus && <option value="__clear">Clear (let TeamLink decide)</option>}
    </select>
  );
}
