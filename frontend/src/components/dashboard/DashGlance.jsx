import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { stageLabel } from '../../atsVocab.js';
import CandidateHistory from '../ats/CandidateHistory.jsx';
import ClientHistory from '../ats/ClientHistory.jsx';
import { parseTarget } from '../search/historyOpen.jsx';
import './dashGlance.css';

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

function Counts({ items, onPick, picked }) {
  return (
    <div className="dg-counts">
      {items.map((x) => (
        <button key={x.key} type="button" className={`dg-count${picked === x.key ? ' on' : ''}${x.value ? '' : ' zero'}`} onClick={() => onPick(picked === x.key ? '' : x.key)} disabled={!x.value}>
          <span className="dg-count-n">{x.value}</span>
          <span className="dg-count-l">{x.label}</span>
        </button>
      ))}
    </div>
  );
}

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

function CandidateGlance({ cand, onClose, onOpenProfile }) {
  const [c, setC] = useState(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState('');
  useEffect(() => {
    setC(null); setErr(''); setPick('');
    api.get(`/candidates/${cand.id}`).then((r) => setC(r.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'This candidate is not open to you.'));
  }, [cand.id]);
  const apps = (c && c.applications) || [];
  const yrs = c && has(c.experienceYears) ? Number(c.experienceYears) : null;
  const exp = !c ? '' : (yrs > 0 ? `Experienced · ${yrs} year${yrs === 1 ? '' : 's'}` : (yrs === 0 ? 'Fresher' : 'Not recorded'));
  const notice = c && has(c.noticePeriod) ? (/^(immediate|0\b|0 days)/i.test(String(c.noticePeriod)) ? `${c.noticePeriod} (immediate joiner)` : c.noticePeriod) : '';
  const counts = STEP_GROUPS.map(([key, label, fn]) => ({ key, label, value: apps.filter(fn).length }));
  const byKey = (k) => apps.filter(STEP_GROUPS.find((g) => g[0] === k)[2]);
  const clientOf = (a) => (a.requirement && a.requirement.client && a.requirement.client.name) || (a.requirement && a.requirement.internal ? 'Internal hiring' : 'a client');
  const clientsOf = (list) => { const names = [...new Set(list.map(clientOf))]; return names.slice(0, 6).join(', ') + (names.length > 6 ? ` +${names.length - 6} more` : ''); };
  const inProcess = byKey('process'); const selected = byKey('selected'); const joined = byKey('joined'); const rejected = byKey('rejected');
  const left = byKey('left'); const hold = byKey('hold');
  // an interview counts when it was held: a date in the past and not cancelled / no-show
  const interviewed = apps.filter((a) => a.interviewAt && new Date(a.interviewAt).getTime() <= Date.now() && !['CANCELLED', 'NO_SHOW'].includes(String(a.interviewStatus || '').toUpperCase()));
  const group = STEP_GROUPS.find(([k]) => k === pick);
  const listed = group ? apps.filter(group[2]) : apps;
  return (
    <section className="dg-card" aria-label={`Everything about ${cand.name}`}>
      <header className="dg-head">
        <div>
          <h3>{(c && c.name) || cand.name}</h3>
          <div className="small-muted">Everything about this candidate: details, every requirement and step, and the complete history.</div>
        </div>
        <div className="dg-head-r">
          {onOpenProfile && <button type="button" className="btn btn-sm" onClick={() => onOpenProfile(cand.id)}>Open profile</button>}
          <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>
        </div>
      </header>
      {err && <div className="notice red">{err}</div>}
      {!c && !err && <div className="small-muted">Loading…</div>}
      {c && (
        <>
          {/* THE KEY ANSWERS FIRST (founder 2026-12-09: how many requirements, fresher or experienced, current / preferred location, which year
              the profile came to us, from which source, qualification, specialization, designation) - always shown, "Not recorded" when missing */}
          <Facts
            all
            className="dg-key"
            rows={[
              ['Requirements', `${apps.length} requirement${apps.length === 1 ? '' : 's'}${apps.length ? ` · ${new Set(apps.map((a) => a.requirement && a.requirement.client && a.requirement.client.name).filter(Boolean)).size} client(s)` : ''}`],
              ['Fresher / experienced', exp === 'Not recorded' ? '' : exp],
              ['Current location', c.location], ['Preferred location', c.preferredLocation],
              ['Profile came to us', c.createdAt ? `${new Date(c.createdAt).getFullYear()} · ${day(c.createdAt)}` : ''],
              ['Source', c.source],
              ['Qualification', c.education], ['Specialization', [c.specialization, c.superSpecialization].filter(has).join(' · ')],
              ['Designation', c.currentDesignation],
              // ...and the rest in the same box (founder 2026-12-09: "ee particular candidate yokka experience, notice period, reqs, rejected,
              // joinings etc.. anni kaavali")
              ['Notice period', notice],
              ['In process now', inProcess.length ? `${inProcess.length} · ${clientsOf(inProcess)}` : 'None'],
              ['Interviews attended', interviewed.length ? `${interviewed.length} · ${clientsOf(interviewed)}` : 'None'],
              ['Selected', selected.length ? `${selected.length} · ${clientsOf(selected)}` : 'None'],
              ['Joined', joined.length ? joined.map((a) => `${clientOf(a)}${a.joiningDate ? ` (${day(a.joiningDate)})` : ''}`).join(' · ') : 'Not joined'],
              ['Rejected', rejected.length ? `${rejected.length} time${rejected.length === 1 ? '' : 's'} · ${clientsOf(rejected)}` : 'Never'],
              ['Dropped / left', left.length ? `${left.length} · ${clientsOf(left)}` : 'None'],
              ['On hold', hold.length ? `${hold.length} · ${clientsOf(hold)}` : 'None'],
            ]}
          />
          <Facts rows={[
            ['Phone', c.phone], ['Email', c.email],
            ['Current company', c.currentCompany], ['Institute', [c.institute, c.passingYear].filter(has).join(' · ')],
            ['Current salary', c.currentSalary], ['Expected salary', c.expectedSalary],
            ['Employment type wanted', c.preferredEmploymentType], ['Work mode wanted', c.preferredWorkMode],
            ['Skills', c.skills],
          ]}
          />
          <Counts items={counts} picked={pick} onPick={setPick} />
          {listed.length > 0 && (
            <div className="tbl-wrap dg-tbl">
              <table>
                <thead><tr><th>Requirement</th><th>Client</th><th>Department</th><th>Step now</th><th>Interview</th><th>Joining</th><th>Recruiter</th><th>Updated</th></tr></thead>
                <tbody>
                  {listed.map((a) => {
                    const r = a.requirement || {};
                    return (
                      <tr key={a.id}>
                        <td>{r.title || '—'}{r.reqCode ? <div className="small-muted">{r.reqCode}</div> : null}</td>
                        <td>{(r.client && r.client.name) || (r.internal ? 'Internal hiring' : '—')}</td>
                        <td>{r.department || '—'}</td>
                        <td>{stageLabel(a.stage)}{a.joiningStatus ? <div className="small-muted">{a.joiningStatus}</div> : null}</td>
                        <td>{a.interviewAt ? day(a.interviewAt) : '—'}{a.interviewResult ? <div className="small-muted">{a.interviewResult}</div> : null}</td>
                        <td>{a.joiningDate ? day(a.joiningDate) : '—'}</td>
                        <td>{(r.recruiter && r.recruiter.name) || '—'}</td>
                        <td>{day(a.updatedAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <details className="dg-more" open>
            <summary>Complete history, end to end</summary>
            <CandidateHistory key={cand.id} candidateId={cand.id} embedded />
          </details>
        </>
      )}
    </section>
  );
}

// ---- ONE CLIENT -----------------------------------------------------------------------------------------------------------
function ClientGlance({ clientId, onClose }) {
  const [cl, setCl] = useState(null);
  const [ov, setOv] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    setCl(null); setOv(null); setErr('');
    api.get(`/clients/${clientId}`).then((r) => setCl(r.data)).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'This client is not open to you.'));
    api.get(`/clients/${clientId}/overview`).then((r) => setOv(r.data)).catch(() => setOv({}));
  }, [clientId]);
  const reqs = (ov && ov.requirements) || [];
  const apps = (ov && ov.candidates) || [];
  const joinedRows = (ov && ov.joinings) || apps.filter((a) => ['JOINED', 'HIRED'].includes(a.stage));
  const joinedIds = new Set(joinedRows.map((a) => a.id));
  const live = reqs.filter((r) => (r.live !== undefined ? r.live : ['OPEN', 'RECRUITER_ASSIGNED', 'SOURCING', 'CANDIDATES_AVAILABLE'].includes(r.status)));
  const rej = (ov && ov.rejections) || null;
  const positions = reqs.reduce((n, r) => n + (Number(r.openings) || 0), 0);
  const livePositions = live.reduce((n, r) => n + (Number(r.openings) || 0), 0);
  const isJoined = (a) => joinedIds.has(a.id);
  const where = cl ? [cl.houseNumber, cl.street, cl.area, cl.landmark, cl.location, cl.state, cl.pincode].filter(has).join(', ') : '';
  const pct = (v) => (has(v) ? `${v}%` : '');
  return (
    <section className="dg-card" aria-label="Everything about this client">
      <header className="dg-head">
        <div>
          <h3>{(cl && cl.name) || 'Client'}</h3>
          <div className="small-muted">Everything about this client: details, agreement terms, requirements, candidates and the complete history.</div>
        </div>
        <div className="dg-head-r">
          <Link className="btn btn-sm" to={`/clients/${clientId}`}>Open client page</Link>
          <button type="button" className="btn btn-sm" onClick={onClose}>✕ Close</button>
        </div>
      </header>
      {err && <div className="notice red">{err}</div>}
      {!cl && !err && <div className="small-muted">Loading…</div>}
      {cl && (
        <>
          <Facts rows={[
            ['Code', cl.clientCode], ['Status', cl.status], ['Department', cl.ownerDepartment], ['Type', [cl.clientType, cl.industry].filter(has).join(' · ')],
            ['Location', where], ['Client manager (BDE)', cl.bdeOwner], ['Account manager', cl.accountManager],
            ['Contact', [cl.contactName, cl.contactDesignation, cl.contactPhone, cl.contactEmail].filter(has).join(' · ')],
            ['Agreement', [cl.agreementStatus, cl.agreementStart && `from ${day(cl.agreementStart)}`, cl.agreementEnd && `to ${day(cl.agreementEnd)}`].filter(has).join(' · ')],
            ['Fee in the agreement', pct(cl.agreementFeePercent)], ['Payment terms', cl.paymentTerms], ['Payment due', cl.paymentDue],
            ['Replacement / guarantee', cl.guaranteePeriod], ['Invoice raised on', cl.invoiceTrigger], ['GST', pct(cl.gstPercent)], ['TDS', pct(cl.tdsPercent)],
            ['Notes on terms', cl.commercialNotes],
          ]}
          />
          {ov && (
            <div className="dg-counts">
              {[
                ['Requirements', reqs.length], ['Open now', live.length], ['Positions (all)', positions], ['Positions open now', livePositions],
                ['Candidates', apps.length], ['Interviews', apps.filter((a) => a.interviewAt).length], ['Selected', apps.filter((a) => ['SELECTED', 'OFFER', 'OFFERED', 'JOINED', 'HIRED'].includes(a.stage)).length],
                ['Joined', joinedRows.length], ['Rejected', apps.filter((a) => a.stage === 'REJECTED').length],
              ].map(([l, n]) => <span key={l} className={`dg-count${n ? '' : ' zero'}`}><span className="dg-count-n">{n}</span><span className="dg-count-l">{l}</span></span>)}
            </div>
          )}
          {rej && rej.total > 0 && (
            <div className="dg-rej">
              <b>Rejected: {rej.total}</b>
              {(rej.reasons || []).slice(0, 6).map((x) => <span key={`r-${x.label || x.key || x.reason}`} className="dg-chip">{x.label || x.key || x.reason}: {x.count ?? x.n}</span>)}
              {(rej.sides || []).map((x) => <span key={`s-${x.label || x.key || x.side}`} className="dg-chip dg-chip-soft">{x.label || x.key || x.side}: {x.count ?? x.n}</span>)}
            </div>
          )}
          {reqs.length > 0 && (
            <div className="tbl-wrap dg-tbl">
              <table>
                <thead><tr><th>Requirement</th><th>Status</th><th>Positions</th><th>Location</th><th>Recruiter</th><th>Candidates</th><th>Joined</th><th>Opened</th></tr></thead>
                <tbody>
                  {reqs.map((r) => {
                    const mine = apps.filter((a) => (a.requirementId || (a.requirement && a.requirement.id)) === r.id);
                    return (
                      <tr key={r.id}>
                        <td><Link to={`/requirements/${r.id}`}>{r.title}</Link>{r.reqCode ? <div className="small-muted">{r.reqCode}</div> : null}</td>
                        <td>{r.status ? String(r.status).replace(/_/g, ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase()) : '—'}</td>
                        <td>{r.openings ?? '—'}</td>
                        <td>{r.location || '—'}</td>
                        <td>{(r.recruiters && r.recruiters.length ? r.recruiters.join(', ') : r.recruiterName) || '—'}</td>
                        <td>{mine.length}</td>
                        <td>{mine.filter(isJoined).length}</td>
                        <td>{day(r.createdAt)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <details className="dg-more" open>
            <summary>Complete history, end to end</summary>
            <ClientHistory key={clientId} clientId={clientId} />
          </details>
        </>
      )}
    </section>
  );
}

export default function DashGlance({ cand, clientId, onCloseCand, onCloseClient, onOpenProfile }) {
  if (!cand && !clientId) return null;
  return (
    <div className="dg-wrap">
      {cand && <CandidateGlance cand={cand} onClose={onCloseCand} onOpenProfile={onOpenProfile} />}
      {clientId && <ClientGlance clientId={clientId} onClose={onCloseClient} />}
    </div>
  );
}
