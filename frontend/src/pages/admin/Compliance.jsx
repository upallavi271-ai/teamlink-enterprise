// ---------------------------------------------------------------------------
// COMPLIANCE sections of Administration > HR audit checks (founder 2026-11-25, HR audit questionnaire). Not a module of its own: the
// HR audit checks page shows these beside its checks. Calendar, Statutory records, Self-audits, Audit findings, Gratuity.
// Reading is for everybody who may open the page; the buttons that change something show only for HR, Admin and Super Admin
// (the server decides again: utils/compliance.js).
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import './Compliance.css';

const pretty = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const money = (n) => (n === null || n === undefined ? '-' : `Rs ${Math.round(Number(n)).toLocaleString('en-IN')}`);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const TONE = { Overdue: 'bad', 'Due soon': 'warn', 'This month': 'mute', Later: 'mute', Done: 'good', 'Not applicable': 'mute', Open: 'warn', Closed: 'mute', High: 'bad', Medium: 'warn', Low: 'mute', 'In progress': 'warn', 'Done, waiting for check': 'warn', Scheduled: 'good', 'Not scheduled': 'mute', Hidden: 'mute', Eligible: 'warn', 'Within 6 months': 'mute', Payable: 'warn', 'Payable, overdue': 'bad' };
const Pill = ({ children, tone }) => <span className={`cp-pill cp-${tone || TONE[children] || 'mute'}`}>{children}</span>;
const Wait = ({ error }) => <div className={error ? 'error-text cp-empty' : 'cp-empty'}>{error || 'Loading...'}</div>;

function useData(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    api.get(url).then((r) => { setData(r.data); setError(''); }).catch((e) => setError(e.response?.data?.error || 'Could not load.'));
  }, [url]);
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, load };
}

async function save(path, title, format) {
  const res = await api.get(`/compliance/export/${path}`, { params: { format }, responseType: 'blob' });
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = `${title}.${format}`; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
function Downloads({ path, title }) {
  const [err, setErr] = useState('');
  const go = (f) => { setErr(''); save(path, title, f).catch(() => setErr('The file could not be made.')); };
  return <span className="cp-dl"><button type="button" className="btn btn-sm" onClick={() => go('xlsx')}>Excel</button><button type="button" className="btn btn-sm" onClick={() => go('csv')}>CSV</button>{err && <span className="error-text">{err}</span>}</span>;
}

// A small form for one action: fields = [{ key, label, type, options, initial, hint, rows }]
function Ask({ title, note, fields, submitLabel = 'Save', onSubmit, onClose }) {
  const [v, setV] = useState(() => Object.fromEntries(fields.map((f) => [f.key, f.initial ?? (f.type === 'check' ? false : '')])));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function go() {
    const ok = await run(async () => { await onSubmit(v); return true; });
    if (ok) onClose();
  }
  return (
    <ComposeModal title={title} note={note} onClose={onClose} onSubmit={go} submitLabel={submitLabel} busy={busy} error={error}>
      {fields.map((f) => (f.type === 'check' ? (
        <label key={f.key} className="cp-check"><input type="checkbox" checked={v[f.key]} onChange={set(f.key)} /> {f.label}</label>
      ) : (
        <Field key={f.key} label={f.label} hint={f.hint}>
          {f.type === 'textarea' ? <textarea rows={f.rows || 3} value={v[f.key]} onChange={set(f.key)} />
            : f.type === 'select' ? (
              <select value={v[f.key]} onChange={set(f.key)}>
                <option value="">Choose</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : <input type={f.type || 'text'} value={v[f.key]} onChange={set(f.key)} />}
        </Field>
      )))}
    </ComposeModal>
  );
}

// Pick one employee (an owner): type two letters, press the name.
function PersonField({ id, name, onPick }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  useEffect(() => {
    if (q.trim().length < 2) { setRows([]); return undefined; }
    const t = setTimeout(() => api.get('/compliance/people', { params: { q } }).then((r) => setRows(r.data.rows)).catch(() => setRows([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  if (id) return <div className="cp-person"><b>{name}</b><button type="button" className="btn btn-sm btn-ghost" onClick={() => onPick(null)}>Clear</button></div>;
  return (
    <div className="cp-pick">
      <input type="search" placeholder="Type a name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
      {!!rows.length && <ul>{rows.map((p) => <li key={p.id}><button type="button" onClick={() => { onPick(p); setQ(''); setRows([]); }}>{p.name} <span>{[p.employeeCode, p.department].filter(Boolean).join(' · ')}</span></button></li>)}</ul>}
    </div>
  );
}

const BUCKETS = [['attention', 'Needs attention'], ['overdue', 'Overdue'], ['next30', 'Next 30 days'], ['all', 'All open'], ['done', 'Done']];

// --- Calendar ----------------------------------------------------------------------------------------------------------------------------
function ItemForm({ item, onClose, onSaved }) {
  const sch = item ? item.schedule : {};
  const [f, setF] = useState(() => ({
    name: item?.name || '', area: item?.area || 'Other', frequency: item?.frequency || 'Monthly', dueDay: sch.day || 15, monthOffset: sch.offset ?? 1,
    month: sch.type === 'dates' && sch.dates && sch.dates[0] ? sch.dates[0].slice(0, 2) : '01', day: sch.type === 'dates' && sch.dates && sch.dates[0] ? String(Number(sch.dates[0].slice(3))) : '31',
    quarterDates: sch.type === 'dates' ? sch.dates.join(', ') : '01-31, 05-31, 07-31, 10-31', dueOn: sch.type === 'once' ? sch.on : '', location: item?.location || '',
    startFrom: item?.startFrom || '', applies: item ? item.applies : true, note: item?.note || '',
    owner: item && item.ownerEmployeeId ? { id: item.ownerEmployeeId, name: item.ownerName } : null, esc: item && item.escalateToId ? { id: item.escalateToId, name: item.escalateToName } : null,
  }));
  const [areas, setAreas] = useState(['Other']);
  const { busy, error, run } = useSubmit();
  useEffect(() => { api.get('/compliance/items').then((r) => setAreas(r.data.areas)).catch(() => null); }, []);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  async function submit() {
    const body = {
      name: f.name, area: f.area, frequency: f.frequency, location: f.location, note: f.note, applies: f.applies, startFrom: f.startFrom || undefined,
      ownerEmployeeId: f.owner ? f.owner.id : null, escalateToId: f.esc ? f.esc.id : null,
      dueDay: f.dueDay, monthOffset: f.monthOffset, dueOn: f.dueOn,
      dates: f.frequency === 'Yearly' ? [`${f.month}-${String(f.day).padStart(2, '0')}`] : f.quarterDates,
    };
    const res = await run(() => (item ? api.put(`/compliance/items/${item.id}`, body) : api.post('/compliance/items', body)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={item ? 'Change the obligation' : 'New obligation'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Field label="Name" required><input value={f.name} onChange={set('name')} placeholder="PF contribution and monthly return" /></Field>
      <Row>
        <Field label="Area"><select value={f.area} onChange={set('area')}>{areas.map((a) => <option key={a}>{a}</option>)}</select></Field>
        <Field label="Location or office"><input value={f.location} onChange={set('location')} placeholder="Telangana, Hyderabad office" /></Field>
      </Row>
      <Row>
        <Field label="How often"><select value={f.frequency} onChange={set('frequency')}>{['Monthly', 'Quarterly', 'Yearly', 'One-off'].map((x) => <option key={x}>{x}</option>)}</select></Field>
        {f.frequency === 'Monthly' && (
          <>
            <Field label="Due day of the month"><input type="number" min="1" max="31" value={f.dueDay} onChange={set('dueDay')} /></Field>
            <Field label="For work of"><select value={f.monthOffset} onChange={set('monthOffset')}><option value="1">Due in the next month</option><option value="0">Due in the same month</option></select></Field>
          </>
        )}
        {f.frequency === 'Yearly' && (
          <>
            <Field label="Month"><select value={f.month} onChange={set('month')}>{MONTHS.map((m, i) => <option key={m} value={String(i + 1).padStart(2, '0')}>{m}</option>)}</select></Field>
            <Field label="Day"><input type="number" min="1" max="31" value={f.day} onChange={set('day')} /></Field>
          </>
        )}
        {f.frequency === 'Quarterly' && <Field label="Due dates each year (month-day)" hint="For example 01-31, 05-31, 07-31, 10-31"><input value={f.quarterDates} onChange={set('quarterDates')} /></Field>}
        {f.frequency === 'One-off' && <Field label="Due on"><input type="date" value={f.dueOn} onChange={set('dueOn')} /></Field>}
      </Row>
      <Row>
        <Field label="Owner"><PersonField id={f.owner && f.owner.id} name={f.owner && f.owner.name} onPick={(p) => setF((x) => ({ ...x, owner: p ? { id: p.id, name: p.name } : null }))} /></Field>
        <Field label="Escalate to if it stays late"><PersonField id={f.esc && f.esc.id} name={f.esc && f.esc.name} onPick={(p) => setF((x) => ({ ...x, esc: p ? { id: p.id, name: p.name } : null }))} /></Field>
      </Row>
      <Row>
        <Field label="Counts from" hint="Nothing before this day is due. Blank = the first of this month."><input type="date" value={f.startFrom} onChange={set('startFrom')} /></Field>
        <label className="cp-check"><input type="checkbox" checked={f.applies} onChange={set('applies')} /> It applies to us</label>
      </Row>
      <Field label="Note"><textarea rows="2" value={f.note} onChange={set('note')} /></Field>
    </ComposeModal>
  );
}

function SettingsBox({ settings, onChanged, onClose }) {
  const [f, setF] = useState({ minWageMonthly: settings.minWageMonthly || '', escalateAfterDays: settings.escalateAfterDays });
  const { busy, error, run } = useSubmit();
  const put = (body) => run(() => api.put('/compliance/settings', body).then(onChanged), 'Could not save');
  return (
    <ComposeModal title="Compliance settings" onClose={onClose} onSubmit={async () => { const ok = await put(f); if (ok !== undefined) onClose(); }} busy={busy} error={error}>
      <div className="cp-set">
        <span>Reminders (due dates, notices, licences, findings, self-audits): <b>{settings.enabled ? 'On' : 'Off'}</b></span>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => put({ enabled: !settings.enabled })}>{settings.enabled ? 'Switch off' : 'Switch on'}</button>
      </div>
      <Field label="Escalate after (days overdue)"><input type="number" min="1" max="30" value={f.escalateAfterDays} onChange={(e) => setF({ ...f, escalateAfterDays: e.target.value })} /></Field>
      <Field label="Minimum monthly wage, in rupees" hint="Used by the check that lists salaried employees paid below it. Leave blank if you do not want that check."><input type="number" min="0" value={f.minWageMonthly} onChange={(e) => setF({ ...f, minWageMonthly: e.target.value })} /></Field>
    </ComposeModal>
  );
}

function CalendarSection() {
  const [bucket, setBucket] = useState('attention');
  const [q, setQ] = useState('');
  const url = `/compliance/calendar?bucket=${bucket}&q=${encodeURIComponent(q)}`;
  const cal = useData(url);
  const items = useData('/compliance/items');
  const ov = useData('/compliance/overview');
  const [view, setView] = useState('calendar');
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const [settings, setSettings] = useState(false);
  const run = useSubmit();
  const reloadAll = () => { cal.load(); items.load(); ov.load(); };
  const rows = cal.data ? cal.data.rows : [];
  const page = usePaged(rows);
  const write = ov.data && ov.data.can.write;
  const doneForm = (r, na) => ({
    title: `${na ? 'Not applicable' : 'Done'}: ${r.name}${r.period ? ` (${r.period})` : ''}`, submitLabel: na ? 'Mark not applicable' : 'Mark as done',
    fields: na ? [{ key: 'note', label: 'Why it does not apply this time', type: 'textarea' }]
      : [{ key: 'doneOn', label: 'Done on', type: 'date', initial: cal.data.today }, { key: 'reference', label: 'Challan or acknowledgement number' }, { key: 'amount', label: 'Amount paid, if any (rupees)', type: 'number' }, { key: 'note', label: 'Note', type: 'textarea' }],
    onSubmit: (v) => api.post(`/compliance/items/${r.itemId}/done`, { ...v, periodKey: r.periodKey, status: na ? 'Not applicable' : 'Done' }).then(reloadAll),
  });
  if (!cal.data || !items.data || !ov.data) return <Wait error={cal.error || items.error || ov.error} />;
  const o = ov.data;
  return (
    <>
      <div className="cp-kpis">
        <div className="cp-kpi"><b className={o.calendar.overdue ? 'cp-late' : ''}>{o.calendar.overdue}</b><span>Overdue</span></div>
        <div className="cp-kpi"><b>{o.calendar.dueSoon}</b><span>Due in 7 days</span></div>
        <div className="cp-kpi"><b>{o.calendar.next30}</b><span>Due in 30 days</span></div>
        <div className="cp-kpi"><b>{o.records.openNotices}</b><span>Open notices</span></div>
        <div className="cp-kpi"><b>{o.records.expiring}</b><span>Licences running out</span></div>
      </div>
      <div className="cp-bar">
        <div className="cp-tabs">{BUCKETS.map(([k, label]) => <button key={k} type="button" className={`cp-tab${view === 'calendar' && bucket === k ? ' on' : ''}${k === 'overdue' && cal.data.counts.overdue ? ' alert' : ''}`} onClick={() => { setView('calendar'); setBucket(k); }}>{label} <span className="cp-n">{cal.data.counts[k]}</span></button>)}
          <button type="button" className={`cp-tab${view === 'items' ? ' on' : ''}`} onClick={() => setView('items')}>Obligations <span className="cp-n">{items.data.rows.length}</span></button></div>
        <span className="cp-grow" />
        {write && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Obligation</button>}
        {write && <button type="button" className="btn btn-sm" onClick={() => setSettings(true)}>Settings</button>}
        <Downloads path="calendar" title="Compliance calendar" />
      </div>
      {write && !items.data.rows.length && (
        <div className="cp-note">The calendar is empty. <button type="button" className="cp-link" disabled={run.busy} onClick={() => run.run(() => api.post('/compliance/items/starter').then(reloadAll))}>Add the usual list</button> (PF, ESI, professional tax, TDS, Form 16, labour welfare fund, POSH report, shops and establishment, bonus). Every date is a usual date: please confirm each with your accountant or the state office. {run.error && <span className="error-text">{run.error}</span>}</div>
      )}
      {view === 'calendar' && (
        <>
          <div className="cp-bar"><input type="search" placeholder="Search obligation, area, owner" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Obligation</th><th>Period</th><th>Due</th><th>Status</th><th>Owner</th><th>{bucket === 'done' ? 'Done' : ''}</th><th /></tr></thead>
              <tbody>
                {page.slice.map((r) => (
                  <tr key={`${r.itemId}|${r.periodKey}`} className={r.status === 'Overdue' ? 'cp-row-bad' : ''}>
                    <td><b>{r.name}</b><span className="cp-sub">{[r.area, r.location].filter(Boolean).join(' · ')}</span></td>
                    <td>{r.period || '-'}</td>
                    <td>{pretty(r.dueOn)}<span className={`cp-sub${r.daysLeft < 0 && !r.done ? ' cp-late' : ''}`}>{r.done ? '' : r.daysLeft < 0 ? `${-r.daysLeft} days over` : r.daysLeft === 0 ? 'today' : `in ${r.daysLeft} days`}</span></td>
                    <td><Pill>{r.status}</Pill></td>
                    <td>{r.ownerName || '-'}{r.escalateToName && <span className="cp-sub">then {r.escalateToName}</span>}</td>
                    <td>{r.done && <>{pretty(r.done.doneOn)}<span className="cp-sub">{[r.done.doneByName, r.done.reference, r.done.amount != null ? money(r.done.amount) : ''].filter(Boolean).join(' · ')}</span>{r.done.note && <span className="cp-sub">{r.done.note}</span>}</>}</td>
                    <td>
                      {write && !r.done && <div className="cp-actions"><button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk(doneForm(r, false))}>Done</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk(doneForm(r, true))}>Not applicable</button></div>}
                      {write && r.done && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Undo: ${r.name} ${r.period || ''}`, submitLabel: 'Undo', fields: [], onSubmit: () => api.delete(`/compliance/items/${r.itemId}/done/${encodeURIComponent(r.periodKey)}`).then(reloadAll) })}>Undo</button>}
                    </td>
                  </tr>
                ))}
                {!rows.length && <tr><td colSpan="7" className="cp-empty">{bucket === 'attention' ? 'Nothing is due in the next 7 days and nothing is overdue.' : 'Nothing to show.'}</td></tr>}
              </tbody>
            </table>
          </div>
          {page.total > 0 && <Pager page={page} noun="dates" />}
        </>
      )}
      {view === 'items' && (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Obligation</th><th>When</th><th>Owner</th><th>Counts from</th><th>Applies</th><th /></tr></thead>
            <tbody>
              {items.data.rows.map((it) => (
                <tr key={it.id} className={it.active ? '' : 'cp-off'}>
                  <td><b>{it.name}</b><span className="cp-sub">{[it.area, it.location].filter(Boolean).join(' · ')}</span>{it.note && <span className="cp-sub">{it.note}</span>}</td>
                  <td>{it.frequency}<span className="cp-sub">{it.scheduleText}</span></td>
                  <td>{it.ownerName || '-'}{it.escalateToName && <span className="cp-sub">then {it.escalateToName}</span>}</td>
                  <td>{pretty(it.startFrom)}</td>
                  <td>{it.applies ? 'Yes' : 'No'}</td>
                  <td>{write && <div className="cp-actions"><button type="button" className="btn btn-sm" onClick={() => setForm({ item: it })}>Change</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/compliance/items/${it.id}`, { active: !it.active }).then(reloadAll)}>{it.active ? 'Hide' : 'Show'}</button></div>}</td>
                </tr>
              ))}
              {!items.data.rows.length && <tr><td colSpan="6" className="cp-empty">No obligations yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {form && <ItemForm item={form.item} onClose={() => setForm(null)} onSaved={reloadAll} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
      {settings && <SettingsBox settings={o.settings} onChanged={() => ov.load()} onClose={() => setSettings(false)} />}
    </>
  );
}

// --- Statutory records ---------------------------------------------------------------------------------------------------------------------
function RecordForm({ rec, kinds, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ kind: rec?.kind || 'Notice', title: rec?.title || '', authority: rec?.authority || '', location: rec?.location || '', refNo: rec?.refNo || '', onDate: rec?.onDate || '', dueOn: rec?.dueOn || '', validUntil: rec?.validUntil || '', amount: rec?.amount ?? '', ownerName: rec?.ownerName || '', note: rec?.note || '' }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => (rec ? api.put(`/compliance/records/${rec.id}`, f) : api.post('/compliance/records', f)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  const licence = f.kind === 'Registration or licence';
  return (
    <ComposeModal wide title={rec ? 'Change the record' : 'New statutory record'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Row>
        <Field label="Kind"><select value={f.kind} onChange={set('kind')}>{kinds.map((k) => <option key={k}>{k}</option>)}</select></Field>
        <Field label="Reference number"><input value={f.refNo} onChange={set('refNo')} /></Field>
      </Row>
      <Field label="Title" required><input value={f.title} onChange={set('title')} placeholder={licence ? 'Shops and Establishment registration, Hyderabad office' : 'PF notice about late payment'} /></Field>
      <Row>
        <Field label="Authority"><input value={f.authority} onChange={set('authority')} placeholder="EPFO, ESIC, Labour Department" /></Field>
        <Field label="Location or office"><input value={f.location} onChange={set('location')} /></Field>
      </Row>
      <Row>
        <Field label={licence ? 'Issued on' : 'Date received or held'}><input type="date" value={f.onDate} onChange={set('onDate')} /></Field>
        <Field label={licence ? 'Renewal due' : 'Reply or action due'}><input type="date" value={f.dueOn} onChange={set('dueOn')} /></Field>
        {licence && <Field label="Valid until"><input type="date" value={f.validUntil} onChange={set('validUntil')} /></Field>}
      </Row>
      <Row>
        <Field label="Amount, if any (rupees)"><input type="number" min="0" value={f.amount} onChange={set('amount')} /></Field>
        <Field label="Looked after by"><input value={f.ownerName} onChange={set('ownerName')} /></Field>
      </Row>
      <Field label="Note"><textarea rows="3" value={f.note} onChange={set('note')} /></Field>
    </ComposeModal>
  );
}

function RecordsSection() {
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [period, setPeriod] = useState('');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/compliance/records?kind=${encodeURIComponent(kind)}&status=${status}&period=${period}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const rows = data ? data.rows : [];
  const page = usePaged(rows);
  if (!data) return <Wait error={error} />;
  const t = data.totals;
  return (
    <>
      <div className="cp-kpis">
        <div className="cp-kpi"><b>{t.count}</b><span>Records shown</span></div>
        <div className="cp-kpi"><b>{t.open}</b><span>Open</span></div>
        <div className="cp-kpi"><b>{t.notices}</b><span>Notices and penalties</span></div>
        <div className="cp-kpi"><b>{money(t.penaltyAmount)}</b><span>Amount in notices and penalties</span></div>
      </div>
      <div className="cp-bar">
        {data.can.write && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Record</button>}
        <input type="search" placeholder="Search title, authority, reference" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">All kinds</option>{data.kinds.map((k) => <option key={k}>{k}</option>)}</select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Open and closed</option><option>Open</option><option>Closed</option></select>
        <select value={period} onChange={(e) => setPeriod(e.target.value)}><option value="">Any time</option><option value="12m">Last 12 months</option></select>
        <span className="cp-grow" /><Downloads path="records" title="Statutory records" />
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Record</th><th>Authority</th><th>Dates</th><th>Amount</th><th>Status</th><th /></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.id}>
                <td className="cp-wide"><b>{r.title}</b><span className="cp-sub">{[r.kind, r.refNo, r.location].filter(Boolean).join(' · ')}</span>{r.note && <span className="cp-text">{r.note}</span>}{r.closeNote && <span className="cp-sub">Closed: {r.closeNote}</span>}</td>
                <td>{r.authority || '-'}{r.ownerName && <span className="cp-sub">{r.ownerName}</span>}</td>
                <td>{r.onDate ? pretty(r.onDate) : '-'}{r.dueOn && <span className={`cp-sub${r.late ? ' cp-late' : ''}`}>Due {pretty(r.dueOn)}{r.late ? ' (late)' : ''}</span>}{r.validity && <span className="cp-sub"><Pill tone={r.validity.tone}>{r.validity.text}</Pill></span>}</td>
                <td>{r.amount != null ? money(r.amount) : '-'}</td>
                <td><Pill>{r.status}</Pill></td>
                <td>{data.can.write && <div className="cp-actions"><button type="button" className="btn btn-sm" onClick={() => setForm({ rec: r })}>Change</button>
                  {r.status === 'Open' ? <button type="button" className="btn btn-sm" onClick={() => setAsk({ title: `Close: ${r.title}`, submitLabel: 'Close record', fields: [{ key: 'note', label: 'How it was closed', type: 'textarea' }], onSubmit: (v) => api.post(`/compliance/records/${r.id}/close`, v).then(load) })}>Close</button>
                    : <button type="button" className="btn btn-sm btn-ghost" onClick={() => api.post(`/compliance/records/${r.id}/close`, { reopen: true }).then(load)}>Reopen</button>}</div>}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="6" className="cp-empty">No records yet. Notices, penalties, inspections, registrations and licences, and law changes are kept here.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="records" />}
      {form && <RecordForm rec={form.rec} kinds={data.kinds} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Self-audits ----------------------------------------------------------------------------------------------------------------------------
function AuditForm({ audit: x, frequencies, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ title: x?.title || '', area: x?.area || '', frequency: x?.frequency || 'Quarterly', ownerName: x?.ownerName || '', nextDueOn: x?.nextDueOn || '', checklist: x ? x.checklist.map((c) => c.text).join('\n') : '' }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((v) => ({ ...v, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => (x ? api.put(`/compliance/audits/${x.id}`, f) : api.post('/compliance/audits', f)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={x ? 'Change the self-audit' : 'New self-audit'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Field label="Name" required><input value={f.title} onChange={set('title')} /></Field>
      <Row>
        <Field label="Area"><input value={f.area} onChange={set('area')} placeholder="Payroll, HR records, Statutory" /></Field>
        <Field label="How often"><select value={f.frequency} onChange={set('frequency')}>{frequencies.map((q) => <option key={q}>{q}</option>)}</select></Field>
      </Row>
      <Row>
        <Field label="Done by"><input value={f.ownerName} onChange={set('ownerName')} /></Field>
        <Field label="Next due" hint="Blank = today for a new audit"><input type="date" value={f.nextDueOn} onChange={set('nextDueOn')} /></Field>
      </Row>
      <Field label="What to check, one line each" required><textarea rows="7" value={f.checklist} onChange={set('checklist')} /></Field>
    </ComposeModal>
  );
}

function RunAudit({ audit: x, today, onClose, onSaved }) {
  const [rows, setRows] = useState(() => x.checklist.map((c) => ({ text: c.text, result: '', note: '' })));
  const [f, setF] = useState({ doneOn: today, summary: '', signOff: true, raiseFindings: true });
  const { busy, error, run } = useSubmit();
  const [out, setOut] = useState(null);
  const upd = (i, k, v) => setRows((r) => r.map((row, j) => (i === j ? { ...row, [k]: v } : row)));
  async function submit() {
    const res = await run(() => api.post(`/compliance/audits/${x.id}/run`, { ...f, results: rows }), 'Could not save');
    if (res) { setOut(res.data); onSaved(); }
  }
  if (out) {
    return (
      <ComposeModal title="Audit saved" onClose={onClose} onSubmit={onClose} submitLabel="Close">
        <p>{out.notOk ? `${out.notOk} line${out.notOk === 1 ? '' : 's'} not OK.${out.raised ? ` ${out.raised} finding${out.raised === 1 ? '' : 's'} raised in Audit findings.` : ''}` : 'Everything was OK.'}</p>
        <p className="cp-sub">Next audit due {pretty(out.nextDueOn)}.</p>
      </ComposeModal>
    );
  }
  return (
    <ComposeModal wide title={`Run: ${x.title}`} onClose={onClose} onSubmit={submit} submitLabel="Save audit" busy={busy} error={error}>
      <Field label="Audit date"><input type="date" value={f.doneOn} max={today} onChange={(e) => setF({ ...f, doneOn: e.target.value })} /></Field>
      {rows.map((r, i) => (
        // eslint-disable-next-line react/no-array-index-key
        <div className="cp-run" key={i}>
          <div>{r.text}</div>
          <select value={r.result} onChange={(e) => upd(i, 'result', e.target.value)}><option value="">Answer</option><option>OK</option><option>Not OK</option><option>N/A</option></select>
          <input placeholder={r.result === 'Not OK' ? 'What is wrong (needed)' : 'Note'} value={r.note} onChange={(e) => upd(i, 'note', e.target.value)} />
        </div>
      ))}
      <Field label="Summary"><textarea rows="2" value={f.summary} onChange={(e) => setF({ ...f, summary: e.target.value })} /></Field>
      <label className="cp-check"><input type="checkbox" checked={f.raiseFindings} onChange={(e) => setF({ ...f, raiseFindings: e.target.checked })} /> Raise an audit finding for every line that is not OK</label>
      <label className="cp-check"><input type="checkbox" checked={f.signOff} onChange={(e) => setF({ ...f, signOff: e.target.checked })} /> I sign this audit off</label>
    </ComposeModal>
  );
}

function AuditsSection({ onFindings }) {
  const { data, error, load } = useData('/compliance/audits');
  const ov = useData('/compliance/overview');
  const [form, setForm] = useState(null);
  const [runFor, setRunFor] = useState(null);
  const [openRun, setOpenRun] = useState(null);
  const run = useSubmit();
  if (!data) return <Wait error={error} />;
  const write = data.can.write;
  return (
    <>
      <div className="cp-bar">
        {write && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Self-audit</button>}
        {write && !data.rows.length && <button type="button" className="btn btn-sm" disabled={run.busy} onClick={() => run.run(() => api.post('/compliance/audits/starter').then(load))}>Add the starter list</button>}
        <span className="cp-sub">A self-audit is a checklist HR goes through again every month, quarter or year. Lines that are not OK become audit findings.</span>
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Self-audit</th><th>How often</th><th>Last done</th><th>Next due</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.rows.map((x) => (
              <tr key={x.id} className={x.active ? '' : 'cp-off'}>
                <td><b>{x.title}</b><span className="cp-sub">{[x.area, x.ownerName, `${x.checklist.length} lines`].filter(Boolean).join(' · ')}</span></td>
                <td>{x.frequency}</td>
                <td>{x.lastDoneOn ? pretty(x.lastDoneOn) : 'Never'}{x.lastRun && <span className="cp-sub">{x.lastRun.results.filter((r) => r.result === 'Not OK').length} not OK{x.lastRun.signedOffByName ? ` · signed off by ${x.lastRun.signedOffByName}` : ''}</span>}</td>
                <td>{x.nextDueOn ? pretty(x.nextDueOn) : '-'}</td>
                <td><Pill>{x.status}</Pill></td>
                <td>{write && <div className="cp-actions"><button type="button" className="btn btn-primary btn-sm" onClick={() => setRunFor(x)}>Run audit</button><button type="button" className="btn btn-sm" onClick={() => setForm({ audit: x })}>Change</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/compliance/audits/${x.id}`, { active: !x.active }).then(load)}>{x.active ? 'Hide' : 'Show'}</button></div>}</td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="6" className="cp-empty">No self-audits yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {!!data.runs.length && (
        <div className="cp-card">
          <div className="cp-label">Past audits</div>
          {data.runs.map((r) => {
            const a = data.rows.find((x) => x.id === r.auditId);
            const bad = r.results.filter((q) => q.result === 'Not OK');
            return (
              <div key={r.id}>
                <div className="cp-line"><b>{a ? a.title : 'Self-audit'}</b><span className="cp-sub">{pretty(r.doneOn)} · {r.byName}{r.signedOffByName ? ` · signed off ${pretty(r.signedOffOn)}` : ' · not signed off'}</span>{bad.length ? <Pill tone="warn">{bad.length} not OK</Pill> : <Pill tone="good">All OK</Pill>}<button type="button" className="cp-link" onClick={() => setOpenRun(openRun === r.id ? null : r.id)}>{openRun === r.id ? 'Hide' : 'Show'}</button></div>
                {openRun === r.id && <ul className="cp-results">{r.results.map((q) => <li key={q.text}><Pill tone={q.result === 'OK' ? 'good' : q.result === 'Not OK' ? 'bad' : 'mute'}>{q.result}</Pill> {q.text}{q.note ? ` - ${q.note}` : ''}</li>)}{r.summary && <li><b>Summary:</b> {r.summary}</li>}</ul>}
              </div>
            );
          })}
        </div>
      )}
      {form && <AuditForm audit={form.audit} frequencies={data.frequencies} onClose={() => setForm(null)} onSaved={load} />}
      {runFor && <RunAudit audit={runFor} today={ov.data ? ov.data.today || new Date().toISOString().slice(0, 10) : new Date().toISOString().slice(0, 10)} onClose={() => { setRunFor(null); load(); }} onSaved={() => { load(); if (onFindings) onFindings(); }} />}
    </>
  );
}

// --- Audit findings ------------------------------------------------------------------------------------------------------------------------
function FindingForm({ finding: f0, meta, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ title: f0?.title || '', source: f0?.source || 'Self-audit', sourceRef: f0?.sourceRef || '', area: f0?.area || '', severity: f0?.severity || 'Medium', rootCauseKind: f0?.rootCauseKind || '', rootCause: f0?.rootCause || '', action2: f0?.action || '', action: f0?.action || '', ownerName: f0?.ownerName || '', targetOn: f0?.targetOn || '' }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => (f0 ? api.post(`/compliance/findings/${f0.id}/action`, { ...f, action: 'edit' }) : api.post('/compliance/findings', f)), 'Could not save');
    if (res) { onSaved(res.data); onClose(); }
  }
  return (
    <ComposeModal wide title={f0 ? `Change ${f0.code}` : 'New audit finding'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      {!f0 && <Field label="What was found" required><input value={f.title} onChange={set('title')} /></Field>}
      {!f0 && (
        <Row>
          <Field label="Where it came from"><select value={f.source} onChange={set('source')}>{meta.sources.map((s) => <option key={s}>{s}</option>)}</select></Field>
          <Field label="Which audit or notice"><input value={f.sourceRef} onChange={set('sourceRef')} /></Field>
          <Field label="Area"><input value={f.area} onChange={set('area')} placeholder="Payroll, PF, HR records" /></Field>
        </Row>
      )}
      <Row>
        <Field label="Severity"><select value={f.severity} onChange={set('severity')}>{meta.severities.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label="Root cause kind"><select value={f.rootCauseKind} onChange={set('rootCauseKind')}><option value="">Choose</option>{meta.rootKinds.map((s) => <option key={s}>{s}</option>)}</select></Field>
      </Row>
      <Field label="Root cause: why did it happen"><textarea rows="2" value={f.rootCause} onChange={set('rootCause')} /></Field>
      <Field label="Corrective action"><textarea rows="2" value={f0 ? f.action2 : f.action} onChange={set(f0 ? 'action2' : 'action')} /></Field>
      <Row>
        <Field label="Owner"><input value={f.ownerName} onChange={set('ownerName')} /></Field>
        <Field label="Fix by"><input type="date" value={f.targetOn} onChange={set('targetOn')} /></Field>
      </Row>
    </ComposeModal>
  );
}

function FindingsSection({ refreshKey }) {
  const [status, setStatus] = useState('Not closed');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/compliance/findings?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  useEffect(() => { load(); }, [refreshKey, load]);
  const rows = data ? data.rows : [];
  const page = usePaged(rows);
  if (!data) return <Wait error={error} />;
  const t = data.totals;
  const act = (f, body) => api.post(`/compliance/findings/${f.id}/action`, body).then(load);
  const asks = {
    done: (f) => ({ title: `Fix done: ${f.code}`, submitLabel: 'Mark fix done', note: 'This does not close it. A second person has to check the fix.', fields: [{ key: 'note', label: 'What was done, and where the proof is', type: 'textarea' }] }),
    verify: (f) => ({ title: `Check and close: ${f.code}`, submitLabel: 'Fix checked, close it', fields: [{ key: 'note', label: 'What you saw that shows the fix is in place', type: 'textarea' }] }),
    reject: (f) => ({ title: `Check failed: ${f.code}`, submitLabel: 'Send back', fields: [{ key: 'note', label: 'What is still missing', type: 'textarea' }] }),
    reopen: (f) => ({ title: `Reopen: ${f.code}`, submitLabel: 'Reopen', fields: [{ key: 'note', label: 'Why', type: 'textarea' }] }),
  };
  const open = (kind, f) => setAsk({ ...asks[kind](f), onSubmit: (v) => act(f, { ...v, action: kind }) });
  return (
    <>
      <div className="cp-kpis">
        <div className="cp-kpi"><b>{t.open}</b><span>Not closed</span></div>
        <div className="cp-kpi"><b className={t.late ? 'cp-late' : ''}>{t.late}</b><span>Past their date</span></div>
        <div className="cp-kpi"><b>{t.waiting}</b><span>Waiting to be checked</span></div>
        <div className="cp-kpi"><b>{t.repeats}</b><span>Repeats of older findings</span></div>
      </div>
      <div className="cp-bar">
        {data.can.write && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Finding</button>}
        <input type="search" placeholder="Search number, finding, owner" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="Not closed">Not closed</option><option value="">All</option>{data.statuses.map((s) => <option key={s}>{s}</option>)}</select>
        <span className="cp-grow" /><Downloads path="findings" title="Audit findings" />
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Finding</th><th>Cause and action</th><th>Owner</th><th>Status</th><th /></tr></thead>
          <tbody>
            {page.slice.map((f) => (
              <tr key={f.id}>
                <td className="cp-wide"><b>{f.code}: {f.title}</b><span className="cp-sub">{[f.source, f.sourceRef, f.area].filter(Boolean).join(' · ')}</span><span className="cp-sub"><Pill>{f.severity}</Pill>{f.repeatOfCode && <Pill tone="bad">Repeat of {f.repeatOfCode}</Pill>}{f.timesRepeated > 0 && <Pill tone="warn">Repeated {f.timesRepeated}x</Pill>}</span></td>
                <td className="cp-wide">{(f.rootCause || f.rootCauseKind) ? <span className="cp-text"><b>Cause{f.rootCauseKind ? ` (${f.rootCauseKind})` : ''}:</b> {f.rootCause || '-'}</span> : <span className="cp-sub">No root cause written</span>}{f.action && <span className="cp-text"><b>Action:</b> {f.action}</span>}
                  {f.closureNote && <span className="cp-text"><b>Fix done {pretty(f.doneOn)}:</b> {f.closureNote}</span>}{f.verifyNote && <span className="cp-text"><b>{f.status === 'Closed' ? `Checked by ${f.verifiedByName} ${pretty(f.verifiedOn)}` : 'Check said'}:</b> {f.verifyNote}</span>}</td>
                <td>{f.ownerName || '-'}<span className={`cp-sub${f.late ? ' cp-late' : ''}`}>{f.targetOn ? `Fix by ${pretty(f.targetOn)}${f.late ? ' (late)' : ''}` : ''}</span></td>
                <td><Pill>{f.status}</Pill></td>
                <td>
                  <div className="cp-actions">
                    {f.can.start && <button type="button" className="btn btn-sm" onClick={() => act(f, { action: 'start' })}>Start</button>}
                    {f.can.done && <button type="button" className="btn btn-primary btn-sm" onClick={() => open('done', f)}>Fix done</button>}
                    {f.can.verify && <button type="button" className="btn btn-primary btn-sm" onClick={() => open('verify', f)}>Check and close</button>}
                    {f.can.verify && <button type="button" className="btn btn-sm" onClick={() => open('reject', f)}>Check failed</button>}
                    {f.can.reopen && <button type="button" className="btn btn-sm btn-ghost" onClick={() => open('reopen', f)}>Reopen</button>}
                    {data.can.write && f.status !== 'Closed' && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setForm({ finding: f })}>Change</button>}
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="5" className="cp-empty">No findings.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="findings" />}
      {form && <FindingForm finding={form.finding} meta={data} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Gratuity ---------------------------------------------------------------------------------------------------------------------------------
function GratuitySection() {
  const { data, error } = useData('/compliance/gratuity');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = (data ? data.rows : []).filter((r) => !needle || `${r.name} ${r.code} ${r.department}`.toLowerCase().includes(needle));
  const page = usePaged(rows);
  if (!data) return <Wait error={error} />;
  const t = data.totals;
  return (
    <>
      <div className="cp-kpis">
        <div className="cp-kpi"><b>{t.eligibleNow}</b><span>Eligible now (5 years or more)</span></div>
        <div className="cp-kpi"><b>{t.within6Months}</b><span>Reach 5 years in 6 months</span></div>
        <div className="cp-kpi"><b>{money(t.liabilityToday)}</b><span>Estimate if all eligible were paid today</span></div>
        <div className="cp-kpi"><b>{t.leftToPay}</b><span>Left in the last 12 months with 5+ years</span></div>
        <div className="cp-kpi"><b>{money(t.owedToLeavers)}</b><span>Estimate owed to those who left</span></div>
      </div>
      <div className="cp-hint">{data.notes}</div>
      <div className="cp-bar"><input type="search" placeholder="Search name, ID, department" value={q} onChange={(e) => setQ(e.target.value)} /><span className="cp-grow" /><Downloads path="gratuity" title="Gratuity register" /></div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Joined</th><th>Service</th><th>Eligible on</th><th>Status</th><th>Basic salary</th><th>Estimate</th></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={`${r.employeeId}|${r.group}`}>
                <td><b>{r.name}</b><span className="cp-sub">{[r.code, r.department, r.designation].filter(Boolean).join(' · ')}</span></td>
                <td>{pretty(r.joinedOn)}</td><td>{r.service}</td><td>{pretty(r.eligibleOn)}</td>
                <td><Pill>{r.status}</Pill><span className="cp-sub">{r.note}</span></td>
                <td>{r.basic != null ? money(r.basic) : '-'}</td><td>{r.estimate != null ? money(r.estimate) : '-'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="7" className="cp-empty">Nobody has 5 years of service or will within 6 months.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="people" />}
    </>
  );
}

export default function ComplianceSections({ section }) {
  const [refresh, setRefresh] = useState(0);
  return (
    <div className="cp">
      {section === 'calendar' && <CalendarSection />}
      {section === 'records' && <RecordsSection />}
      {section === 'audits' && <AuditsSection onFindings={() => setRefresh((n) => n + 1)} />}
      {section === 'findings' && <FindingsSection refreshKey={refresh} />}
      {section === 'gratuity' && <GratuitySection />}
    </div>
  );
}
