import { Fragment, useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { Panel, PanelHead, EmptyMini, Modal } from '../../components/proto.jsx';
import Combo from '../../components/Combo.jsx';
import './LeaveExtras.css';

// ---------------------------------------------------------------------------
// COMPANY HOLIDAY CALENDAR — list (sorted by date, year filter, export) and
// the Add / Edit Holiday form.
//
// WHAT IS STORED. The Holiday table has name, date and type only, so the form
// stores exactly those (routes/leave.js):
//   * Multi-day   → one row per day (From – To, at most 31 days)
//   * Repeat every year → next year's row is created on save (no yearly job)
//   * Optional holiday  → type "Optional"; two of them can be one choice ("choose one with"): an employee takes one of the pair
//     from the box at the top (a paid holiday the Team Lead approves) and the other freezes for that person (utils/optionalHoliday.js)
//   * Day               → worked out from the date, never stored
// Location / branch, "applicable to" and a description have NO column: every
// employee is Hyderabad branch and a holiday applies to everyone, and the form
// says so instead of pretending to save them.
// ---------------------------------------------------------------------------
const TYPES = ['National Holiday', 'Festival', 'Optional', 'Company', 'Restricted'];
const todayIso = () => new Date().toISOString().slice(0, 10);
const dayOf = (iso) => (iso && /^\d{4}-\d{2}-\d{2}$/.test(iso) ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long' }) : '');
const fmt = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '');
const EMPTY = { id: null, name: '', date: '', multi: false, toDate: '', type: 'Festival', optional: false, repeatYearly: false, choiceWithId: '' };

function HolidayForm({ initial, existing, onClose, onSaved }) {
  const [f, setF] = useState(initial);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const editing = !!f.id;
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const days = f.multi && f.date && f.toDate && f.toDate >= f.date ? Math.round((new Date(f.toDate) - new Date(f.date)) / 86400000) + 1 : 1;
  const past = f.date && f.date < todayIso();
  const dup = f.date && f.name.trim() && existing.some((h) => h.id !== f.id && h.date === f.date && h.name.trim().toLowerCase() === f.name.trim().toLowerCase());

  async function save() {
    setError('');
    if (!f.name.trim()) { setError('Holiday name is required.'); return; }
    if (!f.date) { setError('Date is required.'); return; }
    if (f.multi && (!f.toDate || f.toDate < f.date)) { setError('The To date must be on or after the From date.'); return; }
    if (f.multi && days > 31) { setError('A multi-day holiday can cover at most 31 days.'); return; }
    if (dup) { setError(`"${f.name.trim()}" is already on the calendar for ${fmt(f.date)}.`); return; }
    setBusy(true);
    try {
      if (editing) {
        await api.put(`/leave/holidays/${f.id}`, { name: f.name.trim(), date: f.date, type: f.type, optional: f.optional, choiceWithId: f.optional ? f.choiceWithId : undefined });
      } else {
        await api.post('/leave/holidays', {
          name: f.name.trim(), date: f.date, toDate: f.multi ? f.toDate : undefined, type: f.type, optional: f.optional, repeatYearly: f.repeatYearly,
          choiceWithId: f.optional && !f.multi ? f.choiceWithId : undefined,
        });
      }
      onSaved(editing ? `${f.name.trim()} updated.` : `${f.name.trim()} added${days > 1 ? ` (${days} days)` : ''}${f.repeatYearly ? ' — and next year’s entry' : ''}.`);
    } catch (e) {
      setError(e.response?.data?.error || 'Could not save the holiday.');
    } finally { setBusy(false); }
  }

  return (
    <Modal
      title={editing ? 'Edit Holiday' : 'Add Holiday'}
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={save}>{editing ? 'Save changes' : 'Add holiday'}</button></>}
    >
      <div className="field"><label>Holiday name <span style={{ color: 'var(--red)' }}>*</span></label>
        <input value={f.name} maxLength={120} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Sankranti" /></div>
      {!editing && (
        <div className="lvx-halfday">
          <label><input type="radio" name="hmulti" checked={!f.multi} onChange={() => set('multi', false)} /> Single day</label>
          <label><input type="radio" name="hmulti" checked={f.multi} onChange={() => set('multi', true)} /> Multi-day</label>
        </div>
      )}
      <div className="grid-2">
        <div className="field"><label>{f.multi ? 'From date' : 'Date'} <span style={{ color: 'var(--red)' }}>*</span></label>
          <input type="date" value={f.date} onChange={(e) => set('date', e.target.value)} /></div>
        {f.multi
          ? <div className="field"><label>To date <span style={{ color: 'var(--red)' }}>*</span></label><input type="date" value={f.toDate} min={f.date || undefined} onChange={(e) => set('toDate', e.target.value)} /></div>
          : <div className="field"><label>Day</label><input value={dayOf(f.date)} readOnly disabled /></div>}
      </div>
      {f.multi && f.date && f.toDate && f.toDate >= f.date && (
        <div className="lvx-muted" style={{ marginBottom: 8 }}>{days} day{days === 1 ? '' : 's'}: {dayOf(f.date)} {fmt(f.date)} → {dayOf(f.toDate)} {fmt(f.toDate)} — one calendar entry per day.</div>
      )}
      <div className="grid-2">
        <div className="field"><label>Type</label>
          <Combo allowCustom value={f.optional ? 'Optional' : f.type} disabled={f.optional} onChange={(e) => set('type', e.target.value)}>
            {TYPES.map((t) => <option key={t}>{t}</option>)}
          </Combo></div>
        <div className="field"><label>Optional holiday</label>
          <label className="lvx-muted" style={{ display: 'flex', gap: 6, alignItems: 'center', fontWeight: 400 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={f.optional} onChange={(e) => set('optional', e.target.checked)} />
            Employees may choose to take it (saved as type “Optional”)
          </label></div>
      </div>
      {f.optional && !f.multi && (
        <div className="field">
          <label>Choose one with</label>
          <Combo value={f.choiceWithId} onChange={(e) => set('choiceWithId', e.target.value)}>
            <option value="">No other (stands alone)</option>
            {existing.filter((h) => h.type === 'Optional' && h.id !== f.id && h.date >= todayIso()).sort((a, b) => a.date.localeCompare(b.date))
              .map((h) => <option key={h.id} value={h.id}>{h.name} ({fmt(h.date)})</option>)}
          </Combo>
          <div className="lvx-muted">An employee takes one of the two; the other freezes for that person.</div>
        </div>
      )}
      <div className="grid-2">
        <div className="field"><label>Location / Branch</label><input value="Hyderabad" readOnly disabled title="Every employee is Hyderabad branch" /></div>
        <div className="field"><label>Applicable to</label><input value="All employees" readOnly disabled title="A holiday applies to every employee" /></div>
      </div>
      {!editing && (
        <label className="lvx-muted" style={{ display: 'flex', gap: 6, alignItems: 'center', margin: '4px 0 8px' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={f.repeatYearly} onChange={(e) => set('repeatYearly', e.target.checked)} />
          Repeat every year — also adds the same date next year when you save
        </label>
      )}
      <div className="lvx-note">
        Location, “applicable to” and a description cannot be saved — the holiday calendar has no such fields. Every employee is
        Hyderabad branch and a holiday applies to all of them (an optional one only to those who take it).
      </div>
      {past && <div className="lvx-note">Heads-up: {fmt(f.date)} is in the past.</div>}
      {dup && <div className="error-text">This name is already on the calendar for that date.</div>}
      {error && <div className="error-text">{error}</div>}
    </Modal>
  );
}

// YOUR OPTIONAL HOLIDAYS (founder 2026-12-22: "if one optional holiday is taken, the other must freeze, per employee"): one row per
// choice, a Take button on each; once one is taken the other reads Frozen. Only for a signed-in employee (the server sends `my`).
function MyOptionalHolidays({ holidays, onTaken }) {
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const groups = new Map();
  holidays.filter((h) => h.type === 'Optional' && h.my).sort((a, b) => a.date.localeCompare(b.date)).forEach((h) => {
    const key = h.choiceGroup || h.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(h);
  });
  const shown = [...groups.values()].filter((g) => g.some((h) => h.date >= todayIso()));
  if (!shown.length) return null;

  async function take() {
    setBusy(true); setError('');
    try {
      await api.post('/leave', { type: 'Optional Holiday', fromDate: ask.date, toDate: ask.date, reason: ask.name });
      const others = (ask.choiceWith || []).map((x) => x.name).join(' and ');
      setAsk(null);
      onTaken(`${ask.name} sent to your Team Lead for approval.${others ? ` ${others} is now frozen for you.` : ''}`);
    } catch (e) {
      setError(e.response?.data?.error || 'Could not take this holiday.');
    } finally { setBusy(false); }
  }
  const state = (h) => {
    const s = h.my.state;
    if (s === 'open') return <button className="btn btn-sm btn-primary" onClick={() => { setError(''); setAsk(h); }}>Take</button>;
    if (s === 'pending') return <span className="status pending">Waiting for approval</span>;
    if (s === 'taken') return <span className="status active">Taken</span>;
    if (s === 'frozen') return <span className="status lvx-frozen">Frozen</span>;
    if (s === 'on-leave') return <span className="lvx-muted">You are on leave that day</span>;
    return <span className="lvx-muted">Past</span>;
  };

  return (
    <div className="lvx-opt">
      <div className="lvx-opt-title">Your optional holidays <span className="lvx-muted">Paid holiday. Take one of each pair.</span></div>
      {shown.map((g) => (
        <div className="lvx-opt-pair" key={g[0].id}>
          {g.map((h, i) => (
            <Fragment key={h.id}>
              {i > 0 && <span className="lvx-opt-or">or</span>}
              <div className={`lvx-opt-card${h.my.state === 'frozen' ? ' frozen' : ''}${h.my.state === 'taken' || h.my.state === 'pending' ? ' chosen' : ''}`}>
                <div>
                  <div className="lvx-opt-name">{h.name}</div>
                  <div className="lvx-muted">{dayOf(h.date)}, {fmt(h.date)}</div>
                  {h.my.state === 'frozen' && <div className="lvx-muted">You took {h.my.because.name}</div>}
                </div>
                {state(h)}
              </div>
            </Fragment>
          ))}
        </div>
      ))}
      {ask && (
        <Modal
          title="Take optional holiday"
          onClose={() => setAsk(null)}
          footer={<><button className="btn" onClick={() => setAsk(null)}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={take}>Take {ask.name}</button></>}
        >
          <p><b>{ask.name}</b>, {dayOf(ask.date)} {fmt(ask.date)}. It goes to your Team Lead for approval.</p>
          {(ask.choiceWith || []).length > 0 && <p>{ask.choiceWith.map((x) => `${x.name} (${fmt(x.date)})`).join(' and ')} will be frozen for you.</p>}
          {error && <div className="error-text">{error}</div>}
        </Modal>
      )}
    </div>
  );
}

export default function HolidaysTab({ canManage, canEdit, canExport }) {
  const [holidays, setHolidays] = useState([]);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [hf, setHf] = useState({ q: '', type: '', when: '' });
  const [form, setForm] = useState(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function load() { api.get('/leave/holidays').then((res) => setHolidays(res.data)).catch(() => setError('Could not load the holiday calendar.')); }
  useEffect(load, []);

  const years = useMemo(() => [...new Set([String(new Date().getFullYear()), ...holidays.map((h) => String(h.date).slice(0, 4))])].sort().reverse(), [holidays]);
  const types = useMemo(() => [...new Set([...TYPES, ...holidays.map((h) => h.type).filter(Boolean)])], [holidays]);
  const shown = [...holidays].sort((a, b) => a.date.localeCompare(b.date)).filter((h) => {
    if (year && !String(h.date).startsWith(year)) return false;
    if (hf.q && !String(h.name || '').toLowerCase().includes(hf.q.trim().toLowerCase())) return false;
    if (hf.type && h.type !== hf.type) return false;
    if (hf.when === 'upcoming' && h.date < todayIso()) return false;
    if (hf.when === 'past' && h.date >= todayIso()) return false;
    return true;
  });

  async function remove(h) {
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Delete ${h.name} (${fmt(h.date)})?`)) return;
    setError('');
    try { await api.delete(`/leave/holidays/${h.id}`); setNotice(`${h.name} deleted.`); load(); } catch (e) { setError(e.response?.data?.error || 'Could not delete.'); }
  }
  async function exportXlsx() {
    setError('');
    try {
      const res = await api.get('/leave/holidays', { params: { year: year || undefined, format: 'xlsx' }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a'); a.href = url; a.download = `holidays-${year || 'all'}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { setError('Export is not included in your role’s permissions.'); }
  }
  const setH = (k, v) => setHf((x) => ({ ...x, [k]: v }));

  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title="Company Holiday Calendar">
        <span style={{ display: 'flex', gap: 8 }}>
          {canExport && <button className="btn btn-sm" onClick={exportXlsx}>Export Excel</button>}
          {canManage && <button className="btn btn-sm btn-primary" onClick={() => { setNotice(''); setForm({ ...EMPTY }); }}>+ Add Holiday</button>}
        </span>
      </PanelHead>
      <MyOptionalHolidays holidays={holidays} onTaken={(msg) => { setNotice(msg); setError(''); load(); }} />
      <div className="filter-row" style={{ margin: '12px 18px' }}>
        <Combo value={year} onChange={(e) => setYear(e.target.value)} style={{ minWidth: 110 }}>
          <option value="">All years</option>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </Combo>
        <input placeholder="Holiday name" value={hf.q} onChange={(e) => setH('q', e.target.value)} />
        <Combo value={hf.type} onChange={(e) => setH('type', e.target.value)}>
          <option value="">All types</option>
          {types.map((t) => <option key={t}>{t}</option>)}
        </Combo>
        <Combo value={hf.when} onChange={(e) => setH('when', e.target.value)}>
          <option value="">Upcoming and past</option>
          <option value="upcoming">Upcoming</option>
          <option value="past">Past</option>
        </Combo>
        <span className="small-muted" style={{ alignSelf: 'center' }}>{shown.length} of {holidays.length}</span>
      </div>
      {notice && <div className="notice" style={{ margin: '0 18px 8px' }}>{notice}</div>}
      {error && <div className="error-text" style={{ margin: '0 18px 8px' }}>{error}</div>}
      {shown.length === 0 ? <EmptyMini>{holidays.length ? 'No holidays match these filters.' : 'No holidays added yet — add the company holiday calendar for the year.'}</EmptyMini> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Date</th><th>Day</th><th>Holiday</th><th>Type</th><th>Actions</th></tr></thead>
            <tbody>
              {shown.map((h) => (
                <tr key={h.id}>
                  <td className="cell-muted" style={{ whiteSpace: 'nowrap' }}>
                    {fmt(h.date)}{' '}
                    {h.date === todayIso() && <span className="status active">Today</span>}
                    {h.date < todayIso() && <span className="status pending">Past</span>}
                  </td>
                  <td className="cell-muted">{h.day || dayOf(h.date)}</td>
                  <td>
                    {h.name}
                    {(h.choiceWith || []).length > 0 && <div className="lvx-muted">Choose one: this or {h.choiceWith.map((x) => x.name).join(' or ')}</div>}
                  </td>
                  <td className="cell-muted">{h.type || '—'}</td>
                  <td>
                    <span style={{ display: 'flex', gap: 6 }}>
                      {canEdit && <button className="btn btn-sm" onClick={() => { setNotice(''); setForm({ ...EMPTY, id: h.id, name: h.name, date: h.date, type: h.type && h.type !== 'Optional' ? h.type : 'Festival', optional: h.type === 'Optional', choiceWithId: h.choiceWith?.[0]?.id || '' }); }}>Edit</button>}
                      {canEdit && <button className="btn btn-sm btn-ghost" onClick={() => remove(h)}>Delete</button>}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {form && (
        <HolidayForm
          initial={form}
          existing={holidays}
          onClose={() => setForm(null)}
          onSaved={(msg) => { setForm(null); setNotice(msg); load(); }}
        />
      )}
    </Panel>
  );
}
