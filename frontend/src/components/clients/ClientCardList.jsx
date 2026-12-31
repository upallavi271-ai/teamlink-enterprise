import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { stepOf, stepClass, interviewStatusLabel } from '../../atsVocab';
import { JobStatusChip } from '../jobs/reqStatus.jsx';
import StatusChip from '../ui/StatusChip.jsx';

// THE LIST BEHIND A CARD OF THE CLIENT'S HEADER (founder 2026-12-10: "veeti meedha click chesinappudu akkadey open avvali"): opens right under the
// cards, whatever tab is open; pressing the card again (or Close) folds it. The people are the ones the card counts (overview `cards`).
const SHOW = 15;
const dmy = (iso) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || '')); return m ? `${Number(m[3])} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m[2]) - 1]} ${m[1]}` : ''; };
const istDay = (v) => { if (!v) return ''; const d = new Date(v); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }); };
const person = (id, name) => (id ? <Link to={`/candidates/${id}`}><b>{name || '—'}</b></Link> : (name || '—'));
const requirement = (a) => (a.requirementId ? <Link to={`/requirements/${a.requirementId}`}>{a.requirementTitle || a.requirementCode}</Link> : '—');
const reqCell = (a) => <>{requirement(a)}{a.requirementCode && a.requirementTitle ? <span className="clrel-sub">{a.requirementCode}</span> : null}</>;
const step = (a) => <span className={`status ${stepClass(a)}`}>{stepOf(a)}</span>;
const recruiter = (a) => a.recruiterName || '—';
const joining = (a) => (['JOINED', 'HIRED'].includes(a.stage) ? (dmy(a.joinedDay || a.joiningDate) || 'Not recorded') : (dmy(a.joiningDate) ? `${dmy(a.joiningDate)} (planned)` : '—'));
const interview = (a) => dmy(istDay(a.interviewAt)) || '—';

const NAME = ['Name', (a) => person(a.candidateId, a.candidateName)];
const REQ = ['Requirement', reqCell];
const REC = ['Recruiter', recruiter];
const STEP = ['Status', step];
const KINDS = {
  req: {
    title: 'Open requirements', unit: 'requirement',
    cols: [['Requirement', (r) => <><Link to={`/requirements/${r.id}`}><b>{r.title}</b></Link><span className="clrel-sub">{r.reqCode}</span></>], ['Openings', (r) => r.openings || 1], ['Filled', (r) => (r.filled ? r.filled : 'None yet')],
      ['Recruiters', (r) => <>{(r.recruiters || []).join(', ') || 'Needs a recruiter'}{(r.tlNames && r.tlNames.length) || r.tlName ? <span className="clrel-sub">{`TL ${r.tlNames && r.tlNames.length ? r.tlNames.join(', ') : r.tlName}`}</span> : null}</>],
      ['Opened', (r) => dmy((r.openClose && r.openClose.opened) || r.createdAt) || '—'], ['Status', (r) => (r.displayStatus ? <JobStatusChip status={r.displayStatus} /> : r.status)]],
    words: (r) => `${r.title} ${r.reqCode} ${(r.recruiters || []).join(' ')}`,
  },
  sub: { title: 'People sent', unit: 'person', cols: [NAME, REQ, REC, STEP, ['Interview', interview], ['Joining date', joining]] },
  int: { title: 'Interviews', unit: 'person', cols: [NAME, REQ, REC, ['Interview date', interview], ['Round', (a) => a.interviewRound || '—'], ['Interview status', (a) => <>{a.interviewStatus ? <StatusChip status={interviewStatusLabel(a.interviewStatus, a.stage)} /> : '—'}{a.interviewResult ? <span className="clrel-sub">{a.interviewResult}</span> : null}</>], STEP] },
  sel: { title: 'Selected', unit: 'person', cols: [NAME, REQ, REC, STEP, ['Joining date', joining]] },
  join: { title: 'Joined', unit: 'person', cols: [NAME, REQ, REC, ['Joined on', joining]] },
  repl: {
    title: 'Replacements', unit: 'case',
    cols: [['Left', (r) => person(r.candidateId, r.candidateName)], REQ, ['Joined on', (r) => dmy(r.joinedOn) || 'Not recorded'], ['Left on', (r) => dmy(r.leftOn) || 'Not recorded'], ['Why', (r) => r.reason || '—'],
      ['Case', (r) => <StatusChip status={r.caseStatus} tone={r.caseStatus === 'Replacement due' ? 'red' : r.caseStatus === 'Replaced' ? 'green' : 'amber'} />], ['Replaced by', (r) => (r.replacementName ? person(r.replacementId, r.replacementName) : 'Not yet')]],
    words: (r) => `${r.candidateName} ${r.replacementName || ''} ${r.requirementCode || ''} ${r.requirementTitle || ''}`,
  },
};
const PLURAL = { requirement: 'requirements', person: 'people', case: 'cases' };

export default function ClientCardList({ kind, data, onClose }) {
  const [q, setQ] = useState('');
  const [all, setAll] = useState(false);
  useEffect(() => { setQ(''); setAll(false); }, [kind]);
  const k = KINDS[kind];
  if (!k) return null;
  const cards = data.cards || {};
  const pick = (ids) => { const want = new Set(ids || []); return (data.candidates || []).filter((a) => want.has(a.id)); };
  const rows = kind === 'req' ? (data.requirements || []).filter((r) => r.live) : kind === 'repl' ? (data.replacementCases || [])
    : pick({ sub: cards.sent, int: cards.interviews, sel: cards.selected, join: cards.joined }[kind]);
  const words = k.words || ((a) => `${a.candidateName || ''} ${a.requirementCode || ''} ${a.requirementTitle || ''} ${a.recruiterName || ''}`);
  const term = q.trim().toLowerCase();
  const list = term ? rows.filter((r) => words(r).toLowerCase().includes(term)) : rows;
  const shown = all ? list : list.slice(0, SHOW);
  return (
    <section className="clcard-list" aria-label={k.title}>
      <header>
        <h3>{`${k.title} (${rows.length})`}</h3>
        {rows.length > 5 && <input type="search" value={q} onChange={(e) => { setQ(e.target.value); setAll(false); }} placeholder={kind === 'req' ? 'Search these requirements' : 'Search name or requirement'} aria-label={`Search ${k.title}`} />}
        <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>
      </header>
      {!list.length ? <div className="small-muted clcard-none">{term ? 'Nobody matches this search.' : 'Nothing here.'}</div> : (
        <div className="tbl-wrap">
          <table>
            <thead><tr>{k.cols.map(([h]) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{shown.map((r) => <tr key={r.id}>{k.cols.map(([h, cell]) => <td key={h}>{cell(r)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {list.length > SHOW && <button type="button" className="btn btn-sm clcard-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${list.length} ${list.length === 1 ? k.unit : PLURAL[k.unit]}`}</button>}
    </section>
  );
}
