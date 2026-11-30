import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Combo from '../../components/Combo.jsx';
import Modal from '../../components/Modal.jsx';
import '../../components/joindrop/joindrop.css';

// ---------------------------------------------------------------------------
// ATS Reports -> "Business by month" (founder 2026-11-30): for each department and month from January 2025 - agreements signed,
// requirements raised / open now / closed now, people selected, joined and dropped - with Department, Team lead, Recruiter and month
// filters, and the recruiters behind the numbers (their seat and team lead). The numbers and the credit rule are the server's
// (utils/businessMonthly.js): a recruiter gets the people they had WHEN it happened, never another seat's.
// ---------------------------------------------------------------------------
const COLS = [
  ['agreements', 'Agreements signed'], ['reqsRaised', 'Requirements came'], ['reqsOpen', 'Open now'], ['reqsClosed', 'Closed now'],
  ['selected', 'Selected'], ['joined', 'Joined'], ['dropped', 'Dropped'],
];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthWord = (m) => { const [y, mo] = String(m).split('-'); return `${MON[Number(mo) - 1]} ${y}`; };
const n = (v) => (v ? Number(v).toLocaleString('en-IN') : <span className="small-muted">0</span>);
const KIND_WORD = { agreements: 'Agreements signed', reqsRaised: 'Requirements that came', reqsOpen: 'Requirements open now', reqsClosed: 'Requirements closed now', selected: 'Selected', joined: 'Joined', dropped: 'Dropped' };

// THE LIST BEHIND A NUMBER (founder 2026-11-30: "vaati meedha click chesthey, avi open avvali"): the people, requirements or agreements
// counted in that cell, each opening its own page.
function BizList({ ask, params, onClose }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get('/ats-report-pack/business/list', { params: { ...params, kind: ask.kind, month: ask.month || undefined, row: ask.row || undefined, person: ask.person || undefined } })
      .then((x) => setD(x.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'Could not open the list.'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const title = [KIND_WORD[ask.kind], ask.row, ask.month && monthWord(ask.month), ask.personName].filter(Boolean).join(' · ');
  const people = ['selected', 'joined', 'dropped'].includes(ask.kind);
  const reqs = ['reqsRaised', 'reqsOpen', 'reqsClosed'].includes(ask.kind);
  return (
    <Modal title={title} note={d ? `${d.total.toLocaleString('en-IN')}` : ''} size="xwide" onClose={onClose} bodyStyle={{ maxHeight: '70vh', overflow: 'auto' }}>
      {err && <div className="notice red"><span>{err}</span></div>}
      {!d && !err && <div className="small-muted">Loading…</div>}
      {d && (
        <table className="table">
          <thead>
            <tr>
              {people && <><th>Candidate</th><th>Requirement</th><th>Client</th><th>Recruiter</th><th>Team lead</th><th>Department</th><th>{ask.kind === 'selected' ? 'Selected on' : ask.kind === 'joined' ? 'Joining date' : 'Dropped on'}</th></>}
              {reqs && <><th>Requirement</th><th>Client</th><th>Department</th><th>Came on</th><th>Now</th></>}
              {ask.kind === 'agreements' && <><th>Client</th><th>Department</th><th>Signed on</th><th>Agreement</th><th>BDE</th></>}
            </tr>
          </thead>
          <tbody>
            {d.rows.map((x) => (
              <tr key={`${x.kind}-${x.id}-${x.date}`}>
                {people && <><td><a href={`/candidates/${x.candidateId}?app=${x.applicationId}`}>{x.candidate || '—'}</a></td><td>{[x.reqCode, x.job].filter(Boolean).join(' · ')}</td><td>{x.client}</td><td>{x.recruiter}</td><td>{x.tl || '—'}</td><td>{x.department}</td><td>{x.date || '—'}</td></>}
                {reqs && <><td><a href={`/requirements/${x.requirementId}`}>{[x.reqCode, x.job].filter(Boolean).join(' · ')}</a></td><td>{x.client}</td><td>{x.department}</td><td>{x.date || '—'}</td><td>{x.status}</td></>}
                {ask.kind === 'agreements' && <><td><a href={`/clients/${x.clientId}`}>{x.client}</a></td><td>{x.department}</td><td>{x.date || '—'}</td><td>{x.status}</td><td>{x.bde || '—'}</td></>}
              </tr>
            ))}
            {!d.rows.length && <tr><td colSpan={7} className="small-muted">Nothing here.</td></tr>}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

export default function BusinessMonthly() {
  const [f, setF] = useState({ from: '2025-01', to: '', department: '', tl: '', recruiter: '' });
  const [r, setR] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // fromMonth / toMonth: the app checks every "from" / "to" parameter as a full date
  const params = useMemo(() => { const p = {}; Object.entries(f).forEach(([k, v]) => { if (v) p[{ from: 'fromMonth', to: 'toMonth' }[k] || k] = v; }); return p; }, [f]);
  useEffect(() => {
    let live = true;
    setBusy(true);
    api.get('/ats-report-pack/business', { params })
      .then((x) => { if (live) { setR(x.data); setErr(''); } })
      .catch((e) => { if (live) setErr((e.response && e.response.data && e.response.data.error) || 'Could not load the report.'); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [params]);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const cols = r && !r.agreementsShown ? COLS.filter(([k]) => k !== 'agreements') : COLS;
  const byPerson = !!(f.tl || f.recruiter);
  const [ask, setAsk] = useState(null); // the number clicked: { kind, month, row, person, personName }
  // a number that opens its list
  const nb = (v, a) => (v ? <button type="button" className="link-btn" title="Open the list" onClick={() => setAsk(a)}>{Number(v).toLocaleString('en-IN')}</button> : <span className="small-muted">0</span>);

  return (
    <div>
      <div className="jd-filters">
        <label><span>From month</span><input type="month" min="2025-01" value={f.from} onChange={(e) => set('from', e.target.value || '2025-01')} /></label>
        <label><span>To month</span><input type="month" min="2025-01" value={f.to} onChange={(e) => set('to', e.target.value)} /></label>
        <label><span>Department</span><Combo value={f.department} onChange={(e) => set('department', e.target.value)}><option value="">All departments</option>{((r && r.choices.departments) || []).map((d) => <option key={d} value={d}>{d}</option>)}</Combo></label>
        <label><span>Team lead</span><Combo value={f.tl} onChange={(e) => set('tl', e.target.value)}><option value="">All team leads</option>{((r && r.choices.tls) || []).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Combo></label>
        <label><span>Recruiter</span><Combo value={f.recruiter} onChange={(e) => set('recruiter', e.target.value)}><option value="">All recruiters</option>{((r && r.choices.recruiters) || []).map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</Combo></label>
        {Object.entries(f).some(([k, v]) => v && !(k === 'from' && v === '2025-01')) && (
          <button type="button" className="btn btn-sm" onClick={() => setF({ from: '2025-01', to: '', department: '', tl: '', recruiter: '' })}>Clear filters</button>
        )}
      </div>
      {err && <div className="notice red"><span>{err}</span></div>}
      {!r && !err && <div className="small-muted">Loading…</div>}
      {r && (
        <div style={{ display: 'grid', gap: 18, opacity: busy ? 0.6 : 1 }}>
          <p className="small-muted" style={{ margin: 0, maxWidth: '90ch' }}>
            {`${monthWord(r.from)} to ${monthWord(r.to)}. `}
            Selected, joined and dropped count for the recruiter who had the person when it happened, and that recruiter&apos;s team lead at the time (Education by seat: EDU-1 to 5 Team A, EDU-6 to 10 Team B).
            {' '}Joined is the joining date&apos;s month; Dropped is the month of the drop.
            {' '}A requirement counts in the month it came (added, or its first candidate if earlier); open and closed are as of today.
            {byPerson ? ' Agreements belong to the client, so they are not shown with a team lead or recruiter picked; requirements show the ones assigned to them.' : ''}
          </p>

          <div className="card" style={{ padding: 0, overflowX: 'auto' }}>
            <table className="table">
              <thead><tr><th>Department</th>{cols.map(([k, l]) => <th key={k} style={{ textAlign: 'right' }}>{l}</th>)}</tr></thead>
              <tbody>
                {r.byDept.map((d) => <tr key={d.department}><td><b>{d.department}</b></td>{cols.map(([k]) => <td key={k} style={{ textAlign: 'right' }}>{nb(d[k], { kind: k, row: d.department })}</td>)}</tr>)}
              </tbody>
              <tfoot><tr><td><b>All departments</b></td>{cols.map(([k]) => <td key={k} style={{ textAlign: 'right' }}><b>{nb(r.total[k], { kind: k })}</b></td>)}</tr></tfoot>
            </table>
          </div>

          <div className="card" style={{ padding: 0, overflowX: 'auto', maxHeight: 560, overflowY: 'auto' }}>
            <table className="table">
              <thead><tr><th>Month</th><th>Department</th>{cols.map(([k, l]) => <th key={k} style={{ textAlign: 'right' }}>{l}</th>)}</tr></thead>
              <tbody>
                {r.byMonth.map((m) => {
                  const lines = r.rows.filter((x) => x.month === m.month);
                  return [
                    ...lines.map((x, i) => (
                      <tr key={`${m.month}-${x.department}`}>
                        <td>{i === 0 ? <b>{monthWord(m.month)}</b> : ''}</td>
                        <td>{x.department}</td>
                        {cols.map(([k]) => <td key={k} style={{ textAlign: 'right' }}>{nb(x[k], { kind: k, month: m.month, row: x.department })}</td>)}
                      </tr>
                    )),
                    <tr key={`${m.month}-total`} style={{ background: 'var(--bg-soft, rgba(127,127,127,.08))' }}>
                      <td>{lines.length ? '' : <b>{monthWord(m.month)}</b>}</td>
                      <td><b>Month total</b></td>
                      {cols.map(([k]) => <td key={k} style={{ textAlign: 'right' }}><b>{nb(m[k], { kind: k, month: m.month })}</b></td>)}
                    </tr>,
                  ];
                })}
              </tbody>
            </table>
          </div>

          <div className="card" style={{ padding: 0, overflowX: 'auto', maxHeight: 520, overflowY: 'auto' }}>
            <table className="table">
              <thead><tr><th>Recruiter</th><th>Seat now</th><th>Team lead</th><th>Department</th><th style={{ textAlign: 'right' }}>Selected</th><th style={{ textAlign: 'right' }}>Joined</th><th style={{ textAlign: 'right' }}>Dropped</th></tr></thead>
              <tbody>
                {r.recruiters.map((p) => (
                  <tr key={p.key}>
                    <td>{p.name}{p.former ? <span className="small-muted"> (left)</span> : ''}</td>
                    <td>{p.seat || <span className="small-muted">-</span>}</td>
                    <td>{p.tl || <span className="small-muted">-</span>}</td>
                    <td>{p.department}</td>
                    <td style={{ textAlign: 'right' }}>{nb(p.selected, { kind: 'selected', person: p.key, personName: p.name })}</td>
                    <td style={{ textAlign: 'right' }}>{nb(p.joined, { kind: 'joined', person: p.key, personName: p.name })}</td>
                    <td style={{ textAlign: 'right' }}>{nb(p.dropped, { kind: 'dropped', person: p.key, personName: p.name })}</td>
                  </tr>
                ))}
                {!r.recruiters.length && <tr><td colSpan={7} className="small-muted">Nobody selected, joined or dropped in these months.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {ask && <BizList ask={ask} params={params} onClose={() => setAsk(null)} />}
    </div>
  );
}
