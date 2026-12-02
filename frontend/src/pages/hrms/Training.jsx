// ---------------------------------------------------------------------------
// TRAINING NEEDS, MANDATORY TRAINING, SESSIONS, SKILL MATRIX, DEVELOPMENT PLANS AND COSTS (founder 2026-12-02, HR audit questionnaire).
// Not a module or tab of its own: extra sections inside the LMS tab of Performance & Development. The first section is the LMS screen as it
// always was. ?tab=lms&section= opens one (bell notices use it). What a login may see or do is decided by the server (utils/training.js).
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import { Ask, PeoplePick, PersonSelect, Pill, Wait, pretty, useData } from './Goals.jsx';
import './Goals.css';

const money = (n) => (n === null || n === undefined ? '-' : `Rs ${Math.round(Number(n)).toLocaleString('en-IN')}`);
const TONES = { Raised: 'warn', Approved: 'good', Rejected: 'bad', Done: 'good', Cancelled: 'mute', Overdue: 'bad', 'Due soon': 'warn', 'Not done yet': 'mute', Planned: 'warn', Held: 'good', Present: 'good', Absent: 'bad', Invited: 'mute', Draft: 'warn', Active: 'good', Dropped: 'mute', High: 'bad', Normal: 'mute', Low: 'mute' };
const St = ({ children, tone }) => <Pill tone={tone || TONES[children] || 'mute'}>{children}</Pill>;
const plusDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const who = (r) => <><b>{r.name}</b><span className="gl-sub">{[r.code, r.department].filter(Boolean).join(' · ')}</span></>;
const DownloadBar = ({ keys }) => {
  const [err, setErr] = useState('');
  async function go(key, format) {
    setErr('');
    try {
      const res = await api.get(`/training/export/${key}`, { params: { format }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a'); a.href = url; a.download = `${key}.${format}`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { setErr('The file could not be made.'); }
  }
  return <span className="gl-actions">{keys.map(([k, label]) => <button key={k} type="button" className="btn btn-sm" onClick={() => go(k, 'xlsx')}>{label} (Excel)</button>)}{err && <span className="error-text">{err}</span>}</span>;
};

// --- Training needs ----------------------------------------------------------------------------------------------------------------------
function RequestForm({ ctx, preset, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ employeeIds: preset ? [preset.employeeId] : (ctx.lead ? [] : [ctx.myEmployeeId]), topic: '', reason: preset ? preset.reasons.join('. ') : '', source: preset ? preset.source : '', mode: 'Classroom', programme: '', provider: '', estimatedCost: '', neededBy: '', urgency: 'Normal' }));
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    if (!f.employeeIds.length) { setError('Choose who the training is for.'); return; }
    const res = await run(() => api.post('/training/requests', f), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title="Ask for training" onClose={onClose} onSubmit={submit} submitLabel={ctx.hr ? 'Save' : 'Send to HR'} busy={busy} error={error}>
      {ctx.lead && <Field label="For" required><PeoplePick people={ctx.people} picked={f.employeeIds} onChange={(employeeIds) => setF((x) => ({ ...x, employeeIds }))} /></Field>}
      <Field label="What training is needed" required><input value={f.topic} onChange={set('topic')} maxLength={160} placeholder="Advanced Excel, client handling workshop ..." /></Field>
      <Field label="Why"><textarea rows="2" value={f.reason} onChange={set('reason')} /></Field>
      <Row>
        <Field label="How"><select value={f.mode} onChange={set('mode')}>{ctx.modes.map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="How urgent"><select value={f.urgency} onChange={set('urgency')}>{['Low', 'Normal', 'High'].map((m) => <option key={m}>{m}</option>)}</select></Field>
        <Field label="Needed by"><input type="date" value={f.neededBy} onChange={set('neededBy')} /></Field>
      </Row>
      <Row>
        <Field label="Programme (external or classroom)"><input value={f.programme} onChange={set('programme')} /></Field>
        <Field label="Provider"><input value={f.provider} onChange={set('provider')} /></Field>
        <Field label="Estimated cost, rupees"><input type="number" min="0" value={f.estimatedCost} onChange={set('estimatedCost')} /></Field>
      </Row>
    </ComposeModal>
  );
}

function NeedsSection({ ctx }) {
  const [status, setStatus] = useState('Open');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/training/requests?status=${status}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const rows = data ? data.rows : [];
  const page = usePaged(rows);
  if (!data) return <Wait error={error} />;
  const act = (r, body) => api.patch(`/training/requests/${r.id}`, body).then(load);
  const open = (r, kind) => setAsk({
    title: { approve: `Approve: ${r.topic}`, reject: `Not approved: ${r.topic}`, done: `Training given: ${r.topic}`, cancel: `Cancel: ${r.topic}` }[kind],
    submitLabel: { approve: 'Approve', reject: 'Do not approve', done: 'Mark as given', cancel: 'Cancel request' }[kind],
    fields: [{ key: 'note', label: kind === 'approve' ? 'Note (optional)' : kind === 'done' ? 'How the training was given' : 'Why', type: 'textarea' }],
    onSubmit: (v) => act(r, { ...v, action: kind }),
  });
  return (
    <>
      <div className="gl-bar">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Ask for training</button>
        <input type="search" placeholder="Search topic or name" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="Open">Waiting or approved</option><option value="">All</option>{['Raised', 'Approved', 'Rejected', 'Done', 'Cancelled'].map((s) => <option key={s}>{s}</option>)}</select>
        {data.waiting > 0 && <Pill tone="warn">{data.waiting} waiting for your decision</Pill>}
        <span className="gl-grow" /><DownloadBar keys={[['requests', 'Requests']]} />
      </div>
      {!!data.suggestions.length && (
        <div className="card gl-card">
          <div className="gl-label">Suggested from reviews, improvement plans and skill gaps ({data.suggestions.length})</div>
          {data.suggestions.slice(0, 8).map((s) => (
            <div className="gl-line" key={s.employeeId}><span><b>{s.name}</b></span><span className="gl-sub">{s.reasons.join('; ')}</span><button type="button" className="btn btn-sm" onClick={() => setForm({ preset: s })}>Ask for training</button></div>
          ))}
          {data.suggestions.length > 8 && <div className="gl-sub">And {data.suggestions.length - 8} more.</div>}
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Training</th><th>For</th><th>Money and date</th><th>Status</th><th /></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.id}>
                <td className="gl-goal"><b>{r.topic}</b><span className="gl-sub">{[r.mode, r.programme, r.provider].filter(Boolean).join(' · ')}</span>{r.reason && <span className="gl-text">{r.reason}</span>}<span className="gl-sub">{r.source} · asked by {r.raisedByName}</span></td>
                <td>{r.people.slice(0, 4).map((p) => <span key={p.id} className="gl-sub"><b>{p.name}</b></span>)}{r.people.length > 4 && <span className="gl-sub">and {r.people.length - 4} more</span>}</td>
                <td>{r.estimatedCost != null ? money(r.estimatedCost) : '-'}<span className="gl-sub">{r.neededBy ? `By ${pretty(r.neededBy)}` : ''}{r.urgency === 'High' ? ' · urgent' : ''}</span></td>
                <td><St>{r.status}</St>{r.decidedByName && <span className="gl-sub">{r.decidedByName}{r.decisionNote ? `: ${r.decisionNote}` : ''}</span>}{r.doneNote && <span className="gl-sub">{r.doneNote}</span>}</td>
                <td><div className="gl-actions">
                  {r.can.decide && <button type="button" className="btn btn-primary btn-sm" onClick={() => open(r, 'approve')}>Approve</button>}
                  {r.can.decide && <button type="button" className="btn btn-sm" onClick={() => open(r, 'reject')}>Not approved</button>}
                  {r.can.done && <button type="button" className="btn btn-sm" onClick={() => open(r, 'done')}>Mark as given</button>}
                  {r.can.cancel && <button type="button" className="btn btn-sm btn-ghost" onClick={() => open(r, 'cancel')}>Cancel</button>}
                </div></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="5" className="gl-empty">No training requests.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="requests" />}
      {form && <RequestForm ctx={ctx} preset={form.preset} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Mandatory training ------------------------------------------------------------------------------------------------------------------
function MandatoryForm({ ctx, item, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ name: item?.name || '', departments: item ? item.departments : [], courseId: item?.courseId || '', everyMonths: item?.everyMonths ?? '', dueDays: item?.dueDays ?? 30, startFrom: item?.startFrom || ctx.today, note: item?.note || '' }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => (item ? api.put(`/training/mandatory/${item.id}`, f) : api.post('/training/mandatory', f)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={item ? 'Change the mandatory training' : 'New mandatory training'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Field label="Name" required><input value={f.name} onChange={set('name')} placeholder="POSH awareness, fire safety, data security" /></Field>
      <Field label="Who has to do it (none ticked = everybody)">
        <div className="gl-chips">{ctx.departments.map((d) => <label key={d}><input type="checkbox" checked={f.departments.includes(d)} onChange={() => setF((x) => ({ ...x, departments: x.departments.includes(d) ? x.departments.filter((y) => y !== d) : [...x.departments, d] }))} /> {d}</label>)}</div>
      </Field>
      <Field label="The LMS course that covers it (optional)" hint="Completing the course counts as doing the training. Without a course, attendance at a session or a mark by hand counts."><select value={f.courseId} onChange={set('courseId')}><option value="">No course</option>{ctx.courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>
      <Row>
        <Field label="Comes round again every (months)" hint="Blank = done once"><input type="number" min="1" max="60" value={f.everyMonths} onChange={set('everyMonths')} /></Field>
        <Field label="Due within (days of joining / of the start day)"><input type="number" min="1" max="365" value={f.dueDays} onChange={set('dueDays')} /></Field>
        <Field label="Counts from"><input type="date" value={f.startFrom} onChange={set('startFrom')} /></Field>
      </Row>
      <Field label="Note"><textarea rows="2" value={f.note} onChange={set('note')} /></Field>
    </ComposeModal>
  );
}
function MarkMandatory({ data, onClose, onSaved }) {
  const [f, setF] = useState({ itemId: data.items[0] ? data.items[0].id : '', employeeIds: [], doneOn: data.today });
  const { busy, error, setError, run } = useSubmit();
  async function submit() {
    if (!f.employeeIds.length) { setError('Choose who did it.'); return; }
    const res = await run(() => api.post(`/training/mandatory/${f.itemId}/mark`, { employeeIds: f.employeeIds, doneOn: f.doneOn }), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title="Mark a mandatory training as done" onClose={onClose} onSubmit={submit} submitLabel="Mark as done" busy={busy} error={error}>
      <Row>
        <Field label="Training"><select value={f.itemId} onChange={(e) => setF({ ...f, itemId: e.target.value })}>{data.items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</select></Field>
        <Field label="Done on"><input type="date" value={f.doneOn} max={data.today} onChange={(e) => setF({ ...f, doneOn: e.target.value })} /></Field>
      </Row>
      <Field label="Who" required><PeoplePick people={data.people} picked={f.employeeIds} onChange={(employeeIds) => setF((x) => ({ ...x, employeeIds }))} /></Field>
    </ComposeModal>
  );
}

function MandatorySection({ ctx }) {
  const [itemId, setItemId] = useState('');
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/training/mandatory?itemId=${itemId}&status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [mark, setMark] = useState(false);
  const run = useSubmit();
  const rows = data ? data.rows : [];
  const page = usePaged(rows);
  if (!data) return <Wait error={error} />;
  const noItems = !data.items.length && !(data.hidden || []).length;
  return (
    <>
      <div className="gl-bar">
        {data.can.manage && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Mandatory training</button>}
        {data.can.mark && !!data.items.length && <button type="button" className="btn btn-sm" onClick={() => setMark(true)}>Mark as done by hand</button>}
        {data.can.manage && noItems && <button type="button" className="btn btn-sm" disabled={run.busy} onClick={() => run.run(() => api.post('/training/mandatory/starter').then(load))}>Add the usual list</button>}
        <span className="gl-grow" /><DownloadBar keys={[['mandatory', 'Status']]} />
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      {!!data.items.length && (
        <div className="tbl-wrap" style={{ marginBottom: 14 }}>
          <table>
            <thead><tr><th>Training</th><th>Who</th><th>Again after</th><th>Overdue</th><th>Due soon</th><th>Not done yet</th><th>Done</th><th /></tr></thead>
            <tbody>
              {data.items.map((i) => (
                <tr key={i.id} className={itemId === i.id ? 'gl-sel' : ''}>
                  <td><b>{i.name}</b><span className="gl-sub">{i.courseTitle ? `Course: ${i.courseTitle}` : 'No course linked'}{i.note ? ` · ${i.note}` : ''}</span></td>
                  <td>{i.departments.length ? i.departments.join(', ') : 'Everybody'}</td>
                  <td>{i.everyMonths ? `${i.everyMonths} months` : 'Once'}</td>
                  <td>{i.counts.Overdue ? <St tone="bad">{i.counts.Overdue}</St> : 0}</td>
                  <td>{i.counts['Due soon'] ? <St tone="warn">{i.counts['Due soon']}</St> : 0}</td>
                  <td>{i.counts['Not done yet']}</td>
                  <td>{i.counts.Done}</td>
                  <td><div className="gl-actions"><button type="button" className="btn btn-sm" onClick={() => setItemId(itemId === i.id ? '' : i.id)}>{itemId === i.id ? 'Show all' : 'Show people'}</button>
                    {data.can.manage && <button type="button" className="btn btn-sm" onClick={() => setForm({ item: i })}>Change</button>}
                    {data.can.manage && <button type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/training/mandatory/${i.id}`, { active: false }).then(load)}>Hide</button>}</div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data.can.manage && !!(data.hidden || []).length && <div className="gl-sub" style={{ marginBottom: 10 }}>Hidden: {data.hidden.map((i) => <button key={i.id} type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/training/mandatory/${i.id}`, { active: true }).then(load)}>Show {i.name}</button>)}</div>}
      <div className="gl-bar">
        <input type="search" placeholder="Search name, ID or department" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Every status</option>{['Overdue', 'Due soon', 'Not done yet', 'Done'].map((s) => <option key={s}>{s}</option>)}</select>
        <span className="gl-sub">{data.total} rows</span>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Person</th><th>Training</th><th>Status</th><th>Last done</th><th>Due by</th></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={`${r.itemId}|${r.employeeId}`}>
                <td>{who(r)}</td><td>{r.training}</td><td><St>{r.status}</St></td>
                <td>{r.lastDone ? pretty(r.lastDone) : '-'}{r.via && <span className="gl-sub">{r.via}</span>}</td><td>{r.dueBy ? pretty(r.dueBy) : '-'}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="5" className="gl-empty">{noItems ? 'No mandatory training is set up yet.' : 'Nobody to show.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="people" />}
      {form && <MandatoryForm ctx={ctx} item={form.item} onClose={() => setForm(null)} onSaved={load} />}
      {mark && <MarkMandatory data={data} onClose={() => setMark(false)} onSaved={load} />}
    </>
  );
}

// --- Sessions, attendance and feedback ------------------------------------------------------------------------------------------------------
function SessionForm({ ctx, mandatory, onClose, onSaved }) {
  const [f, setF] = useState({ title: '', startsOn: '', startTime: '', endTime: '', trainer: '', venue: '', mandatoryId: '', capacity: '', cost: '', department: '', note: '', employeeIds: [], departments: [] });
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => api.post('/training/sessions', f), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title="Plan a training session" onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Field label="Title" required><input value={f.title} onChange={set('title')} /></Field>
      <Row>
        <Field label="Date" required><input type="date" value={f.startsOn} onChange={set('startsOn')} /></Field>
        <Field label="From"><input type="time" value={f.startTime} onChange={set('startTime')} /></Field>
        <Field label="To"><input type="time" value={f.endTime} onChange={set('endTime')} /></Field>
      </Row>
      <Row>
        <Field label="Trainer"><input value={f.trainer} onChange={set('trainer')} /></Field>
        <Field label="Venue or link"><input value={f.venue} onChange={set('venue')} /></Field>
      </Row>
      <Row>
        <Field label="Counts as mandatory training"><select value={f.mandatoryId} onChange={set('mandatoryId')}><option value="">No</option>{mandatory.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
        <Field label="Seats"><input type="number" min="1" value={f.capacity} onChange={set('capacity')} /></Field>
        <Field label="Total cost, rupees"><input type="number" min="0" value={f.cost} onChange={set('cost')} /></Field>
      </Row>
      <Field label="Invite people"><PeoplePick people={ctx.people.filter((p) => p.id !== ctx.myEmployeeId || ctx.hr)} picked={f.employeeIds} onChange={(employeeIds) => setF((x) => ({ ...x, employeeIds }))} /></Field>
      {ctx.hr && <Field label="Or invite whole departments"><div className="gl-chips">{ctx.departments.map((d) => <label key={d}><input type="checkbox" checked={f.departments.includes(d)} onChange={() => setF((x) => ({ ...x, departments: x.departments.includes(d) ? x.departments.filter((y) => y !== d) : [...x.departments, d] }))} /> {d}</label>)}</div></Field>}
      <Field label="Note"><textarea rows="2" value={f.note} onChange={set('note')} /></Field>
    </ComposeModal>
  );
}
function MarkAttendance({ session, onClose, onSaved }) {
  const [marks, setMarks] = useState(() => Object.fromEntries(session.attendees.map((p) => [p.employeeId, p.status])));
  const { busy, error, run } = useSubmit();
  async function submit() {
    const res = await run(() => api.patch(`/training/sessions/${session.id}`, { action: 'mark', marks: Object.entries(marks).map(([employeeId, status]) => ({ employeeId, status })) }), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal title={`Attendance: ${session.title}`} onClose={onClose} onSubmit={submit} submitLabel="Save attendance" busy={busy} error={error}>
      <div className="gl-sub" style={{ marginBottom: 8 }}>Mark who came. Anybody marked Present counts as having done the training.</div>
      {session.attendees.map((p) => (
        <div className="gl-line" key={p.employeeId}><span style={{ flex: 1 }}><b>{p.name}</b> <span className="gl-sub">{p.code}</span></span>
          <select value={marks[p.employeeId]} onChange={(e) => setMarks((m) => ({ ...m, [p.employeeId]: e.target.value }))}><option>Invited</option><option>Present</option><option>Absent</option></select></div>
      ))}
    </ComposeModal>
  );
}

function SessionsSection({ ctx }) {
  const [when, setWhen] = useState('upcoming');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/training/sessions?when=${when}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(false);
  const [ask, setAsk] = useState(null);
  const [markFor, setMarkFor] = useState(null);
  const [inviteFor, setInviteFor] = useState(null);
  const [invitees, setInvitees] = useState([]);
  const inviteRun = useSubmit();
  if (!data) return <Wait error={error} />;
  const act = (s, body) => api.patch(`/training/sessions/${s.id}`, body).then(load);
  return (
    <>
      <div className="gl-bar">
        {data.canCreate && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm(true)}>+ Session</button>}
        {[['upcoming', 'Coming up'], ['past', 'Past'], ['all', 'All']].map(([k, label]) => <button key={k} type="button" className={`gl-tab${when === k ? ' on' : ''}`} onClick={() => setWhen(k)}>{label}</button>)}
        <input type="search" placeholder="Search title, trainer, venue" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="gl-grow" /><DownloadBar keys={[['sessions', 'Calendar'], ['attendance', 'Records']]} />
      </div>
      {!data.rows.length && <div className="card gl-empty">No sessions to show.</div>}
      {data.rows.map((s) => (
        <div className="card gl-card" key={s.id}>
          <div className="gl-head">
            <div><b>{s.title}</b><span className="gl-sub">{pretty(s.startsOn)}{s.startTime ? `, ${s.startTime}${s.endTime ? ` to ${s.endTime}` : ''}` : ''}{s.venue ? ` · ${s.venue}` : ''}{s.trainer ? ` · ${s.trainer}` : ''}</span></div>
            <St tone={s.status === 'Cancelled' ? 'mute' : undefined}>{s.status}</St>
            {s.mandatoryId && <Pill tone="warn">Mandatory training</Pill>}
            <span className="gl-sub">{s.counts.invited} invited · {s.counts.present} present · {s.counts.absent} absent{s.capacity ? ` · ${s.capacity} seats` : ''}{s.cost != null && ctx.hr ? ` · ${money(s.cost)}` : ''}</span>
          </div>
          {s.mine && <p className="gl-sub">You: <b>{s.mine.status}</b>{s.mine.rating ? ` · you rated it ${s.mine.rating} of 5` : ''}</p>}
          {s.attendees.length > 0 && (
            <div className="gl-line" style={{ display: 'block' }}>
              {s.attendees.slice(0, 40).map((p) => (
                <span key={p.employeeId} className="gl-sub" style={{ display: 'inline-block', marginRight: 14 }}><b>{p.name}</b> <St>{p.status}</St>{p.rating ? ` ${p.rating}/5` : ''}{p.impact ? ` · manager ${p.impact}/5` : ''}
                  {p.canImpact && !p.impact && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `What changed at work: ${p.name}`, note: s.title, submitLabel: 'Save rating', fields: [{ key: 'impact', label: 'Rate it from 1 (nothing) to 5 (a lot)', type: 'number' }, { key: 'note', label: 'What you saw', type: 'textarea' }], onSubmit: (v) => act(s, { ...v, action: 'impact', employeeId: p.employeeId }) })}>Rate what changed</button>}</span>
              ))}
            </div>
          )}
          <div className="gl-actions">
            {s.can.mark && <button type="button" className="btn btn-primary btn-sm" onClick={() => setMarkFor(s)}>Mark attendance</button>}
            {s.can.feedback && <button type="button" className="btn btn-sm" onClick={() => setAsk({ title: `Your feedback: ${s.title}`, submitLabel: 'Send feedback', fields: [{ key: 'rating', label: 'How useful was it? 1 to 5', type: 'number', initial: s.mine.rating || '' }, { key: 'note', label: 'What was good, what to change', type: 'textarea', initial: s.mine.feedbackNote || '' }], onSubmit: (v) => act(s, { ...v, action: 'feedback' }) })}>Give feedback</button>}
            {s.can.edit && ctx.lead && <button type="button" className="btn btn-sm" onClick={() => { setInvitees([]); inviteRun.setError(''); setInviteFor(s); }}>Invite more</button>}
            {s.can.edit && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Cancel: ${s.title}`, submitLabel: 'Cancel session', fields: [], onSubmit: () => act(s, { action: 'cancel' }) })}>Cancel</button>}
          </div>
        </div>
      ))}
      {form && <SessionForm ctx={ctx} mandatory={data.mandatory} onClose={() => setForm(false)} onSaved={load} />}
      {markFor && <MarkAttendance session={markFor} onClose={() => setMarkFor(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
      {inviteFor && (
        <ComposeModal title={`Invite to: ${inviteFor.title}`} onClose={() => setInviteFor(null)} submitLabel="Invite" busy={inviteRun.busy} error={inviteRun.error}
          onSubmit={async () => { const ok = await inviteRun.run(() => act(inviteFor, { action: 'invite', employeeIds: invitees }).then(() => true)); if (ok) setInviteFor(null); }}>
          <PeoplePick people={ctx.people.filter((p) => !inviteFor.attendees.some((x) => x.employeeId === p.id))} picked={invitees} onChange={setInvitees} />
        </ComposeModal>
      )}
    </>
  );
}

// --- Skill matrix ----------------------------------------------------------------------------------------------------------------------------
function SkillForm({ skill, departments, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ name: skill?.name || '', category: skill?.category || '', requirements: skill ? skill.requirements.map((r) => ({ ...r })) : [] }));
  const { busy, error, run } = useSubmit();
  const upd = (i, k, v) => setF((x) => ({ ...x, requirements: x.requirements.map((r, j) => (i === j ? { ...r, [k]: v } : r)) }));
  async function submit() {
    const body = { ...f, requirements: f.requirements.map((r) => ({ ...r, level: Number(r.level) })) };
    const res = await run(() => (skill ? api.put(`/training/skills/${skill.id}`, body) : api.post('/training/skills', body)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={skill ? 'Change the skill' : 'New skill'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Row>
        <Field label="Skill" required><input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Group"><input value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })} placeholder="Core, Tools, Recruitment, Leadership" /></Field>
      </Row>
      <Field label="Level wanted (1 basic to 4 expert), for a department and / or a job" hint="Leave both blank for everybody.">
        {f.requirements.map((r, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="gl-mile-row" key={i} style={{ gridTemplateColumns: '1fr 1fr 90px auto' }}>
            <select value={r.department} onChange={(e) => upd(i, 'department', e.target.value)}><option value="">Any department</option>{departments.map((d) => <option key={d}>{d}</option>)}</select>
            <input placeholder="Job title (optional)" value={r.designation} onChange={(e) => upd(i, 'designation', e.target.value)} />
            <input type="number" min="1" max="4" value={r.level} onChange={(e) => upd(i, 'level', e.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setF((x) => ({ ...x, requirements: x.requirements.filter((_, j) => j !== i) }))}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => setF((x) => ({ ...x, requirements: [...x.requirements, { department: '', designation: '', level: 2 }] }))}>+ Level wanted</button>
      </Field>
    </ComposeModal>
  );
}
const LEVEL_TONE = (c) => (c && c.gap >= 2 ? 'bad' : c && c.gap === 1 ? 'warn' : c && (c.manager ?? c.self) !== null ? 'good' : 'mute');

function SkillsSection({ ctx }) {
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/training/skills?department=${encodeURIComponent(dept)}&q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const run = useSubmit();
  const page = usePaged(data ? data.people : []);
  if (!data) return <Wait error={error} />;
  const rate = (p, s, as) => {
    const c = data.cells[`${p.employeeId}|${s.id}`] || {};
    setAsk({
      title: `${s.name}: ${as === 'self' ? 'your level' : p.name}`, submitLabel: 'Save',
      note: c.required != null ? `The job needs level ${c.required} (${data.levels[c.required]}).` : undefined,
      fields: [{ key: 'level', label: `Level: ${data.levels.map((l, i) => `${i} ${l}`).join(', ')}`, type: 'number', initial: (as === 'self' ? c.self : c.manager) ?? '' }, { key: 'note', label: 'Note (optional)', initial: c.note || '' }],
      onSubmit: (v) => api.post('/training/skills/rate', { ...v, employeeId: p.employeeId, skillId: s.id, as }).then(load),
    });
  };
  return (
    <>
      <div className="gl-bar">
        {ctx.hr && <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Skill</button>}
        {ctx.hr && !data.skills.length && <button type="button" className="btn btn-sm" disabled={run.busy} onClick={() => run.run(() => api.post('/training/skills/starter').then(load))}>Add the starter list</button>}
        <input type="search" placeholder="Search name or ID" value={q} onChange={(e) => setQ(e.target.value)} />
        {data.departments.length > 1 && <select value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{data.departments.map((d) => <option key={d}>{d}</option>)}</select>}
        <span className="gl-grow" /><DownloadBar keys={[['skills', 'Matrix']]} />
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      <div className="gl-hint">0 No skill, 1 Basic, 2 Working, 3 Strong, 4 Expert. A cell shows the manager&apos;s level, or your own when the manager has not rated. Red = two or more levels below what the job needs, amber = one level below. Press a cell to rate.</div>
      {!data.skills.length ? <div className="card gl-empty">No skills yet.</div> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Person</th>{data.skills.map((s) => <th key={s.id}>{s.name}{ctx.hr && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setForm({ skill: s })}>Change</button>}</th>)}</tr></thead>
            <tbody>
              {page.slice.map((p) => (
                <tr key={p.employeeId}>
                  <td>{who(p)}</td>
                  {data.skills.map((s) => {
                    const c = data.cells[`${p.employeeId}|${s.id}`];
                    const level = c ? (c.manager ?? c.self) : null;
                    const own = ctx.myEmployeeId === p.employeeId;
                    return (
                      <td key={s.id}>
                        <Pill tone={LEVEL_TONE(c)}>{level === null || level === undefined ? '-' : level}</Pill>{c && c.required != null && <span className="gl-sub">needs {c.required}</span>}
                        {own && <button type="button" className="btn btn-sm btn-ghost" onClick={() => rate(p, s, 'self')}>Mine</button>}
                        {data.canRate.manage && !own && <button type="button" className="btn btn-sm btn-ghost" onClick={() => rate(p, s, 'manager')}>Rate</button>}
                        {data.canRate.manage && own && ctx.hr && <button type="button" className="btn btn-sm btn-ghost" onClick={() => rate(p, s, 'manager')}>Rate</button>}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {!data.people.length && <tr><td colSpan={data.skills.length + 1} className="gl-empty">Nobody to show.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {page.total > 0 && <Pager page={page} noun="people" />}
      {!!data.gaps.length && (
        <div className="card gl-card">
          <div className="gl-label">Biggest gaps ({data.gaps.length})</div>
          {data.gaps.slice(0, 12).map((g) => <div className="gl-line" key={`${g.employeeId}|${g.skillId}`}><span><b>{g.name}</b> <span className="gl-sub">{g.department}</span></span><span>{g.skill}</span><span className="gl-sub">level {g.level === null ? 'not rated' : g.level}, needs {g.required}</span><St tone={g.gap >= 2 ? 'bad' : 'warn'}>{g.gap} below</St></div>)}
        </div>
      )}
      {form && <SkillForm skill={form.skill} departments={data.departments} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Development plans ----------------------------------------------------------------------------------------------------------------------
function PlanForm({ ctx, meta, plan, onClose, onSaved }) {
  const editing = !!plan;
  const [f, setF] = useState(() => ({
    employeeId: plan?.employeeId || (ctx.lead ? '' : ctx.myEmployeeId), goal: plan?.goal || '', careerAim: plan?.careerAim || '', mentorName: plan?.mentorName || '', modes: plan ? plan.modes : [], skillIds: plan ? plan.skillIds : [],
    startOn: plan?.startOn || ctx.today, reviewOn: plan?.reviewOn || '', potential: plan?.potential || '', actions: plan ? plan.actions.map((x) => ({ ...x })) : [{ text: '', kind: 'Course', dueOn: '' }],
  }));
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const tick = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const act = (i, k, v) => setF((x) => ({ ...x, actions: x.actions.map((a, j) => (i === j ? { ...a, [k]: v } : a)) }));
  async function submit() {
    if (!f.employeeId) { setError('Choose the person.'); return; }
    const res = await run(() => (editing ? api.patch(`/training/plans/${plan.id}`, { ...f, action: 'edit' }) : api.post('/training/plans', f)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={editing ? 'Change the development plan' : 'New development plan'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      {!editing && ctx.lead && <Field label="Person" required><PersonSelect people={ctx.people} value={f.employeeId} onChange={(employeeId) => setF((x) => ({ ...x, employeeId }))} /></Field>}
      <Field label="What the plan is for" required><textarea rows="2" value={f.goal} onChange={set('goal')} placeholder="Become a senior recruiter, learn to handle key clients ..." /></Field>
      <Row>
        <Field label="Career aim"><input value={f.careerAim} onChange={set('careerAim')} /></Field>
        <Field label="Mentor"><input value={f.mentorName} onChange={set('mentorName')} /></Field>
        {ctx.lead && <Field label="Potential"><select value={f.potential} onChange={set('potential')}><option value="">Not assessed</option>{meta.potentials.filter((p) => p !== 'Not assessed').map((p) => <option key={p}>{p}</option>)}</select></Field>}
      </Row>
      <Field label="How the person will learn"><div className="gl-chips">{meta.modes.map((m) => <label key={m}><input type="checkbox" checked={f.modes.includes(m)} onChange={() => tick('modes', m)} /> {m}</label>)}</div></Field>
      {!!meta.skills.length && <Field label="Skills to build"><div className="gl-chips">{meta.skills.map((s) => <label key={s.id}><input type="checkbox" checked={f.skillIds.includes(s.id)} onChange={() => tick('skillIds', s.id)} /> {s.name}</label>)}</div></Field>}
      <Row>
        <Field label="Starts"><input type="date" value={f.startOn} onChange={set('startOn')} /></Field>
        <Field label="First review on"><input type="date" value={f.reviewOn} onChange={set('reviewOn')} /></Field>
      </Row>
      <Field label="Actions" required>
        {f.actions.map((x, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="gl-mile-row" key={i} style={{ gridTemplateColumns: '1fr 130px 150px auto' }}>
            <input placeholder="What will be done" value={x.text} onChange={(e) => act(i, 'text', e.target.value)} />
            <select value={x.kind} onChange={(e) => act(i, 'kind', e.target.value)}>{meta.kinds.map((k) => <option key={k}>{k}</option>)}</select>
            <input type="date" value={x.dueOn || ''} onChange={(e) => act(i, 'dueOn', e.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" disabled={f.actions.length === 1} onClick={() => setF((v) => ({ ...v, actions: v.actions.filter((_, j) => j !== i) }))}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => setF((v) => ({ ...v, actions: [...v.actions, { text: '', kind: 'Course', dueOn: '' }] }))}>+ Action</button>
      </Field>
    </ComposeModal>
  );
}

function PlansSection({ ctx }) {
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/training/plans?q=${encodeURIComponent(q)}`);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  if (!data) return <Wait error={error} />;
  const act = (p, body) => api.patch(`/training/plans/${p.id}`, body).then(load);
  return (
    <>
      <div className="gl-bar">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Development plan</button>
        <input type="search" placeholder="Search name or goal" value={q} onChange={(e) => setQ(e.target.value)} />
        {data.waiting > 0 && <Pill tone="warn">{data.waiting} waiting for approval</Pill>}
      </div>
      {!!data.pool.length && (
        <div className="card gl-card">
          <div className="gl-label">Talent pool: plans that mark someone as ready for a bigger role</div>
          {data.pool.map((p) => <div className="gl-line" key={p.employeeId}><span><b>{p.name}</b> <span className="gl-sub">{p.department}</span></span><St tone={p.potential === 'Ready now' ? 'good' : 'warn'}>{p.potential}</St><span className="gl-sub">{p.aim}{p.score != null ? ` · latest review ${p.score}` : ''}</span></div>)}
        </div>
      )}
      {!data.rows.length && <div className="card gl-empty">No development plans.</div>}
      {data.rows.map((p) => {
        const last = p.reviews.length ? p.reviews[p.reviews.length - 1] : null;
        return (
          <div className="card gl-card" key={p.id}>
            <div className="gl-head">
              <div><b>{p.name}</b><span className="gl-sub">{[p.code, p.department].filter(Boolean).join(' · ')}</span></div>
              <St>{p.status}</St>{p.potential && <Pill tone="good">{p.potential}</Pill>}{p.late > 0 && <Pill tone="bad">{p.late} late</Pill>}
              <span className="gl-sub">{last ? `Last review ${pretty(last.on)}: ${last.progress}%` : p.reviewOn ? `Review on ${pretty(p.reviewOn)}` : ''}</span>
            </div>
            <p><b>Plan:</b> {p.goal}</p>
            <p className="gl-sub">{[p.careerAim && `Aim: ${p.careerAim}`, p.mentorName && `Mentor: ${p.mentorName}`, p.modes.length && p.modes.join(', '), p.skillIds.length && `Skills: ${p.skillIds.map((id) => (data.skills.find((s) => s.id === id) || {}).name).filter(Boolean).join(', ')}`].filter(Boolean).join(' · ')}</p>
            {p.actions.map((x) => (
              <div className="gl-line" key={x.id}>
                <St tone={x.status === 'Done' ? 'good' : 'warn'}>{x.status}</St><span>{x.text}</span><span className="gl-sub">{x.kind}{x.dueOn ? ` · by ${pretty(x.dueOn)}` : ''}{x.note ? ` · ${x.note}` : ''}</span>
                {p.can.action && <button type="button" className="btn btn-sm" onClick={() => act(p, { action: 'action', actionId: x.id, status: x.status === 'Done' ? 'Open' : 'Done' })}>{x.status === 'Done' ? 'Reopen' : 'Mark done'}</button>}
              </div>
            ))}
            {p.reviews.length > 0 && <div className="gl-label">Reviews</div>}
            {p.reviews.map((r) => <div className="gl-line" key={r.at}><span>{r.progress}%</span><span>{r.note}</span><span className="gl-sub">{pretty(r.on)} · {r.by}</span></div>)}
            <div className="gl-actions" style={{ marginTop: 8 }}>
              {p.can.approve && <button type="button" className="btn btn-primary btn-sm" onClick={() => act(p, { action: 'approve' })}>Approve</button>}
              {p.can.edit && <button type="button" className="btn btn-sm" onClick={() => setForm({ plan: p })}>Change</button>}
              {p.can.review && <button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk({ title: `Review: ${p.name}`, submitLabel: 'Save review', fields: [{ key: 'on', label: 'Date', type: 'date', initial: ctx.today }, { key: 'progress', label: 'Progress, 0 to 100', type: 'number', initial: last ? last.progress : '' }, { key: 'note', label: 'How it is going', type: 'textarea' }], onSubmit: (v) => act(p, { ...v, action: 'review' }) })}>Add review</button>}
              {p.can.close && <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Close the plan of ${p.name}`, submitLabel: 'Close plan', fields: [{ key: 'status', label: 'Outcome', type: 'select', options: ['Done', 'Dropped'] }, { key: 'note', label: 'Why', type: 'textarea' }], onSubmit: (v) => act(p, { ...v, action: 'close' }) })}>Close</button>}
            </div>
          </div>
        );
      })}
      {form && <PlanForm ctx={ctx} meta={data} plan={form.plan} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Costs and results (HR) ---------------------------------------------------------------------------------------------------------------------
function CostsSection({ ctx, reload }) {
  const [year, setYear] = useState(ctx.today.slice(0, 4));
  const { data, error, load } = useData(`/training/costs?year=${year}`);
  const res = useData('/training/results');
  const [ask, setAsk] = useState(null);
  const [view, setView] = useState('costs');
  const run = useSubmit();
  if (!data) return <Wait error={error} />;
  const years = [0, 1, 2].map((n) => String(Number(ctx.today.slice(0, 4)) - n));
  const costForm = { title: 'Add a training cost', submitLabel: 'Add', fields: [{ key: 'title', label: 'What it was for' }, { key: 'kind', label: 'Kind', type: 'select', options: data.kinds, initial: 'Course fee' }, { key: 'amount', label: 'Amount, rupees', type: 'number' }, { key: 'onDate', label: 'Date', type: 'date', initial: ctx.today }, { key: 'department', label: 'Department', type: 'select', options: data.departments }, { key: 'note', label: 'Note' }], onSubmit: (v) => api.post('/training/costs', v).then(load) };
  const settingsForm = () => ({
    title: 'Training settings', submitLabel: 'Save',
    note: `Reminders for overdue mandatory training, sessions tomorrow, manager ratings and plan reviews are ${ctx.settings.enabled ? 'ON' : 'OFF'}.`,
    fields: [{ key: 'enabled', type: 'check', label: 'Reminders on', initial: ctx.settings.enabled }, { key: 'impactAfterDays', label: 'Manager rates what changed at work after (days)', type: 'number', initial: ctx.settings.impactAfterDays }, ...data.departments.map((d) => ({ key: `b:${d}`, label: `Yearly budget: ${d} (rupees)`, type: 'number', initial: data.budgets[d] || '' }))],
    onSubmit: (v) => api.put('/training/settings', { enabled: v.enabled, impactAfterDays: v.impactAfterDays, budgets: Object.fromEntries(data.departments.map((d) => [d, v[`b:${d}`]])) }).then(() => { load(); reload(); }),
  });
  return (
    <>
      <div className="gl-bar">
        <button type="button" className={`gl-tab${view === 'costs' ? ' on' : ''}`} onClick={() => setView('costs')}>Costs</button>
        <button type="button" className={`gl-tab${view === 'results' ? ' on' : ''}`} onClick={() => setView('results')}>Did it work?</button>
        <span className="gl-grow" />
        {view === 'costs' && <select value={year} onChange={(e) => setYear(e.target.value)}>{years.map((y) => <option key={y}>{y}</option>)}</select>}
        {view === 'costs' && <button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk(costForm)}>+ Cost</button>}
        <button type="button" className="btn btn-sm" onClick={() => setAsk(settingsForm())}>Settings</button>
        <DownloadBar keys={[['costs', 'Costs']]} />
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      {view === 'costs' && (
        <>
          <div className="gl-hint">Total spent in {data.year}: <b>{money(data.total)}</b>. This adds the cost of each session and the costs entered here.</div>
          <div className="tbl-wrap" style={{ marginBottom: 14 }}>
            <table>
              <thead><tr><th>Department</th><th>Spent</th><th>Yearly budget</th><th>Used</th></tr></thead>
              <tbody>{data.byDepartment.map((d) => <tr key={d.department}><td>{d.department}</td><td>{money(d.spent)}</td><td>{d.budget ? money(d.budget) : 'Not set'}</td><td>{d.usedPct === null ? '-' : <St tone={d.usedPct > 100 ? 'bad' : d.usedPct > 80 ? 'warn' : 'good'}>{d.usedPct}%</St>}</td></tr>)}{!data.byDepartment.length && <tr><td colSpan="4" className="gl-empty">No cost yet.</td></tr>}</tbody>
            </table>
          </div>
          <div className="tbl-wrap" style={{ marginBottom: 14 }}>
            <table>
              <thead><tr><th>Month</th>{data.byMonth.map((m) => <th key={m.month}>{m.month.slice(0, 3)}</th>)}</tr></thead>
              <tbody><tr><td>Spent</td>{data.byMonth.map((m) => <td key={m.month}>{m.amount ? money(m.amount) : '-'}</td>)}</tr></tbody>
            </table>
          </div>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Date</th><th>Item</th><th>Kind</th><th>Department</th><th>Amount</th><th /></tr></thead>
              <tbody>
                {data.lines.map((l) => <tr key={`${l.source}${l.id}`}><td>{pretty(l.onDate)}</td><td><b>{l.title}</b>{l.note && <span className="gl-sub">{l.note}</span>}</td><td>{l.kind}</td><td>{l.department || '-'}</td><td>{money(l.amount)}</td><td>{l.removable ? <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Remove: ${l.title}?`, submitLabel: 'Remove', fields: [], onSubmit: () => api.delete(`/training/costs/${l.id}`).then(load) })}>Remove</button> : <span className="gl-sub">from a session</span>}</td></tr>)}
                {!data.lines.length && <tr><td colSpan="6" className="gl-empty">No cost in {data.year}.</td></tr>}
              </tbody>
            </table>
          </div>
          {!!data.perPerson.length && (
            <div className="card gl-card" style={{ marginTop: 14 }}>
              <div className="gl-label">Cost per person (a session cost is shared by those who attended)</div>
              {data.perPerson.slice(0, 15).map((p) => <div className="gl-line" key={`${p.code}${p.name}`}><span><b>{p.name}</b> <span className="gl-sub">{p.department}</span></span><span>{money(p.amount)}</span></div>)}
            </div>
          )}
        </>
      )}
      {view === 'results' && (!res.data ? <Wait error={res.error} /> : (
        <>
          <div className="gl-hint">{res.data.note}</div>
          <div className="tbl-wrap">
            <table>
              <thead><tr><th>Training</th><th>People</th><th>Learners&apos; rating</th><th>Managers&apos; rating</th><th>Cost</th><th>Review score before and after</th></tr></thead>
              <tbody>
                {res.data.rows.map((r) => (
                  <tr key={`${r.kind}${r.title}${r.on}`}>
                    <td><b>{r.title}</b><span className="gl-sub">{r.kind}{r.on ? ` · ${pretty(r.on)}` : ''}</span></td>
                    <td>{r.attended}</td>
                    <td>{r.feedback != null ? `${r.feedback} of 5 (${r.feedbackCount})` : '-'}</td>
                    <td>{r.impact != null ? `${r.impact} of 5 (${r.impactCount})` : '-'}</td>
                    <td>{r.cost ? money(r.cost) : '-'}{r.costPerPerson ? <span className="gl-sub">{money(r.costPerPerson)} each</span> : ''}</td>
                    <td>{r.scores.change !== undefined ? <><b>{r.scores.before} to {r.scores.after}</b> <St tone={r.scores.change > 0 ? 'good' : r.scores.change < 0 ? 'bad' : 'mute'}>{r.scores.change > 0 ? '+' : ''}{r.scores.change}</St><span className="gl-sub">{r.scores.people} people</span></> : <span className="gl-sub">Too few people with a review on both sides</span>}</td>
                  </tr>
                ))}
                {!res.data.rows.length && <tr><td colSpan="6" className="gl-empty">No training has been held or completed yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      ))}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// The sections each existing tab gets, in order. The first section of the tab is always the screen that was already there.
const SECTIONS = {
  needs: { label: 'Training needs', draw: (c) => <NeedsSection ctx={c} /> },
  mandatory: { label: 'Mandatory training', draw: (c) => <MandatorySection ctx={c} /> },
  sessions: { label: 'Calendar and attendance', draw: (c) => <SessionsSection ctx={c} /> },
  skills: { label: 'Skill matrix', draw: (c) => <SkillsSection ctx={c} /> },
  plans: { label: 'Development plans', draw: (c) => <PlansSection ctx={c} /> },
  costs: { label: 'Costs and results', needs: 'hr', draw: (c, reload) => <CostsSection ctx={c} reload={reload} /> },
};
const KEYS = Object.keys(SECTIONS);

// Wraps the LMS tab: `children` is the LMS screen as it was, shown first and whenever the extra sections cannot be loaded.
export default function TrainingSections({ tab, firstLabel, children }) {
  const [params, setParams] = useSearchParams();
  const ctx = useData('/training/context');
  const [fresh, setFresh] = useState(null);
  const reload = useCallback(() => { api.get('/training/context').then((r) => setFresh(r.data)).catch(() => null); }, []);
  useEffect(() => { setFresh(null); }, [ctx.data]);
  const c = fresh || ctx.data;
  const shown = c ? KEYS.filter((k) => !SECTIONS[k].needs || c[SECTIONS[k].needs]) : [];
  const asked = params.get('section');
  const section = shown.includes(asked) ? asked : 'main';
  const waiting = !c && !ctx.error && KEYS.includes(asked);
  const go = (k) => setParams(k === 'main' ? { tab } : { tab, section: k }, { replace: true });
  return (
    <>
      {c && (
        <div className="gl">
          <div className="gl-tabs gl-top" role="tablist" aria-label={`${firstLabel} sections`}>
            {[['main', firstLabel], ...shown.map((k) => [k, SECTIONS[k].label])].map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={section === k} className={`gl-tab${section === k ? ' on' : ''}`} onClick={() => go(k)}>{label}</button>)}
          </div>
        </div>
      )}
      {waiting && <div className="gl"><Wait /></div>}
      {!waiting && section === 'main' && children}
      {section !== 'main' && <div className="gl">{SECTIONS[section].draw(c, reload)}</div>}
    </>
  );
}
