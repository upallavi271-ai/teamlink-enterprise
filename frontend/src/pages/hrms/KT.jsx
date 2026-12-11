// ---------------------------------------------------------------------------
// Knowledge Transfer — AI Weekly Idea Contribution.
//
// KT Sessions (the "Log KT Session" button and the list under the tabs) were removed from this screen (founder
// 2026-12-10). The saved sessions and /api/kt are kept.
//
// Every employee submits 3 unique HRMS-improvement ideas per week. Submitting
// runs the idea through the server-side AI (backend/src/utils/ideaAi.js),
// which screens it for duplicates and scores the unique ones on five named
// criteria. The key is never here: the browser only ever sees the result.
//
// The three stat cards and the Weekly Compliance list are SCOPED ON THE
// SERVER (utils/scope.js). Nothing on this screen filters people in the
// browser — the "/ 16" denominator is the number of employees in the viewer's
// own scope, and it is different for an employee, a TL and an admin because
// the API answered differently, not because this file hid rows.
// ---------------------------------------------------------------------------

import { Fragment, useEffect, useState } from 'react';
import api from '../../api';
import TabsPage from '../../components/TabsPage.jsx';
import {
  Panel, PanelHead, QaRow, Modal, ScopeNote, Status,
} from '../../components/proto.jsx';
import { ComposeModal, Field } from '../../components/ComposeForm.jsx';
import Combo from '../../components/Combo.jsx';
import PeopleFilterBar, { OPENING_PEOPLE_FILTERS, peopleMatches, peopleOptions, textMatches } from '../../components/PeopleFilterBar.jsx';
import EmployeeStatusTag, { HiddenLeftNote } from '../../components/EmployeeStatusTag.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import { ListEmpty } from '../../components/ui/ListFilters.jsx';

// The filter bars below offer the person filters (Employee name / ID,
// Department, Role, Employee status) only when the list actually holds more
// than one person — an employee who sees only their own row gets none.
const manyPeople = (rows, idOf) => new Set(rows.map(idOf).filter(Boolean)).size > 1;
const clearAll = (setPf) => () => setPf((f) => Object.fromEntries(Object.keys(f).map((k) => [k, ''])));
const lfOf = (pf, setPf) => ({ activeCount: Object.values(pf).some(Boolean) ? 1 : 0, clear: clearAll(setPf) });

const SUBTITLE = 'Every employee submits 3 unique HRMS-improvement ideas per week. '
  + 'AI screens for duplicates and scores each unique idea on originality, usefulness, impact, clarity, and feasibility. '
  + 'HR or the Admin can also give the score by hand. Click a name to see that person\'s ideas.';

const CRITERIA = [
  ['Originality', 'scoreOriginality'],
  ['Usefulness', 'scoreUsefulness'],
  ['Impact', 'scoreImpact'],
  ['Clarity', 'scoreClarity'],
  ['Feasibility', 'scoreFeasibility'],
];

// A score is a number or it is nothing. There is no third state and no
// placeholder digit — an unscored idea prints an em dash.
const score = (v) => (v == null ? <span className="cell-muted">—</span> : v);

function EmployeeCell({ name, code, employee }) {
  return <>{name} <span className="cell-muted">({code})</span><EmployeeStatusTag employee={employee} /></>;
}

const scoredBy = (i) => (i.aiMethod === 'manual' ? i.fromName || 'by hand'
  : i.aiMethod === 'model' ? `AI model${i.aiModel ? ` · ${i.aiModel}` : ''}`
    : i.aiMethod === 'fallback' ? 'Text-similarity fallback (unscored)' : '—');

// Five marks of 1-10, the same five the AI uses.
function ScoreModal({ idea, onClose, onSaved }) {
  const [marks, setMarks] = useState(() => Object.fromEntries(CRITERIA.map(([label, key]) => [label.toLowerCase(), idea[key] ?? ''])));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const values = Object.values(marks);
  const complete = values.every((v) => v !== '');
  const total = values.reduce((sum, v) => sum + Number(v || 0), 0);

  async function save() {
    setError('');
    if (!complete) { setError('Choose all five marks.'); return; }
    setBusy(true);
    try {
      await api.patch(`/weekly-ideas/${idea.id}/score`, marks);
      onSaved();
      onClose();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the score');
      setBusy(false);
    }
  }

  return (
    <ComposeModal title="Give score" onClose={onClose} onSubmit={save} submitLabel="Save score" busyLabel="Saving…" busy={busy} error={error}>
      <div style={{ marginBottom: 10 }}>
        <strong>{idea.title}</strong>
        {idea.detail && <div className="small-muted">{idea.detail}</div>}
        {idea.employee && <div className="small-muted">By {idea.employee.name}</div>}
      </div>
      {CRITERIA.map(([label]) => (
        <Field key={label} label={`${label} (1 to 10)`} required>
          <select value={marks[label.toLowerCase()]} onChange={(e) => setMarks({ ...marks, [label.toLowerCase()]: e.target.value === '' ? '' : Number(e.target.value) })}>
            <option value="">Choose</option>
            {Array.from({ length: 10 }, (_, n) => n + 1).map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
      ))}
      <div><strong>Total: {complete ? `${total} / 50` : '—'}</strong></div>
    </ComposeModal>
  );
}

// The name in a people list; clicking it opens that person's ideas under the row.
function NameToggle({ row, open, onToggle }) {
  return (
    <button type="button" onClick={onToggle} aria-expanded={open}
      style={{ background: 'none', border: 0, padding: 0, font: 'inherit', color: 'inherit', cursor: 'pointer', textAlign: 'left' }}>
      <span aria-hidden="true" style={{ display: 'inline-block', width: 14 }}>{open ? '▾' : '▸'}</span>
      <span style={{ textDecoration: 'underline' }}>{row.name}</span> <span className="cell-muted">({row.employeeCode})</span>
      <EmployeeStatusTag employee={row} />
    </button>
  );
}

function PersonIdeas({ employeeId, ideas, span, onScore }) {
  const mine = ideas.filter((i) => (i.employee?.id || i.employeeId) === employeeId);
  return (
    <tr>
      <td colSpan={span} style={{ background: 'rgba(120,130,150,0.07)', padding: '8px 14px 8px 32px' }}>
        {mine.length === 0 ? <div className="small-muted">No ideas submitted yet.</div> : mine.map((i) => (
          <div key={i.id} style={{ display: 'flex', gap: 12, justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', padding: '7px 0', borderBottom: '1px solid rgba(120,130,150,0.2)' }}>
            <div style={{ flex: '1 1 260px', whiteSpace: 'normal' }}>
              <strong>{i.title}</strong>
              {i.detail && <div className="small-muted">{i.detail}</div>}
              <div className="small-muted">
                Week of {i.weekStart || i.date || '—'} · {i.aiDuplicate ? 'Duplicate (not counted)' : 'Unique'}
                {i.scoreTotal != null && ` · scored by ${scoredBy(i)}`}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
              <span>{i.scoreTotal == null ? <span className="cell-muted">Not scored</span> : <strong>{i.scoreTotal} / 50</strong>}</span>
              {i.mayScore && <button type="button" className="btn btn-sm" onClick={() => onScore(i)}>{i.scoreTotal == null ? 'Give score' : 'Change score'}</button>}
            </div>
          </div>
        ))}
      </td>
    </tr>
  );
}

function SubmitIdeaModal({ ai, onClose, onSaved }) {
  const [form, setForm] = useState({ title: '', detail: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  async function submit() {
    setError('');
    if (!form.title.trim()) { setError('Enter the idea.'); return; }
    setBusy(true);
    try {
      const res = await api.post('/weekly-ideas', {
        title: form.title.trim(),
        detail: form.detail,
        date: new Date().toISOString().slice(0, 10),
      });
      setResult(res.data);
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not submit the idea');
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    const s = result.screening || {};
    const dup = s.duplicate;
    return (
      <Modal
        title={dup ? 'Duplicate — not counted' : 'Idea recorded'}
        onClose={onClose}
        footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}
      >
        <div style={{ marginBottom: 10 }}>
          <Status cls={dup ? 'rejected' : 'active'}>{dup ? 'Duplicate' : 'Unique'}</Status>
          <span className="small-muted" style={{ marginLeft: 8 }}>
            Screened by {s.method === 'model' ? `the AI model${result.aiModel ? ` (${result.aiModel})` : ''}` : 'the deterministic text-similarity check'}
            {s.similarity != null ? ` · closest match ${s.similarity}%` : ''}
          </span>
        </div>
        <div style={{ fontSize: 13, marginBottom: 10 }}>{s.note}</div>
        {result.scores ? (
          <div className="tbl-wrap">
            <table>
              <thead><tr>{CRITERIA.map(([label]) => <th key={label}>{label}</th>)}<th>Total</th></tr></thead>
              <tbody>
                <tr>
                  {CRITERIA.map(([label, key]) => <td key={label}>{result[key]}</td>)}
                  <td><strong>{result.scoreTotal} / 50</strong></td>
                </tr>
              </tbody>
            </table>
          </div>
        ) : (
          <div className="small-muted">
            {dup
              ? 'Duplicates are not scored.'
              : ai && ai.configured
                ? 'This idea is unscored: AI scoring did not run for this submission, so no score has been recorded for it.'
                : 'This idea is unscored: AI scoring is not configured on this server, so no score has been recorded for it.'}
          </div>
        )}
        {s.reason && <div className="small-muted" style={{ marginTop: 8 }}>{s.reason}</div>}
      </Modal>
    );
  }

  return (
    <ComposeModal title="Submit Weekly Idea" onClose={onClose} onSubmit={submit} submitLabel="Submit Idea" busyLabel="Screening…" busy={busy} error={error}>
      <Field label="Idea" required><input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="One HRMS improvement, in a line" /></Field>
      <Field label="Description"><textarea rows="4" value={form.detail} onChange={(e) => setForm({ ...form, detail: e.target.value })} placeholder="What changes, and why it helps" /></Field>
      <div className="small-muted">
        {ai && ai.configured
          ? 'On submit this is screened for duplicates and scored on originality, usefulness, impact, clarity and feasibility.'
          : 'On submit this is screened for duplicates by a deterministic text-similarity check. AI scoring is not configured, so it will be recorded unscored.'}
      </div>
    </ComposeModal>
  );
}

// --- Tab 1: Weekly Compliance ----------------------------------------------
function WeeklyCompliance({ data, ideas, onScore }) {
  const all = (data && data.rows) || [];
  const [open, setOpen] = useState('');
  // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the four KT lists open with the people who are still here; Employee status shows the rest.
  const [pf, setPf] = useState(OPENING_PEOPLE_FILTERS);
  // This week's standing is the row's status: Met or Short of the quota.
  const statusOf = (r) => (r.met ? 'Met' : 'Short');
  const many = manyPeople(all, (r) => r.employeeId);
  // the Employee status control is drawn only when the list holds more than one person (so it is applied only then)
  const rows = all.filter((r) => peopleMatches(r, many ? pf : { ...pf, empStatus: '' }, undefined, statusOf));
  const opts = peopleOptions(all);
  const page = usePaged(rows);
  return (
    <Panel>
      <PanelHead title={`Weekly quota — ${(data && data.quota) || 3} unique ideas`} />
      <div style={{ padding: '0 18px' }}>
        <PeopleFilterBar
          filters={pf} setFilters={setPf} people={many} activeFirst
          departments={many ? opts.departments : undefined} roles={many ? opts.roles : undefined}
          statuses={['Met', 'Short']} shown={rows.length} total={all.length}
        />
      </div>
      <div style={{ padding: '0 18px' }}><HiddenLeftNote filters={pf} rows={all} active={many} noun="employees" extra=" (the Met N / M card above counts only the people working now)" /></div>
      {rows.length === 0 ? <ListEmpty lf={lfOf(pf, setPf)} noun="employees" title="No employees in your scope." /> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr><th>Employee</th><th>Department</th><th>This Week</th><th>Status</th></tr></thead>
            <tbody>
              {page.slice.map((r) => (
                <Fragment key={r.employeeId}>
                  <tr>
                    <td><NameToggle row={r} open={open === r.employeeId} onToggle={() => setOpen(open === r.employeeId ? '' : r.employeeId)} /></td>
                    <td className="cell-muted">{r.department}</td>
                    <td>{r.count} / {r.quota}</td>
                    <td><Status cls={r.met ? 'active' : 'pending'}>{r.met ? 'Met' : 'Short'}</Status></td>
                  </tr>
                  {open === r.employeeId && <PersonIdeas employeeId={r.employeeId} ideas={ideas} span={4} onScore={onScore} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.total > 0 && <Pager page={page} noun="employees" />}
    </Panel>
  );
}

// --- Tab 2: Leaderboard -----------------------------------------------------
// Contributors ranked by their scored ideas. With no key configured nothing is
// scored, so the score columns read "—" and the order falls back to unique
// ideas contributed — a real figure rather than an invented score.
function Leaderboard({ data, ideas, onScore }) {
  const all = (data && data.rows) || [];
  const [open, setOpen] = useState('');
  // A ranking has no status of its own, so only the person filters apply (Employee status opens on Active).
  const [pf, setPf] = useState(OPENING_PEOPLE_FILTERS);
  const many = manyPeople(all, (r) => r.employeeId);
  const rows = all.filter((r) => peopleMatches(r, many ? pf : { ...pf, empStatus: '' }));
  const opts = peopleOptions(all);
  const scored = rows.some((r) => r.totalScore != null);
  const page = usePaged(rows);
  return (
    <Panel>
      <PanelHead title={scored ? 'Top contributors — by score' : 'Top contributors — by unique ideas'} />
      <div style={{ padding: '0 18px' }}>
        <PeopleFilterBar
          filters={pf} setFilters={setPf} people={many} activeFirst
          departments={many ? opts.departments : undefined} roles={many ? opts.roles : undefined}
          shown={rows.length} total={all.length}
        />
      </div>
      <div style={{ padding: '0 18px' }}><HiddenLeftNote filters={pf} rows={all} active={many} noun="contributors" extra=" (the # column keeps each rank among everybody)" /></div>
      {rows.length === 0 ? <ListEmpty lf={lfOf(pf, setPf)} noun="contributors" title="No ideas submitted yet." /> : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>#</th><th>Employee</th><th>Department</th>
                <th>Unique Ideas</th><th>Duplicates</th><th>Weeks Active</th>
                <th>Scored</th><th>Avg Score</th><th>Total Score</th>
              </tr>
            </thead>
            <tbody>
              {page.slice.map((r) => (
                <Fragment key={r.employeeId}>
                  <tr>
                    <td>{r.rank}</td>
                    <td><NameToggle row={r} open={open === r.employeeId} onToggle={() => setOpen(open === r.employeeId ? '' : r.employeeId)} /></td>
                    <td className="cell-muted">{r.department}</td>
                    <td>{r.unique}</td>
                    <td className="cell-muted">{r.duplicates}</td>
                    <td className="cell-muted">{r.weeks}</td>
                    <td className="cell-muted">{r.scored}</td>
                    <td>{r.avgScore == null ? <span className="cell-muted">—</span> : `${r.avgScore} / ${data.maxScore}`}</td>
                    <td>{score(r.totalScore)}</td>
                  </tr>
                  {open === r.employeeId && <PersonIdeas employeeId={r.employeeId} ideas={ideas} span={9} onScore={onScore} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.total > 0 && <Pager page={page} noun="contributors" />}
      {!scored && rows.length > 0 && (
        <div className="small-muted" style={{ padding: '0 18px 14px' }}>
          No idea on file has a score yet, so the ranking is by unique ideas contributed.
        </div>
      )}
    </Panel>
  );
}

// --- Tab 3: All Ideas -------------------------------------------------------
function AllIdeas({ ideas: all, onScore }) {
  // An idea's status is its screening result: Unique or Duplicate.
  const [pf, setPf] = useState({ q: '', ...OPENING_PEOPLE_FILTERS, week: '' });
  const [sort, setSort] = useState('new');
  const statusOf = (i) => (i.aiDuplicate ? 'Duplicate' : 'Unique');
  const weekOf = (i) => i.weekStart || i.date || '';
  const many = manyPeople(all, (i) => i.employee?.id || i.employeeId);
  const ideas = all.filter((i) => textMatches(`${i.title || ''} ${i.detail || ''}`, pf.q)
    && peopleMatches(i, many ? pf : { ...pf, empStatus: '' }, undefined, statusOf) && (!pf.week || weekOf(i) === pf.week));
  const opts = peopleOptions(all);
  const weeks = [...new Set(all.map(weekOf).filter(Boolean))].sort().reverse();
  const SORTS = {
    new: (a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')),
    score: (a, b) => (b.scoreTotal ?? -1) - (a.scoreTotal ?? -1),
  };
  const page = usePaged([...ideas].sort(SORTS[sort] || SORTS.new));
  return (
    <Panel>
      <PanelHead title={`All ideas on file (${all.length})`} />
      <div style={{ padding: '0 18px' }}>
        <PeopleFilterBar
          filters={pf} setFilters={setPf} people={many} activeFirst search="Idea"
          departments={many ? opts.departments : undefined} roles={many ? opts.roles : undefined}
          statuses={['Unique', 'Duplicate']} statusLabel="All screening results" shown={ideas.length} total={all.length}
          labels={{ week: 'Week', status: 'Screening' }}
        >
          <Combo value={pf.week} title="Week" onChange={(e) => setPf((f) => ({ ...f, week: e.target.value }))}>
            <option value="">All weeks</option>
            {weeks.map((w) => <option key={w} value={w}>Week of {w}</option>)}
          </Combo>
          <label className="lf-sort">
            Sort
            <Combo value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="new">Newest first</option>
              <option value="score">Total score (high to low)</option>
            </Combo>
          </label>
        </PeopleFilterBar>
      </div>
      {ideas.length === 0 ? <ListEmpty lf={lfOf(pf, setPf)} noun="ideas" title="No ideas submitted yet." /> : (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Employee</th><th>Idea</th><th>Week</th><th>Screening</th>
                {CRITERIA.map(([label]) => <th key={label}>{label}</th>)}
                <th>Total</th><th>Scored By</th>
              </tr>
            </thead>
            <tbody>
              {page.slice.map((i) => (
                <tr key={i.id}>
                  <td>{i.employee ? <EmployeeCell name={i.employee.name} code={i.employee.employeeCode} employee={i.employee} /> : '—'}</td>
                  <td>
                    {i.title}
                    {i.detail && <div className="small-muted">{i.detail}</div>}
                  </td>
                  <td className="cell-muted">{i.weekStart || i.date || '—'}</td>
                  <td>
                    <Status cls={i.aiDuplicate ? 'rejected' : 'active'}>{i.aiDuplicate ? 'Duplicate' : 'Unique'}</Status>
                    {i.aiDuplicate && i.duplicateOfTitle && (
                      <div className="small-muted">of “{i.duplicateOfTitle}”{i.aiSimilarity != null ? ` · ${i.aiSimilarity}%` : ''}</div>
                    )}
                  </td>
                  {CRITERIA.map(([label, key]) => <td key={label}>{score(i[key])}</td>)}
                  <td>
                    {i.scoreTotal == null ? <span className="cell-muted">—</span> : <strong>{i.scoreTotal}</strong>}
                    {i.mayScore && <div><button type="button" className="btn btn-sm" onClick={() => onScore(i)}>{i.scoreTotal == null ? 'Give score' : 'Change'}</button></div>}
                  </td>
                  <td className="cell-muted">{scoredBy(i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.total > 0 && <Pager page={page} noun="ideas" />}
    </Panel>
  );
}

// --- The screen -------------------------------------------------------------
export default function KT() {
  const [compliance, setCompliance] = useState(null);
  const [board, setBoard] = useState(null);
  const [ideas, setIdeas] = useState([]);
  const [ideaOpen, setIdeaOpen] = useState(false);
  const [scoring, setScoring] = useState(null);

  function load() {
    api.get('/weekly-ideas/compliance').then((res) => setCompliance(res.data)).catch(() => setCompliance(null));
    api.get('/weekly-ideas/leaderboard').then((res) => setBoard(res.data)).catch(() => setBoard(null));
    api.get('/weekly-ideas').then((res) => setIdeas(res.data)).catch(() => setIdeas([]));
  }
  useEffect(load, []);

  const ai = compliance ? compliance.ai : null;
  const stats = [
    { label: 'Met 3-Idea Quota', value: compliance ? `${compliance.met} / ${compliance.inScope}` : '—', edge: 'var(--teal)' },
    { label: 'Week Starting', value: compliance ? compliance.weekStart : '—', edge: 'var(--navy)' },
    { label: 'Total Ideas on File', value: compliance ? compliance.totalIdeas : '—', edge: 'var(--amber)' },
  ];

  const banner = (
    <>
      {ai && !ai.configured && (
        <ScopeNote amber>
          <strong>AI scoring is not configured.</strong> Ideas are still submitted and stored, and duplicates are
          screened by a deterministic text-similarity check — but no originality, usefulness, impact, clarity or
          feasibility score is produced, and none is shown. {ai.reason} Add an Anthropic API key in
          Administration → Integrations to turn scoring on.
        </ScopeNote>
      )}
      <div className="stat-row" style={{ gridTemplateColumns: 'repeat(3,1fr)', marginBottom: 16 }}>
        {stats.map((s) => (
          <div key={s.label} className="stat-cell" style={{ borderLeft: `4px solid ${s.edge}` }}>
            <div className="v">{s.value}</div>
            <div className="l">{s.label}</div>
          </div>
        ))}
      </div>
    </>
  );

  return (
    <div>
      {/* Not a .page-head: styles.css hides one inside a tab strip, and this
          screen only ever renders inside Performance & Development's tabs. */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 18, margin: 0 }}>IdeaHub — AI Weekly Idea Contribution</h2>
          <div className="page-sub" style={{ marginTop: 3, maxWidth: 760 }}>{SUBTITLE}</div>
        </div>
        <QaRow style={{ margin: 0 }}>
          <button className="btn btn-primary btn-sm" onClick={() => setIdeaOpen(true)}>Submit Idea</button>
        </QaRow>
      </div>

      <TabsPage
        embedded
        banner={banner}
        tabs={[
          { key: 'compliance', label: 'Weekly Compliance', element: <WeeklyCompliance data={compliance} ideas={ideas} onScore={setScoring} /> },
          { key: 'leaderboard', label: 'Leaderboard', element: <Leaderboard data={board} ideas={ideas} onScore={setScoring} /> },
          { key: 'ideas', label: 'All Ideas', element: <AllIdeas ideas={ideas} onScore={setScoring} /> },
        ]}
      />

      {scoring && <ScoreModal idea={scoring} onClose={() => setScoring(null)} onSaved={load} />}
      {ideaOpen && <SubmitIdeaModal ai={ai} onClose={() => { setIdeaOpen(false); load(); }} onSaved={load} />}
    </div>
  );
}
