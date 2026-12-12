import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import MultiSelect, { csvToList } from '../ats/MultiSelect.jsx';
import { ExportButtons } from '../dashboard/ListBox.jsx';
import '../dashboard/dayReport.css'; // the status pill

// THE CANDIDATES OF THE RECRUITER PICKED ON THE CLIENTS PAGE, under their requirements (founder 2026-12-11: "thanaki kindha candidates list filter kuda
// ravali ... unique profiles, repeated, thana joinings, rejecteds, droppeds, replacements"). backend utils/recruiterCandidates.js: the dashboard's rules.
const PAGE = 50;
const again = (r) => !!(r.same && (r.same.again || []).length); // the same profile sent again to the same client (2026-12-11)
const TABS = [
  ['all', 'All', () => true],
  ['unique', 'Unique profiles', (r) => !r.same || (r.same.n < 2 && !again(r))],
  ['same', 'Same client again', (r) => again(r)],
  ['repeat', 'Multiple clients', (r) => !!r.same && r.same.n > 1],
  ['proc', 'In process', (r) => r.live],
  ['selected', 'Selected', (r) => r.selected],
  ['joined', 'Joined', (r) => r.joined],
  ['rejected', 'Rejected', (r) => r.rejected],
  ['dropped', 'Dropped', (r) => !!r.dropped],
  ['repl', 'Replacements', (r) => !!r.repl],
];
const FILTERS = [['Client', (r) => r.client], ['Requirement', (r) => [r.code, r.job].filter(Boolean).join(' · ')], ['Status', (r) => r.step]];
const day = (v) => (v ? new Date(`${v}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '');
// the last column: what the tab is about
const MORE = {
  joined: ['Joined on', (r) => day(r.joinedOn) || 'Date not given'],
  rejected: ['Rejected on', (r) => day(r.rejectedOn)],
  dropped: ['Dropped', (r) => [r.dropped, r.droppedOn ? day(r.droppedOn) : 'date not recorded', r.why].filter(Boolean).join(' · ')],
  repl: ['Replacement', (r) => [r.repl, r.droppedOn ? `left ${day(r.droppedOn)}` : ''].filter(Boolean).join(' · ')],
};
const tone = (v) => (/reject|drop/i.test(v) ? 'bad' : /select|join|offer/i.test(v) ? 'ok' : 'wait');
const sameWord = (r) => [r.same && r.same.n > 1 ? `Multiple clients, ${r.same.n}` : '', again(r) ? 'Same client again' : ''].filter(Boolean).join(' · ') || 'Unique';
// people, not rows: one candidate on three requirements is one profile
const people = (list) => new Set(list.map((r) => r.candidateId)).size;

// keep = which clients and requirements the page's own filters leave
export default function RecruiterCandidates({ who, keep }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('all');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState({});
  const [page, setPage] = useState(1);
  useEffect(() => {
    let alive = true;
    setD(null); setError(''); setTab('all'); setQ(''); setPicked({}); setPage(1);
    api.get('/dashboard/ats/home/recruiter-candidates', { params: { recruiter: who } })
      .then((r) => { if (alive) setD(r.data); })
      .catch((e) => { if (alive) setError((e.response && e.response.data && e.response.data.error) || 'The candidates could not be loaded.'); });
    return () => { alive = false; };
  }, [who]);
  const names = csvToList(who).join(', ');
  const rows = d ? d.rows.filter(keep) : [];
  const words = q.trim().toLowerCase();
  const fits = (r, skip) => FILTERS.every(([h, of]) => h === skip || !picked[h] || csvToList(picked[h]).includes(of(r)))
    && (!words || `${r.name} ${r.client} ${r.code} ${r.job} ${r.step}`.toLowerCase().includes(words));
  const test = TABS.find(([k]) => k === tab)[2];
  const open = rows.filter((r) => fits(r));
  const list = open.filter(test);
  const optionsOf = (h, of) => {
    const m = new Map();
    rows.filter((r) => fits(r, h) && test(r)).forEach((r) => { const v = of(r); if (v) m.set(v, (m.get(v) || 0) + 1); });
    return [...m].sort((a, b) => b[1] - a[1]).map(([value, count]) => ({ value, label: value, count }));
  };
  const many = csvToList(who).length > 1;
  const more = MORE[tab] || ['Added on', (r) => day(r.added)];
  const last = Math.max(1, Math.ceil(list.length / PAGE));
  const at = Math.min(page, last);
  const head = ['Candidate', 'Profile', 'Requirement', 'Client', ...(many ? ['Recruiter'] : []), 'Status', more[0]];
  const cells = (r) => [r.name, sameWord(r), [r.code, r.job].filter(Boolean).join(' · '), r.client, ...(many ? [r.by] : []), r.step, more[1](r)];
  const any = !!words || Object.values(picked).some(Boolean);
  return (
    <div className="card section" style={{ margin: '0 0 12px' }} aria-label="Candidates of the recruiter picked">
      <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
        <h3 style={{ margin: 0, fontSize: 15 }}>{`Candidates of ${names}`}</h3>
        {d && <span className="small-muted">{`${people(rows)} candidates · ${rows.length} times put on a requirement`}</span>}
        <span style={{ flex: 1 }} />
        {list.length > 0 && <ExportButtons title={`${names} - ${TABS.find(([k]) => k === tab)[1]}`} head={head} rows={list.map((r) => ({ key: r.id, cells: cells(r) }))} />}
      </div>
      {error && <div className="small-muted">{error}</div>}
      {!d && !error && <div className="small-muted">Loading the candidates…</div>}
      {d && !rows.length && <div className="small-muted">No candidate of this recruiter yet.</div>}
      {d && rows.length > 0 && (
        <>
          <div className="iv4-seg" role="tablist" aria-label="Which candidates" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
            {TABS.map(([k, l, f]) => {
              const these = open.filter(f);
              return <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? 'is-on' : ''} onClick={() => { setTab(k); setPage(1); }}>{`${l} (${people(these)})`}</button>;
            })}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 8 }}>
            <input className="input" style={{ maxWidth: 260 }} value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="Search name, client, requirement" aria-label="Search these candidates" />
            {FILTERS.map(([h, of]) => <MultiSelect key={h} label={h} value={picked[h] || ''} onChange={(v) => { setPicked((p) => ({ ...p, [h]: v })); setPage(1); }} options={optionsOf(h, of)} allLabel="All" />)}
            {any && <button type="button" className="btn btn-sm" onClick={() => { setQ(''); setPicked({}); setPage(1); }}>Clear</button>}
          </div>
          {!list.length ? <div className="small-muted">No candidate here.</div> : (
            <div className="tbl-wrap" style={{ maxHeight: 460, overflow: 'auto' }}>
              <table>
                <thead><tr>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead>
                <tbody>
                  {list.slice((at - 1) * PAGE, at * PAGE).map((r) => (
                    <tr key={r.id}>
                      <td><Link to={`/candidates/${r.candidateId}`}><b>{r.name}</b></Link></td>
                      <td>{sameWord(r)}{r.same && r.same.n > 1 && r.same.others && r.same.others.length > 0 && <div className="small-muted">{`Also ${r.same.others.join(', ')}`}</div>}</td>
                      <td>{r.job}{r.code && <div className="small-muted">{r.code}</div>}</td>
                      <td>{r.client}</td>
                      {many && <td>{r.by}</td>}
                      <td><span className={`rp-pill ${tone(r.step)}`}>{r.step}</span></td>
                      <td>{more[1](r) || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {list.length > PAGE && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}>
              <span className="small-muted">{`Showing ${(at - 1) * PAGE + 1}–${Math.min(list.length, at * PAGE)} of ${list.length}`}</span>
              <button type="button" className="btn btn-sm" disabled={at <= 1} onClick={() => setPage(at - 1)}>‹ Back</button>
              <button type="button" className="btn btn-sm" disabled={at >= last} onClick={() => setPage(at + 1)}>Next ›</button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
