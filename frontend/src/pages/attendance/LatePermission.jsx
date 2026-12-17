// ---------------------------------------------------------------------------
// THE POPUP for late coming and early logout (user, 2026-10-09 / 2026-10-10; early logout founder 2026-12-17).
// "Tell why I was late" (the time is read from the check-in), "I will be late", and early logout: pick a reason, add a note or a
// picture, send. The lists and the approving are in RequestsBox.jsx; MyAttendance.jsx opens this from the day itself.
// What approval does for late coming (said on the screen): the person stays Present and the day reads "Late (approved)". It STILL
// COUNTS as a late arrival for pay (founder 2026-12-01). An approved early logout is on record only.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import './late-permission.css';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayStr = () => ymd(new Date());
const addDaysStr = (iso, n) => { const d = new Date(`${iso}T00:00:00`); d.setDate(d.getDate() + n); return ymd(d); };
const t12 = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return '—'; const h = Number(m[1]); return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };

// ---------------------------------------------------------------------------
// The popup: "Tell why I was late" (kind Explain), "I will be late" (kind Advance), or early logout (kind EarlyOut - after the day it
// reads the check-out; before it, the person types the time they will leave).
// ---------------------------------------------------------------------------
// People who no longer work here are never offered in a picker (the server refuses them too).
const LEFT_STATUS = ['Exited', 'Relieved', 'Terminated', 'Inactive', 'Exit Process', 'Suspended'];

export function TellWhyDialog({ date: dateIn, kind = 'Explain', employeeId = '', employeeName = '', onClose, onDone }) {
  const [date, setDate] = useState(dateIn || todayStr());
  const [settings, setSettings] = useState({ pastDays: 7, reasons: [] });
  const [facts, setFacts] = useState(null);
  const [reasonCode, setReasonCode] = useState('');
  const [note, setNote] = useState('');
  const [expectedTime, setExpectedTime] = useState(kind === 'EarlyOut' ? '16:30' : '10:30');
  const [file, setFile] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);
  const explain = kind === 'Explain';
  const early = kind === 'EarlyOut';
  const leftAt = early && facts ? facts.leftAt : null;

  useEffect(() => { api.get('/late-permissions/settings').then((r) => setSettings(r.data)).catch(() => {}); }, []);
  useEffect(() => { setFacts(null); }, [date, kind, employeeId]);
  // asked again as the time is typed, so "I will be late" follows the time in the box (founder 2026-11-05: the time was not taken)
  useEffect(() => {
    let on = true;
    api.get('/late-permissions/eligible', { params: { date, kind, ...(explain ? {} : { expectedTime }), ...(employeeId ? { employeeId } : {}) } })
      .then((r) => { if (on) setFacts(r.data); }).catch((e) => { if (on) setFacts({ canApply: false, why: e.response?.data?.error || 'Could not check that day.' }); });
    return () => { on = false; };
  }, [date, kind, employeeId, explain, expectedTime]);

  async function send() {
    setError('');
    if (!reasonCode) { setError('Pick the reason first.'); return; }
    if (reasonCode === 'other' && note.trim().length < 3) { setError('Write a few words in the note.'); return; }
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('date', date); fd.append('kind', kind); fd.append('reasonCode', reasonCode);
      if (note.trim()) fd.append('note', note.trim());
      if (!explain) fd.append('expectedTime', expectedTime);
      if (employeeId) fd.append('employeeId', employeeId);
      if (file) fd.append('file', file);
      const r = await api.post('/late-permissions', fd);
      setSent(r.data);
      if (onDone) onDone(r.data);
    } catch (e) { setError(e.response?.data?.error || 'Could not send. Please try again.'); } finally { setBusy(false); }
  }

  const who = employeeName ? ` for ${employeeName}` : '';
  const title = early ? `Early logout${who}` : (explain ? `Tell why I was late${who}` : `I will be late${who}`);
  if (sent) {
    return (
      <Modal title={title} onClose={onClose} footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}>
        <div className="notice green">Sent. {sent.workflow?.currentOwnerName ? <><b>{sent.workflow.currentOwnerName}</b> ({sent.workflow.currentLabel}) has been asked to approve it. </> : 'Your approver has been asked. '}You will get a message when it is decided.</div>
        {early ? <p className="small-muted" style={{ marginTop: 10 }}>It is kept on record with your reason. An approval does not change the attendance or pay rules for that day.</p> : <p className="small-muted" style={{ marginTop: 10 }}>If it is approved the day reads “Late (approved)” and you stay Present. It still counts as a late arrival for the late-coming pay rule. You must still complete 9 hours that day, or it counts as a half day.</p>}
      </Modal>
    );
  }
  return (
    <Modal
      title={title}
      onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Close</button><button type="button" className="btn btn-primary" disabled={busy || !(facts && facts.canApply)} onClick={send}>{busy ? 'Sending…' : 'Send to my approver'}</button></>}
    >
      <div className="lp-dialog">
        <div className="field">
          <label>Day</label>
          <input type="date" value={date} max={explain ? todayStr() : undefined} min={explain || early ? addDaysStr(todayStr(), -settings.pastDays) : todayStr()} onChange={(e) => e.target.value && setDate(e.target.value)} />
        </div>
        {facts && facts.canApply && explain && (
          <div className="lp-came">You came at <b>{t12(facts.arrivedAt)}</b> that day (from your check-in). Late after the office start time.</div>
        )}
        {facts && !facts.canApply && <div className="notice amber">{facts.why}</div>}
        {!explain && !early && (
          <div className="field"><label>I will arrive by</label><input type="time" value={expectedTime} onChange={(e) => setExpectedTime(e.target.value)} /></div>
        )}
        {early && leftAt && <div className="lp-came">You left at <b>{t12(leftAt)}</b> that day (from your check-out), before closing time.</div>}
        {early && !leftAt && date >= todayStr() && (
          <div className="field"><label>I will leave at</label><input type="time" value={expectedTime} onChange={(e) => setExpectedTime(e.target.value)} /></div>
        )}
        <div className="field">
          <label>Why?</label>
          <div className="lp-reasons" role="radiogroup" aria-label="Reason">
            {(settings.reasons || []).filter((r) => !early || r.code !== 'traffic').map((r) => (
              <button key={r.code} type="button" role="radio" aria-checked={reasonCode === r.code} className={`lp-reason${reasonCode === r.code ? ' on' : ''}`} onClick={() => setReasonCode(r.code)}>{r.label}</button>
            ))}
          </div>
        </div>
        <div className="field"><label>Note {reasonCode === 'other' ? '(needed)' : '(optional)'}</label><textarea rows={2} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Anything your approver should know" /></div>
        <div className="field"><label>Picture or PDF (optional)</label><input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(e) => setFile(e.target.files && e.target.files[0] ? e.target.files[0] : null)} /></div>
        {early
          ? <div className="small-muted">Your TL approves it; a TL&apos;s own goes to the Super Admin. It is kept on record; it does not change the attendance or pay rules for that day.</div>
          : <div className="small-muted">Your TL approves it; a TL&apos;s own goes to the Super Admin. An approved late coming still counts for the late-coming pay rule. <b>9 hours are compulsory on a late day, even when approved</b> (in at 10:00 means out at 7:00 pm); less than 9 hours counts as a half day.</div>}
        {error && <div className="notice red" style={{ marginTop: 10 }}>{error}</div>}
      </div>
    </Modal>
  );
}

// Each filter's options are counted over the rows that match ALL THE OTHER filters, and options with none are hidden.
function facetOptions(rows, filters, key, valueOf, labelOf) {
  const m = new Map();
  rows.filter((r) => Object.keys(filters).every((k) => k === key || !filters[k] || matchOne(r, k, filters[k]))).forEach((r) => {
    const v = valueOf(r); if (!v) return;
    const cur = m.get(v) || { value: v, label: labelOf ? labelOf(r) : v, count: 0 };
    cur.count += 1; m.set(v, cur);
  });
  return [...m.values()].sort((a, b) => a.label.localeCompare(b.label));
}
function matchOne(r, k, v) {
  if (k === 'department') return (r.employee?.department || '') === v;
  if (k === 'employeeId') return r.employeeId === v;
  if (k === 'status') return r.status === v;
  if (k === 'from') return r.date >= v;
  if (k === 'to') return r.date <= v;
  return true;
}
