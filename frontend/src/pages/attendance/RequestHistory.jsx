// ---------------------------------------------------------------------------
// HISTORY of regularization, late coming and early logout requests (the History view of RequestsBox.jsx), and "Regularize this day" from the day itself
// (founder 2026-12-15: option 1 - apply from the day in My Attendance, and see the history).
//   * RegularizeDayDialog: a small popup opened from a day row in My Attendance; the day and the times already there are filled in.
//   * RequestHistory: ONE read-only list of the three kinds - type, month, department and status filters, who decided and why.
// ---------------------------------------------------------------------------
import { useMemo, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import ExportMenu from '../../components/ExportMenu.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx';
import { DEFAULT_EMPLOYEE_STATUS, EMPLOYEE_STATUS_CHOICES, employeeStatusMatches } from '../../hrStatus';
import './late-permission.css';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const monthName = (ym) => `${MONTHS[Number(ym.slice(5, 7)) - 1] || ''} ${ym.slice(0, 4)}`;
const dayText = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }); };
const todayText = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const t12 = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
const TONE = { Pending: 'orange', Approved: 'green', Rejected: 'red', Cancelled: 'grey' };
const SAY = { Pending: 'Waiting', Approved: 'Approved', Rejected: 'Rejected', Cancelled: 'Cancelled' };
export const KIND_SAY = { reg: 'Regularization', late: 'Late coming', early: 'Early logout' };
export const KIND_TONE = { reg: 'blue', late: 'orange', early: 'grey' };

// ---- One list of both kinds, newest day first ----------------------------------------------------------------------------
export function historyRows(reg, late) {
  const out = [];
  (reg || []).forEach((r) => {
    const wf = r.workflow || {};
    const times = [r.requestedCheckIn ? `In ${t12(r.requestedCheckIn) || r.requestedCheckIn}` : '', r.requestedCheckOut ? `Out ${t12(r.requestedCheckOut) || r.requestedCheckOut}` : ''].filter(Boolean).join(' · ');
    out.push({
      key: `reg:${r.id}`, id: r.id, kind: 'reg', date: r.date, status: r.status, employee: r.employee || {}, made: r.createdAt || '',
      asked: times || 'Time correction', reason: r.reason || '', by: wf.decidedBy || '', remarks: wf.remarks || '',
      waitingOn: wf.currentOwnerName || '', ownerUserId: wf.currentOwnerUserId || null,
    });
  });
  (late || []).forEach((r) => {
    const wf = r.workflow || {};
    const early = r.kind === 'EarlyOut';
    out.push({
      key: `late:${r.id}`, id: r.id, kind: early ? 'early' : 'late', date: r.date, status: r.status, employee: r.employee || {}, made: r.requestedAt || r.createdAt || '',
      asked: `${early ? 'Left ' : (r.kind === 'Explain' ? 'Came ' : 'By ')}${t12(r.expectedTime) || '—'}`, reason: [r.reason, r.note && r.note !== r.reason ? r.note : ''].filter(Boolean).join(' - '),
      hasAttachment: !!r.hasAttachment, appliedBy: r.appliedBy || '',
      by: r.decidedBy || wf.decidedBy || '', remarks: r.decisionNote || wf.remarks || '',
      waitingOn: wf.currentOwnerName || '', ownerUserId: wf.currentOwnerUserId || null,
    });
  });
  return out.sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.made).localeCompare(String(a.made)));
}

export default function RequestHistory({ reg, late, seesOthers = false, isHR = false, startType = 'all' }) {
  const [type, setType] = useState(startType);
  const [dept, setDept] = useState('');
  // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): HR opens on the people still here; Exited / Relieved are one choice away.
  const [empStatus, setEmpStatus] = useState(isHR ? DEFAULT_EMPLOYEE_STATUS : '');
  const [status, setStatus] = useState('');
  const [month, setMonth] = useState(null); // null = the latest month that has a request
  const [q, setQ] = useState('');
  const all = useMemo(() => historyRows(reg, late), [reg, late]);
  const months = useMemo(() => [...new Set(all.map((r) => String(r.date).slice(0, 7)).filter((m) => /^\d{4}-\d{2}$/.test(m)))].sort().reverse(), [all]);
  const monthNow = month === null ? (months[0] || 'all') : month;

  const needle = q.trim().toLowerCase();
  const depts = [...new Set(all.map((r) => r.employee.department).filter(Boolean))].sort();
  const inScope = all.filter((r) => (type === 'all' || r.kind === type)
    && (!dept || r.employee.department === dept)
    && (!empStatus || employeeStatusMatches(empStatus, r.employee.employmentStatus))
    && (monthNow === 'all' || String(r.date).startsWith(monthNow))
    && (!needle || `${r.employee.name || ''} ${r.employee.employeeCode || ''}`.toLowerCase().includes(needle)));
  const count = (s) => inScope.filter((r) => r.status === s).length;
  const shown = status ? inScope.filter((r) => r.status === status) : inScope;
  const page = usePaged(shown, 10);
  const loading = reg === null || late === null;
  const tile = (s, label) => {
    const n = count(s);
    if (!n && s === 'Cancelled') return null;
    return <button key={s} type="button" className={`btn btn-sm${status === s ? ' btn-primary' : ''}`} aria-pressed={status === s} onClick={() => setStatus(status === s ? '' : s)}>{label} {n}</button>;
  };

  return (
    <div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '4px 18px 8px' }} data-testid="request-history-filters">
        {[['all', 'All'], ['late', 'Late coming'], ['early', 'Early logout'], ['reg', 'Regularization']].map(([k, label]) => (
          <button key={k} type="button" className={`btn btn-sm${type === k ? ' btn-primary' : ''}`} aria-pressed={type === k} onClick={() => setType(k)}>{label}</button>
        ))}
        <select aria-label="Month" value={monthNow} onChange={(e) => setMonth(e.target.value)} style={{ width: 'auto', minWidth: 150 }}>
          {months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
          <option value="all">All months</option>
        </select>
        {seesOthers && depts.length > 1 && (
          <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} style={{ width: 'auto', minWidth: 150 }}>
            <option value="">All departments</option>
            {depts.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        )}
        {isHR && (
          <select aria-label="Employee status" value={empStatus} onChange={(e) => setEmpStatus(e.target.value)} style={{ width: 'auto', minWidth: 140 }}>
            <option value="">Everyone</option>
            {EMPLOYEE_STATUS_CHOICES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        )}
        {seesOthers && <input aria-label="Search a person" placeholder="Search a name or code" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 190 }} />}
        {type === 'reg' && <span style={{ marginLeft: 'auto' }}><ExportMenu url="/insights/regularization/export" params={{ name: q.trim(), department: dept, empStatus, status }} note="Regularization requests matching these filters" /></span>}
      </div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', padding: '0 18px 10px' }} data-testid="request-history-counts">
        {tile('Pending', 'Waiting')}{tile('Approved', 'Approved')}{tile('Rejected', 'Rejected')}{tile('Cancelled', 'Cancelled')}
        {status && <button type="button" className="btn btn-sm" onClick={() => setStatus('')}>Clear</button>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr>{seesOthers && <th>Person</th>}<th>Type</th><th>Day</th><th>Asked</th><th>Status</th><th>Decided by, and why</th></tr></thead>
          <tbody>
            {page.slice.map((r) => {
              return (
                <tr key={r.key}>
                  {seesOthers && <td><b>{r.employee.name || '—'}</b><EmployeeStatusTag employee={r.employee} /><div className="small-muted">{r.employee.employeeCode || ''}</div></td>}
                  <td>{KIND_SAY[r.kind]}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{dayText(r.date)}</td>
                  <td className="cell-muted">{r.asked}{r.reason ? <div className="small-muted">{r.reason}</div> : null}</td>
                  <td><span className={`lp-chip tone-${TONE[r.status] || 'grey'}`}>{SAY[r.status] || r.status}</span></td>
                  <td className="cell-muted">
                    {r.status === 'Pending' ? (r.waitingOn ? `With ${r.waitingOn}` : 'Waiting for an approver')
                      : r.status === 'Cancelled' ? 'Cancelled by the person'
                        : `${r.by ? `By ${r.by}` : 'Decided'}${r.remarks ? ` — ${r.remarks}` : ''}`}
                  </td>
                </tr>
              );
            })}
            {loading && <tr><td colSpan={seesOthers ? 6 : 5} className="small-muted" style={{ padding: 16 }}>Loading…</td></tr>}
            {!loading && shown.length === 0 && <tr><td colSpan={seesOthers ? 6 : 5} className="small-muted" style={{ padding: 16 }}>{all.length === 0 ? 'No requests yet. Apply from a day in My Attendance, or with + Apply above.' : 'No requests match these choices.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="requests" />}
    </div>
  );
}

// ---- "Regularize this day": the popup opened from a day row in My Attendance ----------------------------------------------
export function RegularizeDayDialog({ day, onClose, onDone }) {
  const [date, setDate] = useState(day.date); // day.pick: opened from "+ Apply", the person chooses the day
  const [inTime, setInTime] = useState(day.checkIn ? String(day.checkIn).slice(0, 5) : '');
  const [outTime, setOutTime] = useState(day.checkOut ? String(day.checkOut).slice(0, 5) : '');
  const [reason, setReason] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(null);

  async function send() {
    setError('');
    if (!inTime && !outTime) { setError('Fill the check-in or the check-out time that should be on this day.'); return; }
    if (inTime && outTime && outTime <= inTime) { setError('The check-out must be after the check-in.'); return; }
    if (reason.trim().length < 3) { setError('Write a short reason.'); return; }
    setBusy(true);
    try {
      const r = await api.post('/attendance/regularizations', { date, requestedCheckIn: inTime || undefined, requestedCheckOut: outTime || undefined, reason: reason.trim() });
      setSent(r.data);
      if (onDone) onDone(r.data);
    } catch (e) { setError(e.response?.data?.error || 'Could not send. Please try again.'); } finally { setBusy(false); }
  }

  const title = day.pick ? 'Regularization' : `Regularize ${dayText(day.date)}`;
  if (sent) {
    const who = sent.workflow && sent.workflow.currentOwnerName;
    return (
      <Modal title={title} onClose={onClose} footer={<button type="button" className="btn btn-primary" onClick={onClose}>Done</button>}>
        <div className="notice green">Sent for approval{who ? `. It is with ${who}` : ''}.</div>
        <p className="small-muted" style={{ marginTop: 8 }}>You can see where it stands on this day, and in History on the Dashboard.</p>
      </Modal>
    );
  }
  return (
    <Modal title={title} onClose={onClose} footer={<><button type="button" className="btn" onClick={onClose}>Close</button><button type="button" className="btn btn-primary" disabled={busy} onClick={send}>Send for approval</button></>}>
      <p className="small-muted" style={{ marginTop: 0 }}>{day.status ? `This day reads "${day.status}". ` : ''}Put the times that should be on it.</p>
      {day.pick && <div className="field"><label>Day</label><input type="date" value={date} max={todayText()} onChange={(e) => e.target.value && setDate(e.target.value)} /></div>}
      <div className="grid-2">
        <div className="field"><label>Check-in</label><input type="time" value={inTime} onChange={(e) => setInTime(e.target.value)} /></div>
        <div className="field"><label>Check-out</label><input type="time" value={outTime} onChange={(e) => setOutTime(e.target.value)} /></div>
      </div>
      <div className="field"><label>Reason</label><textarea rows={3} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: forgot to tap out" /></div>
      {error && <div className="notice red">{error}</div>}
    </Modal>
  );
}
