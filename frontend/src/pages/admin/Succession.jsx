// ---------------------------------------------------------------------------
// SUCCESSION PLANNING: the "Succession" view of the Organization Chart page (founder 2026-12-02, HR audit questionnaire). Not a module of its own.
// CONFIDENTIAL: the server answers only the Super Admin, Admin and HR; the page shows the view only when it does (utils/succession.js).
// Sections: Critical roles (with successors and the critical position matrix), Potential (nine-box), Programmes, Pipeline, Results.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import api from '../../api';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ComposeModal, Field, Row, useSubmit } from '../../components/ComposeForm.jsx';
import { Ask, Pill, Wait, pretty, useData } from '../hrms/Goals.jsx';
import '../hrms/Goals.css';

const TONE = { 'Ready now': 'good', 'Ready in 1-2 years': 'warn', 'Ready in 3+ years': 'mute', Covered: 'good', 'Needs preparation': 'warn', 'No successor': 'bad', High: 'bad', Medium: 'warn', Low: 'mute', Done: 'good', Open: 'warn', Active: 'good', 'In progress': 'warn', Completed: 'good', Left: 'mute' };
const St = ({ children, tone }) => <Pill tone={tone || TONE[children] || 'mute'}>{children}</Pill>;
const pctText = (n) => (n === null || n === undefined ? '-' : `${n}%`);
const DownloadBar = ({ keys }) => {
  const [err, setErr] = useState('');
  async function go(key) {
    setErr('');
    try {
      const res = await api.get(`/succession/export/${key}`, { params: { format: 'xlsx' }, responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a'); a.href = url; a.download = `${key}.xlsx`; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    } catch { setErr('The file could not be made.'); }
  }
  return <span className="gl-actions">{keys.map(([k, label]) => <button key={k} type="button" className="btn btn-sm" onClick={() => go(k)}>{label} (Excel)</button>)}{err && <span className="error-text">{err}</span>}</span>;
};

// Pick one employee: type two letters, press the name.
function PersonField({ value, onPick, placeholder = 'Type a name or ID' }) {
  const [q, setQ] = useState('');
  const [rows, setRows] = useState([]);
  useEffect(() => {
    if (q.trim().length < 2) { setRows([]); return undefined; }
    const t = setTimeout(() => api.get('/succession/people', { params: { q } }).then((r) => setRows(r.data.rows)).catch(() => setRows([])), 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value) return <div className="gl-line" style={{ border: 0, padding: 0 }}><b>{value.name}</b><button type="button" className="btn btn-sm btn-ghost" onClick={() => onPick(null)}>Clear</button></div>;
  return (
    <div style={{ position: 'relative' }}>
      <input type="search" placeholder={placeholder} value={q} onChange={(e) => setQ(e.target.value)} />
      {!!rows.length && <ul style={{ listStyle: 'none', margin: '2px 0 0', padding: 0, border: '1px solid var(--line, #d9dfdc)', borderRadius: 8, background: 'var(--paper-raised, #fff)', maxHeight: 200, overflow: 'auto', position: 'absolute', left: 0, right: 0, zIndex: 5 }}>
        {rows.map((p) => <li key={p.id}><button type="button" style={{ width: '100%', textAlign: 'left', background: 'none', border: 0, padding: '8px 10px', cursor: 'pointer', font: 'inherit', color: 'inherit' }} onClick={() => { onPick(p); setQ(''); setRows([]); }}>{p.name} <span className="gl-sub" style={{ display: 'inline' }}>{[p.code, p.department].filter(Boolean).join(' · ')}</span></button></li>)}
      </ul>}
    </div>
  );
}

// --- Critical roles ---------------------------------------------------------------------------------------------------------------------------
function RoleForm({ ctx, role, preset, onClose, onSaved }) {
  const asPerson = (p, name) => (p ? { id: p.id || p, name: p.name || name } : null);
  const [f, setF] = useState(() => ({
    title: role?.title || (preset ? preset.designation : ''), department: role?.department || (preset ? preset.department : ''), impact: role?.impact || 'High', risk: role?.risk || 'Medium', reviewEveryMonths: role?.reviewEveryMonths || 6, note: role?.note || '',
    holder: role && role.holder ? asPerson(role.holder) : (preset ? { id: preset.id, name: preset.name } : null), interim: role && role.interim ? asPerson(role.interim) : null, backups: role ? role.backups.map((b) => ({ id: b.id, name: b.name })) : [],
  }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function submit() {
    const body = { title: f.title, department: f.department, impact: f.impact, risk: f.risk, reviewEveryMonths: f.reviewEveryMonths, note: f.note, holderEmployeeId: f.holder ? f.holder.id : null, interimEmployeeId: f.interim ? f.interim.id : null, backupIds: f.backups.map((b) => b.id) };
    const res = await run(() => (role ? api.put(`/succession/roles/${role.id}`, body) : api.post('/succession/roles', body)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={role ? 'Change the critical role' : 'New critical role'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Row>
        <Field label="Role" required><input value={f.title} onChange={set('title')} placeholder="Head of Operations, Finance lead ..." /></Field>
        <Field label="Department"><input value={f.department} onChange={set('department')} /></Field>
      </Row>
      <Field label="Who holds it now"><PersonField value={f.holder} onPick={(holder) => setF((x) => ({ ...x, holder }))} /></Field>
      <Row>
        <Field label="Cost if it stood empty"><select value={f.impact} onChange={set('impact')}>{ctx.levels.map((l) => <option key={l}>{l}</option>)}</select></Field>
        <Field label="How likely it falls empty soon"><select value={f.risk} onChange={set('risk')}>{ctx.levels.map((l) => <option key={l}>{l}</option>)}</select></Field>
        <Field label="Plan reviewed every (months)"><input type="number" min="1" max="36" value={f.reviewEveryMonths} onChange={set('reviewEveryMonths')} /></Field>
      </Row>
      <Field label="Covers it first if the holder goes suddenly"><PersonField value={f.interim} onPick={(interim) => setF((x) => ({ ...x, interim }))} /></Field>
      <Field label="People who can cover the duties (up to 6)">
        {f.backups.map((b) => <div className="gl-line" key={b.id} style={{ border: 0, padding: '2px 0' }}><span>{b.name}</span><button type="button" className="btn btn-sm btn-ghost" onClick={() => setF((x) => ({ ...x, backups: x.backups.filter((y) => y.id !== b.id) }))}>Remove</button></div>)}
        {f.backups.length < 6 && <PersonField value={null} placeholder="Add a backup" onPick={(p) => p && setF((x) => ({ ...x, backups: x.backups.some((y) => y.id === p.id) ? x.backups : [...x.backups, { id: p.id, name: p.name }] }))} />}
      </Field>
      <Field label="Note"><textarea rows="2" value={f.note} onChange={set('note')} /></Field>
    </ComposeModal>
  );
}
function SuccessorForm({ ctx, role, successor, onClose, onSaved }) {
  const [f, setF] = useState(() => ({
    person: successor ? { id: successor.employeeId, name: successor.person.name } : null, readiness: successor?.readiness || 'Ready in 1-2 years', readyInMonths: successor?.readyInMonths ?? '', rank: successor?.rank || role.successors.length + 1,
    strengths: successor?.strengths || '', gaps: successor?.gaps || '', trainPlanId: successor?.trainPlanId || '', prep: successor ? successor.prep.map((p) => ({ ...p })) : [],
  }));
  const { busy, error, setError, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const upd = (i, k, v) => setF((x) => ({ ...x, prep: x.prep.map((p, j) => (i === j ? { ...p, [k]: v } : p)) }));
  async function submit() {
    if (!successor && !f.person) { setError('Choose the successor.'); return; }
    const body = { readiness: f.readiness, readyInMonths: f.readyInMonths === '' ? undefined : f.readyInMonths, rank: f.rank, strengths: f.strengths, gaps: f.gaps, trainPlanId: f.trainPlanId, prep: f.prep };
    const res = await run(() => (successor ? api.put(`/succession/successors/${successor.id}`, body) : api.post(`/succession/roles/${role.id}/successors`, { ...body, employeeId: f.person.id })), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  const plans = ctx.plans.filter((p) => !f.person || p.employeeId === f.person.id || successor);
  return (
    <ComposeModal wide title={successor ? `Change: ${successor.person.name}` : `Name a successor for ${role.title}`} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      {!successor && <Field label="Successor" required><PersonField value={f.person} onPick={(person) => setF((x) => ({ ...x, person }))} /></Field>}
      <Row>
        <Field label="How ready"><select value={f.readiness} onChange={set('readiness')}>{ctx.readiness.map((r) => <option key={r}>{r}</option>)}</select></Field>
        <Field label="Ready in (months)" hint="Blank = the usual for that level"><input type="number" min="0" max="120" value={f.readyInMonths} onChange={set('readyInMonths')} /></Field>
        <Field label="Order (1 = first choice)"><input type="number" min="1" max="9" value={f.rank} onChange={set('rank')} /></Field>
      </Row>
      <Field label="Strengths"><textarea rows="2" value={f.strengths} onChange={set('strengths')} /></Field>
      <Field label="What is missing"><textarea rows="2" value={f.gaps} onChange={set('gaps')} /></Field>
      <Field label="Development plan that prepares them (Performance & Development > LMS)"><select value={f.trainPlanId} onChange={set('trainPlanId')}><option value="">None linked</option>{plans.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></Field>
      <Field label="Preparation: stretch tasks, mentoring, acting roles, courses">
        {f.prep.map((p, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="gl-mile-row" key={i} style={{ gridTemplateColumns: '1fr 130px 150px auto' }}>
            <input placeholder="What will be done" value={p.text} onChange={(e) => upd(i, 'text', e.target.value)} />
            <select value={p.kind} onChange={(e) => upd(i, 'kind', e.target.value)}>{ctx.prepKinds.map((k) => <option key={k}>{k}</option>)}</select>
            <input type="date" value={p.dueOn || ''} onChange={(e) => upd(i, 'dueOn', e.target.value)} />
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setF((x) => ({ ...x, prep: x.prep.filter((_, j) => j !== i) }))}>Remove</button>
          </div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => setF((x) => ({ ...x, prep: [...x.prep, { text: '', kind: 'Stretch task', dueOn: '' }] }))}>+ Preparation step</button>
      </Field>
    </ComposeModal>
  );
}

function RolesSection({ ctx, reloadCtx }) {
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const { data, error, load } = useData(`/succession/roles?filter=${filter}&q=${encodeURIComponent(q)}&department=${encodeURIComponent(dept)}`);
  const [form, setForm] = useState(null);
  const [sform, setSform] = useState(null);
  const [ask, setAsk] = useState(null);
  if (!data) return <Wait error={error} />;
  const t = data.totals;
  const refresh = () => { load(); reloadCtx(); };
  const FILTERS = [['', 'Critical roles'], ['gaps', 'Cover gaps'], ['leaving', 'Holder leaving'], ['review', 'Review due'], ['nobackup', 'No backup'], ['retired', 'Taken off the list']];
  return (
    <>
      <div className="gl-bar">
        <button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Critical role</button>
        <input type="search" placeholder="Search role, holder or successor" value={q} onChange={(e) => setQ(e.target.value)} />
        {data.departments.length > 1 && <select value={dept} onChange={(e) => setDept(e.target.value)}><option value="">All departments</option>{data.departments.map((d) => <option key={d}>{d}</option>)}</select>}
        <span className="gl-grow" /><DownloadBar keys={[['matrix', 'Position matrix'], ['plan', 'Succession plan']]} />
      </div>
      <div className="gl-bar">{FILTERS.map(([k, label]) => <button key={k || 'all'} type="button" className={`gl-tab${filter === k ? ' on' : ''}`} onClick={() => setFilter(k)}>{label}</button>)}</div>
      <div className="gl-hint">
        {t.roles} critical roles · <b>{pctText(t.coveredPct)}</b> have a successor who is ready now · {t.needsPrep} need preparation · <span className={t.noSuccessor ? 'gl-late' : ''}>{t.noSuccessor} have no successor</span> · {t.leaving} holders leaving or gone · {t.reviewOverdue} reviews overdue · {t.noBackup} with no backup named.
      </div>
      {!ctx.suggestions.length ? null : (
        <div className="card gl-card">
          <div className="gl-label">Leaders on the chart who are not critical roles yet ({ctx.suggestions.length})</div>
          {ctx.suggestions.slice(0, 6).map((s) => <div className="gl-line" key={s.id}><span><b>{s.name}</b> <span className="gl-sub">{s.level} · {s.department}</span></span><span className="gl-sub">{s.designation}</span><button type="button" className="btn btn-sm" onClick={() => setForm({ preset: s })}>Add as a critical role</button></div>)}
          {ctx.suggestions.length > 6 && <div className="gl-sub">And {ctx.suggestions.length - 6} more.</div>}
        </div>
      )}
      {!data.rows.length && <div className="card gl-empty">{filter ? 'Nothing matches.' : 'No critical roles yet. Add the roles that would hurt most if they stood empty: the founder, department heads, the Super Admin roles.'}</div>}
      {data.rows.map((r) => (
        <div className="card gl-card" key={r.id}>
          <div className="gl-head">
            <div><b>{r.title}</b><span className="gl-sub">{r.department || ''}</span></div>
            <St>{r.coverage}</St><Pill tone={TONE[r.impact]}>Cost if empty: {r.impact}</Pill><Pill tone={TONE[r.riskNow]}>Risk: {r.riskNow}</Pill>
            {r.reviewOverdue && <Pill tone="bad">Review overdue</Pill>}
          </div>
          <p className="gl-sub">Held by <b>{r.holder ? r.holder.name : 'nobody (vacant)'}</b>{r.holder && r.holder.status !== 'Active' ? ` (${r.holder.status})` : ''} · Covers first: <b>{r.interim ? r.interim.name : 'not named'}</b> · Backups: {r.backups.length ? r.backups.map((b) => b.name).join(', ') : <span className="gl-late">none</span>} · Review {r.lastReviewedOn ? `last ${pretty(r.lastReviewedOn)}, ` : ''}next {r.nextReviewOn ? pretty(r.nextReviewOn) : '-'}{r.signedOffByName ? ` · signed off by ${r.signedOffByName}` : ''}</p>
          {r.note && <p className="gl-sub">{r.note}</p>}
          <div className="gl-label">Successors</div>
          {!r.successors.length && <div className="gl-sub gl-late">No successor named.</div>}
          {r.successors.map((s) => (
            <div key={s.id} style={{ borderTop: '1px solid var(--line, #e6eae8)', padding: '6px 0' }}>
              <div className="gl-line" style={{ border: 0, padding: 0 }}>
                <span>{s.rank}.</span><b>{s.person.name}</b><St>{s.readiness}</St><span className="gl-sub">{s.readyInMonths != null ? `ready in about ${s.readyInMonths} months` : ''}{s.person.status && s.person.status !== 'Active' ? ` · ${s.person.status}` : ''}{s.trainPlanId ? ' · has a development plan' : ''}</span>
                <button type="button" className="btn btn-sm" onClick={() => setSform({ role: r, successor: s })}>Change</button>
                <button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `Remove ${s.person.name} as successor?`, submitLabel: 'Remove', fields: [], onSubmit: () => api.delete(`/succession/successors/${s.id}`).then(refresh) })}>Remove</button>
              </div>
              {(s.strengths || s.gaps) && <div className="gl-sub">{s.strengths ? `Strengths: ${s.strengths}. ` : ''}{s.gaps ? `Missing: ${s.gaps}.` : ''}</div>}
              {s.prep.map((p) => <div className="gl-line" key={p.id} style={{ border: 0, padding: '2px 0 2px 18px' }}><St tone={p.status === 'Done' ? 'good' : 'warn'}>{p.status}</St><span>{p.text}</span><span className="gl-sub">{p.kind}{p.dueOn ? ` · by ${pretty(p.dueOn)}` : ''}</span><button type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/succession/successors/${s.id}`, { action: 'prep', actionId: p.id, status: p.status === 'Done' ? 'Open' : 'Done' }).then(load)}>{p.status === 'Done' ? 'Reopen' : 'Mark done'}</button></div>)}
            </div>
          ))}
          <div className="gl-actions" style={{ marginTop: 8 }}>
            {r.active && <button type="button" className="btn btn-primary btn-sm" onClick={() => setSform({ role: r })}>+ Successor</button>}
            {r.active && <button type="button" className="btn btn-sm" onClick={() => setAsk({ title: `Review: ${r.title}`, note: 'Sign off the review of this succession plan.', submitLabel: 'Sign off the review', fields: [{ key: 'note', label: 'What the review found', type: 'textarea' }], onSubmit: (v) => api.post(`/succession/roles/${r.id}/review`, v).then(refresh) })}>Review and sign off</button>}
            <button type="button" className="btn btn-sm" onClick={() => setForm({ role: r })}>Change</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => api.put(`/succession/roles/${r.id}`, { active: !r.active }).then(refresh)}>{r.active ? 'Take off the list' : 'Put back'}</button>
          </div>
        </div>
      ))}
      {form && <RoleForm ctx={ctx} role={form.role} preset={form.preset} onClose={() => setForm(null)} onSaved={refresh} />}
      {sform && <SuccessorForm ctx={ctx} role={sform.role} successor={sform.successor} onClose={() => setSform(null)} onSaved={refresh} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Potential and the nine-box -------------------------------------------------------------------------------------------------------------
function PotentialSection() {
  const [q, setQ] = useState('');
  const { data, error, load } = useData(`/succession/potential?q=${encodeURIComponent(q)}`);
  const [ask, setAsk] = useState(null);
  const [pick, setPick] = useState(null);
  const page = usePaged(data ? data.rows : []);
  if (!data) return <Wait error={error} />;
  const rateForm = (person, current) => setAsk({
    title: `Potential: ${person.name}`, submitLabel: 'Save',
    note: 'Potential is how far the person could grow, which is not the same as how well they perform now.',
    fields: [{ key: 'potential', label: 'Potential', type: 'select', options: data.levels, initial: current ? current.potential : '' }, { key: 'aspiration', label: 'Wants a bigger role', type: 'select', options: data.aspirations, initial: current ? current.aspiration || '' : '' }, { key: 'note', label: 'Why', type: 'textarea', initial: current ? current.note || '' : '' }],
    onSubmit: (v) => api.post('/succession/potential', { ...v, employeeId: person.id }).then(load),
  });
  const cols = ['High', 'Medium', 'Low', 'No review'];
  return (
    <>
      <div className="gl-bar">
        <div style={{ minWidth: 240 }}><PersonField value={pick} placeholder="Rate someone: type a name" onPick={(p) => { if (p) { rateForm(p, null); } setPick(null); }} /></div>
        <input type="search" placeholder="Search the rated" value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="gl-sub">{data.highPotential} rated high potential</span>
        <span className="gl-grow" /><DownloadBar keys={[['potential', 'Ratings']]} />
      </div>
      <div className="gl-hint">The nine-box: how many rated people are in each place. Rows are potential, columns are the latest review score (High 75 and up, Medium 50 to 74, Low under 50).</div>
      <div className="tbl-wrap" style={{ marginBottom: 14 }}>
        <table>
          <thead><tr><th>Potential \ Review score</th>{cols.map((c) => <th key={c}>{c}</th>)}</tr></thead>
          <tbody>{data.levels.map((p) => <tr key={p}><td><b>{p}</b></td>{cols.map((c) => <td key={c}>{data.nine[`${p}|${c}`] ? <St tone={p === 'High' && c === 'High' ? 'good' : p === 'Low' && c === 'Low' ? 'bad' : 'mute'}>{data.nine[`${p}|${c}`]}</St> : 0}</td>)}</tr>)}</tbody>
        </table>
      </div>
      {!!data.unrated.length && (
        <div className="card gl-card">
          <div className="gl-label">Strong performers nobody has rated for potential ({data.unrated.length})</div>
          {data.unrated.slice(0, 8).map((u) => <div className="gl-line" key={u.id}><span><b>{u.name}</b> <span className="gl-sub">{u.department}</span></span><span className="gl-sub">latest review {u.score}</span><button type="button" className="btn btn-sm" onClick={() => rateForm(u, null)}>Rate potential</button></div>)}
        </div>
      )}
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Person</th><th>Potential</th><th>Latest review</th><th>Wants a bigger role</th><th>Why</th><th /></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.id}>
                <td><b>{r.person.name}</b><span className="gl-sub">{[r.person.code, r.person.department].filter(Boolean).join(' · ')}</span></td>
                <td><St>{r.potential}</St></td><td>{r.score != null ? `${r.score} (${r.performance})` : 'No review'}</td><td>{r.aspiration || '-'}</td>
                <td className="gl-goal"><span className="gl-text">{r.note || '-'}</span><span className="gl-sub">{r.ratedByName}</span></td>
                <td><div className="gl-actions"><button type="button" className="btn btn-sm" onClick={() => rateForm(r.person, r)}>Change</button><button type="button" className="btn btn-sm btn-ghost" onClick={() => api.delete(`/succession/potential/${r.person.id}`).then(load)}>Remove</button></div></td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="6" className="gl-empty">Nobody is rated yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="people" />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Leadership programmes --------------------------------------------------------------------------------------------------------------------
function ProgramForm({ program, onClose, onSaved }) {
  const [f, setF] = useState(() => ({ name: program?.name || '', aim: program?.aim || '', startOn: program?.startOn || '', endOn: program?.endOn || '', mentors: program ? program.mentors.join(', ') : '', modules: program ? program.modules.map((m) => ({ ...m })) : [{ text: '', dueOn: '' }] }));
  const { busy, error, run } = useSubmit();
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const upd = (i, k, v) => setF((x) => ({ ...x, modules: x.modules.map((m, j) => (i === j ? { ...m, [k]: v } : m)) }));
  async function submit() {
    const res = await run(() => (program ? api.put(`/succession/programs/${program.id}`, f) : api.post('/succession/programs', f)), 'Could not save');
    if (res) { onSaved(); onClose(); }
  }
  return (
    <ComposeModal wide title={program ? 'Change the programme' : 'New leadership programme'} onClose={onClose} onSubmit={submit} busy={busy} error={error}>
      <Field label="Name" required><input value={f.name} onChange={set('name')} placeholder="Emerging leaders" /></Field>
      <Field label="Aim"><textarea rows="2" value={f.aim} onChange={set('aim')} /></Field>
      <Row>
        <Field label="Starts"><input type="date" value={f.startOn} onChange={set('startOn')} /></Field>
        <Field label="Ends"><input type="date" value={f.endOn} onChange={set('endOn')} /></Field>
        <Field label="Mentors (comma separated)"><input value={f.mentors} onChange={set('mentors')} /></Field>
      </Row>
      <Field label="Modules">
        {f.modules.map((m, i) => (
          // eslint-disable-next-line react/no-array-index-key
          <div className="gl-mile-row" key={i}><input placeholder="Module" value={m.text} onChange={(e) => upd(i, 'text', e.target.value)} /><input type="date" value={m.dueOn || ''} onChange={(e) => upd(i, 'dueOn', e.target.value)} /><button type="button" className="btn btn-sm btn-ghost" disabled={f.modules.length === 1} onClick={() => setF((x) => ({ ...x, modules: x.modules.filter((_, j) => j !== i) }))}>Remove</button></div>
        ))}
        <button type="button" className="btn btn-sm" onClick={() => setF((x) => ({ ...x, modules: [...x.modules, { text: '', dueOn: '' }] }))}>+ Module</button>
      </Field>
    </ComposeModal>
  );
}
function ProgramsSection() {
  const { data, error, load } = useData('/succession/programs');
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const [adding, setAdding] = useState(null);
  const run = useSubmit();
  if (!data) return <Wait error={error} />;
  const act = (p, body) => api.patch(`/succession/programs/${p.id}`, body).then(load);
  return (
    <>
      <div className="gl-bar"><button type="button" className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Leadership programme</button><span className="gl-grow" /><DownloadBar keys={[['programs', 'Programmes']]} />{run.error && <span className="error-text">{run.error}</span>}</div>
      {!data.rows.length && <div className="card gl-empty">No leadership programme yet.</div>}
      {data.rows.map((p) => (
        <div className="card gl-card" key={p.id}>
          <div className="gl-head"><div><b>{p.name}</b><span className="gl-sub">{[p.startOn && `from ${pretty(p.startOn)}`, p.endOn && `to ${pretty(p.endOn)}`, p.mentors.length && `Mentors: ${p.mentors.join(', ')}`].filter(Boolean).join(' · ')}</span></div><St tone={p.status === 'Done' ? 'mute' : 'good'}>{p.status}</St></div>
          {p.aim && <p>{p.aim}</p>}
          {p.modules.map((m) => <div className="gl-line" key={m.id}><St tone={m.done ? 'good' : 'warn'}>{m.done ? 'Done' : 'Open'}</St><span>{m.text}</span><span className="gl-sub">{m.dueOn ? `by ${pretty(m.dueOn)}` : ''}</span><button type="button" className="btn btn-sm btn-ghost" onClick={() => act(p, { action: 'module', moduleId: m.id, done: !m.done })}>{m.done ? 'Reopen' : 'Mark done'}</button></div>)}
          <div className="gl-label">Members ({p.members.length})</div>
          {p.members.map((m) => <div className="gl-line" key={m.employeeId}><b>{m.name}</b><St>{m.status}</St><span className="gl-sub">{m.outcome}</span><button type="button" className="btn btn-sm btn-ghost" onClick={() => setAsk({ title: `${m.name}: outcome`, submitLabel: 'Save', fields: [{ key: 'status', label: 'Status', type: 'select', options: data.statuses, initial: m.status }, { key: 'outcome', label: 'Outcome (needed when completed or left)', type: 'textarea', initial: m.outcome }], onSubmit: (v) => act(p, { ...v, action: 'member', employeeId: m.employeeId }) })}>Change</button></div>)}
          <div className="gl-actions" style={{ marginTop: 8 }}>
            <div style={{ minWidth: 220 }}><PersonField value={adding === p.id ? null : null} placeholder="Add a person to the programme" onPick={(x) => { if (x) run.run(() => act(p, { action: 'addMembers', employeeIds: [x.id] })); setAdding(null); }} /></div>
            <button type="button" className="btn btn-sm" onClick={() => setForm({ program: p })}>Change</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => act(p, { action: 'close' })}>{p.status === 'Done' ? 'Reopen' : 'Close programme'}</button>
          </div>
        </div>
      ))}
      {form && <ProgramForm program={form.program} onClose={() => setForm(null)} onSaved={load} />}
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

// --- Pipeline --------------------------------------------------------------------------------------------------------------------------------------
function PipelineSection() {
  const { data, error } = useData('/succession/pipeline');
  const page = usePaged(data ? data.rows : []);
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="gl-bar"><span className="gl-sub">Everybody who is a named successor, in a leadership programme, or rated high potential.</span><span className="gl-grow" /><DownloadBar keys={[['pipeline', 'Pipeline']]} /></div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Person</th><th>In the pipeline as</th><th>Successor for</th><th>Readiness</th><th>Potential</th><th>Latest review</th></tr></thead>
          <tbody>
            {page.slice.map((r) => (
              <tr key={r.id}>
                <td><b>{r.name}</b><span className="gl-sub">{[r.code, r.department, r.designation].filter(Boolean).join(' · ')}</span></td>
                <td>{r.tags.map((t) => <Pill key={t} tone="mute">{t}</Pill>)}{r.programmes.length > 0 && <span className="gl-sub">{r.programmes.join(', ')}</span>}</td>
                <td>{r.targets.length ? r.targets.map((x) => <span className="gl-sub" key={x}>{x}</span>) : '-'}</td>
                <td>{r.readiness ? <St>{r.readiness}</St> : '-'}</td><td>{r.potential ? <St>{r.potential}</St> : '-'}</td><td>{r.score != null ? r.score : '-'}</td>
              </tr>
            ))}
            {!data.rows.length && <tr><td colSpan="6" className="gl-empty">Nobody is in the pipeline yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {page.total > 0 && <Pager page={page} noun="people" />}
    </>
  );
}

// --- Results ---------------------------------------------------------------------------------------------------------------------------------------
function ResultsSection({ ctx, reloadCtx }) {
  const { data, error, load } = useData('/succession/effectiveness');
  const fills = useData('/succession/fills');
  const roles = useData('/succession/roles');
  const [ask, setAsk] = useState(null);
  const run = useSubmit();
  if (!data) return <Wait error={error} />;
  const fillForm = () => ({
    title: 'A key role was filled', submitLabel: 'Save', note: 'This is what shows whether the succession plans work.',
    fields: [{ key: 'roleChoice', label: 'Which critical role (or leave blank)', type: 'select', options: (roles.data ? roles.data.rows : []).map((r) => r.title) }, { key: 'roleTitle', label: 'Role name (if not one of the critical roles)' }, { key: 'vacatedOn', label: 'It fell empty on', type: 'date' }, { key: 'filledOn', label: 'It was filled on', type: 'date' }, { key: 'internal', type: 'check', label: 'Filled from inside the company', initial: true }, { key: 'filledByName', label: 'Who filled it' }, { key: 'note', label: 'Note', type: 'textarea' }],
    onSubmit: (v) => api.post('/succession/fills', { ...v, roleId: ((roles.data ? roles.data.rows : []).find((r) => r.title === v.roleChoice) || {}).id }).then(() => { load(); fills.load(); }),
  });
  const settingsForm = () => ({ title: 'Succession reminders', submitLabel: 'Save', note: 'A review that is due and a key role whose holder is leaving go to HR and the Super Admin only. Nobody named in a plan is ever told.', fields: [{ key: 'enabled', type: 'check', label: 'Reminders on', initial: ctx.settings.enabled }], onSubmit: (v) => api.put('/succession/settings', { enabled: v.enabled }).then(reloadCtx) });
  return (
    <>
      <div className="gl-bar"><button type="button" className="btn btn-primary btn-sm" onClick={() => setAsk(fillForm())}>+ A key role was filled</button><button type="button" className="btn btn-sm" onClick={() => setAsk(settingsForm())}>Reminders: {ctx.settings.enabled ? 'On' : 'Off'}</button>{run.error && <span className="error-text">{run.error}</span>}</div>
      <div className="gl-hint">{data.note}</div>
      <div className="tbl-wrap" style={{ marginBottom: 14 }}>
        <table>
          <tbody>
            <tr><td>Critical roles</td><td><b>{data.roles}</b></td><td>Have a successor who is ready now</td><td><b>{pctText(data.coveredPct)}</b></td></tr>
            <tr><td>Have any successor named</td><td><b>{pctText(data.anySuccessorPct)}</b></td><td>With no successor</td><td><b>{data.noSuccessor}</b></td></tr>
            <tr><td>Have a backup named</td><td><b>{pctText(data.backupPct)}</b></td><td>Have someone who covers first</td><td><b>{pctText(data.interimPct)}</b></td></tr>
            <tr><td>Plan reviews overdue</td><td><b>{data.reviewOverdue}</b></td><td>Successors: ready now / 1-2 years / 3+ years</td><td><b>{data.readiness['Ready now']} / {data.readiness['Ready in 1-2 years']} / {data.readiness['Ready in 3+ years']}</b></td></tr>
            <tr><td>Key roles filled in the last 2 years</td><td><b>{data.fills.count}</b></td><td>From inside / from outside</td><td><b>{data.fills.internal} / {data.fills.external}</b> ({pctText(data.fills.internalPct)} inside)</td></tr>
            <tr><td>Filled by the named successor</td><td><b>{data.fills.namedSuccessor}</b></td><td>Average days to fill</td><td><b>{data.fills.avgDaysToFill === null ? '-' : data.fills.avgDaysToFill}</b></td></tr>
          </tbody>
        </table>
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Role</th><th>Fell empty</th><th>Filled</th><th>How</th><th>By</th></tr></thead>
          <tbody>
            {(fills.data ? fills.data.rows : []).map((f) => <tr key={f.id}><td><b>{f.roleTitle}</b>{f.note && <span className="gl-sub">{f.note}</span>}</td><td>{pretty(f.vacatedOn)}</td><td>{pretty(f.filledOn)}</td><td>{f.internal ? 'From inside' : 'From outside'}{f.wasNamedSuccessor ? <span className="gl-sub">the named successor</span> : ''}</td><td>{f.filledByName || '-'}</td></tr>)}
            {fills.data && !fills.data.rows.length && <tr><td colSpan="5" className="gl-empty">No filled key role recorded yet.</td></tr>}
          </tbody>
        </table>
      </div>
      {ask && <Ask {...ask} onClose={() => setAsk(null)} />}
    </>
  );
}

const SECTIONS = [['roles', 'Critical roles'], ['potential', 'Potential'], ['programs', 'Leadership programmes'], ['pipeline', 'Leadership pipeline'], ['results', 'Results']];

export default function Succession() {
  const ctx = useData('/succession/context');
  const [fresh, setFresh] = useState(null);
  const [section, setSection] = useState('roles');
  const c = fresh || ctx.data;
  const reloadCtx = () => api.get('/succession/context').then((r) => setFresh(r.data)).catch(() => null);
  if (!c) return <div className="gl"><Wait error={ctx.error} /></div>;
  return (
    <div className="gl">
      <div className="gl-hint">Confidential. Only the Super Admin, Admin and HR can see this view, and nobody named here is told.</div>
      <div className="gl-tabs gl-top" role="tablist" aria-label="Succession sections">
        {SECTIONS.map(([k, label]) => <button key={k} type="button" role="tab" aria-selected={section === k} className={`gl-tab${section === k ? ' on' : ''}`} onClick={() => setSection(k)}>{label}</button>)}
      </div>
      {section === 'roles' && <RolesSection ctx={c} reloadCtx={reloadCtx} />}
      {section === 'potential' && <PotentialSection />}
      {section === 'programs' && <ProgramsSection />}
      {section === 'pipeline' && <PipelineSection />}
      {section === 'results' && <ResultsSection ctx={c} reloadCtx={reloadCtx} />}
    </div>
  );
}
