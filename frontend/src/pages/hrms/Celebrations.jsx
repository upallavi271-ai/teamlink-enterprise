// COMPANY CELEBRATIONS (founder 2026-12-23): HR applies (the Super Admin may too), the Super Admin approves or rejects with a
// remark. A section inside Employee Services > Announcements, and the waiting ones again on the Super Admin's Dashboard.
// The server says who may see it (GET /celebrations/access); everybody else gets nothing here.
// The same section also holds FESTIVAL GREETINGS (founder 2026-12-31: the New Year greeting for every festival, one common look): which
// festivals greet staff when they open the app, on or off, and the wish line of each (backend utils/festivals.js). Nothing is sent to anybody.
import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import Fold from '../../components/Fold.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { AssignRow } from '../../components/proto.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import { GreetingScene } from '../../components/FestiveWelcome.jsx';

const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const dayText = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const timeText = (t) => { if (!t) return ''; const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
const whenText = (r) => [dayText(r.date), timeText(r.time)].filter(Boolean).join(', ');
const rupees = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const stamp = (t) => new Date(t).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true });
const BADGE = { Pending: 'status pending', Approved: 'status approved', Rejected: 'status rejected', Cancelled: 'status' };

function RequestForm({ row, decides, onClose, onSaved }) {
  const [f, setF] = useState(row
    ? { name: row.name, date: row.date, time: row.time || '', place: row.place, budget: String(row.budget), notes: row.notes || '' }
    : { name: '', date: '', time: '', place: '', budget: '', notes: '' });
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((old) => ({ ...old, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => (row ? api.put(`/celebrations/${row.id}`, f) : api.post('/celebrations', f)), 'Could not save the request');
    const told = row ? 'Saved. The Super Admin has been told about the change.' : 'Sent to the Super Admin for approval.';
    if (res) onSaved(decides ? (row ? 'Saved.' : 'Added. Press Approve to approve it.') : told);
  }
  return (
    <ComposeModal title={row ? 'Change celebration request' : 'New celebration request'} onClose={onClose} onSubmit={submit} submitLabel={row ? 'Save changes' : decides ? 'Add request' : 'Send for approval'} busy={busy} error={error}>
      <Field label="What is being celebrated" required><input value={f.name} maxLength={120} onChange={set('name')} placeholder="e.g. New Year celebration" /></Field>
      <Row>
        <Field label="Date" required><input type="date" value={f.date} min={today()} onChange={set('date')} /></Field>
        <Field label="Time (optional)"><input type="time" value={f.time} onChange={set('time')} /></Field>
      </Row>
      <Field label="Place" required><input value={f.place} maxLength={200} onChange={set('place')} placeholder="e.g. Office hall" /></Field>
      <Field label="Estimated budget (₹)" required><input type="number" inputMode="decimal" min="0" step="1" value={f.budget} onChange={set('budget')} /></Field>
      <Field label="Short notes (optional)"><textarea rows="3" maxLength={1000} value={f.notes} onChange={set('notes')} /></Field>
    </ComposeModal>
  );
}

function DecideForm({ row, decision, own, onClose, onSaved, onStale }) {
  const [remark, setRemark] = useState('');
  const { busy, error, setError, run } = useSubmit();
  const reject = decision === 'Rejected';
  async function submit() {
    if (reject && !remark.trim()) { setError('Write why it is rejected, so HR knows.'); return; }
    const res = await run(() => api.post(`/celebrations/${row.id}/decide`, { decision, remark, seenAt: row.updatedAt })
      // somebody changed or decided it meanwhile: close this box, so the next look shows the fresh details
      .catch((e) => { if (e.response?.status !== 409) throw e; onStale(e.response.data.error); return null; }), 'Could not save your decision');
    if (res) onSaved(own ? `${decision}: ${row.name}.` : `${decision}: ${row.name}. ${row.requestedBy} has been told.`);
  }
  return (
    <ComposeModal title={`${reject ? 'Reject' : 'Approve'}: ${row.name}`} onClose={onClose} onSubmit={submit} submitLabel={reject ? 'Reject' : 'Approve'} busy={busy} error={error}>
      <div className="cell-muted" style={{ fontSize: 12.5, marginBottom: 8 }}>{whenText(row)} · {row.place} · Budget {rupees(row.budget)} · asked by {row.requestedBy}</div>
      <Field label={reject ? 'Remark (why it is rejected)' : 'Remark (optional)'} required={reject}><textarea rows="3" maxLength={500} value={remark} onChange={(e) => setRemark(e.target.value)} /></Field>
    </ComposeModal>
  );
}

function Requests({ access, onChanged }) {
  const { user } = useAuth();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [form, setForm] = useState(null); // { row } : row = null for a new request
  const [deciding, setDeciding] = useState(null); // { row, decision }
  const load = () => api.get('/celebrations')
    .then((r) => { setRows(r.data.rows); setError(''); onChanged(); })
    .catch((e) => setError(e.response?.data?.error || 'Could not load the requests.'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Opened from a bell alert (?section=celebrations): the notices above load late and push this down (worst on a phone), so come back to it.
  const box = useRef(null);
  const [params] = useSearchParams();
  const asked = params.get('section') === 'celebrations';
  const loaded = !!rows;
  useEffect(() => {
    if (!asked || !loaded) return undefined;
    const timers = [400, 1500].map((ms) => setTimeout(() => box.current?.closest('section')?.scrollIntoView({ block: 'start' }), ms));
    return () => timers.forEach(clearTimeout);
  }, [asked, loaded]);
  const page = usePaged(rows || []);
  const saved = (message) => { setForm(null); setDeciding(null); setNote(message); load(); };

  async function cancel(row) {
    if (!window.confirm(`Cancel the request "${row.name}"?`)) return;
    try {
      await api.post(`/celebrations/${row.id}/cancel`);
      setNote(`Cancelled: ${row.name}`);
    } catch (e) {
      setNote(e.response?.data?.error || 'Could not cancel the request.');
    }
    load();
  }

  return (
    <div ref={box}>
      {access.canRaise && <button type="button" className="btn btn-primary btn-sm" style={{ marginBottom: 10 }} onClick={() => { setNote(''); setForm({ row: null }); }}>+ New celebration request</button>}
      {note && <div className="notice" role="status">{note}</div>}
      {error && <div className="error-text">{error}</div>}
      {rows && !rows.length && <div className="cell-muted" style={{ fontSize: 12.5 }}>No celebration requests yet.</div>}
      {page.slice.map((r) => (
        <AssignRow key={r.id} flush>
          <span style={{ minWidth: 0 }}>
            <b>{r.name}</b><br />
            <span style={{ fontSize: 12.5 }}>{whenText(r)} · {r.place} · Budget {rupees(r.budget)}</span><br />
            {r.notes && <><span className="cell-muted" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{r.notes}</span><br /></>}
            <span className="cell-muted" style={{ fontSize: 11.5 }}>Asked by {r.requestedBy} on {stamp(r.createdAt)}</span>
            {r.decidedBy && <><br /><span className="cell-muted" style={{ fontSize: 11.5 }}>{r.status} by <b>{r.decidedBy}</b> on {stamp(r.decidedAt)}</span></>}
            {r.remark && <><br /><span style={{ fontSize: 12.5 }}>Remark: {r.remark}</span></>}
          </span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <span className={BADGE[r.status] || 'status'}>{r.status === 'Pending' ? 'Waiting for Super Admin' : r.status}</span>
            {r.status === 'Pending' && access.canDecide && (
              <>
                <button type="button" className="btn btn-primary btn-sm" onClick={() => { setNote(''); setDeciding({ row: r, decision: 'Approved' }); }}>Approve</button>
                <button type="button" className="btn btn-sm" onClick={() => { setNote(''); setDeciding({ row: r, decision: 'Rejected' }); }}>Reject</button>
              </>
            )}
            {r.status === 'Pending' && (access.canChangeAll || r.requestedById === user?.id) && (
              <>
                <button type="button" className="btn btn-sm" onClick={() => { setNote(''); setForm({ row: r }); }}>Edit</button>
                <button type="button" className="btn btn-sm" onClick={() => cancel(r)}>Cancel request</button>
              </>
            )}
          </span>
        </AssignRow>
      ))}
      {rows && rows.length > 0 && <Pager page={page} noun="requests" />}
      {form && <RequestForm row={form.row} decides={access.canDecide} onClose={() => { setForm(null); load(); }} onSaved={saved} />}
      {deciding && <DecideForm row={deciding.row} decision={deciding.decision} own={deciding.row.requestedById === user?.id} onClose={() => setDeciding(null)} onSaved={saved} onStale={(message) => { setDeciding(null); setNote(message); load(); }} />}
    </div>
  );
}

// The waiting requests on the Super Admin's Dashboard (founder 2026-12-23: "Yes, show there"). Nothing at all when none is waiting.
export function CelebrationsWaiting() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [note, setNote] = useState('');
  const [deciding, setDeciding] = useState(null); // { row, decision }
  const load = () => api.get('/celebrations/access')
    .then((a) => (a.data.canDecide && a.data.pending ? api.get('/celebrations').then((r) => r.data.rows.filter((x) => x.status === 'Pending')) : []))
    .then(setRows)
    .catch(() => {}); // a card that cannot load stays away; the section in Announcements still works
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const done = (message) => { setDeciding(null); setNote(message); load(); };
  if (!rows.length && !note) return null;
  return (
    <div className="panel" role="region" aria-label="Celebrations waiting for your approval">
      <div className="panel-head">
        <h3>Celebrations waiting for your approval{rows.length ? `: ${rows.length}` : ''}</h3>
        <Link className="link-btn" to="/employee-services?tab=announcements&section=celebrations">Open all →</Link>
      </div>
      {note && <div className="notice" role="status" style={{ margin: '8px 14px' }}>{note}</div>}
      {rows.slice(0, 5).map((r) => (
        <AssignRow key={r.id}>
          <span style={{ minWidth: 0 }}>
            <b>{r.name}</b><br />
            <span style={{ fontSize: 12.5 }}>{whenText(r)} · {r.place} · Budget {rupees(r.budget)}</span><br />
            {r.notes && <><span className="cell-muted" style={{ fontSize: 12, whiteSpace: 'pre-wrap' }}>{r.notes}</span><br /></>}
            <span className="cell-muted" style={{ fontSize: 11.5 }}>Asked by {r.requestedBy} on {stamp(r.createdAt)}</span>
          </span>
          <span style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <button type="button" className="btn btn-primary btn-sm" onClick={() => { setNote(''); setDeciding({ row: r, decision: 'Approved' }); }}>Approve</button>
            <button type="button" className="btn btn-sm" onClick={() => { setNote(''); setDeciding({ row: r, decision: 'Rejected' }); }}>Reject</button>
          </span>
        </AssignRow>
      ))}
      {deciding && <DecideForm row={deciding.row} decision={deciding.decision} own={deciding.row.requestedById === user?.id} onClose={() => setDeciding(null)} onSaved={done} onStale={done} />}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------------------------------------------
// FESTIVAL GREETINGS: one row per festival of the year. The days come from Leave & Holidays (festivals that move with the moon) or are fixed.
const shortDay = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
function daysText(f, year) {
  if (!f.days.length) return `Not on the holiday list for ${year} yet. Add it in Leave & Holidays and it will greet by itself.`;
  return f.days.map(shortDay).join(', ') + (f.note ? ` · ${f.note}` : f.source === 'list' ? ' · from the holiday list' : '');
}

function FestivalGreetings() {
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [edit, setEdit] = useState(null); // { id, text }
  const [preview, setPreview] = useState(null);
  const first = String(user?.name || '').replace(/\(.*\)/, '').trim().split(/\s+/)[0];
  const thisYear = Number(today().slice(0, 4));
  const load = (year) => api.get('/celebrations/festivals', { params: year ? { year } : {} })
    .then((r) => { setData(r.data); setError(''); })
    .catch((e) => setError(e.response?.data?.error || 'Could not load the festival greetings.'));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function send(key, call, told) {
    setBusy(key); setNote(''); setError('');
    try {
      const r = await call();
      setData(r.data);
      setNote(told);
      setEdit(null);
    } catch (e) {
      setError(e.response?.data?.error || 'Could not save.');
    }
    setBusy('');
  }
  const put = (f, patch, told) => send(f.id, () => api.put(`/celebrations/festivals/${f.id}`, { ...patch, year: data.year }), told);

  if (!data) return error ? <div className="error-text">{error}</div> : <div className="cell-muted" style={{ fontSize: 12.5 }}>Loading…</div>;
  const next = data.next;
  return (
    <div>
      <div className="cell-muted" style={{ fontSize: 12.5, marginBottom: 8, lineHeight: 1.5 }}>
        One greeting look for every festival (New Year on 1 Jan opens as a golden envelope), shown once each time staff open or refresh the app. It comes on the festival day and, with "Advance" on, on the
        last working day before it. Festivals that move with the moon take their days from Leave &amp; Holidays. Nothing is sent to anybody outside the app.
      </div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="cell-muted" style={{ fontSize: 12.5 }}>Year</span>
          <select value={data.year} onChange={(e) => load(Number(e.target.value))}>
            {[thisYear, thisYear + 1].map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
          <input type="checkbox" checked={data.advance} disabled={busy === 'advance'}
            onChange={(e) => send('advance', () => api.put('/celebrations/festivals', { advance: e.target.checked, year: data.year }), e.target.checked ? '"Advance" is on: staff also get the greeting on the last working day before.' : '"Advance" is off: staff get the greeting on the festival day only.')} />
          <span style={{ fontSize: 13 }}>Also greet on the last working day before (“Advance Happy …”)</span>
        </label>
      </div>
      {next && <div style={{ fontSize: 13, marginBottom: 8 }}>Next greeting: <b>{next.emoji} {next.name}</b>, {shortDay(next.date)} {next.date.slice(0, 4)}</div>}
      {note && <div className="notice" role="status">{note}</div>}
      {error && <div className="error-text">{error}</div>}
      {data.festivals.map((f) => (
        <AssignRow key={f.id} flush>
          <span style={{ minWidth: 0, flex: '1 1 260px' }}>
            <b>{f.emoji} {f.name}</b><br />
            <span className="cell-muted" style={{ fontSize: 12 }}>{daysText(f, data.year)}</span><br />
            {edit && edit.id === f.id ? (
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                <input style={{ flex: '1 1 240px', minWidth: 0 }} value={edit.text} maxLength={200} autoFocus aria-label={`Wish line for ${f.name}`}
                  onChange={(e) => setEdit({ id: f.id, text: e.target.value })} />
                <button type="button" className="btn btn-primary btn-sm" disabled={busy === f.id || !edit.text.trim()} onClick={() => put(f, { wish: edit.text }, `Saved the wish for ${f.name}.`)}>Save</button>
                <button type="button" className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button>
                {edit.text.includes('{year}') && <span className="cell-muted" style={{ fontSize: 11.5, flexBasis: '100%' }}>{'{year}'} becomes the year of the festival, so the line stays right every year.</span>}
              </span>
            ) : (
              <span style={{ fontSize: 12.5 }}>
                “{f.shown}” {f.edited && <span className="cell-muted">(edited)</span>}{' '}
                <button type="button" className="link-btn" onClick={() => setEdit({ id: f.id, text: f.wish })}>Edit wish</button>
                {f.edited && <> · <button type="button" className="link-btn" disabled={busy === f.id} onClick={() => put(f, { wish: '' }, `The usual wish is back for ${f.name}.`)}>Use the usual wish</button></>}
              </span>
            )}
          </span>
          <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            <label style={{ display: 'flex', gap: 6, alignItems: 'center', cursor: 'pointer' }}>
              <input type="checkbox" checked={f.on} disabled={busy === f.id}
                onChange={(e) => put(f, { on: e.target.checked }, `${f.name}: greeting ${e.target.checked ? 'on' : 'off'}.`)} />
              <span style={{ fontSize: 13 }}>{f.on ? 'On' : 'Off'}</span>
            </label>
            <button type="button" className="btn btn-sm" onClick={() => setPreview(f.preview)}>Preview</button>
          </span>
        </AssignRow>
      ))}
      {preview && <GreetingScene celebration={preview} first={first} onClose={() => setPreview(null)} />}
    </div>
  );
}

export default function Celebrations() {
  const [access, setAccess] = useState(null);
  const check = () => api.get('/celebrations/access').then((r) => setAccess(r.data)).catch(() => {});
  useEffect(() => { check(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (!access || !access.canSee) return null;
  const waiting = access.pending ? `${access.pending} waiting for ${access.canDecide ? 'your decision' : 'the Super Admin'}` : 'HR applies, the Super Admin approves';
  return (
    <>
      <Fold id="celebrations" title="Celebration approvals" hint={waiting}>
        <Requests access={access} onChanged={check} />
      </Fold>
      <Fold id="festival-greetings" title="Festival greetings" hint="The greeting staff see for every festival: on / off and the wish">
        <FestivalGreetings />
      </Fold>
    </>
  );
}
