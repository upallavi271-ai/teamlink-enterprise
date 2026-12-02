// ---------------------------------------------------------------------------
// GOALS, REVIEWS, ONE-TO-ONES AND IMPROVEMENT PLANS (founder 2026-11-25, HR audit questionnaire). Not a module or tab of its own
// (founder 2026-12-01: "add them in the existing modules, in the suitable one"): extra sections inside two tabs of Performance &
// Development - Monthly Targets (Goals, KPI list) and Reports (review cycles, rating objections, one-to-ones, improvement plans,
// follow-up lists). ?tab=&section= opens one (bell notices use it). What a login may see or do is decided by the server
// (utils/goals.js): every row carries its own `can` flags.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import Combo from '../../components/Combo.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import './Goals.css';

export const pretty = (d) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
const plusDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const TONE = { Proposed: 'warn', Returned: 'bad', Approved: 'good', Active: 'good', Closed: 'mute', Dropped: 'mute', Open: 'warn', Done: 'good', Planned: 'warn', Cancelled: 'mute', 'Rating stays': 'mute', 'Rating changed': 'good', 'On track': 'good', Partly: 'warn', 'Off track': 'bad', Met: 'good', Missed: 'bad' };
export const Pill = ({ children, tone }) => <span className={`gl-pill gl-${tone || TONE[children] || 'mute'}`}>{children}</span>;

export function useData(url) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    if (!url) return;
    api.get(url).then((r) => { setData(r.data); setError(''); }).catch((e) => setError(e.response?.data?.error || 'Could not load.'));
  }, [url]);
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, load };
}
export const Wait = ({ error }) => <div className={error ? 'error-text gl-empty' : 'gl-empty'}>{error || 'Loading...'}</div>;

// A small form for one action: fields = [{ key, label, type, options, initial, hint, rows }]
export function Ask({ title, note, fields, submitLabel = 'Save', onSubmit, onClose }) {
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
        <label key={f.key} className="gl-check"><input type="checkbox" checked={v[f.key]} onChange={set(f.key)} /> {f.label}</label>
      ) : (
        <Field key={f.key} label={f.label} hint={f.hint}>
          {f.type === 'textarea' ? <textarea rows={f.rows || 3} value={v[f.key]} onChange={set(f.key)} />
            : f.type === 'select' ? (
              <select value={v[f.key]} onChange={set(f.key)}>
                <option value="">Choose</option>
                {f.options.map((o) => <option key={o} value={o}>{o}</option>)}
              </select>
            ) : <input type={f.type || 'text'} value={v[f.key]} onChange={set(f.key)} {...(f.type === 'number' ? { min: 0, max: 100 } : {})} />}
        </Field>
      )))}
    </ComposeModal>
  );
}

export function PeoplePick({ people, picked, onChange, max }) {
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const shown = people.filter((p) => !needle || `${p.name} ${p.code || ''} ${p.department || ''} ${p.designation || ''}`.toLowerCase().includes(needle));
  const toggle = (id) => {
    if (picked.includes(id)) onChange(picked.filter((x) => x !== id));
    else if (!max || picked.length < max) onChange([...picked, id]);
  };
  return (
    <div className="gl-pick">
      <input type="search" placeholder="Search name, ID or department" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="gl-pick-list">
        {shown.slice(0, 200).map((p) => (
          <label key={p.id}><input type="checkbox" checked={picked.includes(p.id)} onChange={() => toggle(p.id)} /> {p.name} <span>{[p.code, p.department].filter(Boolean).join(' · ')}</span></label>
        ))}
        {!shown.length && <div className="gl-empty">Nobody found.</div>}
      </div>
      <div className="compose-hint">{picked.length} chosen{max ? ` (at most ${max})` : ''}</div>
    </div>
  );
}
export const PersonSelect = ({ people, value, onChange }) => (
  <Combo value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Select employee</option>
    {people.map((p) => <option key={p.id} value={p.id}>{p.name}{p.code ? ` · ${p.code}` : ''}</option>)}
  </Combo>
);
const Person = ({ r }) => <><b>{r.name}</b><span className="gl-sub">{[r.code, r.department].filter(Boolean).join(' · ')}{r.left ? ' · left' : ''}</span></>;

// --- Goals ------------------------------------------------------------------------------------------------------------------------------
function NewGoal({ ctx, kpis, goal, onClose, onSaved }) {
  const editing = !!goal;
  const [f, setF] = useState(() => ({
    scope: goal?.scope || 'Employee', department: goal?.department || '', employeeIds: [], title: goal?.title || '', measure: goal?.measure || '', target: goal?.target || '',
    relevance: goal?.relevance || '', periodType: goal?.periodType || 'Quarter', dueOn: goal?.dueOn || '', weight: goal?.weight || '', parentId: goal?.parentId || '',
  }));
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const fromKpi = (id) => { const k = kpis.find((x) => x.id === id); if (k) setF((x) => ({ ...x, title: k.name, measure: k.measure, target: k.typicalTarget || '' })); };
  async function submit() {
    if (!editing && f.scope === 'Employee' && !f.employeeIds.length) { setError('Choose at least one employee.'); return; }
    const res = await run(() => (editing ? api.patch(`/goals/goals/${goal.id}`, { ...f, action: 'edit' }) : api.post('/goals/goals', f)), 'Could not save the goal');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={editing ? 'Change the goal' : 'Set a goal'} onClose={onClose} onSubmit={submit} submitLabel={ctx.hr ? 'Save goal' : 'Send to HR for approval'} busy={busy} error={error}>
      {!editing && ctx.hr && (
        <Field label="Goal for">
          <select value={f.scope} onChange={set('scope')}><option value="Employee">Employees</option><option value="Department">A department</option><option value="Company">The whole company</option></select>
        </Field>
      )}
      {!editing && f.scope === 'Employee' && <Field label="Employees" required><PeoplePick people={ctx.people} picked={f.employeeIds} onChange={(employeeIds) => setF((x) => ({ ...x, employeeIds }))} /></Field>}
      {!editing && f.scope === 'Department' && (
        <Field label="Department" required><select value={f.department} onChange={set('department')}><option value="">Choose</option>{ctx.departments.map((d) => <option key={d}>{d}</option>)}</select></Field>
      )}
      {kpis.length > 0 && !editing && (
        <Field label="Start from the KPI list (optional)">
          <select defaultValue="" onChange={(e) => fromKpi(e.target.value)}><option value="">Write my own</option>{kpis.map((k) => <option key={k.id} value={k.id}>{k.role}: {k.name}</option>)}</select>
        </Field>
      )}
      <div className="gl-hint">A good goal says exactly what is to be done, how it will be measured, can really be achieved, matters to the work, and has a date.</div>
      <Field label="Goal: what is to be achieved" required><input value={f.title} onChange={set('title')} maxLength={160} /></Field>
      <Field label="How it will be measured" required><textarea rows="2" value={f.measure} onChange={set('measure')} /></Field>
      <Row>
        <Field label="Target"><input value={f.target} onChange={set('target')} placeholder="3 joinings a month" /></Field>
        <Field label="Weight % (optional)"><input type="number" min="1" max="100" value={f.weight} onChange={set('weight')} /></Field>
      </Row>
      <Row>
        <Field label="Period"><select value={f.periodType} onChange={set('periodType')}>{ctx.periodTypes.map((p) => <option key={p} value={p}>{p === 'Year' ? 'Financial year' : p}</option>)}</select></Field>
        <Field label="Due date" required><input type="date" value={f.dueOn} onChange={set('dueOn')} /></Field>
      </Row>
      <Field label="Why it matters"><textarea rows="2" value={f.relevance} onChange={set('relevance')} /></Field>
      {!editing && ctx.parents.length > 0 && f.scope !== 'Company' && (
        <Field label="Supports which company / department goal"><select value={f.parentId} onChange={set('parentId')}><option value="">None</option>{ctx.parents.map((p) => <option key={p.id} value={p.id}>{p.scope === 'Company' ? 'Company' : p.department}: {p.title}</option>)}</select></Field>
      )}
    </ComposeModal>
  );
}

function GoalsSection({ ctx, reload }) {
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const { data, error, load } = useData('/goals/goals');
  const kpis = useData(ctx.lead ? '/goals/kpis' : null);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const needle = q.trim().toLowerCase();
  const rows = (data?.rows || []).filter((r) => (!status || r.status === status) && (!needle || `${r.name || ''} ${r.code || ''} ${r.title} ${r.department || ''} ${r.period}`.toLowerCase().includes(needle)));
  const page = usePaged(rows);
  const done = () => { load(); reload(); };
  const act = (g, body) => api.patch(`/goals/goals/${g.id}`, body).then(done);
  const asks = {
    approve: (g) => ({ title: `Approve: ${g.title}`, submitLabel: 'Approve', fields: [{ key: 'checked', type: 'check', label: 'I checked it is achievable, relevant to the job and can be measured' }, { key: 'note', label: 'Note (optional)', type: 'textarea' }] }),
    return: (g) => ({ title: `Send back: ${g.title}`, submitLabel: 'Send back', fields: [{ key: 'note', label: 'What has to change', type: 'textarea' }] }),
    progress: (g) => ({ title: `Progress: ${g.title}`, fields: [{ key: 'progress', label: 'Progress, 0 to 100', type: 'number', initial: g.progress }, { key: 'note', label: 'Note (optional)', type: 'textarea' }] }),
    close: (g) => ({ title: `Close with a score: ${g.title}`, submitLabel: 'Close goal', fields: [{ key: 'score', label: 'Score, 0 to 100', type: 'number' }, { key: 'note', label: 'Result', type: 'textarea' }] }),
    drop: (g) => ({ title: `Drop: ${g.title}`, submitLabel: 'Drop goal', fields: [{ key: 'note', label: 'Why', type: 'textarea' }] }),
  };
  const open = (kind, g) => setAsk({ ...asks[kind](g), onSubmit: (v) => act(g, { ...v, action: kind }) });
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar">
        {ctx.lead && <button className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Set a goal</button>}
        <input type="search" placeholder="Search name, goal or period" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All statuses</option>{['Proposed', 'Returned', 'Approved', 'Closed', 'Dropped'].map((s) => <option key={s}>{s}</option>)}</select>
        {data.waiting > 0 && <Pill tone="warn">{data.waiting} waiting for your approval</Pill>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>For</th><th>Goal</th><th>Period / due</th><th>Progress</th><th>Status</th><th /></tr></thead>
          <tbody>
            {page.slice.map((g) => (
              <tr key={g.id}>
                <td>{g.scope === 'Employee' ? <Person r={g} /> : <b>{g.scope === 'Company' ? 'Whole company' : `${g.department} department`}</b>}</td>
                <td className="gl-goal">
                  <b>{g.title}</b>
                  <span className="gl-sub">Measured by: {g.measure}{g.target ? ` · Target: ${g.target}` : ''}{g.weight ? ` · Weight ${g.weight}%` : ''}</span>
                  {g.relevance && <span className="gl-sub">Why: {g.relevance}</span>}
                  {g.parentTitle && <span className="gl-sub">Supports: {g.parentTitle}</span>}
                  {g.status === 'Returned' && g.decisionNote && <span className="gl-sub gl-late">Sent back: {g.decisionNote}</span>}
                  {g.closeNote && <span className="gl-sub">Result: {g.closeNote}</span>}
                </td>
                <td>{g.period}<span className={`gl-sub${g.overdue ? ' gl-late' : ''}`}>Due {pretty(g.dueOn)}{g.overdue ? ' (late)' : ''}</span></td>
                <td>{g.status === 'Closed' ? `Score ${g.score}` : `${g.progress}%`}</td>
                <td><Pill>{g.status}</Pill>{g.scope === 'Employee' && g.status === 'Approved' && <span className="gl-sub">{g.acknowledgedAt ? 'Confirmed by employee' : 'Not confirmed yet'}</span>}{g.status === 'Proposed' && <span className="gl-sub">by {g.proposedByName}</span>}</td>
                <td>
                  <div className="gl-actions">
                    {g.can.approve && <button className="btn btn-primary btn-sm" onClick={() => open('approve', g)}>Approve</button>}
                    {g.can.approve && <button className="btn btn-sm" onClick={() => open('return', g)}>Send back</button>}
                    {g.can.acknowledge && <button className="btn btn-primary btn-sm" onClick={() => act(g, { action: 'acknowledge' })}>I have read it</button>}
                    {g.can.progress && <button className="btn btn-sm" onClick={() => open('progress', g)}>Progress</button>}
                    {g.can.close && <button className="btn btn-sm" onClick={() => open('close', g)}>Close</button>}
                    {g.can.edit && <button className="btn btn-sm" onClick={() => setForm({ goal: g })}>Change</button>}
                    {g.can.drop && <button className="btn btn-sm btn-ghost" onClick={() => open('drop', g)}>Drop</button>}
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="6" className="gl-empty">No goals to show{status || needle ? ' for this filter' : ' yet'}.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="goals" />}
      {form && <NewGoal ctx={ctx} kpis={kpis.data?.rows || []} goal={form.goal} onClose={() => setForm(null)} onSaved={done} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Improvement plans -------------------------------------------------------------------------------------------------------------------
function NewPlan({ ctx, plan, onClose, onSaved }) {
  const editing = !!plan;
  const start = plan?.startOn || ctx.today;
  const [f, setF] = useState(() => ({
    employeeId: plan?.employeeId || '', concern: plan?.concern || '', cause: plan?.cause || '', causeNote: plan?.causeNote || '', support: plan?.support || '',
    startOn: start, endOn: plan?.endOn || plusDays(start, 90), milestones: plan ? plan.milestones.map((m) => ({ id: m.id, text: m.text, dueOn: m.dueOn })) : [{ text: '', dueOn: plusDays(start, 30) }],
  }));
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const mile = (i, k, v) => setF((x) => ({ ...x, milestones: x.milestones.map((m, j) => (i === j ? { ...m, [k]: v } : m)) }));
  async function submit() {
    if (!f.employeeId) { setError('Choose the employee.'); return; }
    const res = await run(() => (editing ? api.patch(`/goals/plans/${plan.id}`, { ...f, action: 'edit' }) : api.post('/goals/plans', f)), 'Could not save the plan');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={editing ? 'Change the improvement plan' : 'New improvement plan'} onClose={onClose} onSubmit={submit} submitLabel={ctx.hr ? 'Start plan' : 'Send to HR for approval'} busy={busy} error={error}>
      {!editing && <Field label="Employee" required><PersonSelect people={ctx.people} value={f.employeeId} onChange={(employeeId) => setF((x) => ({ ...x, employeeId }))} /></Field>}
      <Field label="What has to improve" required><textarea rows="3" value={f.concern} onChange={set('concern')} /></Field>
      <Row>
        <Field label="Main cause" required><select value={f.cause} onChange={set('cause')}><option value="">Choose</option>{ctx.causes.map((c) => <option key={c}>{c}</option>)}</select></Field>
        <Field label="About the cause"><input value={f.causeNote} onChange={set('causeNote')} /></Field>
      </Row>
      <Field label="Help the company will give"><textarea rows="2" value={f.support} onChange={set('support')} /></Field>
      <Row>
        <Field label="Starts" required><input type="date" value={f.startOn} onChange={(e) => setF((x) => ({ ...x, startOn: e.target.value, endOn: e.target.value ? plusDays(e.target.value, 90) : x.endOn }))} /></Field>
        <Field label="Ends" required><input type="date" value={f.endOn} onChange={set('endOn')} /></Field>
      </Row>
      <Field label="Milestones (steps that can be checked)" required>
        {f.milestones.map((m, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="gl-mile-row" key={i}>
            <input value={m.text} placeholder="What must be true by this date" onChange={(e) => mile(i, 'text', e.target.value)} />
            <input type="date" value={m.dueOn} onChange={(e) => mile(i, 'dueOn', e.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" disabled={f.milestones.length === 1} onClick={() => setF((x) => ({ ...x, milestones: x.milestones.filter((_, j) => j !== i) }))}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => setF((x) => ({ ...x, milestones: [...x.milestones, { text: '', dueOn: x.endOn }] }))}>+ Milestone</button>
      </Field>
    </ComposeModal>
  );
}

function PlansSection({ ctx, reload }) {
  const { data, error, load } = useData('/goals/plans');
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const done = () => { load(); reload(); };
  const act = (p, body) => api.patch(`/goals/plans/${p.id}`, body).then(done);
  const asks = {
    approve: (p) => ({ title: `Approve the plan of ${p.name}`, submitLabel: 'Approve and start', fields: [{ key: 'note', label: 'Note (optional)', type: 'textarea' }] }),
    return: (p) => ({ title: `Send back the plan of ${p.name}`, submitLabel: 'Send back', fields: [{ key: 'note', label: 'What has to change', type: 'textarea' }] }),
    comment: () => ({ title: 'My comment on this plan', fields: [{ key: 'note', label: 'Comment', type: 'textarea' }] }),
    checkin: (p) => ({ title: `Check-in: ${p.name}`, fields: [{ key: 'on', label: 'Date', type: 'date', initial: ctx.today }, { key: 'rating', label: 'How is it going', type: 'select', options: ['On track', 'Partly', 'Off track'] }, { key: 'note', label: 'What was discussed', type: 'textarea' }] }),
    extend: (p) => ({ title: `Extend the plan of ${p.name}`, submitLabel: 'Extend', fields: [{ key: 'endOn', label: 'New end date', type: 'date', initial: plusDays(p.endOn, 30) }, { key: 'note', label: 'Why', type: 'textarea' }] }),
    close: (p) => ({ title: `Close the plan of ${p.name}`, submitLabel: 'Close plan', fields: [{ key: 'outcome', label: 'Outcome', type: 'select', options: ['Successful', 'Not successful', 'Cancelled'] }, { key: 'note', label: 'Reason for this outcome', type: 'textarea' }] }),
  };
  const open = (kind, p) => setAsk({ ...asks[kind](p), onSubmit: (v) => act(p, { ...v, action: kind }) });
  const mark = (p, m, status) => setAsk({ title: `${status}: ${m.text}`, fields: [{ key: 'note', label: 'Note (optional)', type: 'textarea' }], onSubmit: (v) => act(p, { ...v, action: 'milestone', milestoneId: m.id, status }) });
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar">
        {ctx.lead && <button className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ New improvement plan</button>}
        {data.waiting > 0 && <Pill tone="warn">{data.waiting} waiting for your approval</Pill>}
        <span className="gl-sub">A check-in is expected every {data.checkinEveryDays} days.</span>
      </div>
      {!data.rows.length && <div className="card gl-empty">No improvement plans.</div>}
      {data.rows.map((p) => (
        <div className="card gl-card" key={p.id}>
          <div className="gl-head">
            <div><Person r={p} /></div>
            <Pill>{p.status}</Pill>
            {p.outcome && <Pill tone={p.outcome === 'Successful' ? 'good' : p.outcome === 'Cancelled' ? 'mute' : 'bad'}>{p.outcome}</Pill>}
            {p.checkinDue && <Pill tone="bad">Check-in due</Pill>}
            {p.lateMilestones > 0 && <Pill tone="bad">{p.lateMilestones} late</Pill>}
            <span className="gl-sub">{pretty(p.startOn)} to {pretty(p.endOn)}{p.daysLeft !== null ? (p.daysLeft >= 0 ? ` · ${p.daysLeft} days left` : ` · ${-p.daysLeft} days over`) : ''}</span>
          </div>
          <p><b>To improve:</b> {p.concern}</p>
          <p className="gl-sub">Main cause: {p.cause}{p.causeNote ? ` (${p.causeNote})` : ''}{p.support ? ` · Help given: ${p.support}` : ''}</p>
          <div className="gl-label">Milestones</div>
          {p.milestones.map((m) => (
            <div className="gl-line" key={m.id}>
              <Pill>{m.status}</Pill><span>{m.text}</span><span className="gl-sub">by {pretty(m.dueOn)}{m.note ? ` · ${m.note}` : ''}</span>
              {p.can.checkin && m.status === 'Open' && <><button className="btn btn-sm" onClick={() => mark(p, m, 'Met')}>Met</button><button className="btn btn-sm" onClick={() => mark(p, m, 'Missed')}>Missed</button></>}
            </div>
          ))}
          {p.checkins.length > 0 && <div className="gl-label">Check-ins</div>}
          {p.checkins.map((c) => <div className="gl-line" key={c.at}><Pill>{c.rating}</Pill><span>{c.note}</span><span className="gl-sub">{pretty(c.on)} · {c.by}</span></div>)}
          {p.employeeComment && <p><b>Employee&apos;s comment:</b> {p.employeeComment}</p>}
          {p.outcomeNote && <p><b>Outcome:</b> {p.outcomeNote}</p>}
          {p.status === 'Returned' && <p className="gl-late">Sent back: {p.decisionNote}</p>}
          <p className="gl-sub">Proposed by {p.proposedByName}{p.decidedByName ? ` · decided by ${p.decidedByName}` : ''}{p.status === 'Active' ? (p.acknowledgedAt ? ' · confirmed by employee' : ' · not confirmed by employee yet') : ''}</p>
          <div className="gl-actions">
            {p.can.approve && <button className="btn btn-primary btn-sm" onClick={() => open('approve', p)}>Approve</button>}
            {p.can.approve && <button className="btn btn-sm" onClick={() => open('return', p)}>Send back</button>}
            {p.can.edit && <button className="btn btn-sm" onClick={() => setForm({ plan: p })}>Change</button>}
            {p.can.acknowledge && <button className="btn btn-primary btn-sm" onClick={() => act(p, { action: 'acknowledge' })}>I have read it</button>}
            {p.can.comment && <button className="btn btn-sm" onClick={() => open('comment', p)}>My comment</button>}
            {p.can.checkin && <button className="btn btn-primary btn-sm" onClick={() => open('checkin', p)}>Add check-in</button>}
            {p.can.close && <button className="btn btn-sm" onClick={() => open('extend', p)}>Extend</button>}
            {p.can.close && <button className="btn btn-sm" onClick={() => open('close', p)}>Close with outcome</button>}
          </div>
        </div>
      ))}
      {form && <NewPlan ctx={ctx} plan={form.plan} onClose={() => setForm(null)} onSaved={done} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- One-to-ones and feedback -----------------------------------------------------------------------------------------------------------
function NewTalk({ ctx, kind, onClose, onSaved }) {
  const [f, setF] = useState({ employeeId: '', status: 'Done', onDate: ctx.today, topic: '', notes: '', privateNote: '', actions: '', nextOn: '', feedbackType: 'Praise' });
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const talk = kind === 'OneToOne';
  const planned = talk && f.status === 'Planned';
  async function submit() {
    if (!f.employeeId) { setError('Choose the employee.'); return; }
    const res = await run(() => api.post('/goals/talks', { ...f, kind }), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={talk ? 'One-to-one meeting' : 'Give feedback'} onClose={onClose} onSubmit={submit} submitLabel="Save" busy={busy} error={error}>
      <Field label="Employee" required><PersonSelect people={ctx.people} value={f.employeeId} onChange={(employeeId) => setF((x) => ({ ...x, employeeId }))} /></Field>
      <Row>
        {talk ? <Field label="Meeting"><select value={f.status} onChange={set('status')}><option value="Done">Already held</option><option value="Planned">Planned for later</option></select></Field>
          : <Field label="Kind"><select value={f.feedbackType} onChange={set('feedbackType')}><option value="Praise">Something done well</option><option value="Improve">Something to improve</option></select></Field>}
        <Field label="Date"><input type="date" value={f.onDate} onChange={set('onDate')} /></Field>
      </Row>
      <Field label="Subject"><input value={f.topic} onChange={set('topic')} /></Field>
      <Field label={planned ? 'What to talk about (the employee sees this)' : 'Notes (the employee sees this)'} required={!planned}><textarea rows="4" value={f.notes} onChange={set('notes')} /></Field>
      <Field label="Private note (the employee does not see this)"><textarea rows="2" value={f.privateNote} onChange={set('privateNote')} /></Field>
      {talk && (
        <Row>
          <Field label="Agreed actions"><input value={f.actions} onChange={set('actions')} /></Field>
          <Field label="Next meeting"><input type="date" value={f.nextOn} onChange={set('nextOn')} /></Field>
        </Row>
      )}
    </ComposeModal>
  );
}

function TalksSection({ ctx }) {
  const { data, error, load } = useData('/goals/talks');
  const [kind, setKind] = useState('');
  const [q, setQ] = useState('');
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const needle = q.trim().toLowerCase();
  const rows = (data?.rows || []).filter((r) => (!kind || r.kind === kind) && (!needle || `${r.name} ${r.code || ''} ${r.topic || ''} ${r.notes || ''} ${r.byName || ''}`.toLowerCase().includes(needle)));
  const page = usePaged(rows);
  const act = (n, body) => api.patch(`/goals/talks/${n.id}`, body).then(load);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar">
        {ctx.lead && <button className="btn btn-primary btn-sm" onClick={() => setForm('OneToOne')}>+ One-to-one</button>}
        {ctx.lead && <button className="btn btn-sm" onClick={() => setForm('Feedback')}>+ Feedback</button>}
        <input type="search" placeholder="Search name or words" value={q} onChange={(e) => setQ(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value)}><option value="">One-to-ones and feedback</option><option value="OneToOne">One-to-ones</option><option value="Feedback">Feedback</option></select>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Date</th><th>Employee</th><th>Type</th><th>Notes</th><th>By</th><th /></tr></thead>
          <tbody>
            {page.slice.map((n) => (
              <tr key={n.id}>
                <td>{pretty(n.onDate)}{n.late && <span className="gl-sub gl-late">not held yet</span>}</td>
                <td><Person r={n} /></td>
                <td>{n.kind === 'OneToOne' ? <><Pill>{n.status}</Pill><span className="gl-sub">One-to-one</span></> : <Pill tone={n.feedbackType === 'Praise' ? 'good' : 'warn'}>{n.feedbackType === 'Praise' ? 'Done well' : 'To improve'}</Pill>}</td>
                <td className="gl-goal">
                  {n.topic && <b>{n.topic}</b>}
                  {n.notes && <span className="gl-text">{n.notes}</span>}
                  {n.actions && <span className="gl-sub">Actions: {n.actions}</span>}
                  {n.nextOn && <span className="gl-sub">Next: {pretty(n.nextOn)}</span>}
                  {n.privateNote && <span className="gl-sub gl-private">Private: {n.privateNote}</span>}
                  {n.employeeComment && <span className="gl-sub">Employee: {n.employeeComment}</span>}
                </td>
                <td>{n.byName}</td>
                <td>
                  <div className="gl-actions">
                    {n.can.done && <button className="btn btn-primary btn-sm" onClick={() => setAsk({ title: `Meeting held: ${n.name}`, fields: [{ key: 'onDate', label: 'Date held', type: 'date', initial: ctx.today }, { key: 'notes', label: 'What was discussed (the employee sees this)', type: 'textarea', initial: n.notes || '' }, { key: 'actions', label: 'Agreed actions', initial: n.actions || '' }, { key: 'privateNote', label: 'Private note', type: 'textarea', initial: n.privateNote || '' }, { key: 'nextOn', label: 'Next meeting', type: 'date', initial: n.nextOn || '' }], onSubmit: (v) => act(n, { ...v, action: 'done' }) })}>Mark as held</button>}
                    {n.can.cancel && <button className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Cancel the meeting with ${n.name}?`, submitLabel: 'Cancel meeting', fields: [], onSubmit: () => act(n, { action: 'cancel' }) })}>Cancel</button>}
                    {n.can.comment && <button className="btn btn-sm" onClick={() => setAsk({ title: 'My comment', fields: [{ key: 'note', label: 'Comment', type: 'textarea', initial: n.employeeComment || '' }], onSubmit: (v) => act(n, { ...v, action: 'comment' }) })}>Comment</button>}
                  </div>
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="6" className="gl-empty">Nothing recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="entries" />}
      {form && <NewTalk ctx={ctx} kind={form} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Review cycles -------------------------------------------------------------------------------------------------------------------------
function NewCycle({ ctx, onClose, onSaved }) {
  const [f, setF] = useState({ name: '', periodType: 'Quarter', fromDate: '', toDate: '', selfDue: '', managerDue: '', departments: [], tell: true });
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const res = await run(() => api.post('/goals/cycles', f), 'Could not open the cycle');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title="New review cycle" onClose={onClose} onSubmit={submit} submitLabel="Open cycle" busy={busy} error={error}>
      <Field label="Name" required><input placeholder="Oct-Dec 2026 review" value={f.name} onChange={set('name')} /></Field>
      <Row>
        <Field label="Period from" required><input type="date" value={f.fromDate} onChange={set('fromDate')} /></Field>
        <Field label="Period to" required><input type="date" value={f.toDate} onChange={set('toDate')} /></Field>
      </Row>
      <Row>
        <Field label="Self review due" required><input type="date" value={f.selfDue} onChange={set('selfDue')} /></Field>
        <Field label="Manager review due" required><input type="date" value={f.managerDue} onChange={set('managerDue')} /></Field>
      </Row>
      <Field label="Departments (none ticked = everyone)">
        <div className="gl-chips">{ctx.departments.map((d) => <label key={d}><input type="checkbox" checked={f.departments.includes(d)} onChange={() => setF((x) => ({ ...x, departments: x.departments.includes(d) ? x.departments.filter((y) => y !== d) : [...x.departments, d] }))} /> {d}</label>)}</div>
      </Field>
      <label className="gl-check"><input type="checkbox" checked={f.tell} onChange={(e) => setF((x) => ({ ...x, tell: e.target.checked }))} /> Send everyone in the cycle a notice in the app</label>
    </ComposeModal>
  );
}

function CycleDetail({ id, onBack }) {
  const { data, error, load } = useData(`/goals/cycles/${id}`);
  const [ask, setAsk] = useState(null);
  const [peers, setPeers] = useState(null);
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = (data?.rows || []).filter((r) => !needle || `${r.name} ${r.code || ''} ${r.department || ''}`.toLowerCase().includes(needle));
  const page = usePaged(rows);
  const act = (r, body) => api.patch(`/goals/cycles/${id}/people/${r.employeeId}`, body).then(load);
  const peerRun = useSubmit();
  if (!data) return <Wait error={error} />;
  const c = data.cycle;
  return (
    <>
      <div className="gl-bar">
        <button className="btn btn-sm" onClick={onBack}>← All cycles</button>
        <b>{c.name}</b><Pill>{c.status}</Pill>
        <span className="gl-sub">{pretty(c.fromDate)} to {pretty(c.toDate)} · self review by {pretty(c.selfDue)} · manager review by {pretty(c.managerDue)}</span>
        {data.rows.length > 5 && <input type="search" placeholder="Search name" value={q} onChange={(e) => setQ(e.target.value)} />}
      </div>
      {data.askedOfMe.length > 0 && (
        <div className="card gl-card">
          <div className="gl-label">Your input was asked about</div>
          {data.askedOfMe.map((r) => (
            <div className="gl-line" key={r.employeeId}><span><b>{r.name}</b></span><span className="gl-sub">{r.text || 'Not written yet'}</span>
              <button className="btn btn-sm" onClick={() => setAsk({ title: `Working with ${r.name}`, fields: [{ key: 'text', label: 'Your input', type: 'textarea', rows: 5, initial: r.text }], onSubmit: (v) => act(r, { ...v, action: 'peer' }) })}>{r.text ? 'Change' : 'Give input'}</button>
            </div>
          ))}
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Self review</th><th>Manager review</th><th>Colleagues</th><th>Next step</th></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.employeeId}>
                <td><Person r={r} /></td>
                <td className="gl-goal">
                  {r.selfAt ? <><b>{r.selfScore !== null ? `Score ${r.selfScore}` : 'Written'}</b><span className="gl-text">{r.selfText}</span></> : <span className="gl-sub">Not written</span>}
                  {r.can.self && <button className="btn btn-sm" onClick={() => setAsk({ title: 'My self review', fields: [{ key: 'text', label: 'What went well, what did not, what help you need', type: 'textarea', rows: 6, initial: r.selfText || '' }, { key: 'score', label: 'Score you give yourself, 0 to 100 (optional)', type: 'number', initial: r.selfScore ?? '' }], onSubmit: (v) => act(r, { ...v, action: 'self' }) })}>{r.selfAt ? 'Change' : 'Write'}</button>}
                </td>
                <td className="gl-goal">
                  {r.managerAt ? <><b>Score {r.managerScore}</b><span className="gl-text">{r.managerText}</span><span className="gl-sub">by {r.managerByName}</span></> : <span className="gl-sub">Not written</span>}
                  {r.can.manager && <button className="btn btn-sm" onClick={() => setAsk({ title: `Review of ${r.name}`, fields: [{ key: 'text', label: 'Review, with examples', type: 'textarea', rows: 6, initial: r.managerText || '' }, { key: 'score', label: 'Score, 0 to 100', type: 'number', initial: r.managerScore ?? '' }], onSubmit: (v) => act(r, { ...v, action: 'manager' }) })}>{r.managerAt ? 'Change' : 'Write'}</button>}
                </td>
                <td className="gl-goal">
                  {r.peers.map((p) => <span className="gl-sub" key={p.employeeId}><b>{p.name}:</b> {p.text || 'waiting'}</span>)}
                  {r.can.peers && <button className="btn btn-sm" onClick={() => { peerRun.setError(''); setPeers({ r, ids: r.peers.map((p) => p.employeeId) }); }}>Ask colleagues</button>}
                  {!r.peers.length && !r.can.peers && <span className="gl-sub">-</span>}
                </td>
                <td className="gl-goal">
                  {r.nextStep ? <><b>{r.nextStep}</b>{r.nextStepNote && <span className="gl-sub">{r.nextStepNote}</span>}</> : <span className="gl-sub">-</span>}
                  {r.can.next && <button className="btn btn-sm" onClick={() => setAsk({ title: `Next step for ${r.name}`, note: 'This only records the decision. Salary and role are changed where you change them today.', fields: [{ key: 'nextStep', label: 'Next step', type: 'select', options: data.nextSteps, initial: r.nextStep || '' }, { key: 'note', label: 'Note', type: 'textarea', initial: r.nextStepNote || '' }], onSubmit: (v) => act(r, { ...v, action: 'next' }) })}>{r.nextStep ? 'Change' : 'Decide'}</button>}
                </td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan="5" className="gl-empty">Nobody to show.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="people" />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
      {peers && (
        <ComposeModal title={`Ask colleagues about ${peers.r.name}`} onClose={() => setPeers(null)} submitLabel="Ask" busy={peerRun.busy} error={peerRun.error}
          onSubmit={async () => { const ok = await peerRun.run(() => act(peers.r, { action: 'peers', peerIds: peers.ids }).then(() => true)); if (ok) setPeers(null); }}>
          <PeoplePick people={data.colleagues.filter((p) => p.id !== peers.r.employeeId)} picked={peers.ids} onChange={(ids) => setPeers((x) => ({ ...x, ids }))} max={3} />
        </ComposeModal>
      )}
    </>
  );
}

function CyclesSection({ ctx }) {
  const { data, error, load } = useData('/goals/cycles');
  const [openId, setOpenId] = useState(null);
  const [form, setForm] = useState(false);
  const [ask, setAsk] = useState(null);
  if (openId) return <CycleDetail id={openId} onBack={() => { setOpenId(null); load(); }} />;
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar">{ctx.hr && <button className="btn btn-primary btn-sm" onClick={() => setForm(true)}>+ New review cycle</button>}</div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Cycle</th><th>Period</th><th>Due</th><th>Self reviews</th><th>Manager reviews</th><th>Status</th><th /></tr></thead>
          <tbody>
            {data.rows.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b><span className="gl-sub">{c.departments || 'Everyone'}</span>{c.askedOfMe && <Pill tone="warn">Your input asked</Pill>}</td>
                <td>{pretty(c.fromDate)} to {pretty(c.toDate)}</td>
                <td><span className="gl-sub">Self {pretty(c.selfDue)}</span><span className="gl-sub">Manager {pretty(c.managerDue)}</span></td>
                <td>{c.selfDone} of {c.people}</td>
                <td>{c.managerDone} of {c.people}</td>
                <td><Pill>{c.status}</Pill></td>
                <td><div className="gl-actions"><button className="btn btn-primary btn-sm" onClick={() => setOpenId(c.id)}>Open</button>
                  {ctx.hr && <button className="btn btn-sm" onClick={() => setAsk({ title: `${c.status === 'Open' ? 'Close' : 'Reopen'} ${c.name}?`, submitLabel: c.status === 'Open' ? 'Close cycle' : 'Reopen', fields: [], onSubmit: () => api.patch(`/goals/cycles/${c.id}`, { status: c.status === 'Open' ? 'Closed' : 'Open' }).then(load) })}>{c.status === 'Open' ? 'Close' : 'Reopen'}</button>}
                </div></td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="7" className="gl-empty">No review cycle yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {form && <NewCycle ctx={ctx} onClose={() => setForm(false)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Objections ----------------------------------------------------------------------------------------------------------------------------
function ObjectionsSection({ reload }) {
  const { data, error, load } = useData('/goals/appeals');
  const [ask, setAsk] = useState(null);
  const done = () => { load(); reload(); };
  if (!data) return <Wait error={error} />;
  return (
    <>
      {data.myReviews.length > 0 && (
        <div className="card gl-card">
          <div className="gl-label">My ratings</div>
          {data.myReviews.map((r) => (
            <div className="gl-line" key={`${r.reviewKind}-${r.reviewId}`}><span><b>{r.label}</b>: score {r.score}</span><span className="gl-sub">{r.text}</span>
              {r.openObjection ? <Pill tone="warn">Objection open</Pill> : <button className="btn btn-sm" onClick={() => setAsk({ title: `I do not agree with: ${r.label}`, submitLabel: 'Send to HR', fields: [{ key: 'reason', label: 'Why you do not agree, with facts', type: 'textarea', rows: 6 }], onSubmit: (v) => api.post('/goals/appeals', { ...v, reviewKind: r.reviewKind, reviewId: r.reviewId }).then(done) })}>I do not agree</button>}
            </div>
          ))}
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Employee</th><th>Review</th><th>Reason</th><th>Status</th><th>Decision</th><th /></tr></thead>
          <tbody>
            {data.rows.map((x) => (
              <tr key={x.id}>
                <td><Person r={x} /></td>
                <td>{x.label}<span className="gl-sub">Score {x.ratedScore} · raised {pretty(x.createdAt)}</span></td>
                <td className="gl-goal"><span className="gl-text">{x.reason}</span></td>
                <td><Pill>{x.status}</Pill>{x.newScore !== null && <span className="gl-sub">New score {x.newScore}</span>}</td>
                <td className="gl-goal">{x.decision ? <><span className="gl-text">{x.decision}</span><span className="gl-sub">{x.decidedByName} · {pretty(x.decidedAt)}</span></> : <span className="gl-sub">-</span>}</td>
                <td>{x.can.decide && <button className="btn btn-primary btn-sm" onClick={() => setAsk({ title: `Decide: ${x.name}, ${x.label}`, note: 'The decision and new score are recorded here. The original review stays as written.', submitLabel: 'Save decision', fields: [{ key: 'status', label: 'Decision', type: 'select', options: ['Rating stays', 'Rating changed'] }, { key: 'newScore', label: 'New score (only if changed)', type: 'number' }, { key: 'decision', label: 'Reason', type: 'textarea' }], onSubmit: (v) => api.patch(`/goals/appeals/${x.id}`, v).then(done) })}>Decide</button>}</td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="6" className="gl-empty">No objections.</td></tr>}
          </tbody>
        </table>
      </div>
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- KPI list ---------------------------------------------------------------------------------------------------------------------------------
function KpiSection() {
  const { data, error, load } = useData('/goals/kpis?all=1');
  const [ask, setAsk] = useState(null);
  const run = useSubmit();
  if (!data) return <Wait error={error} />;
  const form = (k) => ({
    title: k ? `Change: ${k.name}` : 'New KPI',
    fields: [{ key: 'role', label: 'Job role (or "Any role")', initial: k?.role || '' }, { key: 'name', label: 'KPI', initial: k?.name || '' }, { key: 'measure', label: 'How it is measured, or what good looks like', type: 'textarea', initial: k?.measure || '' }, { key: 'typicalTarget', label: 'Usual target', initial: k?.typicalTarget || '' }, { key: 'kind', label: 'Kind', type: 'select', options: ['Number', 'Behaviour'], initial: k?.kind || 'Number' }],
    onSubmit: (v) => (k ? api.patch(`/goals/kpis/${k.id}`, v) : api.post('/goals/kpis', v)).then(load),
  });
  return (
    <>
      <div className="gl-bar">
        {data.can.manage && <button className="btn btn-primary btn-sm" onClick={() => setAsk(form(null))}>+ KPI</button>}
        {data.can.starter && <button className="btn btn-sm" disabled={run.busy} onClick={() => run.run(() => api.post('/goals/kpis/starter').then(load))}>Add the starter list</button>}
        <span className="gl-sub">Jobs that cannot be counted use a &quot;Behaviour&quot; KPI: write what good looks like and note examples.</span>
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Job role</th><th>KPI</th><th>How measured</th><th>Usual target</th><th>Kind</th><th /></tr></thead>
          <tbody>
            {data.rows.map((k) => (
              <tr key={k.id} className={k.active ? '' : 'gl-off'}>
                <td>{k.role}</td><td><b>{k.name}</b></td><td>{k.measure}</td><td>{k.typicalTarget || '-'}</td><td>{k.kind}</td>
                <td>{data.can.manage && <div className="gl-actions"><button className="btn btn-sm" onClick={() => setAsk(form(k))}>Change</button><button className="btn btn-sm btn-ghost" onClick={() => api.patch(`/goals/kpis/${k.id}`, { active: !k.active }).then(load)}>{k.active ? 'Hide' : 'Show'}</button></div>}</td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="6" className="gl-empty">The list is empty.</td></tr>}
          </tbody>
        </table>
      </div>
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Reports (HR) ------------------------------------------------------------------------------------------------------------------------------
function ReportTable({ keyName }) {
  const { data, error } = useData(`/goals/reports/${keyName}`);
  const page = usePaged(data?.rows || []);
  const [failed, setFailed] = useState('');
  async function download(format) {
    setFailed('');
    try {
      const r = await api.get(`/goals/reports/${keyName}?format=${format}`, { responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a'); a.href = url; a.download = `${data.title}.${format}`; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch { setFailed('Could not download the file.'); }
  }
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar"><b>{data.title}</b><span className="gl-sub">{data.rows.length} rows</span><span className="gl-grow" /><button className="btn btn-sm" onClick={() => download('xlsx')}>Excel</button><button className="btn btn-sm" onClick={() => download('csv')}>CSV</button></div>
      {data.note && <div className="gl-hint">{data.note}</div>}
      {failed && <div className="error-text">{failed}</div>}
      <div className="tbl-wrap">
        <table>
          <thead><tr>{data.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>
            {/* eslint-disable-next-line react/no-array-index-key */}
            {page.slice.map((row, i) => <tr key={i}>{row.map((v, j) => <td key={data.columns[j]}>{v}</td>)}</tr>)}
            {!data.rows.length && <tr><td colSpan={data.columns.length} className="gl-empty">Nobody is on this list.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="rows" />}
    </>
  );
}

function ReportsSection({ ctx, reload }) {
  const [key, setKey] = useState(ctx.reports[0]?.key);
  const cal = useData('/goals/calibrations');
  const [ask, setAsk] = useState(null);
  const run = useSubmit();
  return (
    <>
      <div className="gl-set">
        <span>Reminders (check-in due, self review due): <b>{ctx.settings.enabled ? 'On' : 'Off'}</b></span>
        <button className="btn btn-sm" disabled={run.busy} onClick={() => run.run(() => api.put('/goals/settings', { enabled: !ctx.settings.enabled }).then(reload))}>{ctx.settings.enabled ? 'Switch off' : 'Switch on'}</button>
        {run.error && <span className="error-text">{run.error}</span>}
      </div>
      <div className="gl-tabs">{ctx.reports.map((r) => <button key={r.key} type="button" className={`gl-tab${key === r.key ? ' on' : ''}`} onClick={() => setKey(r.key)}>{r.title}</button>)}</div>
      {key && <ReportTable key={key} keyName={key} />}
      <div className="card gl-card">
        <div className="gl-head"><div className="gl-label">Calibration meetings (ratings compared across teams)</div><button className="btn btn-sm" onClick={() => setAsk({ title: 'Record a calibration meeting', fields: [{ key: 'heldOn', label: 'Held on', type: 'date', initial: ctx.today }, { key: 'period', label: 'Ratings of which period' }, { key: 'department', label: 'Department (blank = all)' }, { key: 'attendees', label: 'Who attended' }, { key: 'notes', label: 'What was compared and agreed', type: 'textarea', rows: 5 }], onSubmit: (v) => api.post('/goals/calibrations', v).then(cal.load) })}>+ Record meeting</button></div>
        {(cal.data?.rows || []).map((c) => <div className="gl-line" key={c.id}><span><b>{c.period}</b>{c.department ? ` · ${c.department}` : ''}</span><span className="gl-text">{c.notes}</span><span className="gl-sub">{pretty(c.heldOn)}{c.attendees ? ` · ${c.attendees}` : ''} · {c.createdByName}</span></div>)}
        {cal.data && !cal.data.rows.length && <div className="gl-sub">No meeting recorded yet.</div>}
      </div>
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// The sections each existing tab gets, in order. The first section of a tab is always the screen that was already there.
const SECTIONS = {
  goals: { label: 'Goals', draw: (c, reload) => <GoalsSection ctx={c} reload={reload} /> },
  kpis: { label: 'KPI list', needs: 'lead', draw: () => <KpiSection /> },
  cycles: { label: 'Review cycles', draw: (c) => <CyclesSection ctx={c} /> },
  objections: { label: 'Rating objections', draw: (c, reload) => <ObjectionsSection reload={reload} /> },
  talks: { label: 'One-to-ones & feedback', draw: (c) => <TalksSection ctx={c} /> },
  plans: { label: 'Improvement plans', draw: (c, reload) => <PlansSection ctx={c} reload={reload} /> },
  lists: { label: 'Follow-up lists', needs: 'hr', draw: (c, reload) => <ReportsSection ctx={c} reload={reload} /> },
};

// Wraps an existing tab: `children` is the screen as it was, shown first and whenever the extra sections cannot be loaded.
export default function GoalSections({ tab, firstLabel, keys, children }) {
  const [params, setParams] = useSearchParams();
  const ctx = useData('/goals/context');
  const [fresh, setFresh] = useState(null);
  const reload = useCallback(() => { api.get('/goals/context').then((r) => setFresh(r.data)).catch(() => null); }, []);
  const c = fresh || ctx.data;
  const shown = c ? keys.filter((k) => !SECTIONS[k].needs || c[SECTIONS[k].needs]) : [];
  const asked = params.get('section');
  const section = shown.includes(asked) ? asked : 'main';
  // a notice that opens one of the extra sections waits for it instead of flashing the first screen
  const waiting = !c && !ctx.error && keys.includes(asked);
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
