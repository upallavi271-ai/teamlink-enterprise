import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import { atsRoleOf } from '../../nav';
import { stageLabel } from '../../atsVocab.js';
import Timeline from '../ats/Timeline.jsx'; // everything that happened, newest first
import { HLink, parseTarget } from '../search/historyOpen.jsx';
import { can } from '../../permissions';
import { MoreNames } from '../ui/More.jsx';
import Story from '../ats/Story.jsx'; // before, now, next, and the buttons to do it (founder 2026-12-11)
import { clientDo } from '../ats/recordRules.js'; // what is pending, what must not be done
import './dashGlance.css';

const ReqWork = lazy(() => import('../ats/DoNext.jsx').then((m) => ({ default: m.ReqWork })));
const ClientWork = lazy(() => import('../ats/DoNext.jsx').then((m) => ({ default: m.ClientWork })));
const wait = <div className="small-muted">Loading…</div>;
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

// ONE CANDIDATE / ONE CLIENT ON THE ATS DASHBOARD (founder 2026-12-09: "filters lo oka candidate name select chesthey current location, preferred
// location, ex, fresher, qualification, joined, selected etc... ivi anni raavali ... oka particular client ni select chesthuntey ahh reqs, location,
// agreement lo terms ... same alaagey dashboard lo ... mottham updates raavali, pin to pin").
// Pick a candidate (the Candidate box) or exactly one client (the Client filter) and the whole picture of that one comes at the top of the
// dashboard: the facts, every requirement / step, then the complete history the History pages already show. Everything is read through the
// same routes the candidate and client pages use, so each login sees only what those pages show it; nothing here writes.

const day = (v) => { if (!v) return ''; const s = String(v); if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return new Date(`${s}T00:00:00`).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); const d = new Date(v); return Number.isNaN(d.getTime()) ? s : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };
const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';

function Facts({ rows, all = false, className = '' }) {
  // all: every row, "Not recorded" for a missing one (the founder's key questions about a candidate always answered)
  const shown = all ? rows.map(([k, v]) => [k, has(v) ? v : 'Not recorded']) : rows.filter(([, v]) => has(v));
  if (!shown.length) return null;
  return (
    <dl className={`dg-facts${className ? ` ${className}` : ''}`}>
      {shown.map(([k, v]) => (
        <div key={k} className="dg-fact"><dt>{k}</dt><dd>{v}</dd></div>
      ))}
    </dl>
  );
}

// ONE PAGE, HEADINGS ONLY (founder 2026-12-11: "One Search, One Open, Everything Visible ... no cards, no tabs"): the parts every record shares.
// Everybody connected to it, with their part in it
function People({ list }) {
  const rows = (list || []).filter(([, v]) => v && v.length);
  if (!rows.length) return null;
  return (
    <>
      <h4 className="dg-h">People</h4>
      <dl className="dg-people">
        {rows.map(([role, names]) => <div key={role}><dt>{role}</dt><dd>{Array.isArray(names) ? <MoreNames names={names} /> : names}</dd></div>)}
      </dl>
    </>
  );
}
// What is pending on it, the late ones first
const ROLE = { BDE: 'client manager (BDE)', HR: 'HR', Recruiter: 'recruiter', 'Team lead': 'team lead', Candidate: 'candidate' };
function Pending({ todo, dont = [] }) {
  if (!todo) return null;
  return (
    <>
      <h4 className="dg-h">What is pending now</h4>
      {!todo.length && <div className="small-muted">Nothing is pending.</div>}
      {todo.length > 0 && (
        <ol className="dg-todo">
          {todo.map((x) => (
            <li key={`${x.text}|${x.name || x.who || ''}|${x.g || ''}`}>
              <b>{x.text}</b>
              <span className="dg-todo-who">{[x.name ? `${x.name}${x.who ? ` (${ROLE[x.who] || x.who})` : ''}` : (ROLE[x.who] || x.who), x.n > 0 && (x.n <= 2 && x.names ? x.names.join(', ') : `${x.n} candidates`)].filter(Boolean).join(' · ')}</span>
              {x.late > 0 && <span className="dg-late">{x.n > 1 ? `${x.late} late` : 'Late'}</span>}
            </li>
          ))}
        </ol>
      )}
      {dont.length > 0 && <ul className="do-dont">{dont.map((t) => <li key={t}>{t}</li>)}</ul>}
    </>
  );
}
const sumLine = (d, one, many) => (d && d.total ? `${d.total} ${d.total === 1 ? one : many}: ${d.groups.map((g) => `${g.n} ${g.label.toLowerCase()}`).join(', ')}` : '');

// ---- THE CANDIDATE BOX: type a name / phone, pick the person -------------------------------------------------------------
export function CandidatePick({ value, onPick }) {
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const ctl = useRef(null);
  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) { setList([]); return undefined; }
    setBusy(true);
    const t = setTimeout(() => {
      if (ctl.current) ctl.current.abort();
      const c = new AbortController();
      ctl.current = c;
      api.get('/ats/history/search', { params: { q: term, mode: 'type' }, signal: c.signal })
        .then((r) => {
          if (c.signal.aborted) return;
          const rows = [];
          ((r.data && r.data.groups) || []).forEach((g) => (g.rows || []).forEach((x) => { const tg = parseTarget(x.to); if (tg.kind === 'candidate' && !rows.some((y) => y.id === tg.id)) rows.push({ id: tg.id, name: x.title || x.name, sub: x.sub || '' }); }));
          setList(rows.slice(0, 12)); setBusy(false);
        })
        .catch(() => { if (!c.signal.aborted) { setList([]); setBusy(false); } });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);
  if (value) {
    return (
      <span className="dg-pick dg-pick-on">
        <span className="dg-pick-l">Candidate</span> <b>{value.name}</b>
        <button type="button" className="link-btn" aria-label="Remove the candidate" onClick={() => onPick(null)}>✕</button>
      </span>
    );
  }
  return (
    <span className="dg-pick">
      <input
        type="search"
        value={q}
        placeholder="Candidate: type a name or phone"
        aria-label="Pick a candidate"
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 200)}
      />
      {open && q.trim().length >= 2 && (
        <span className="dg-pick-list" role="listbox">
          {busy && !list.length && <span className="dg-pick-empty">Searching…</span>}
          {!busy && !list.length && <span className="dg-pick-empty">No candidate found</span>}
          {list.map((x) => (
            <button key={x.id} type="button" role="option" aria-selected="false" className="dg-pick-row" onMouseDown={(e) => e.preventDefault()} onClick={() => { onPick({ id: x.id, name: x.name }); setQ(''); setOpen(false); }}>
              <b>{x.name}</b>{x.sub ? <span className="small-muted"> · {x.sub}</span> : null}
            </button>
          ))}
        </span>
      )}
    </span>
  );
}

// ---- ONE CANDIDATE --------------------------------------------------------------------------------------------------------
const STEP_GROUPS = [
  ['all', 'Requirements', () => true],
  ['process', 'In process', (a) => !['REJECTED', 'JOINED', 'HIRED', 'DROPPED', 'HOLD'].includes(a.stage)],
  ['interview', 'Interviews', (a) => !!a.interviewAt],
  ['selected', 'Selected', (a) => ['SELECTED', 'OFFER', 'OFFERED', 'JOINED', 'HIRED'].includes(a.stage)],
  ['joined', 'Joined', (a) => ['JOINED', 'HIRED'].includes(a.stage) && a.joiningStatus !== 'Dropped' && !/^Left/i.test(String(a.joiningStatus || ''))],
  ['left', 'Dropped / left', (a) => a.joiningStatus === 'Dropped' || /^Left/i.test(String(a.joiningStatus || ''))],
  ['rejected', 'Rejected', (a) => a.stage === 'REJECTED'],
  ['hold', 'On hold', (a) => a.stage === 'HOLD'],
];

// WHICH RECRUITER SENT THIS PROFILE TO WHICH CLIENTS, HOW MANY TIMES (founder 2026-12-10, note 12): one row per recruiter
function WhoSent({ apps, clientOf }) {
  const by = new Map();
  apps.forEach((a) => {
    const k = a.recruiterName || 'Not recorded';
    if (!by.has(k)) by.set(k, []);
    by.get(k).push(a);
  });
  const rows = [...by.entries()].sort((x, y) => y[1].length - x[1].length);
  return (
    <>
      <h4 className="dg-h">Which recruiter, which clients, how many times</h4>
      <div className="tbl-wrap dg-tbl">
        <table>
          <thead><tr><th>Recruiter</th><th>Times</th><th>Clients</th><th>Requirements</th></tr></thead>
          <tbody>
            {rows.map(([name, list]) => {
              const cl = new Map();
              list.forEach((a) => cl.set(clientOf(a), (cl.get(clientOf(a)) || 0) + 1));
              return (
                <tr key={name}>
                  <td><b>{name}</b></td>
                  <td>{list.length}</td>
                  <td><MoreNames names={[...cl.entries()].map(([c, n]) => (n > 1 ? `${c} (${n} times)` : c))} /></td>
                  <td><MoreNames names={list.map((a) => (a.requirement && a.requirement.title) || '—')} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function CandidateGlance({ cand, onClose, onOpenProfile, bare = false }) {
  // a recruiter's own login: every row is theirs, so no Recruiter column (founder 2026-12-10)
  const own = atsRoleOf((useAuth() || {}).user) === 'RECRUITER';
  const [c, setC] = useState(null);
  const [err, setErr] = useState('');
  const [st, setSt] = useState(null);
  const [tick, setTick] = useState(0);
  useEffect(() => { setC(null); setErr(''); setSt(null); }, [cand.id]);
  useEffect(() => {
    api.get(`/candidates/${cand.id}`).then((r) => setC(r.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || (!e.response || e.response.status >= 500 ? 'Could not load just now (the server was busy). Press it again.' : 'This candidate is not open to you.')));
  }, [cand.id, tick]);
  const [recOf, setRecOf] = useState({}); // application -> its recruiter now, the same name on the whole card
  const apps = ((c && c.applications) || []).map((a) => (recOf[a.id] ? { ...a, recruiterName: recOf[a.id] } : a));
  const yrs = c && has(c.experienceYears) ? Number(c.experienceYears) : null;
  const exp = !c ? '' : (yrs > 0 ? `Experienced · ${yrs} year${yrs === 1 ? '' : 's'}` : (yrs === 0 ? 'Fresher' : 'Not recorded'));
  const notice = c && has(c.noticePeriod) ? (/^(immediate|0\b|0 days)/i.test(String(c.noticePeriod)) ? `${c.noticePeriod} (immediate joiner)` : c.noticePeriod) : '';
  const byKey = (k) => apps.filter(STEP_GROUPS.find((g) => g[0] === k)[2]);
  const clientOf = (a) => (a.requirement && a.requirement.client && a.requirement.client.name) || (a.requirement && a.requirement.internal ? 'Internal hiring' : 'a client');
  const clientsOf = (list) => { const names = [...new Set(list.map(clientOf))]; return <MoreNames names={names} />; };
  const inProcess = byKey('process'); const selected = byKey('selected'); const joined = byKey('joined'); const rejected = byKey('rejected');
  const left = byKey('left'); const hold = byKey('hold');
  // an interview counts when it was held: a date in the past and not cancelled / no-show
  const interviewed = apps.filter((a) => a.interviewAt && new Date(a.interviewAt).getTime() <= Date.now() && !['CANCELLED', 'NO_SHOW'].includes(String(a.interviewStatus || '').toUpperCase()));
  return (
    <section className="dg-card" aria-label={`Everything about ${cand.name}`}>
      <header className="dg-head">
        <div>
          <h3>{(c && c.name) || cand.name || 'Candidate'}</h3>
          <div className="small-muted">{sumLine(st, 'requirement', 'requirements') || (st ? 'Not on any requirement yet' : '')}</div>
        </div>
        <div className="dg-head-r">
          {onOpenProfile && <button type="button" className="btn btn-sm" onClick={() => onOpenProfile(cand.id)}>Open profile</button>}
          {onClose && <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>}
        </div>
      </header>
      {err && <div className="notice red">{err}</div>}
      {!c && !err && <div className="small-muted">Loading…</div>}
      {c && (
        <>
          {/* THE KEY ANSWERS FIRST (founder 2026-12-09: how many requirements, fresher or experienced, current / preferred location, which year the
              profile came to us, source, qualification, specialization, designation, notice period, rejected, joinings ...), always shown,
              "Not recorded" when missing. In three short groups, so it reads at one glance (founder 2026-12-10: "neat ga, clear ga, chudaganey
              ardham ayyelaga vundali"). */}
          <div className="dg-groups">
            <div className="dg-group">
              <h4 className="dg-h">With our clients</h4>
              <Facts
                all
                rows={[
                  ['Requirements', `${apps.length} requirement${apps.length === 1 ? '' : 's'}${apps.length ? ` · ${new Set(apps.map((a) => a.requirement && a.requirement.client && a.requirement.client.name).filter(Boolean)).size} client(s)` : ''}`],
                  ['In process now', inProcess.length ? <>{inProcess.length} · {clientsOf(inProcess)}</> : 'None'],
                  ['Interviews attended', interviewed.length ? <>{interviewed.length} · {clientsOf(interviewed)}</> : 'None'],
                  ['Selected', selected.length ? <>{selected.length} · {clientsOf(selected)}</> : 'None'],
                  ['Joined', joined.length ? joined.map((a) => `${clientOf(a)}${a.joiningDate ? ` (${day(a.joiningDate)})` : ''}`).join(' · ') : 'Not joined'],
                  ['Rejected', rejected.length ? <>{rejected.length} time{rejected.length === 1 ? '' : 's'} · {clientsOf(rejected)}</> : 'Never'],
                  ['Dropped / left', left.length ? <>{left.length} · {clientsOf(left)}</> : 'None'],
                  ['On hold', hold.length ? <>{hold.length} · {clientsOf(hold)}</> : 'None'],
                ]}
              />
            </div>
            <div className="dg-group">
              <h4 className="dg-h">About the person</h4>
              <Facts
                all
                rows={[
                  ['Fresher / experienced', exp === 'Not recorded' ? '' : exp], ['Qualification', c.education],
                  ['Specialization', [c.specialization, c.superSpecialization].filter(has).join(' · ')], ['Designation', c.currentDesignation],
                  ['Current location', c.location], ['Preferred location', c.preferredLocation],
                ]}
              />
              <Facts rows={[['Current company', c.currentCompany], ['Institute', [c.institute, c.passingYear].filter(has).join(' · ')], ['Phone', c.phone], ['Email', c.email], ['Skills', c.skills]]} />
            </div>
            <div className="dg-group">
              <h4 className="dg-h">Notice, pay and source</h4>
              <Facts all rows={[['Notice period', notice], ['Source', c.source], ['Profile came to us', c.createdAt ? `${new Date(c.createdAt).getFullYear()} · ${day(c.createdAt)}` : '']]} />
              <Facts rows={[['Current salary', c.currentSalary], ['Expected salary', c.expectedSalary], ['Employment type wanted', c.preferredEmploymentType], ['Work mode wanted', c.preferredWorkMode]]} />
            </div>
          </div>
          <People list={st && st.people} />
          <h4 className="dg-h">Requirements: what happened, now, and what to do next</h4>
          <Story plain kind="candidate" id={cand.id} onData={setSt} onWork={() => setTick((n) => n + 1)} onRows={(rows) => setRecOf((m) => ({ ...m, ...Object.fromEntries(rows.filter((r) => r.recruiter).map((r) => [r.id, r.recruiter])) }))} />
          {!own && apps.length > 1 && <WhoSent apps={apps} clientOf={clientOf} />}
          <h4 className="dg-h">Everything that happened, newest first</h4>
          <Timeline kind="candidate" id={cand.id} refresh={tick} />
        </>
      )}
    </section>
  );
}

// ---- ONE CLIENT -----------------------------------------------------------------------------------------------------------
function ClientGlance({ clientId, onClose, bare = false }) {
  const [cl, setCl] = useState(null);
  const [ov, setOv] = useState(null);
  const [cts, setCts] = useState(null); // the client's contact people (founder 2026-12-12 "contact numbers kuda kaavali kadha")
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [reqOpen, setReqOpen] = useState(''); // a requirement pressed in the table: its candidates and its buttons, under it
  // a Candidates / Joined number pressed: those people, under the row (founder 2026-12-12, "ee numbers medha click chestehy, open avvali")
  const [numOpen, setNumOpen] = useState('');
  useEffect(() => { setCl(null); setOv(null); setSt(null); setErr(''); setReqOpen(''); setNumOpen(''); }, [clientId]);
  useEffect(() => {
    api.get(`/clients/${clientId}`).then((r) => setCl(r.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || (!e.response || e.response.status >= 500 ? 'Could not load just now (the server was busy). Press it again.' : 'This client is not open to you.')));
    api.get(`/clients/${clientId}/overview`).then((r) => setOv(r.data)).catch(() => setOv({}));
    // numbers and mail ids come only to the logins allowed them (utils/clientContactSeers.js); everyone else gets the names
    api.get(`/ats-clients/clients/${clientId}/contacts`).then((r) => setCts((r.data && r.data.rows) || [])).catch(() => setCts([]));
  }, [clientId, tick]);
  const again = () => setTick((n) => n + 1);
  const reqs = (ov && ov.requirements) || [];
  const apps = (ov && ov.candidates) || [];
  const joinedRows = (ov && ov.joinings) || apps.filter((a) => ['JOINED', 'HIRED'].includes(a.stage));
  const joinedIds = new Set(joinedRows.map((a) => a.id));
  const isLive = (r) => (r.live !== undefined ? r.live : ['OPEN', 'RECRUITER_ASSIGNED', 'SOURCING', 'CANDIDATES_AVAILABLE'].includes(r.status));
  const live = reqs.filter(isLive);
  const livePositions = live.reduce((n, r) => n + (Number(r.openings) || 0), 0);
  const list = [...live, ...reqs.filter((r) => !isLive(r))];
  const [allReqs, setAllReqs] = useState(false);
  const numBtn = (rid, what, n) => (n > 0
    ? <button type="button" className="link-btn" style={{ color: 'var(--accent, #1d4ed8)', textDecoration: 'underline', fontWeight: 600 }} aria-expanded={numOpen === `${rid}|${what}`} title="See them" onClick={() => setNumOpen(numOpen === `${rid}|${what}` ? '' : `${rid}|${what}`)}>{n}</button>
    : n);
  const where = cl ? [cl.houseNumber, cl.street, cl.area, cl.landmark, cl.location, cl.state, cl.pincode].filter(has).join(', ') : '';
  const pct = (v) => (has(v) ? `${v}%` : '');
  const person = (n, d, p, m) => (has(n) ? [[n, has(d) && `(${d})`].filter(Boolean).join(' '), p, m].filter(has).join(' · ') : '');
  const plan = cl ? clientDo(cl, st ? st.openReqs : null, todayIst()) : { todo: [], dont: [] };
  const team = st && st.people ? st.people : [];
  return (
    <section className="dg-card" aria-label="Everything about this client">
      <header className="dg-head">
        <div>
          <h3>{(cl && cl.name) || 'Client'}</h3>
          {cl && <div className="small-muted">{[cl.status, cl.agreementStatus && `Agreement ${String(cl.agreementStatus).replace(/_/g, ' ').toLowerCase()}`, ov && `${live.length} open requirement${live.length === 1 ? '' : 's'}`, sumLine(st, 'candidate', 'candidates')].filter(has).join(' · ')}</div>}
        </div>
        <div className="dg-head-r">
          {!bare && <Link className="btn btn-sm" to={`/clients/${clientId}`}>Open client page</Link>}
          {onClose && <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>}
        </div>
      </header>
      {err && <div className="notice red">{err}</div>}
      {!cl && !err && <div className="small-muted">Loading…</div>}
      {cl && (
        <>
          <h4 className="dg-h">About the client</h4>
          <Facts rows={[['Code', cl.clientCode], ['Department', cl.ownerDepartment], ['Type', [cl.clientType, cl.industry].filter(has).join(' · ')], ['Location', where], ['Account manager', cl.accountManager]]} />
          <People list={[
            ...(cts && cts.length ? [...new Set(cts.map((x) => x.role || 'Other'))].map((role) => [role === 'Other' ? 'Contact' : `Contact (${role})`, cts.filter((x) => (x.role || 'Other') === role).map((x) => person(x.name || x.email || x.phone, x.designation, x.name ? x.phone : '', x.name ? x.email : '')).filter(has)]) : [
              ['Contact', [person(cl.contactName, cl.contactDesignation, cl.contactPhone, cl.contactEmail), person(cl.secondaryContactName, cl.secondaryContactDesignation, cl.secondaryContactPhone, cl.secondaryContactEmail)].filter(has)],
              ['Hiring contact', [person(cl.recruitmentContactName, cl.recruitmentContactDesignation, cl.recruitmentContactPhone, cl.recruitmentContactEmail)].filter(has)],
              ['Billing contact', [person(cl.billingContactName, cl.billingContactDesignation, cl.billingContactPhone, cl.billingContactEmail)].filter(has)],
            ]),
            ...(team.some(([r]) => /BDE/.test(r)) || !has(cl.bdeOwner) ? [] : [['Client manager (BDE)', [cl.bdeOwner]]]),
            ...team,
            ['Signed the agreement', [has(cl.agreementSignedBy) && `${cl.agreementSignedBy}${has(cl.agreementSignedByTitle) ? ` (${cl.agreementSignedByTitle})` : ''}, for the client`, has(cl.agreementCompanySignedBy) && `${cl.agreementCompanySignedBy}, for TeamLink`].filter(Boolean)],
          ]}
          />
          <h4 className="dg-h" data-at="agreement">Agreement and new work</h4>
          <Facts rows={[
            ['Agreement', [cl.agreementId, cl.agreementStatus && String(cl.agreementStatus).replace(/_/g, ' ').toLowerCase()].filter(has).join(' · ')],
            ['Sent on', cl.agreementSentAt && day(cl.agreementSentAt)], ['Signed on', cl.agreementSignedAt && day(cl.agreementSignedAt)],
            ['From', cl.agreementStart && day(cl.agreementStart)], ['Ends on', cl.agreementEnd && day(cl.agreementEnd)],
            ['Fee in the agreement', pct(cl.agreementFeePercent)], ['Payment terms', cl.paymentTerms], ['Payment due', cl.paymentDue],
            ['Replacement / guarantee', cl.guaranteePeriod], ['Invoice raised on', cl.invoiceTrigger], ['GST', pct(cl.gstPercent)], ['TDS', pct(cl.tdsPercent)],
            ['Notes on terms', cl.commercialNotes],
          ]}
          />
          <Suspense fallback={wait}><ClientWork clientId={clientId} cl={cl} onChanged={again} /></Suspense>
          <Pending todo={st ? [...plan.todo, ...st.todo] : null} dont={plan.dont} />
          {ov && <h4 className="dg-h">Requirements <span className="small-muted">{`${reqs.length} in all · ${live.length} open (${livePositions} position${livePositions === 1 ? '' : 's'}) · ${reqs.length - live.length} closed`}</span></h4>}
          {list.length > 0 && (
            <div className="tbl-wrap dg-tbl">
              <table>
                <thead><tr><th>Requirement</th><th>Status</th><th>Positions</th><th>Location</th><th>Recruiter</th><th>Candidates</th><th>Joined</th><th>Opened</th><th>Action</th></tr></thead>
                <tbody>
                  {(allReqs ? list : list.slice(0, 12)).map((r) => {
                    const mine = apps.filter((a) => (a.requirementId || (a.requirement && a.requirement.id)) === r.id);
                    const on = reqOpen === r.id;
                    const busy = mine.filter((a) => !['REJECTED', 'JOINED', 'HIRED', 'HOLD'].includes(a.stage)).length;
                    return (
                      <Fragment key={r.id}>
                        <tr className={on ? 'is-open' : ''}>
                          <td><HLink to={`/requirements/${r.id}?tab=history`}>{r.title}</HLink>{r.reqCode ? <div className="small-muted">{r.reqCode}</div> : null}</td>
                          <td>{r.status ? (isLive(r) ? 'Open' : String(r.status).replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase())) : '—'}</td>
                          <td>{r.openings ?? '—'}</td>
                          <td>{r.location || '—'}</td>
                          <td>{(r.recruiters && r.recruiters.length ? r.recruiters.join(', ') : r.recruiterName) || '—'}</td>
                          <td>{numBtn(r.id, 'all', mine.length)}</td>
                          <td>{numBtn(r.id, 'join', mine.filter((a) => joinedIds.has(a.id)).length)}</td>
                          <td>{day(r.createdAt)}</td>
                          <td><button type="button" className="btn btn-sm" aria-expanded={on} onClick={() => setReqOpen(on ? '' : r.id)}>{on ? 'Close' : 'Work on it'}</button></td>
                        </tr>
                        {numOpen.startsWith(`${r.id}|`) && (() => {
                          const who = numOpen.endsWith('|join') ? mine.filter((a) => joinedIds.has(a.id)) : mine;
                          return (
                            <tr className="st-work"><td colSpan={9}>
                              <div className="small-muted" style={{ margin: '2px 0 6px' }}>{`${r.title}: ${numOpen.endsWith('|join') ? 'joined' : 'candidates'} (${who.length})`}</div>
                              <table className="dg-sub"><thead><tr><th>Candidate</th><th>Step</th><th>Added</th></tr></thead>
                                <tbody>{who.map((a) => (
                                  <tr key={a.id}>
                                    <td>{(() => { const nm = a.candidateName || (a.candidate && a.candidate.name) || 'Candidate'; return a.candidateId ? <HLink to={`/ats/history/candidate/${a.candidateId}`}>{nm}</HLink> : nm; })()}</td>
                                    <td>{stageLabel(a.stage) || a.stage}</td>
                                    <td>{day(a.createdAt)}</td>
                                  </tr>
                                ))}</tbody>
                              </table>
                            </td></tr>
                          );
                        })()}
                        {on && (
                          <tr className="st-work"><td colSpan={9}>
                            <Suspense fallback={wait}><ReqWork requirementId={r.id} inProcess={busy} onChanged={again} /></Suspense>
                            <Story plain kind="requirement" id={r.id} onWork={again} />
                          </td></tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {list.length > 12 && <button type="button" className="btn btn-sm" onClick={() => setAllReqs(!allReqs)}>{allReqs ? 'Show fewer' : `Show all ${list.length} requirements`}</button>}
          <h4 className="dg-h">Candidates: what happened, now, and what to do next</h4>
          <Story kind="client" id={clientId} onData={setSt} onWork={again} refresh={tick} />
          <h4 className="dg-h">Everything that happened, newest first</h4>
          <Timeline kind="client" id={clientId} refresh={tick} />
        </>
      )}
    </section>
  );
}

// ---- ONE REQUIREMENT ------------------------------------------------------------------------------------------------------
// (founder 2026-12-10: "client & req select chesthey ahh req related candidates andharu raavali - reject ayina, process lo vunna, select lo vunna, join ayina")
function ReqGlance({ requirementId, onClose, bare = false }) {
  const seesClient = can((useAuth() || {}).user, 'ats', 'clients', 'Client List', 'view');
  const [r, setR] = useState(null);
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => { setR(null); setSt(null); setErr(''); }, [requirementId]);
  useEffect(() => {
    api.get(`/requirements/${requirementId}`).then((x) => setR(x.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || (!e.response || e.response.status >= 500 ? 'Could not load just now (the server was busy). Press it again.' : 'This requirement is not open to you.')));
  }, [requirementId, tick]);
  const again = () => setTick((n) => n + 1);
  const busy = st ? st.groups.filter((g) => !['rejected', 'joined', 'left', 'notint', 'hold'].includes(g.key)).reduce((n, g) => n + g.n, 0) : 0;
  const word = r ? ({ CLOSED: 'Closed', ON_HOLD: 'On hold', DRAFT: 'Not open yet', AGREEMENT_CHECK: 'Waiting for the agreement' }[r.status] || 'Open') : '';
  return (
    <section className="dg-card" aria-label="Everything about this requirement">
      <header className="dg-head">
        <div>
          <h3>{r ? `${r.reqCode ? `${r.reqCode} · ` : ''}${r.title}` : 'Requirement'}</h3>
          {r && <div className="small-muted">{[word, (r.client && r.client.name) || (r.internal ? 'TeamLink (internal)' : ''), r.department, sumLine(st, 'candidate', 'candidates')].filter(has).join(' · ')}</div>}
        </div>
        <div className="dg-head-r">
          {!bare && <Link className="btn btn-sm" to={`/requirements/${requirementId}`}>Open requirement</Link>}
          {onClose && <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>}
        </div>
      </header>
      {err && <div className="notice red">{err}</div>}
      {r && (
        <>
          <h4 className="dg-h">About the requirement</h4>
          <Facts rows={[
            ['Client', r.client && r.clientId ? (seesClient ? <HLink to={`/clients/${r.clientId}?tab=history`}>{r.client.name}</HLink> : r.client.name) : ''], ['Openings', r.openings], ['Filled', r.filled], ['Location', r.location],
            ['Qualification', r.education], ['Experience', r.experience], ['Salary', r.salary], ['Notice period', r.noticePeriodMax], ['Skills', r.skills],
            ['Opened on', day(r.createdAt)], ['Last date', r.targetDate || r.closingDate ? day(r.targetDate || r.closingDate) : ''],
          ]}
          />
        </>
      )}
      <People list={st && st.people.filter(([k]) => k !== 'Client')} />
      {r && <><h4 className="dg-h">Work on this requirement</h4><Suspense fallback={wait}><ReqWork requirementId={requirementId} inProcess={busy} onChanged={again} /></Suspense></>}
      <Pending todo={st ? st.todo : null} />
      <h4 className="dg-h">Candidates: what happened, now, and what to do next</h4>
      <Story plain kind="requirement" id={requirementId} onData={setSt} onWork={again} refresh={tick} />
      <h4 className="dg-h">Everything that happened, newest first</h4>
      <Timeline kind="requirement" id={requirementId} refresh={tick} />
    </section>
  );
}

// one of them, opened inside the row that was pressed (HomeDrill.jsx)
export function GlanceOne({ kind, id, name, onClose, onOpenProfile, bare = false, focus = '' }) {
  // a search row (an interview, a joining, a follow-up, the agreement) opens the record at that line
  useEffect(() => {
    if (!focus) return undefined;
    let n = 0;
    const m = /^[a-z]+-(.+)$/.exec(focus);
    const look = setInterval(() => {
      n += 1;
      const el = document.querySelector(focus === 'agreement' ? '[data-at="agreement"]' : m ? `.hxd-body [data-app="${CSS.escape(m[1])}"]` : 'none');
      if (el) { el.classList.add('hx-focus'); el.scrollIntoView({ block: 'center' }); }
      if (el || n > 24) clearInterval(look);
    }, 400);
    return () => clearInterval(look);
  }, [focus, id]);

  if (kind === 'candidate') return <CandidateGlance cand={{ id, name }} onClose={onClose} onOpenProfile={onOpenProfile} bare={bare} />;
  if (kind === 'requirement') return <ReqGlance requirementId={id} onClose={onClose} bare={bare} />;
  return <ClientGlance clientId={id} onClose={onClose} bare={bare} />;
}

// Neat: a picked requirement is the more exact answer, so its box stands in for its client's.
export default function DashGlance({ cand, clientId, requirementId, onCloseCand, onCloseClient, onCloseReq, onOpenProfile }) {
  if (!cand && !clientId && !requirementId) return null;
  return (
    <div className="dg-wrap">
      {cand && <CandidateGlance cand={cand} onClose={onCloseCand} onOpenProfile={onOpenProfile} />}
      {requirementId && <ReqGlance requirementId={requirementId} onClose={onCloseReq} />}
      {clientId && !requirementId && <ClientGlance clientId={clientId} onClose={onCloseClient} />}
    </div>
  );
}
