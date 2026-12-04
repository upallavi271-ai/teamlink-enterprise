// Internal openings (Announcements), accommodation requests (Help Desk) and the diversity & pay report (HR audit checks). HR gap area 9.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, Tabs } from './Complaints.jsx';
import { FieldsForm, Table, Kpis, Heading, fmt, rs } from './RegisterKit.jsx';
import './DocRegister.css';

const JOB_FIELDS = [
  { key: 'title', label: 'Role' }, { key: 'department', label: 'Department' }, { key: 'location', label: 'Location' }, { key: 'requirementCode', label: 'Requirement number (if any)' },
  { key: 'openOn', label: 'Open from', type: 'date' }, { key: 'closesOn', label: 'Apply by', type: 'date' }, { key: 'description', label: 'The work, and who can apply', type: 'long' },
];

function Job({ job, ctx, onChange }) {
  const [note, setNote] = useState('');
  const [edit, setEdit] = useState(false);
  const { busy, act, notes } = useAct();
  const run = async (fn, msg) => { if (await act(fn, msg)) onChange(); };
  return (
    <div className="drg-mine" style={{ display: 'block' }}>
      <b>{job.title}</b> <span className={`drg-pill drg-${job.open ? 'good' : 'mute'}`}>{job.open ? 'Open' : 'Closed'}</span>
      <div className="small-muted">{[job.department, job.location].filter(Boolean).join(' · ')} · apply by {fmt(job.closesOn)}</div>
      <div style={{ whiteSpace: 'pre-wrap', margin: '6px 0' }}>{job.description}</div>
      {job.mine && <div className="drg-ok">Your application: <b>{job.mine.status}</b>{job.mine.releaseDueOn ? ` · your team releases you by ${fmt(job.mine.releaseDueOn)}` : ''}</div>}
      {ctx.hasRecord && job.open && ctx.enabled && (!job.mine || job.mine.status === 'Withdrawn') && (
        <div className="drg-filters"><input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you are applying" aria-label="Why you are applying" />
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || note.trim().length < 10} onClick={() => run(() => api.post(`/mobility/openings/${job.id}/apply`, { note }), 'Applied.')}>Apply</button></div>
      )}
      {job.mine && ['Applied', 'Shortlisted'].includes(job.mine.status) && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => api.post(`/mobility/openings/${job.id}/withdraw`), 'Withdrawn.')}>Withdraw</button>}
      {job.applications && (
        <>
          <button type="button" className="btn btn-sm" onClick={() => setEdit(!edit)}>Change this opening</button>
          {edit && <FieldsForm fields={[...JOB_FIELDS, { key: 'closed', label: 'Closed', type: 'checkbox' }]} initial={job} onSubmit={(v) => api.put(`/mobility/openings/${job.id}`, v)} onDone={() => { setEdit(false); onChange(); }} onCancel={() => setEdit(false)} />}
          <Table empty="No application yet." head={['Applicant', 'Why', 'Status', 'Release by', 'Released']} rows={job.applications.map((a) => (
            <tr key={a.id} className={a.late ? 'drg-row-bad' : ''}>
              <td><b>{a.employeeName}</b><div className="small-muted">{a.department}</div></td><td>{a.note}</td>
              <td><select value={a.status} onChange={(e) => run(() => api.put(`/mobility/applications/${a.id}`, { status: e.target.value }), 'Saved.')} aria-label="Status">{ctx.statuses.map((s) => <option key={s}>{s}</option>)}</select></td>
              <td>{fmt(a.releaseDueOn)}{a.late && <div className="small-muted drg-late">Late</div>}</td>
              <td>{a.status === 'Selected' ? <input type="date" value={a.releasedOn || ''} onChange={(e) => run(() => api.put(`/mobility/applications/${a.id}`, { releasedOn: e.target.value }), 'Saved.')} aria-label="Released on" /> : '—'}</td>
            </tr>
          ))} />
        </>
      )}
      {notes}
    </div>
  );
}

export function Openings({ ctx, reload }) {
  const { data, error, load } = useData('/mobility/openings');
  const [adding, setAdding] = useState(false);
  const { busy, act, notes } = useAct();
  return (
    <>
      {ctx.hr && (
        <>
          <div className="drg-setrow"><div><b>Internal openings are {ctx.enabled ? 'ON' : 'OFF'}</b><div className="small-muted">{ctx.enabled ? `Employees see open roles and apply. A selected person is to be released within ${ctx.settings.releaseDays} days.` : 'Employees see nothing yet. You can prepare openings first.'}</div></div>
            {ctx.superAdmin && <button type="button" className={`btn btn-sm${ctx.enabled ? '' : ' btn-primary'}`} disabled={busy} onClick={async () => { if (window.confirm(ctx.enabled ? 'Switch it off?' : 'Switch it on? Employees will see open internal roles.') && await act(() => api.put('/mobility/settings', { enabled: !ctx.enabled }), 'Saved.')) reload(); }}>{ctx.enabled ? 'Switch off' : 'Switch on'}</button>}</div>
          {ctx.superAdmin && <FieldsForm title="Rules" initial={ctx.settings} onSubmit={(v) => api.put('/mobility/settings', { ...v, enabled: ctx.enabled })} onDone={reload} fields={[{ key: 'internalFirstDays', label: 'Days a role is offered inside first', type: 'number' }, { key: 'releaseDays', label: 'Days to release a selected person', type: 'number' }]} />}
          <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm btn-primary" onClick={() => setAdding(true)}>Post an opening</button></div>
          {adding && <FieldsForm title="Post an internal opening" fields={JOB_FIELDS} onSubmit={(v) => api.post('/mobility/openings', v)} onDone={() => { setAdding(false); load(); }} onCancel={() => setAdding(false)} />}
        </>
      )}
      {notes}
      {!data && <Wait error={error} />}
      {data && !data.rows.length && <div className="small-muted drg-empty">There is no internal opening just now.</div>}
      {data && data.rows.map((j) => <Job key={j.id} job={j} ctx={ctx} onChange={load} />)}
    </>
  );
}

export function Accommodations({ ctx }) {
  const { data, error, load } = useData('/mobility/accommodations');
  const [need, setNeed] = useState('');
  const [answer, setAnswer] = useState({});
  const { busy, act, notes } = useAct();
  const run = async (fn, msg) => { if (await act(fn, msg)) { setNeed(''); setAnswer({}); load(); } };
  return (
    <>
      {ctx.enabled && ctx.hasRecord && (
        <div className="drg-form"><h3>Ask for something that helps you work</h3>
          <div className="drg-wide small-muted">For a disability or a health need. Only HR and Admin see it.</div>
          <label className="drg-wide">What would help<textarea rows="3" value={need} onChange={(e) => setNeed(e.target.value)} /></label>
          <div className="drg-wide drg-actions"><button type="button" className="btn btn-sm btn-primary" disabled={busy || need.trim().length < 10} onClick={() => run(() => api.post('/mobility/accommodations', { need }), 'Sent to HR.')}>Send</button></div>
        </div>
      )}
      {notes}
      {!data && <Wait error={error} />}
      {data && !data.rows.length && <div className="small-muted drg-empty">No request.</div>}
      {data && data.rows.map((r) => (
        <div key={r.id} className="drg-mine" style={{ display: 'block' }}>
          <b>{r.employeeName}</b> <span className="drg-pill drg-mute">{r.status}</span> <span className="small-muted">{fmt(r.createdAt)}</span>
          <div style={{ whiteSpace: 'pre-wrap' }}>{r.need}</div>
          {r.reply && <div className="drg-ok">{r.reply} <span className="small-muted">{r.answeredByName} · {fmt(r.answeredOn)}</span></div>}
          {ctx.hr && (
            <div className="drg-filters">
              <select value={answer[r.id]?.status || r.status} onChange={(e) => setAnswer({ ...answer, [r.id]: { ...answer[r.id], status: e.target.value } })} aria-label="Status">{ctx.accStatuses.map((s) => <option key={s}>{s}</option>)}</select>
              <input type="text" placeholder="Reply to the person" value={answer[r.id]?.reply || ''} onChange={(e) => setAnswer({ ...answer, [r.id]: { status: r.status, ...answer[r.id], reply: e.target.value } })} aria-label="Reply" />
              <button type="button" className="btn btn-sm" disabled={busy || !answer[r.id]} onClick={() => run(() => api.put(`/mobility/accommodations/${r.id}`, answer[r.id]), 'Saved.')}>Save</button>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

const GenderTable = ({ first, rows }) => <Table empty="Nothing recorded." head={[first, 'Total', 'Women', 'Men', 'Other', 'Not recorded', '% women']} rows={rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.total}</td><td>{r.Women}</td><td>{r.Men}</td><td>{r.Other}</td><td>{r['Not recorded']}</td><td>{r.womenPct}%</td></tr>)} />;
const Parity = ({ first, rows }) => <Table empty="Needs at least two salaried people in a group." head={[first, 'People', 'Average', 'Lowest', 'Highest', 'Women average', 'Men average', 'Men above women (minus = women paid more)']} rows={rows.map((r) => <tr key={r.name}><td>{r.name}</td><td>{r.people}</td><td>{rs(r.average)}</td><td>{rs(r.lowest)}</td><td>{rs(r.highest)}</td><td>{rs(r.women)}</td><td>{rs(r.men)}</td><td>{r.gapPct === null ? '—' : `${r.gapPct}%`}</td></tr>)} />;

export function DiversityReport() {
  const [view, setView] = useState('people');
  const [months, setMonths] = useState(12);
  const { data, error } = useData(`/mobility/report?months=${months}`);
  if (!data) return <div className="drg"><Wait error={error} /></div>;
  return (
    <div className="drg">
      <Tabs label="Diversity and pay views" value={view} onChange={setView} tabs={[['people', 'Who works here'], ['hiring', 'Hiring and shortlists'], ['pay', 'Pay parity'], ['moves', 'Internal moves']]} />
      <div className="drg-filters"><label htmlFor="dv-m">Period</label><select id="dv-m" value={months} onChange={(e) => setMonths(Number(e.target.value))}>{[6, 12, 24, 36].map((m) => <option key={m} value={m}>Last {m} months</option>)}</select></div>
      {view === 'people' && (<><GenderTable first="Company" rows={data.byGender} /><Heading>By level</Heading><GenderTable first="Level" rows={data.byLevel} /><Heading>By department</Heading><GenderTable first="Department" rows={data.byDepartment} /></>)}
      {view === 'hiring' && (<><Heading>Candidates added in the period, by stage</Heading><GenderTable first="Stage" rows={data.funnel} /><Heading>Internal applications</Heading><GenderTable first="Status" rows={data.shortlists} /></>)}
      {view === 'pay' && (<>
        <div className="drg-off">Monthly salary before deductions, from the current salary structures. Stipends are left out. A difference is a reason to look, not proof of unfairness.</div>
        <Heading>By designation</Heading><Parity first="Designation" rows={data.payByDesignation} /><Heading>By time here</Heading><Parity first="Time here" rows={data.payByTenure} /><Heading>By last review band</Heading><Parity first="Band" rows={data.payByRating} />
        <Heading>New joiners paid as much as long-serving people</Heading><Table empty="None found." head={['Designation', 'Highest new joiner', 'Lowest with over 2 years']} rows={data.compression.map((c) => <tr key={c.name}><td>{c.name}</td><td>{rs(c.newest)}</td><td>{rs(c.longServing)}</td></tr>)} />
      </>)}
      {view === 'moves' && (<>
        <Kpis items={[[data.mobility.internalMoves, 'Internal moves'], [data.mobility.externalHires, 'Hired from outside'], [`${data.mobility.ratePct}%`, 'Share of people who moved'], [data.applications, 'Internal applications']]} />
        <Heading>Selected people and their release</Heading><Table empty="Nobody has been selected." head={['Name', 'Release by', 'Released']} rows={data.release.map((r) => <tr key={r.id} className={r.late ? 'drg-row-bad' : ''}><td>{r.employeeName}</td><td>{fmt(r.releaseDueOn)}</td><td>{r.releasedOn ? fmt(r.releasedOn) : r.late ? 'Late' : 'Not yet'}</td></tr>)} />
        <Heading>Open company roles not posted inside (offer inside first for {data.internalFirstDays} days)</Heading><Table empty="None." head={['Number', 'Role', 'Department']} rows={data.notPostedInside.map((r) => <tr key={`${r.code}${r.title}`}><td>{r.code}</td><td>{r.title}</td><td>{r.department}</td></tr>)} />
      </>)}
    </div>
  );
}
