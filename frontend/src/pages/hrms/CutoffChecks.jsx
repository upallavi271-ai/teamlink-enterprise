// Payroll cut-off checks (HR gap area 14): a section inside Payroll & Compensation. What to look at before salaries are calculated and
// paid, the office's dates, "looked at" marks and the Super Admin's lock. The checks only read.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, getFile } from './Complaints.jsx';
import { FieldsForm, Table, Kpis, Heading, fmt } from './RegisterKit.jsx';

const BASE = '/payroll-cutoff';
const monthName = (ym) => new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function Check({ c, month, onDone }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const { busy, act, notes } = useAct();
  const go = async (fn, ok) => { if (await act(fn, ok)) onDone(); };
  const salary = c.key === 'salaryChanged';
  return (
    <div style={{ borderBottom: '1px solid var(--line, #d9dfdc)', padding: '8px 0' }}>
      <div className="drg-filters" style={{ marginBottom: 0 }}>
        <button type="button" className="drg-link" aria-expanded={open} onClick={() => setOpen(!open)}>{c.title}</button>
        <span className={c.level === 'fix' ? 'drg-late' : ''}>{c.count}</span>
        <span className="drg-grow" />
        <span className="small-muted">{c.signoff ? `Looked at by ${c.signoff.by}, ${fmt(c.signoff.on)}${c.signoff.changed ? ' (the number has changed since)' : ''}` : c.level === 'fix' ? 'Sort out before calculating' : 'Look before paying'}</span>
      </div>
      {open && (
        <div style={{ paddingTop: 8 }}>
          {c.hint && <div className="small-muted drg-note">{c.hint}</div>}
          {c.signoff?.note && <div className="small-muted drg-note">Note: {c.signoff.note}</div>}
          {notes}
          <Table head={salary ? [...c.columns, ''] : c.columns} rows={c.rows.map((r, i) => (
            <tr key={i}>{r.map((v, j) => <td key={j}>{v}</td>)}
              {salary && <td className="drg-row-actions">{c.ids?.[i] && !c.ids[i].checked && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => go(() => api.post(`${BASE}/salary-check/${c.ids[i].id}`), 'Confirmed.')}>I confirm it</button>}</td>}
            </tr>))} />
          {c.count > c.rows.length && <div className="small-muted">Showing the first {c.rows.length}. The download has the same.</div>}
          <div className="drg-filters">
            <input style={{ width: 320 }} placeholder="Note (optional)" aria-label={`Note for ${c.title}`} value={note} onChange={(e) => setNote(e.target.value)} />
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => go(() => api.post(`${BASE}/signoff`, { month, key: c.key, note }), 'Marked.')}>Mark as looked at</button>
          </div>
        </div>
      )}
    </div>
  );
}

export function CutoffSection() {
  const [month, setMonth] = useState('');
  const { data, error, load } = useData(`${BASE}/overview?month=${month}`);
  const { act, notes } = useAct();
  const [showClear, setShowClear] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  if (!data) return <Wait error={error} />;
  const found = data.checks.filter((c) => c.count > 0);
  const clear = data.checks.filter((c) => c.count === 0);
  const go = async (fn, ok) => { if (await act(fn, ok)) load(); };
  const states = Object.entries(data.status).map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ');
  return (
    <>
      <div className="drg-filters">
        <label htmlFor="co-month">Payroll month</label>
        <select id="co-month" value={data.month} onChange={(e) => setMonth(e.target.value)}>{data.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
        <span className="small-muted">{fmt(data.from)} to {fmt(data.to)}{data.records ? ` · payroll records: ${states}` : ' · not calculated yet'}</span>
        <span className="drg-grow" />
        <button type="button" className="btn btn-sm" onClick={() => getFile(`${BASE}/export`, { month: data.month, format: 'xlsx' }, `Payroll checks ${data.month}.xlsx`)}>Download</button>
        {data.canLock && <button type="button" className="btn btn-sm" onClick={() => setSettingsOpen(!settingsOpen)}>Dates</button>}
      </div>
      <Kpis items={data.calendar.map((s) => [fmt(s.due), `${s.name}${s.done ? ': done' : s.late ? ': overdue' : ''}`, s.late])} />
      {settingsOpen && <FieldsForm title="Days after the pay period ends" initial={data.settings} onSubmit={(v) => api.put(`${BASE}/settings`, v)} onDone={() => { setSettingsOpen(false); load(); }} onCancel={() => setSettingsOpen(false)} fields={[
        { key: 'inputDays', label: 'Leave and corrections decided by', type: 'number' }, { key: 'approveDays', label: 'Payroll approved by', type: 'number' }, { key: 'payDays', label: 'Salaries paid by', type: 'number' }, { key: 'changePct', label: 'Flag a net pay change above this %', type: 'number' }]} />}
      {notes}
      {data.lock ? (
        <div className="drg-off">This period is locked by {data.lock.frozenByName}. Nobody but the Super Admin can decide leave, corrections or late coming for these days, or change their attendance.
          {data.canLock && <> <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm('Unlock these days?')) go(() => api.post(`${BASE}/unlock/${data.lock.id}`), 'Unlocked.'); }}>Unlock</button></>}
        </div>
      ) : data.canLock && data.lockable ? (
        <div className="drg-filters">
          <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm(`Lock ${fmt(data.from)} to ${fmt(data.to)}? Team Leads and HR will not be able to decide leave or change attendance for these days until you unlock them.`)) go(() => api.post(`${BASE}/lock`, { month: data.month }), 'Locked.'); }}>Lock these days</button>
          <span className="small-muted">Optional. Use it while salaries are being prepared.</span>
        </div>
      ) : null}
      <Heading>{found.length ? `${found.length} ${found.length === 1 ? 'thing' : 'things'} to look at` : 'Nothing to look at'}</Heading>
      {found.map((c) => <Check key={`${data.month}-${c.key}`} c={c} month={data.month} onDone={load} />)}
      <div className="drg-filters" style={{ marginTop: 10 }}><button type="button" className="drg-link" aria-expanded={showClear} onClick={() => setShowClear(!showClear)}>{clear.length} checks found nothing</button></div>
      {showClear && <ul>{clear.map((c) => <li key={c.key}>{c.title}</li>)}</ul>}
      {data.locks.length > 0 && (
        <>
          <Heading>Lock history</Heading>
          <Table head={['Days', 'Locked by', 'On', 'Unlocked by']} rows={data.locks.map((l) => <tr key={l.id}><td>{fmt(l.fromDate)} to {fmt(l.toDate)}</td><td>{l.frozenByName}</td><td>{fmt(l.createdAt)}</td><td>{l.liftedByName ? `${l.liftedByName}, ${fmt(l.liftedAt)}` : 'Still locked'}</td></tr>)} />
        </>
      )}
    </>
  );
}
