// WORK FROM HOME (founder 2026-11-30: "give me the button for the work from home features so that I give which employee is suitable").
// The Super Admin ticks the people, picks the first day (and a last day, or leaves it open) and they read "Present - work from home" on
// their working days without any check-in. Server: /api/attendance/wfh (utils/workFromHome.js).
import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { fmtDay } from './DayReport.jsx';

const errOf = (e, f) => (e && e.response && e.response.data && e.response.data.error) || f;
const BOX = { width: 16, height: 16, minHeight: 0 };
const ENTRY = { display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', border: '1px solid var(--line)', borderRadius: 8, padding: '10px 12px', marginBottom: 8 };
const STATE_CLASS = { 'On now': 'active', 'Starts later': 'pending', Ended: '', Left: 'rejected' };

export default function WorkFromHome({ onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [sel, setSel] = useState(() => new Set());
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [edits, setEdits] = useState({}); // entry id -> { from, to } typed but not saved yet

  function load() {
    return api.get('/attendance/wfh')
      .then((r) => { setData(r.data); setFrom((f) => f || r.data.today); setEdits({}); })
      .catch((e) => setErr(errOf(e, 'Could not load work from home.')));
  }
  useEffect(() => { load(); }, []);

  // one place for every change: show the server's words, reload the list
  async function run(request, fallback) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await request();
      setMsg((r.data && r.data.message) || 'Saved.');
      await load();
      return true;
    } catch (e) { setErr(errOf(e, fallback)); return false; } finally { setBusy(false); }
  }

  const everyone = (data && data.employees) || [];
  const depts = [...new Set(everyone.map((e) => e.department).filter(Boolean))].sort();
  const shown = everyone.filter((e) => (!dept || e.department === dept)
    && (!q || `${e.employeeCode || ''} ${e.name || ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  const stateOf = new Map();
  ((data && data.entries) || []).forEach((x) => { if (x.state === 'On now' || x.state === 'Starts later') stateOf.set(x.employeeId, x.state); });
  const toggle = (id) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  async function add() {
    const names = everyone.filter((e) => sel.has(e.id)).map((e) => e.name);
    const past = from < data.today ? `\n\nThe first day is in the past: empty working days from ${fmtDay(from)} will also turn Present. A payroll month already calculated needs Calculate again.` : '';
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Put ${names.length} employee(s) on work from home from ${fmtDay(from)}${to ? ` to ${fmtDay(to)}` : ' until you stop it'}?\n\n${names.join(', ')}\n\nTheir working days will show Present without check-in and will be paid.${past}`)) return;
    if (await run(() => api.post('/attendance/wfh', { employeeIds: [...sel], from, to: to || null }), 'Could not add these employees.')) setSel(new Set());
  }
  const edited = (x) => ({ from: x.from, to: x.to || '', ...(edits[x.id] || {}) });
  const isChanged = (x) => { const v = edited(x); return v.from !== x.from || v.to !== (x.to || ''); };
  const type = (x, patch) => setEdits((cur) => ({ ...cur, [x.id]: { ...edited(x), ...patch } }));
  const saveDates = (x) => run(() => api.patch(`/attendance/wfh/${x.id}`, { from: edited(x).from, to: edited(x).to || null }), 'Could not save the dates.');
  function stopToday(x) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Stop work from home for ${x.name} after today (${fmtDay(data.today)})? Days up to today stay Present.`)) return;
    run(() => api.patch(`/attendance/wfh/${x.id}`, { to: data.today }), 'Could not stop it.');
  }
  function removeEntry(x) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Remove ${x.name} from work from home?\n\nThe days from ${fmtDay(x.from)} will no longer show Present: a working day with nothing else recorded will read Absent. To keep the past days, use "Stop after today" or set a last day instead.`)) return;
    run(() => api.delete(`/attendance/wfh/${x.id}`), 'Could not remove it.');
  }

  return (
    <Modal title="Work from home" size="xwide" onClose={onClose} footer={<button type="button" className="btn btn-sm" onClick={onClose}>Close</button>}>
      <div className="small-muted" style={{ marginBottom: 10 }}>
        The people added here show <b>Present (work from home)</b> on their working days without any check-in, and those days are paid.
        Applied leave, holidays and Sundays stay as they are. A day you mark by hand (for example Absent) stays as you marked it.
      </div>
      {err && <div className="notice red" role="alert">{err}</div>}
      {msg && <div className="notice" role="status">{msg}</div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && (
        <>
          <h4 style={{ fontSize: 13, margin: '4px 0 8px' }}>On the list ({data.entries.length})</h4>
          {data.entries.length === 0 ? <div className="small-muted" style={{ marginBottom: 12 }}>Nobody is on work from home yet. Add people below.</div> : (
            <div style={{ marginBottom: 14 }}>
              {data.entries.map((x) => (
                <div key={x.id} style={ENTRY}>
                  <div style={{ flex: '2 1 190px', minWidth: 0 }}><b>{x.name}</b><div className="small-muted">{[x.employeeCode, x.department].filter(Boolean).join(' · ')}</div>{x.warning && <div className="small-muted" style={{ color: 'var(--red)' }}>{x.warning}</div>}</div>
                  <label className="small-muted">First day<br /><input type="date" aria-label={`First day for ${x.name}`} value={edited(x).from} min={data.oldestFrom < x.from ? data.oldestFrom : x.from} onChange={(e) => type(x, { from: e.target.value })} /></label>
                  <label className="small-muted">Last day{!edited(x).to && ' (until stopped)'}<br /><input type="date" aria-label={`Last day for ${x.name}`} value={edited(x).to} min={edited(x).from} onChange={(e) => type(x, { to: e.target.value })} /></label>
                  <span className={`status ${STATE_CLASS[x.state] || ''}`}>{x.state}</span>
                  <span style={{ display: 'inline-flex', gap: 6, flexWrap: 'wrap', marginLeft: 'auto' }}>
                    {isChanged(x) && <button type="button" className="btn btn-sm btn-primary" disabled={busy || !edited(x).from} onClick={() => saveDates(x)}>Save</button>}
                    {!isChanged(x) && x.state === 'On now' && (!x.to || x.to > data.today) && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => stopToday(x)}>Stop after today</button>}
                    <button type="button" className="btn btn-sm" disabled={busy} onClick={() => removeEntry(x)}>Remove</button>
                  </span>
                </div>
              ))}
            </div>
          )}

          <h4 style={{ fontSize: 13, margin: '4px 0 8px' }}>Add employees</h4>
          <div className="filter-row">
            <input placeholder="Employee ID or name" aria-label="Search employee" value={q} onChange={(e) => setQ(e.target.value)} />
            <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)}>
              <option value="">All departments</option>
              {depts.map((d) => <option key={d}>{d}</option>)}
            </select>
            <span className="small-muted" style={{ alignSelf: 'center' }}>{sel.size} ticked</span>
          </div>
          <div className="tbl-wrap" style={{ maxHeight: 260, overflow: 'auto' }}>
            <table>
              <thead><tr><th style={{ width: 30 }} /><th>Employee</th></tr></thead>
              <tbody>
                {shown.map((e) => (
                  <tr key={e.id} onClick={() => toggle(e.id)} style={{ cursor: 'pointer' }}>
                    <td><input type="checkbox" style={BOX} aria-label={`Tick ${e.name}`} checked={sel.has(e.id)} onClick={(ev) => ev.stopPropagation()} onChange={() => toggle(e.id)} /></td>
                    <td style={{ whiteSpace: 'normal' }}><b>{e.name}</b><div className="small-muted">{[e.employeeCode, e.department].filter(Boolean).join(' · ')}</div>{stateOf.has(e.id) && <span className="status active">Work from home: {stateOf.get(e.id).toLowerCase()}</span>}</td>
                  </tr>
                ))}
                {shown.length === 0 && <tr><td colSpan={2} className="cell-muted">No employee matches.</td></tr>}
              </tbody>
            </table>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginTop: 12 }}>
            <label className="small-muted">First day<br /><input type="date" value={from} min={data.oldestFrom} onChange={(e) => setFrom(e.target.value)} /></label>
            <label className="small-muted">Last day (empty = until you stop it)<br /><input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !sel.size || !from} onClick={add}>
              {busy ? 'Saving…' : sel.size ? `Add ${sel.size} to work from home` : 'Add to work from home'}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
