import { Fragment, Suspense, lazy, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import { onAtsWrite, takeFresh } from '../../utils/atsWrote.js';
import Modal from '../Modal.jsx';
import StatusChip from '../ui/StatusChip.jsx';
import DropCandidate from '../candidate/DropCandidate.jsx'; // the real drop window: day + reason, saved in the Joining & Drop record
import { ListToolbar } from '../ui/ListPageHeader.jsx';
import MultiSelect, { csvToList, listToCsv } from '../ats/MultiSelect.jsx'; // checkboxes: several values per filter (founder 2026-11-20)
import { DateRangeFilter } from '../ats/FilterBar.jsx';
import { useAtsIoAccess } from '../AtsDataTools.jsx';
import { ReplacementTags, WhoReplacedDialog, LinkReplacedButton } from '../joindrop/ReplacementParts.jsx'; // who replaced whom: chips, the "Who is this a replacement for?" window
import { GlanceOne } from './DashGlance.jsx'; // the whole history of a row, opened in the row (founder 2026-12-11)
import { NextCell, NowCell, TrackCell, toneOfNow } from '../ats/Story.jsx'; // what happened, now, next
const DoNext = lazy(() => import('../ats/DoNext.jsx')); // the Move / Reject buttons, right under a row
import OpenAgain from '../rejections/OpenAgain.jsx'; // "after two months": a rejected person is opened again (2026-12-26)
import './homeDrill.css';
import './onePlace.css';

// ---------------------------------------------------------------------------
// THE LIST BEHIND A DASHBOARD NUMBER — opens RIGHT THERE on the dashboard
// (the user: every number opens its list in place, never another module;
// "veetilo kuda filters raavali" — these lists get filters too).
//
//   [ Search… ] [ Filters (2) ]                       [⬇ Excel] [⬇ CSV]
//   Client = Orbit ✕ | Step = Sent to client ✕   Clear all
//   Candidate · Job · Client · Step · Due · Updated · Open
//   Showing 1–50 of 66                                  ‹ Back  Next ›
//
// The server (GET /dashboard/ats/home/list, utils/atsHome.js homeList)
// searches and filters WITHIN the set behind the number — which is already
// inside the login's role scope and the dashboard's own filters. Filter
// options cascade, carry counts and are never offered at zero. Export
// downloads exactly the filtered rows (Excel or CSV).
// ---------------------------------------------------------------------------
const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('en-IN'));
const rupees = (n) => (n === null || n === undefined ? '—' : `₹${Math.round(Number(n)).toLocaleString('en-IN')}`);
const shortDate = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
};
const dateTime = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const FACET_ALL = {
  d_loc: 'All locations', d_lives: 'All locations', d_client: 'All clients', d_job: 'All requirements', d_rec: 'All recruiters', d_seat: 'All positions', d_tl: 'All team leads', d_bde: 'All client managers', d_step: 'All steps', d_due: 'Any', d_dept: 'All departments',
};

function DueChip({ r }) {
  if (r.note) return <StatusChip tone={r.tone === 'red' ? 'red' : 'amber'}>{r.note}</StatusChip>;
  if (r.dueKey === 'overdue') return <StatusChip tone="red" title={`Was due ${r.due}`}>Late · was due {shortDate(r.due)}</StatusChip>;
  if (r.dueKey === 'due_today') return <StatusChip tone="amber">Due today</StatusChip>;
  if (r.dueKey === 'upcoming' && r.due) return <StatusChip tone="blue">Due {shortDate(r.due)}</StatusChip>;
  if (r.dueKey === 'closed') return <StatusChip tone="green">Done</StatusChip>;
  return <span className="cell-muted">—</span>;
}
// WHAT IS DUE, CLEARLY (founder 2026-12-03: "due today ani endhuku vasthundhi" / "mention the clear info in the due today"): under the chip,
// the next step in plain words (an older step it replaced, "(was: ...)", goes to the hover text), who must do it, and whom it waits on
function DueCell({ r }) {
  const open = !r.note && r.dueKey !== 'closed' && r.nextStep;
  if (!open) return <DueChip r={r} />;
  const full = String(r.nextStep);
  const main = full.replace(/\s*\(was:[\s\S]*\)\s*$/, '').trim() || full;
  const when = r.dueKey === 'due_today' ? 'today' : r.dueKey === 'overdue' ? `by ${shortDate(r.due)} (late)` : r.due ? `by ${shortDate(r.due)}` : '';
  const who = r.nextOwner ? `${r.nextOwner}${r.nextOwnerRole ? ` (${r.nextOwnerRole})` : ''}` : 'No one named yet';
  // PLAIN WORDS (founder 2026-12-04: "ee step asalu ardham kaavatledhu, pedithey clear ga pettu"): what to do, who does it, and - only when the
  // work really sits with the client - what we are waiting for. "Waiting on the client" is no longer glued to a job that is ours to do.
  const todo = plainStep(main);
  const clientWait = r.waitingOn && /client/i.test(String(r.waitingOn)) && /client/i.test(main);
  const tip = `What to do: ${todo}\nWho does it: ${who}${when ? `\nWhen: ${when}` : ''}${clientWait ? '\nWaiting for: the client\'s answer' : ''}`;
  return (
    <div title={tip}>
      <DueChip r={r} />
      <div className="hd-sub"><b>What to do:</b> {todo}</div>
      <div className="hd-sub"><b>Who does it:</b> {who}</div>
      {clientWait && <div className="hd-sub"><b>Waiting for:</b> the client&apos;s answer</div>}
    </div>
  );
}
// machine-made next steps, said as a plain instruction
const PLAIN_STEPS = [
  [/^candidate replied on whatsapp:?\s*review$/i, 'Read the candidate\'s WhatsApp reply and answer it'],
  [/^candidate replied on whatsapp/i, 'Read the candidate\'s WhatsApp reply and answer it'],
  [/^(.+?):\s*review$/i, (m) => `Review: ${m[1]}`],
];
function plainStep(text) {
  const t = String(text || '').trim();
  for (const [re, out] of PLAIN_STEPS) { const m = re.exec(t); if (m) return typeof out === 'function' ? out(m) : out; }
  return t;
}
// WHEN THE INTERVIEW WAS (founder 2026-12-03: "vallaki actual ga interviews yeppudu complete ayinayo, ahh date & time display avvali")
const IV_DONE = ['COMPLETED', 'FEEDBACK_SUBMITTED'];
function InterviewCell({ r }) {
  // at an interview step with no date: the team confirmed the date is not known (old imports, founder 2026-12-04)
  if (!r.interviewAt && ['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(r.stage)) return <span className="cell-muted" title="Old import: nobody knows the interview date">Date not known</span>;
  if (!r.interviewAt) return <span className="cell-muted">—</span>;
  const st = String(r.interviewStatus || '').toUpperCase();
  const word = IV_DONE.includes(st) ? 'Done' : st === 'NO_SHOW' ? 'Did not attend' : st === 'CANCELLED' ? 'Cancelled' : (new Date(r.interviewAt) < new Date() ? 'Held' : 'Booked');
  return <>{dateTime(r.interviewAt)}<div className="hd-sub">{word}</div></>;
}

// WILL JOIN, BY STATUS (founder 2026-12-10, 2026-12-11: "status ani oka column pettu ... drop down lo date fixed, date not fixed, not interested to
// join"): picked by the recruiter or the team lead. Date fixed asks the day, Not interested asks the reason; Save keeps it.
const istToday = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
function WillJoinCell({ r, may, busy, onSave }) {
  const w = r.willJoin || {};
  const now = w.no ? 'no' : !w.on ? '' : w.date ? 'fixed' : 'open';
  const [pick, setPick] = useState(now);
  const [day, setDay] = useState(w.date || '');
  const [why, setWhy] = useState(w.reason || '');
  useEffect(() => { setPick(now); setDay(w.date || ''); setWhy(w.reason || ''); }, [r.id, now, w.date, w.reason]);
  const passed = w.on && w.date && w.date < istToday();
  const edit = may && w.may && !(w.fixed && w.on);
  if (!edit) {
    if (w.no) return <><StatusChip tone="red">Not interested to join</StatusChip>{w.reason && <div className="hd-sub">{w.reason}</div>}</>;
    if (!w.on) return <span className="cell-muted">—</span>;
    if (!w.date) return <><StatusChip tone="amber">Date not fixed</StatusChip>{w.reason && <div className="hd-sub">{w.reason}</div>}</>;
    return <StatusChip tone={passed ? 'red' : 'green'}>{passed ? `Date passed: ${longDay(w.date)}` : `Date fixed: ${longDay(w.date)}`}</StatusChip>;
  }
  const changed = pick !== now || (pick === 'fixed' && day !== (w.date || '')) || (['no', 'open'].includes(pick) && why.trim() !== (w.reason || ''));
  const ready = pick === 'fixed' ? !!day && day >= istToday() : pick === 'no' ? why.trim().length >= 3 : true;
  const body = pick === 'fixed' ? { date: day } : pick === 'open' ? { notFixed: true, reason: why.trim() } : pick === 'no' ? { notInterested: true, reason: why.trim() } : { clear: true };
  return (
    <div className="hd-wj" data-testid="will-join-cell">
      <select className={`hd-roll hd-wj-pick${now ? ` is-${now}` : ''}`} value={pick} disabled={busy} aria-label={`Joining status of ${r.candidate}`} onChange={(e) => { setPick(e.target.value); setWhy(e.target.value === now ? w.reason || '' : ''); }}>
        <option value="">Select status</option>
        <option value="fixed">Date fixed</option>
        <option value="open">Date not fixed</option>
        <option value="no">Not interested to join</option>
      </select>
      {pick === 'fixed' && <input type="date" value={day} min={istToday()} disabled={busy} aria-label={`Joining date of ${r.candidate}`} onChange={(e) => setDay(e.target.value)} />}
      {pick === 'open' && <textarea rows="2" maxLength={500} value={why} disabled={busy} placeholder="Reason: why is the date not fixed?" aria-label={`Why the joining date of ${r.candidate} is not fixed`} onChange={(e) => setWhy(e.target.value)} />}
      {pick === 'no' && <textarea rows="2" maxLength={500} value={why} disabled={busy} placeholder="Reason: why not interested?" aria-label={`Why ${r.candidate} does not want to join`} onChange={(e) => setWhy(e.target.value)} />}
      {pick === 'fixed' && passed && day === w.date && <StatusChip tone="red">Date passed</StatusChip>}
      {changed && (
        <span className="hd-wj-row">
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !ready} onClick={() => onSave(r.id, body)}>{busy ? 'Saving…' : 'Save'}</button>
          <button type="button" className="link-btn hd-wj-x" disabled={busy} onClick={() => { setPick(now); setDay(w.date || ''); setWhy(w.reason || ''); }}>Cancel</button>
        </span>
      )}
    </div>
  );
}

// The lists behind the Joined numbers: the joining day that was used, and where it came from.
// Plain words: a date someone typed is just the date; the others say what is wrong or odd.
const longDay = (v) => { const d = new Date(`${String(v).slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
function JoinCell({ r }) {
  if (r.joinWrong) {
    return (
      <>
        <StatusChip tone="red" title="This is not a real joining date.">Date looks wrong: {r.joinWrong}</StatusChip>
        {r.joinDay && <div className="hd-sub">Counted in {longDay(r.joinDay)}</div>}
      </>
    );
  }
  if (r.joinHow === 'none') return <StatusChip tone="amber" title="Nobody has typed a joining date.">No joining date</StatusChip>;
  if (r.joinHow === 'moved') return <><span>{longDay(r.joinDay)}</span><div className="hd-sub" title="No joining date was typed, so the day they were moved to Joined is used.">day moved to Joined</div></>;
  if (r.joinDay) return <span>{longDay(r.joinDay)}</span>;
  return <span className="cell-muted">—</span>;
}

// Agreement pill: green signed, red expired / rejected, orange still waiting.
const agreementTone = (a) => (/^(signed|active)$/i.test(a || '') ? 'green' : /^(expired|rejected)$/i.test(a || '') ? 'red' : 'amber');

function saveBlob(res, fallback) {
  const cd = res.headers?.['content-disposition'] || '';
  const m = /filename="?([^";]+)"?/.exec(cd);
  const name = (m && m[1]) || fallback;
  const href = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = href; a.download = name; document.body.appendChild(a); a.click();
  a.remove(); setTimeout(() => URL.revokeObjectURL(href), 2000);
  return name;
}

function OpenLink({ to, onClose }) {
  if (!to) return null;
  return <Link className="hd-open" to={to} onClick={onClose}>Open</Link>;
}

// DROPS & REPLACEMENTS lists (utils/atsHome.js dropsWidget): when they joined, when they left, why, and where the replacement stands.
const REPL_TONE = { green: 'green', blue: 'blue', red: 'red', amber: 'amber', grey: 'grey' };
function DropRows({ rows, onClose }) {
  return (
    <table className="hd-tbl">
      <thead><tr><th>Candidate</th><th>Requirement</th><th>Client</th><th>Joined</th><th>Dropped</th><th>Reason</th><th>Replacement</th><th aria-label="Open" /></tr></thead>
      <tbody>{rows.map((r) => (
        <tr key={r.id}>
          <td><b className="hd-name">{r.candidate}</b><RejTimes r={r} />{r.recruiter && <div className="hd-sub">{r.recruiter}{r.recruiterSeat ? ` · ${r.recruiterSeat}` : ''}</div>}<ReplacementTags row={r} onlyFor /></td>
          <td>{r.requirement}{r.reqCode && <div className="hd-sub">{r.reqCode}</div>}</td>
          <td>{r.client || '—'}</td>
          <td>{r.dropKind === 'nojoin' ? <span className="cell-muted">Did not join</span> : (r.joinedOn ? longDay(r.joinedOn) : <span className="cell-muted">—</span>)}</td>
          <td>
            {r.droppedOn ? longDay(r.droppedOn) : <span className="cell-muted">{r.dropKind === 'left' ? 'Day not recorded' : '—'}</span>}
            {r.dropKind === 'left' && r.inGuarantee === true && <div className="hd-sub">inside the replacement period</div>}
            {r.dropKind === 'left' && r.inGuarantee === false && <div className="hd-sub">after the replacement period</div>}
          </td>
          <td>{r.dropReason || <span className="cell-muted">—</span>}</td>
          <td>
            {r.replacement ? <StatusChip tone={REPL_TONE[r.replTone] || 'amber'}>{r.replacement}</StatusChip> : <span className="cell-muted">—</span>}
            <ReplacementTags row={{ ...r, left: true }} onlyBy />
          </td>
          <td><OpenLink to={`/candidates/${r.candidateId}?tab=history`} onClose={onClose} /></td>
        </tr>
      ))}</tbody>
    </table>
  );
}

// How a joined candidate sits (founder 2026-11-13): Dropped / Full time / Part time / On Roll / Replacement.
const ROLL_OPTS = ['Dropped', 'Full time', 'Part time', 'On Roll', 'Replacement'];
function rollTone(v) {
  const s = String(v || '').toLowerCase();
  if (s.includes('drop')) return 'red';
  if (s.includes('replace')) return 'yellow';
  if (s.includes('part')) return 'blue';
  return 'green'; // On Roll, Full time
}
const ROLL_HEX = { red: '#b42318', yellow: '#b45309', blue: '#1d4ed8', green: '#1a7f37' };
function RollCell({ r, onRoll, busy }) {
  // "Dropped" set earlier as a bare label (before it opened the drop window) has no drop record: say so and offer the real thing.
  const [unrecorded, setUnrecorded] = useState(false);
  useEffect(() => {
    let alive = true;
    if (r.rollStatus === 'Dropped') {
      api.get(`/join-drop/application/${r.id}`).then((x) => { if (alive) setUnrecorded(!(x.data && x.data.record && x.data.record.status === 'Dropped')); }).catch(() => {});
    } else setUnrecorded(false);
    return () => { alive = false; };
  }, [r.id, r.rollStatus]);
  // Pick the roll status right here (founder 2026-11-13). Falls back to a chip when it cannot be edited.
  // nothing picked yet: the requirement's job type (the server's rollAuto, founder 2026-12-12)
  const shown = r.rollStatus || r.rollAuto || '';
  if (!onRoll) return shown ? <StatusChip tone={rollTone(shown)} status={shown} /> : <span className="hd-sub">—</span>;
  const select = (
    <select
      className="hd-roll"
      value={shown}
      disabled={busy}
      onChange={(e) => onRoll(r.id, e.target.value)}
      title={!r.rollStatus && r.rollAuto ? `From the requirement (${r.rollAuto}). Pick another to change it.` : 'How this joined candidate sits: dropped, full time, part time, on roll or a replacement'}
      style={{ fontSize: 12, padding: '3px 6px', minWidth: 104, borderRadius: 6, border: '1px solid var(--line, #d8dee4)', background: 'var(--surface, #fff)', color: shown ? (ROLL_HEX[rollTone(shown)] || 'var(--text)') : 'var(--muted, #889)', fontWeight: r.rollStatus ? 700 : 400, cursor: 'pointer' }}
    >
      <option value="">—</option>
      {ROLL_OPTS.map((o) => <option key={o} value={o}>{o}</option>)}
    </select>
  );
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
      {select}
      {unrecorded && <button type="button" className="btn btn-sm" style={{ color: '#b42318', borderColor: '#b42318' }} title="This was marked Dropped without the day and reason, so the counts do not show it yet" onClick={() => onRoll(r.id, 'Dropped')}>Record the drop</button>}
      <LinkReplacedButton appId={r.id} rollStatus={r.rollStatus} candidateName={r.candidate} refreshKey={r.replacementFor ? r.replacementFor.length : 0} onLinked={() => onRoll(r.id, '__linked__')} />
    </span>
  );
}

// THE CLIENT'S INVOICE FOR A JOINING (founder 2026-12-07): number and date, due day (the client's payment terms), amount, paid or not
const INV_TONE = { Paid: 'green', 'Part paid': 'amber', 'Not paid': 'grey', Overdue: 'red' };
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
// how the amount is worked out, BY THIS CLIENT'S OWN AGREEMENT (founder 2026-12-08: "andharki same vundavu ... agreements ni base cheskoni"):
// salary x the agreement's fee, + GST, - TDS = what the client sends; beside a raised invoice, the agreement's own sums whenever the two differ.
// c = { ctc, feePercent, basis, fee, gstPercent, gst, gross, tdsPercent, tds, receive, waits }; agreement = utils/joinFeeCheck.js termsOf
const pctTxt = (n) => `${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
function feeLines(c) {
  if (!c) return null;
  if (c.waits) return null;
  // the fee % always in words (founder 2026-12-08: "8.33 ahh entha aneydhi kuda clear ga visible avvali"); a monthly salary says so
  const one = c.feePercent != null && Math.abs(Number(c.feePercent) - 8.33) < 0.01;
  return [
    [c.monthlySalary ? `Yearly salary (${inr(c.monthlySalary)} a month × 12)` : 'Yearly salary (CTC)', c.ctc ? inr(c.ctc) : '—', false, c.ctc],
    [c.feePercent != null ? `Fee ${pctTxt(c.feePercent)} of yearly salary${one ? ' (1 month)' : ''}` : `Fee${c.basis ? ` (${c.basis})` : ''}`, inr(c.fee), false, c.fee],
    [`+ GST ${pctTxt(c.gstPercent || 0)}`, inr(c.gst), false, c.gst],
    ['Invoice total', inr(c.gross), true, c.gross],
    [c.tdsPercent ? `– TDS ${pctTxt(c.tdsPercent)}` : '– TDS', c.tdsPercent ? `– ${inr(c.tds)}` : 'none', false, c.tds],
    ['Client sends', inr(c.receive), true, c.receive],
  ];
}
function FeeMath({ c, agree, agreement, title }) {
  if (!c && !agreement) return null;
  const rep = agreement && agreement.replacement;
  const a = feeLines(c);
  const b = agree ? feeLines(agree) : null;
  return (
    <details className="hd-feemath" data-testid="fee-math">
      <summary>{title}</summary>
      {c && !c.ctc && <div className="hd-red" style={{ marginTop: 4 }}>No salary (CTC) in the ATS yet</div>}
      {c && c.waits && <div className="hd-sub">{`Fee: ${c.basis || 'waits for the salary'} – fills in once the CTC is entered`}</div>}
      {a && (
        <table className="hd-feetbl"><tbody>
          {b && <tr className="hd-feehead"><td /><td className="num">Invoice</td><td className="num">{agreement && agreement.signed === false ? 'Client record' : 'Agreement'}</td></tr>}
          {a.map(([k, v, sum], i) => (
            <tr key={k} className={sum ? 'hd-feesum' : ''}>
              <td>{b && i > 0 && b[i] && b[i][0] !== k ? `${k} / ${b[i][0].replace(/^[–+] /, '')}` : k}</td>
              <td className="num">{v}</td>
              {b && <td className={`num${b[i] && Math.abs(Number(b[i][3] || 0) - Number(a[i][3] || 0)) > Math.max(10, Math.abs(Number(a[i][3] || 0)) * 0.001) ? ' hd-red' : ''}`}>{b[i] ? b[i][1] : ''}</td>}
            </tr>
          ))}
        </tbody></table>
      )}
      {agreement && (
        <div className="hd-sub hd-terms">
          {agreement.signed === false ? (
            <>
              <div className="hd-terms-h hd-amber">{`No signed agreement${agreement.stageLabel ? ` (${agreement.stageLabel})` : ''}`}</div>
              <div className="hd-amber">These are only the terms typed on the client record.</div>
            </>
          ) : <div className="hd-terms-h">This client&apos;s agreement</div>}
          {c && c.basis && <div>{`Fee: ${(agree || c).basis}`}</div>}
          {agreement.gst && <div>{agreement.gst}</div>}
          {agreement.tds && <div>{agreement.tds}</div>}
          {agreement.trigger && <div>{`Invoice on: ${agreement.trigger}`}</div>}
          {agreement.payment && <div>{`Payment: ${agreement.payment}`}</div>}
          {rep && <div className={rep.over || rep.none ? '' : 'hd-ok'}>{rep.none ? `Replacement: ${rep.period}` : rep.until ? `Free replacement ${rep.period}: ${rep.over ? 'ended' : 'till'} ${shortDate(rep.until)}` : `Free replacement: ${rep.period}`}</div>}
          {agreement.notes && <div className="hd-notes">{`Written terms: ${agreement.notes}`}</div>}
        </div>
      )}
    </details>
  );
}
// the lines that need somebody's eyes: the invoice and its agreement differ, or the agreement's written terms and its fields differ
function Checks({ list = [], conflicts = [] }) {
  if (!list.length && !conflicts.length) return null;
  return (
    <div className="hd-checks" data-testid="inv-checks">
      {list.map((x) => <div key={x.text} className={x.tone === 'red' ? 'hd-red' : 'hd-amber'}>{`⚠ ${x.text}`}</div>)}
      {conflicts.map((t) => <div key={t} className="hd-amber">{`⚠ ${t}`}</div>)}
    </div>
  );
}
// no signed agreement (a Draft / with HR / with the BDE TL / sent, not signed): said in the cell, not only inside "How it is worked out" (2026-12-08)
function Unsigned({ a }) {
  if (!a || a.signed !== false) return null;
  return <div className="hd-sub hd-amber" data-testid="inv-unsigned">{`⚠ No signed agreement${a.stageLabel ? ` (${a.stageLabel})` : ''}`}</div>;
}
function InvoiceCell({ v }) {
  if (!v) return <span className="hd-sub">—</span>;
  const conflicts = (v.agreement && v.agreement.conflicts) || [];
  const unsigned = !!(v.agreement && v.agreement.signed === false);
  const by = unsigned ? 'By the client record' : 'By the agreement';
  if (v.none) {
    const e = v.expected;
    return (
      <>
        <span className="hd-sub" style={{ color: '#b45309', fontWeight: 600 }}>No invoice yet</span>
        {e && !e.waits && <div className="hd-sub" data-testid="inv-expected">{`${by}: ${inr(e.gross)} · client sends ${inr(e.receive)}`}</div>}
        {e && !e.waits && e.feePercent != null && <div className="hd-sub">{`Fee ${pctTxt(e.feePercent)} of ${e.ctc ? inr(e.ctc) : 'the salary'}`}</div>}
        {e && e.waits && <div className="hd-sub hd-red">Fee waits for the salary (CTC)</div>}
        {!e && v.terms && <div className="hd-sub">{`Pay: ${v.terms}`}</div>}
        <Unsigned a={v.agreement} />
        <Checks conflicts={conflicts} />
        <FeeMath c={e} agreement={v.agreement} title={unsigned ? 'How much, by the client record' : 'How much, by the agreement'} />
      </>
    );
  }
  const b = v.billed;
  const checks = v.checks || [];
  return (
    <>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}><b>{v.number || 'Invoice'}</b><StatusChip tone={INV_TONE[v.state] || 'grey'} status={v.state} /></div>
      <div className="hd-sub">{`${inr(v.total)}${v.state === 'Part paid' ? ` · got ${inr(v.received)}` : ''}${v.date ? ` · ${shortDate(v.date)}` : ''}`}</div>
      {b && !b.waits && b.feePercent != null && <div className="hd-sub" data-testid="inv-fee">{`Fee ${pctTxt(b.feePercent)} of ${b.ctc ? inr(b.ctc) : 'the salary'}${b.monthlySalary ? ` (${inr(b.monthlySalary)}/month)` : ''}`}</div>}
      {b && !b.waits && b.tds > 0 && v.state !== 'Paid' && <div className="hd-sub" data-testid="inv-receive">{`Client sends ${inr(b.receive)} (after TDS)`}</div>}
      {b && b.waits && <div className="hd-sub hd-red">Fee waits for the salary (CTC)</div>}
      <div className="hd-sub">{v.state === 'Paid' ? (v.paidDate ? `Paid ${shortDate(v.paidDate)}` : 'Paid') : (v.due ? `Due ${shortDate(v.due)}` : (v.terms ? `Pay: ${v.terms}` : ''))}{v.more > 0 ? ` · +${v.more} more` : ''}</div>
      <Unsigned a={v.agreement} />
      <Checks list={checks} conflicts={conflicts} />
      <FeeMath c={b} agree={v.expected} agreement={v.agreement} title={checks.length ? (unsigned ? 'Invoice and client record, side by side' : 'Invoice and agreement, side by side') : 'How it is worked out'} />
    </>
  );
}

// REJECTED PEOPLE (founder 2026-12-10: "ey client ki ey dates na reject ayyaru, evaru reject chesaru, endhuku reject chesaru ani, clear ga in
// detail ga vundali"): one line per client that rejected the person - the client, the day, who rejected and who entered it, the reason in full.
function RejWho({ v }) {
  const side = v.side === 'Candidate' ? 'Candidate said no' : v.side || 'Not recorded';
  const who = v.who ? `${v.who}${v.role ? ` (${v.role})` : ''}` : null;
  return (
    <>
      <StatusChip tone={v.side === 'Client' ? 'red' : v.side === 'TeamLink' ? 'amber' : 'grey'}>{side}</StatusChip>
      {who ? <div className="hd-sub">{v.side === 'TeamLink' ? who : `Entered by ${who}`}</div> : v.sheet ? <div className="hd-sub">From the imported sheet</div> : null}
    </>
  );
}
function RejectRows({ rows }) {
  const seen = new Set();
  const [open, setOpen] = useState('');
  const people = rows.filter((r) => { if (seen.has(r.candidateId)) return false; seen.add(r.candidateId); return true; });
  return (
    <table className="hd-tbl hd-rejtbl" data-testid="rejected-detail">
      <thead><tr><th>Candidate</th><th>Client</th><th>Rejected on</th><th>Who rejected</th><th>Why rejected</th><th>Interview</th><th aria-label="Open" /></tr></thead>
      <tbody>{people.map((r) => (
        <Fragment key={r.candidateId}>{r.rejections.map((v, i) => (
        <tr key={v.appId} className={i ? 'hd-rejmore' : ''}>
          {i === 0 && (
            <td rowSpan={r.rejections.length}>
              <NameBtn id={r.candidateId} open={open} setOpen={setOpen}>{r.candidate}</NameBtn><SameTimes r={r} />
              {r.rejections.length > 1 && <div><span className="hd-rej hd-rej-n">Rejected {r.rejections.length} times</span></div>}
              {r.recruiter && <div className="hd-sub">{r.recruiter}{r.recruiterSeat ? ` · ${r.recruiterSeat}` : ''}</div>}
            </td>
          )}
          <td><b>{v.client || '—'}</b><div className="hd-sub">{[v.requirement, v.reqCode].filter(Boolean).join(' · ')}</div>{v.opened && <div className="hd-sub">Opened again, now: {v.opened}</div>}</td>
          <td className="hd-rejday">{v.on ? longDay(v.on) : <span className="cell-muted">Not recorded</span>}</td>
          <td><RejWho v={v} /></td>
          <td className="hd-rejwhy">
            <b>{v.reason || 'No reason recorded'}</b>
            {v.detail && <div>{v.detail}</div>}
            {v.clientSaid && <div>Note: {v.clientSaid}</div>}
            {v.at && <div className="hd-sub">Rejected at: {v.at}</div>}
            {v.side !== 'Client' && !v.opened && (
              <div style={{ marginTop: 6 }}><OpenAgain applicationId={v.appId} name={r.candidate} job={[v.requirement, v.client].filter(Boolean).join(' · ')} was={v.detail || ''} /></div>
            )}
          </td>
          <td>{v.interviewAt ? dateTime(v.interviewAt) : <span className="cell-muted">No interview</span>}</td>
          {i === 0 && <td rowSpan={r.rejections.length}><button type="button" className="btn btn-sm" aria-expanded={open === r.candidateId} onClick={() => setOpen(open === r.candidateId ? '' : r.candidateId)}>{open === r.candidateId ? 'Hide' : 'History'}</button></td>}
        </tr>
        ))}
        <StoryRow show={open === r.candidateId} span={7} kind="candidate" id={r.candidateId} name={r.candidate} onClose={() => setOpen('')} />
        </Fragment>
      ))}</tbody>
    </table>
  );
}

// where the requirement is, and where the candidate lives (founder 2026-12-11: "indhulo kuda locations?")
function PlaceCell({ r }) {
  return (
    <>
      {r.place || '—'}
      <div className="hd-sub">{r.lives ? `Candidate: ${r.lives}` : 'Candidate: not recorded'}</div>
    </>
  );
}
// A NAME OPENS EVERYTHING ABOUT IT IN THE SAME ROW (founder 2026-12-11: "okati open chesthe mottham history akkade kanipinchali"): the row under it
function NameBtn({ id, open, setOpen, children }) {
  return <button type="button" className="hd-namebtn" aria-expanded={open === id} title="Open everything about it here" onClick={() => setOpen(open === id ? '' : id)}>{children}</button>;
}
function StoryRow({ show, span, kind, id, name, onClose }) {
  if (!show) return null;
  return <tr className="hd-story"><td colSpan={span}><GlanceOne kind={kind} id={id} name={name} onClose={onClose} /></td></tr>;
}
function Rows({ data, onClose, onOver, onRoll, rollBusy, wjMay, onWillJoin, wjBusy, mayDo }) {
  const rows = data.rows || [];
  const k = data.kind;
  const [open, setOpen] = useState('');
  const [doing, setDoing] = useState(''); // the row whose step buttons are open
  useEffect(() => { setOpen(''); setDoing(''); }, [data.id, data.page]);
  if (k === 'app' && rows.some((r) => r.dropKind)) return <DropRows rows={rows} onClose={onClose} />;
  if (k === 'app' && rows.length && rows.every((r) => r.rejections && r.rejections.length)) return <RejectRows rows={rows} onClose={onClose} />;
  if (k === 'app') {
    const joinList = rows.some((r) => r.joinHow);
    const bdeView = rows.some((r) => 'bde' in r);
    const ivCol = rows.some((r) => r.interviewAt);
    const wjCol = rows.some((r) => r.wj);
    const invCol = !!data.invoiceCol || rows.some((r) => r.invoice);
    // WHAT HAPPENED, NOW, NEXT in every row (founder 2026-12-11): the joining date of a selected person is entered beside the next step
    if (rows.every((r) => r.now)) {
      const inv = !!data.invoiceCol && rows.some((r) => r.invoice); // the joined lists; on others it sits under the next step
      const span = 6 + (joinList ? 2 : 0) + (inv ? 1 : 0);
      return (
        <table className="hd-tbl hd-one">
          <thead><tr><th>Candidate</th><th>Client and requirement</th><th>What happened</th><th>Now</th>{joinList && <th>Joining date</th>}{joinList && <th>Roll status</th>}<th>Next step</th>{inv && <th>Invoice</th>}<th aria-label="Open" /></tr></thead>
          <tbody>{rows.map((r) => (
            <Fragment key={r.id}>
              <tr className={open === r.id ? 'is-open' : ''}>
                <td>
                  <NameBtn id={r.id} open={open} setOpen={setOpen}>{r.candidate}</NameBtn><SameTimes r={r} /><RejTimes r={r} />
                  {(r.recruiter || (bdeView && r.bde)) && <div className="hd-sub">{r.recruiter ? `${r.recruiter}${r.recruiterSeat ? ` · ${r.recruiterSeat}` : ''}` : r.bde}</div>}
                  {r.lives && <div className="hd-sub">{`Lives in ${r.lives}`}</div>}
                  <ReplacementTags row={r} onlyFor />
                </td>
                <td><b>{r.client || '—'}</b><div>{r.requirement}</div><div className="hd-sub">{[r.reqCode, r.place].filter(Boolean).join(' · ')}</div></td>
                <td><TrackCell r={r} /></td>
                <td><NowCell r={r}>{r.left && r.dropNote && <div className="hd-sub">{r.dropNote}</div>}<RejectWhy w={r.rejectWhy} /><ReplacementTags row={r} onlyBy /></NowCell></td>
                {joinList && <td><JoinCell r={r} /></td>}
                {joinList && <td><RollCell r={r} onRoll={onRoll} busy={rollBusy === r.id} /></td>}
                <td><NextCell r={r}>{r.wj && <WillJoinCell r={r} may={wjMay} busy={wjBusy === r.id} onSave={onWillJoin} />}{r.note && <div className="st-sub">{r.note}</div>}{!inv && r.invoice && <div className="st-sub"><InvoiceCell v={r.invoice} /></div>}{mayDo && r.next && <div><button type="button" className={`btn btn-sm st-do${doing === r.id ? '' : ' btn-primary'}`} aria-expanded={doing === r.id} onClick={() => setDoing(doing === r.id ? '' : r.id)}>{doing === r.id ? 'Close' : 'Do this'}</button></div>}</NextCell></td>
                {inv && <td style={{ minWidth: 220, maxWidth: 320 }}><InvoiceCell v={r.invoice} /></td>}
                <td>
                  <button type="button" className="btn btn-sm" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? '' : r.id)}>{open === r.id ? 'Hide' : 'History'}</button>
                </td>
              </tr>
              {doing === r.id && <tr className="st-work"><td colSpan={span}><Suspense fallback={<div className="small-muted">Loading…</div>}><DoNext row={r} /></Suspense></td></tr>}
              <StoryRow show={open === r.id} span={span} kind="candidate" id={r.candidateId} name={r.candidate} onClose={() => setOpen('')} />
            </Fragment>
          ))}</tbody>
        </table>
      );
    }
    return (
      <table className="hd-tbl">
        <thead><tr><th>Candidate</th>{wjCol && <th>Status</th>}<th>Requirement</th><th>Client</th><th>Location</th>{invCol && <th>Invoice</th>}<th>Step</th>{ivCol && <th>Interview</th>}<th>{joinList ? 'Joining date' : 'Due'}</th>{joinList && <th>Roll status</th>}<th>Updated</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td><b className="hd-name">{r.candidate}</b><SameTimes r={r} /><RejTimes r={r} />{(r.recruiter || (bdeView && r.bde)) && <div className="hd-sub">{r.recruiter ? `${r.recruiter}${r.recruiterSeat ? ` · ${r.recruiterSeat}` : ''}` : r.bde}</div>}<ReplacementTags row={r} onlyFor /></td>
            {wjCol && <td><WillJoinCell r={r} may={wjMay} busy={wjBusy === r.id} onSave={onWillJoin} /></td>}
            <td>{r.requirement}{r.reqCode && <div className="hd-sub">{r.reqCode}</div>}</td>
            <td>{r.client || '—'}</td>
            <td><PlaceCell r={r} /></td>
            {invCol && <td style={{ minWidth: 220, maxWidth: 320 }}><InvoiceCell v={r.invoice} /></td>}
            <td><StatusChip status={r.step} tone={r.left ? 'red' : undefined} />{r.left && r.dropNote && <div className="hd-sub">{r.dropNote}</div>}<RejectWhy w={r.rejectWhy} /><ReplacementTags row={r} onlyBy /></td>
            {ivCol && <td><InterviewCell r={r} /></td>}
            <td>{joinList ? <JoinCell r={r} /> : <DueCell r={r} />}</td>
            {joinList && <td><RollCell r={r} onRoll={onRoll} busy={rollBusy === r.id} /></td>}
            <td className="hd-sub">{shortDate(r.updatedAt)}</td>
            <td><OpenLink to={`/candidates/${r.candidateId}`} onClose={onClose} /></td>
          </tr>
        ))}</tbody>
      </table>
    );
  }
  // A team's joinings (one card per team, utils/teamJoinCards.js): only candidate, requirement, client, recruiter, joining date; no link to a profile.
  if (k === 'tjoin') {
    return (
      <table className="hd-tbl" data-testid="team-joins-list">
        <thead><tr><th>Candidate</th><th>Requirement</th><th>Client</th><th>Recruiter</th><th>Joining date</th></tr></thead>
        <tbody>{rows.map((r) => (
          <tr key={r.id}>
            <td><b className="hd-name">{r.candidate}</b><RejTimes r={r} /></td>
            <td>{r.requirement}{r.reqCode && <div className="hd-sub">{r.reqCode}</div>}</td>
            <td>{r.client || '—'}</td>
            <td>{r.recruiter ? `${r.recruiter}${r.recruiterSeat ? ` · ${r.recruiterSeat}` : ''}` : <span className="cell-muted">—</span>}</td>
            <td>{r.joiningDate ? longDay(r.joiningDate) : <span className="cell-muted">—</span>}</td>
          </tr>
        ))}</tbody>
      </table>
    );
  }
  if (k === 'req') {
    const bdeView = rows.some((r) => 'bde' in r);
    return (
      <table className="hd-tbl">
        <thead><tr><th>Requirement</th><th>Client</th><th>Location</th><th>Department</th><th>{bdeView ? 'Client manager (BDE)' : 'Recruiter'}</th><th>Status</th><th className="num">Openings</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => (
          <Fragment key={r.id}>
          <tr>
            <td><NameBtn id={r.id} open={open} setOpen={setOpen}>{r.title}</NameBtn>{r.reqCode && <div className="hd-sub">{r.reqCode}</div>}</td>
            <td>{r.client || '—'}</td>
            <td>{r.place || '—'}</td>
            <td>{r.department || '—'}</td>
            <td>{bdeView ? (r.bde || '—') : (r.recruiter || <StatusChip tone="amber">No recruiter</StatusChip>)}</td>
            <td><StatusChip status={r.status} /></td>
            <td className="num">{fmt(r.openings)}</td>
            <td><OpenLink to={`/requirements/${r.id}`} onClose={onClose} /></td>
          </tr>
          <StoryRow show={open === r.id} span={8} kind="requirement" id={r.id} onClose={() => setOpen('')} />
          </Fragment>
        ))}</tbody>
      </table>
    );
  }
  if (k === 'client') {
    return (
      <table className="hd-tbl"><thead><tr><th>Client</th><th>Location</th><th>Agreement</th><th>Client manager (BDE)</th><th className="num">Open requirements</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <Fragment key={r.id}><tr><td><NameBtn id={r.id} open={open} setOpen={setOpen}>{r.name}</NameBtn></td><td>{r.place || '—'}</td><td><StatusChip tone={agreementTone(r.agreement)}>{r.agreement || 'Not signed'}</StatusChip></td><td>{r.owner || '—'}</td><td className="num">{r.openJobs > 0 && onOver ? <button type="button" className="link-btn" style={{ color: 'var(--accent, #1d4ed8)', textDecoration: 'underline', fontWeight: 600 }} title="See these open requirements" onClick={() => onOver(`creq~${r.id}`)}>{fmt(r.openJobs)}</button> : fmt(r.openJobs)}</td><td><OpenLink to={r.to} onClose={onClose} /></td></tr><StoryRow show={open === r.id} span={6} kind="client" id={r.id} onClose={() => setOpen('')} /></Fragment>)}</tbody>
      </table>
    );
  }
  if (k === 'inv') {
    return (
      <table className="hd-tbl"><thead><tr><th>Invoice</th><th>Client</th><th>Invoice date</th><th>Due</th><th>Status</th><th className="num" title="Before GST">Amount</th><th className="num">Unpaid</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><b className="hd-name">{r.invoiceNumber || 'Invoice'}</b></td><td>{r.client}</td><td>{shortDate(r.invoiceDate)}</td><td>{shortDate(r.dueDate)}{r.daysOverdue > 0 && <div className="hd-sub hd-red">{r.daysOverdue} days late</div>}</td><td><StatusChip status={r.status} /></td><td className="num">{rupees(r.amount)}</td><td className="num">{rupees(r.outstanding)}</td><td><OpenLink to={r.to} onClose={onClose} /></td></tr>)}</tbody>
      </table>
    );
  }
  if (k === 'pay') {
    return (
      <table className="hd-tbl"><thead><tr><th>Date</th><th>Invoice</th><th>Client</th><th>Method</th><th className="num">Amount</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{shortDate(r.date)}</td><td>{r.invoiceNumber || 'Invoice'}</td><td>{r.client || '—'}</td><td>{r.method}{r.reference && <div className="hd-sub">{r.reference}</div>}</td><td className="num">{rupees(r.amount)}</td><td><OpenLink to={r.to || (r.invoiceId ? `/invoices/${r.invoiceId}` : null)} onClose={onClose} /></td></tr>)}</tbody>
      </table>
    );
  }
  if (k === 'emp') {
    return (
      <table className="hd-tbl"><thead><tr><th>Employee</th><th>Department</th><th>Designation</th><th>Today</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><b className="hd-name">{r.name}</b></td><td>{r.department || '—'}</td><td>{r.designation || '—'}</td><td>{r.status ? <StatusChip status={r.status} /> : '—'}</td><td><OpenLink to={r.to} onClose={onClose} /></td></tr>)}</tbody>
      </table>
    );
  }
  if (k === 'user') {
    return (
      <table className="hd-tbl"><thead><tr><th>Name</th><th>Role</th><th>Last sign-in</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><b className="hd-name">{r.name}</b></td><td>{r.role}</td><td>{dateTime(r.at)}</td></tr>)}</tbody>
      </table>
    );
  }
  if (k === 'event') {
    return (
      <table className="hd-tbl"><thead><tr><th>Candidate</th><th>Requirement</th><th>Moved from</th><th>To</th><th>By</th><th>When</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><b className="hd-name">{r.candidate}</b><RejTimes r={r} /></td><td>{r.requirement}</td><td>{r.from}</td><td><StatusChip status={r.to} /></td><td>{r.by || '—'}</td><td className="hd-sub">{dateTime(r.at)}</td><td><OpenLink to={`/candidates/${r.candidateId}`} onClose={onClose} /></td></tr>)}</tbody>
      </table>
    );
  }
  if (k === 'integ') {
    return (
      <table className="hd-tbl"><thead><tr><th>What is wrong</th><th>Detail</th><th aria-label="Open" /></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td><b className="hd-name">{r.what}</b></td><td>{r.detail}</td><td><OpenLink to={r.to} onClose={onClose} /></td></tr>)}</tbody>
      </table>
    );
  }
  return null;
}

export default function HomeDrill({ listUrl, params, setId: setIdProp, onClose, onSaved, inline = false, reload = 0, startPeople = '' }) {
  // "N left after joining" under a Joined list opens the Dropped list in the same window
  const [over, setOver] = useState(null);
  const [backTo, setBackTo] = useState([]); // the lists a number inside this window came from (a client's Open requirements -> back to the clients)
  const setId = over || setIdProp;
  useEffect(() => { setOver(null); setBackTo([]); }, [setIdProp]);
  const access = useAtsIoAccess();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState({});
  const [days, setDays] = useState({ from: '', to: '' }); // the list's own From / To (d_from / d_to)
  const [people, setPeople] = useState(startPeople); // '' = every row | 'unique' = one client only | 'same' = sent again to one client | 'repeat' = several clients
  const [by, setBy] = useState(inline ? 'client' : ''); // the table on top: client by client, place by place ...
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState(null);
  const [tick, setTick] = useState(0);
  const [rollBusy, setRollBusy] = useState('');

  // Set On roll / Off roll on a joined candidate straight from the list (founder 2026-11-13).
  const [dropFor, setDropFor] = useState(null);
  const [replFor, setReplFor] = useState(null); // the "Who is this a replacement for?" window
  const [wjBusy, setWjBusy] = useState('');
  const [wjSaved, setWjSaved] = useState(false);
  // SOMETHING WAS SAVED (in an opened row, or on a screen over this one): the list and its counts are read again, so a person who is done
  // leaves the late list at once. It waits while another window is open over this one, so nothing being typed is pulled away.
  const changed = useRef(false);
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  useEffect(() => {
    let t = null;
    const open = document.querySelectorAll('.overlay').length; // this list's own window
    const run = () => {
      if (document.querySelectorAll('.overlay').length > open) { t = setTimeout(run, 700); return; }
      t = null;
      setMsg({ ok: true, text: 'Saved. Updating the list and the counts…' });
      setTick((n) => n + 1);
      if (inline && onSavedRef.current) onSavedRef.current();
    };
    const off = onAtsWrite(() => { changed.current = true; clearTimeout(t); t = setTimeout(run, 800); });
    return () => { clearTimeout(t); off(); };
  }, [inline]);
  const close = () => { onClose(); if ((wjSaved || changed.current) && onSaved) onSaved(); };
  async function saveWillJoin(appId, body) {
    setWjBusy(appId); setMsg(null);
    try {
      const res = await api.patch(`/ats/applications/${appId}/will-join`, body);
      const no = !!body.notInterested;
      const on = !body.clear && !no;
      setData((d) => (d ? { ...d, rows: (d.rows || []).map((r) => (r.id === appId ? { ...r, joiningDate: res.data.joiningDate, willJoin: { ...r.willJoin, fixed: false, on, no, reason: res.data.reason || '', date: res.data.joiningDate || null } } : r)) } : d));
      setWjSaved(true);
      if (inline && onSaved) onSaved();
      setMsg({ ok: true, text: body.clear ? 'Status removed.' : no ? 'Saved: not interested to join.' : body.notFixed ? 'Saved: date not fixed.' : `Saved: date fixed, ${longDay(body.date)}.` });
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Could not save. Try again.' });
    } finally { setWjBusy(''); }
  }
  async function setRoll(appId, rollStatus) {
    if (rollStatus === '__linked__') { setTick((t) => t + 1); return; }
    if (rollStatus === 'Replacement') { // a replacement is somebody's replacement: ask whose first, never save the bare word
      const row = ((data && data.rows) || []).find((r) => r.id === appId);
      setReplFor({ id: appId, name: row && row.candidate });
      return;
    }
    if (rollStatus === 'Dropped') { // a drop is the day + the reason, saved in the Joining & Drop record: open that window instead of only changing a label
      const row = ((data && data.rows) || []).find((r) => r.id === appId);
      setDropFor({ id: appId, stage: (row && row.stage) || 'JOINED' });
      return;
    }
    setRollBusy(appId); setMsg(null);
    try {
      await api.patch(`/ats/applications/${appId}/roll-status`, { rollStatus });
      setData((d) => (d ? { ...d, rows: (d.rows || []).map((r) => (r.id === appId ? { ...r, rollStatus: rollStatus || null } : r)) } : d));
      setMsg({ ok: true, text: rollStatus ? `Marked ${rollStatus}.` : 'Cleared on roll / off roll.' });
    } catch (e) {
      setMsg({ ok: false, text: e.response?.data?.error || 'Could not save on roll / off roll.' });
    } finally { setRollBusy(''); }
  }

  // A new number: start clean.
  useEffect(() => { setSearch(''); setQ(''); setPicked({}); setDays({ from: '', to: '' }); setPeople(startPeople); setPage(1); setMsg(null); }, [setId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = setTimeout(() => { setQ(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const query = {
    ...params, set: setId, ...(q ? { d_q: q } : {}), ...picked, ...(days.from ? { d_from: days.from } : {}), ...(days.to ? { d_to: days.to } : {}), ...(people ? { d_people: people } : {}), ...(by ? { d_by: by } : {}), ...(page > 1 ? { d_page: page } : {}),
  };
  const key = JSON.stringify(query);
  useEffect(() => {
    let alive = true;
    setError('');
    api.get(listUrl, { params: takeFresh('list') ? { ...query, fresh: 1 } : query })
      .then((r) => { if (alive) { setData(r.data); setMsg((m) => (m && /Updating the list/.test(m.text) ? { ok: true, text: 'Saved. The list and the counts are up to date.' } : m)); } })
      .catch((e) => { if (alive) setError(e.response?.data?.error || 'This list did not load.'); });
    return () => { alive = false; };
  }, [listUrl, key, tick, reload]); // eslint-disable-line react-hooks/exhaustive-deps

  const facets = (data && data.facets) || {};
  const setFacet = (k, v) => { setPicked((p) => { const n = { ...p }; if (v) n[k] = v; else delete n[k]; return n; }); setPage(1); };
  const labelOne = (k, v) => (((facets[k] || {}).options || []).find((o) => o.value === v) || {}).label || v;
  const labelOf = (k, csv) => { const l = csvToList(csv).map((v) => labelOne(k, v)); return l.length > 2 ? `${l.slice(0, 2).join(', ')} +${l.length - 2}` : l.join(', '); };
  const setDay = (d) => { setDays(d); setPage(1); };
  const chips = [
    ...Object.entries(picked).map(([k, v]) => ({ key: k, label: (facets[k] || {}).label || (k === 'd_why' ? 'Why rejected' : 'Filter'), value: labelOf(k, v), onRemove: () => setFacet(k, '') })),
    ...(days.from || days.to ? [{ key: 'd_days', label: (data && data.dateField) || 'Date', value: `${days.from || '…'} to ${days.to || '…'}`, onRemove: () => setDay({ from: '', to: '' }) }] : []),
  ];
  const clearAll = () => { setPicked({}); setDays({ from: '', to: '' }); setSearch(''); setQ(''); setPeople(''); setPage(1); };
  const panel = Object.keys(facets).length || (data && data.dateField) ? (
    <>
      {Object.entries(facets).filter(([k]) => k !== 'd_now').map(([k, f]) => (
        <MultiSelect key={k} label={f.label} value={picked[k] || ''} onChange={(v) => setFacet(k, v)} options={f.options} allLabel={FACET_ALL[k] || 'All'} />
      ))}
      {data && data.dateField && <DateRangeFilter label={data.dateField} from={days.from} to={days.to} onChange={setDay} />}
    </>
  ) : null;

  const mayExport = !!(access && (access.exports || {}).dashboard);
  async function exportAs(format) {
    setBusy(format); setMsg(null);
    try {
      const { d_page: _p, ...rest } = query; // eslint-disable-line no-unused-vars, camelcase
      const res = await api.get(listUrl, { params: { ...rest, format }, responseType: 'blob' });
      const name = saveBlob(res, `dashboard-list.${format}`);
      setMsg({ ok: true, text: `Downloaded ${name} — ${fmt(res.headers?.['x-export-rows'] || (data && data.filtered))} rows.` });
    } catch (e) {
      let text = 'The file could not be made. Try again, or narrow the list.';
      try { const j = JSON.parse(await e.response.data.text()); if (j.error) text = j.error; } catch { /* keep the plain message */ }
      setMsg({ ok: false, text });
    } finally { setBusy(''); }
  }

  const rows = (data && data.rows) || [];
  const filtered = data ? data.filtered : 0;
  const from = data && filtered ? (data.page - 1) * data.pageSize + 1 : 0;
  const to = data ? Math.min(filtered, data.page * data.pageSize) : 0;
  const narrowed = !!(q || people || Object.keys(picked).length || days.from || days.to);
  const note = data ? (narrowed ? `${fmt(filtered)} of ${fmt(data.total)}` : `${fmt(data.total)} in total`) : '';
  const exportBtns = mayExport && data && data.total > 0 ? (
    <span className="hd-export">
      <button type="button" className="btn btn-sm" disabled={!!busy || !filtered} onClick={() => exportAs('xlsx')} title="Download this list (with your search and filters) as Excel">
        <span aria-hidden="true">⬇</span> {busy === 'xlsx' ? 'Preparing…' : 'Excel'}
      </button>
      <button type="button" className="btn btn-sm" disabled={!!busy || !filtered} onClick={() => exportAs('csv')} title="Download this list (with your search and filters) as CSV">
        <span aria-hidden="true">⬇</span> {busy === 'csv' ? 'Preparing…' : 'CSV'}
      </button>
    </span>
  ) : null;

  const body = (
      <div className={`hd${inline ? ' hd-inline' : ''}`}>
        {data && data.total > 0 && (
          <div className="hd-bar">
            <ListToolbar
              search={data.searchable ? search : undefined}
              onSearch={data.searchable ? setSearch : undefined}
              placeholder={data.kind === 'app' || data.kind === 'tjoin' ? 'Search name, requirement, client…' : 'Search…'}
              searchWidth={220}
              filterCount={chips.length}
              panel={panel}
              chips={chips}
              onClearAll={narrowed ? clearAll : undefined}
              right={exportBtns}
            />
            {data.kind === 'app' && (data.now || data.people) && (
              <Answers data={data} picked={picked} people={people} by={by} onPeople={(v) => { setPeople(v); setPage(1); }} onBy={setBy} onPick={(next) => { setPicked((p) => { const n = { ...p, ...next }; Object.keys(n).forEach((x) => { if (!n[x]) delete n[x]; }); return n; }); setPage(1); }} />
            )}
            {msg && <div className={`hd-msg ${msg.ok ? 'ok' : 'bad'}`} role="status">{msg.text}</div>}
          </div>
        )}
        {data && data.total === 0 && msg && <div className={`hd-msg ${msg.ok ? 'ok' : 'bad'}`} role="status" style={{ margin: 12 }}>{msg.text}</div>}
        {backTo.length > 0 && <div style={{ padding: '6px 12px' }}><button type="button" className="btn btn-sm" onClick={() => { const s = backTo.slice(0, -1); setOver(backTo[backTo.length - 1]); setBackTo(s); setData(null); }}>← Back</button></div>}
        {data && data.left && (
          <div className="hd-left small-muted" style={{ padding: '6px 12px' }} data-testid="joined-left-note">
            <b>Still working: {fmt(data.stillWorking != null ? data.stillWorking : data.total)}</b>
            {' · '}
            <button type="button" className="link-btn" onClick={() => setOver(data.left.drill)}>{data.left.text}</button>
          </div>
        )}
        {data && data.also && (
          <div className="hd-left small-muted" style={{ padding: '6px 12px', display: 'flex', gap: 16, flexWrap: 'wrap' }}>
            {[].concat(data.also).map((l) => <button key={l.drill} type="button" className="link-btn" onClick={() => { setData(null); setOver(l.drill); }}>{l.text}</button>)}
          </div>
        )}
        {error && <div className="notice red" style={{ margin: 12 }}>{error} <button type="button" className="btn btn-sm" onClick={() => setTick((n) => n + 1)}>Try again</button></div>}
        {!data && !error && <div className="small-muted hd-pad">Loading…</div>}
        {data && data.total === 0 && <div className="hd-empty">{inline ? 'Nothing here in these dates. Pick another number above, or other dates.' : 'Nothing here now. Close this and pick another number.'}</div>}
        {data && data.total > 0 && filtered === 0 && (
          <div className="hd-empty">Nothing matches your search or filters. <button type="button" className="link-btn" onClick={clearAll}>Clear all</button></div>
        )}
        {data && rows.length > 0 && <div className="hd-wrap"><Rows data={data} onClose={onClose} onOver={(id) => { setBackTo((s) => [...s, over]); setData(null); setOver(id); }} onRoll={setRoll} rollBusy={rollBusy} wjMay={!!data.willJoinMay && !(params && params.asUser)} onWillJoin={saveWillJoin} wjBusy={wjBusy} mayDo={!(params && params.asUser)} /></div>}
        {replFor && (
          <WhoReplacedDialog
            appId={replFor.id}
            candidateName={replFor.name}
            onClose={() => setReplFor(null)}
            onDone={(r) => { setReplFor(null); setMsg({ ok: true, text: (r && r.message) || 'Saved. The replacement is linked.' }); setTick((t) => t + 1); }}
          />
        )}
        {dropFor && (
          <DropCandidate
            app={dropFor}
            onClose={() => setDropFor(null)}
            onDone={(said) => { setDropFor(null); setMsg({ ok: true, text: said || 'Saved. The drop is recorded.' }); setTick((t) => t + 1); }}
          />
        )}
        {/* THE MONEY OF THE WHOLE LIST (founder 2026-12-08): every client joining after the search / filters, not only this page */}
        {data && filtered > 0 && data.moneySum && (() => {
          const m = data.moneySum;
          const rs = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
          return (
            <div className="hd-money" role="status" aria-label="Invoices of the people in this list">
              <span className="hd-money-h">Invoices of these {fmt(m.joinings)} joinings</span>
              <span className="hd-money-b ok"><b>{fmt(m.paid)}</b> paid</span>
              {m.part > 0 && <span className="hd-money-b warn"><b>{fmt(m.part)}</b> part paid</span>}
              <span className="hd-money-b bad"><b>{fmt(m.overdue)}</b> overdue</span>
              <span className="hd-money-b"><b>{fmt(m.notDue)}</b> not due yet</span>
              <span className="hd-money-b muted"><b>{fmt(m.noInvoice)}</b> no invoice yet</span>
              <span className="hd-money-sep" aria-hidden="true" />
              <span className="hd-money-b">Invoiced <b>{rs(m.invoiced)}</b> <small>(with GST)</small></span>
              <span className="hd-money-b ok">Received <b>{rs(m.received)}</b></span>
              <span className="hd-money-b bad">Still due <b>{rs(m.due)}</b>{m.overdueAmount > 0 && <small> · {rs(m.overdueAmount)} overdue</small>}</span>
            </div>
          );
        })()}
        {data && filtered > 0 && (
          <div className="hd-foot">
            <span>Showing {fmt(from)}–{fmt(to)} of {fmt(filtered)}</span>
            {filtered > data.pageSize && (
              <span className="hd-pager">
                <button type="button" className="btn btn-sm" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>‹ Back</button>
                <button type="button" className="btn btn-sm" disabled={to >= filtered} onClick={() => setPage(data.page + 1)}>Next ›</button>
              </span>
            )}
          </div>
        )}
      </div>
  );
  if (inline) {
    return (
      <>
        <div className="hd-ih"><h3>{data ? data.title : 'Loading…'}</h3><span className="small-muted">{note}</span></div>
        {body}
      </>
    );
  }
  // A LATE LIST OPENS ON THE WHOLE SCREEN (user 2026-12-24: in the small window the list was hard to work through). The number's own
  // id says it is a late list, so the window is full from the start; the title covers any other "Late ..." list. A recruiter's and a BDE's
  // own "tasks" number opens the late-or-due-today list (my-today), so that and their "My tasks" list are full too (user 2026-12-24).
  const whole = /(^|[-_:.])(late|overdue)($|[-_:.])|^my-(today|action)$/i.test(String(setIdProp || '')) || /\blate\b|^My tasks\b/i.test((data && data.title) || '');
  return (
    <Modal title={data ? data.title : 'Loading…'} note={note} size={whole ? 'xwide hd-full' : 'xwide'} onClose={close} bodyStyle={whole ? { flex: 1, minHeight: 0, overflow: 'auto', padding: 0 } : { maxHeight: '74vh', overflow: 'auto', padding: 0 }}>
      {body}
    </Modal>
  );
}

// THE ANSWERS ON TOP OF A LIST (founder 2026-12-11, Sir's questions in their order): where these people are now, unique or repeated, and the same
// client by client, place by place, recruiter by recruiter ... Every number narrows the list under it.
function Answers({ data, picked, people, by, onPeople, onBy, onPick }) {
  const p = data.people;
  const x = data.cross;
  const now = data.now || [];
  const at = picked.d_now || '';
  const keyOf = (v) => (x.facet === 'd_why' ? v : listToCsv([v]));
  const hit = (value, g) => {
    const one = keyOf(value);
    const same = picked[x.facet] === one && at === (g || '');
    onPick(same ? { [x.facet]: '', d_now: '' } : { [x.facet]: one, d_now: g || '' });
  };
  const depts = (p && p.depts) || [];
  return (
    <div className="hd-ans" data-testid="list-answers">
      {(now.length > 1 || at) && (
        <>
          <span className="hd-ans-l">Where they are now</span>
          <div className="st-groups" role="group" aria-label="Where they are now">
            <button type="button" className={at ? '' : 'is-on'} aria-pressed={!at} onClick={() => onPick({ d_now: '' })}><b>{fmt(now.reduce((s, o) => s + o.n, 0))}</b> All</button>
            {now.map((o) => <button key={o.key} type="button" className={`is-${toneOfNow(o.key)}${at === o.key ? ' is-on' : ''}`} aria-pressed={at === o.key} onClick={() => onPick({ d_now: at === o.key ? '' : o.key })}><b>{fmt(o.n)}</b> {o.label}</button>)}
          </div>
        </>
      )}
      {p && (
        <>
          <span className="hd-ans-l">Unique or repeated</span>
          <div className="st-groups" role="group" aria-label="Unique and repeated profiles">
            {[['unique', p.unique, 'Unique', 'With one client only, sent once'], ['same', p.same, 'Same client again', 'The same profile sent again to the same client'], ['repeat', p.repeat, 'Multiple clients', 'The same profile with two or more clients']].map(([k, n, l, tip]) => (
              <button key={k} type="button" title={tip} className={people === k ? 'is-on' : ''} aria-pressed={people === k} onClick={() => onPeople(people === k ? '' : k)}><b>{fmt(n)}</b> {l}</button>
            ))}
            {depts.length > 1 && (
              <select className="hd-dept" aria-label="Department" value={(depts.find((o) => listToCsv(o.values) === picked.d_dept) || {}).dept || ''} onChange={(e) => { const o = depts.find((y) => y.dept === e.target.value); onPick({ d_dept: o ? listToCsv(o.values) : '' }); }}>
                <option value="">All departments</option>
                {depts.map((o) => <option key={o.dept} value={o.dept}>{`${o.dept}: ${fmt(o.unique)} unique, ${fmt(o.same)} same client, ${fmt(o.repeat)} multiple`}</option>)}
              </select>
            )}
          </div>
        </>
      )}
      {x && x.ways.length > 0 && (
        <>
          <span className="hd-ans-l">See by</span>
          <div className="st-groups" role="group" aria-label="See by">
            {x.ways.map((o) => <button key={o.key} type="button" className={by === o.key ? 'is-on' : ''} aria-pressed={by === o.key} onClick={() => onBy(by === o.key ? '' : o.key)}>{o.label}</button>)}
          </div>
          {x.by && x.rows && x.rows.length > 0 && (
            <div className="hd-cross">
              <table>
                <thead><tr><th>{`${(x.ways.find((o) => o.key === x.by) || {}).label} (${fmt(x.total)})`}</th><th>Total</th>{x.by !== 'reason' && x.cols.map(([g, l]) => <th key={g}>{l}</th>)}</tr></thead>
                <tbody>
                  {x.rows.map((o) => {
                    const mine = picked[x.facet] === keyOf(o.value);
                    return (
                      <tr key={o.value} className={mine ? 'is-on' : ''}>
                        <td><button type="button" onClick={() => hit(o.value, '')}>{o.label}</button></td>
                        <td><button type="button" onClick={() => hit(o.value, '')}><b>{fmt(o.n)}</b></button></td>
                        {x.by !== 'reason' && x.cols.map(([g]) => <td key={g}>{o.g[g] ? <button type="button" className={mine && at === g ? 'is-on' : ''} onClick={() => hit(o.value, g)}>{fmt(o.g[g])}</button> : <span className="zero">0</span>}</td>)}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

// WHY REJECTED (founder 2026-12-04: "reject ithey, endhuku reject ani reason vundali kadha"): who said no, the reason, and the step it happened at
// UNIQUE = gone to one client only; REPEATED = the same profile with several clients (founder 2026-12-10). The clients that rejected it are named
// under its Rejected badge already, so only the other ones are named here.
function SameTimes({ r }) {
  if (!r || !r.same) return null;
  const again = r.same.again || [];
  const sameTag = again.length > 0 ? <span className="hd-same hd-again" title={`Sent again to ${again.join(', ')}`}>Same client again</span> : null;
  // the other time(s) at that client, said in words: "Also at MedOne Hospitals: Nursing · Aug 2026 · Interview done"
  const mon = (d) => { const t = d ? new Date(d) : null; return t && !Number.isNaN(t.getTime()) ? t.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' }) : ''; };
  const againLine = (r.same.againWith || []).length > 0 ? (
    <span className="hd-again-o">{r.same.againWith.map((v, i) => <span key={i}>Also at {v.client}: {v.title}{v.at ? ` · ${mon(v.at)}` : ''} · {v.step}</span>)}</span>
  ) : null;
  if (r.same.n < 2) return sameTag ? <>{sameTag}{againLine}</> : <span className="hd-same hd-once">Unique</span>;
  const said = r.rejectedTimes >= 2 ? r.rejectedClientNames || [] : [];
  const others = r.same.others.filter((n) => !said.includes(n));
  return (
    <>
      <span className="hd-same">Multiple clients · {r.same.n}</span>{sameTag}{againLine}
      {others.length > 0 && <span className="hd-same-o">Also: {others.join(' · ')}</span>}
    </>
  );
}

// Rejected on two or more requirements, anywhere in the company (founder 2026-12-09: "ey candidate enni times reject ayyaaru ani
// dashboard lo teliyali"); hover lists the requirements.
function RejTimes({ r }) {
  if (!r || !(r.rejectedTimes >= 2)) return null;
  // the clients' names under it (founder 2026-12-09: "aah 4 clients kuda display avvali kadha")
  const names = r.rejectedClientNames || [];
  return (
    <>
      <span className="hd-rej" title={['Rejected on:', ...(r.rejectedOn || [])].join('\n')}>Rejected {r.rejectedTimes} times{r.rejectedClients > 1 ? ` · ${r.rejectedClients} clients` : ''}</span>
      {names.length > 0 && <span className="hd-rej-cl">{names.join(' · ')}</span>}
    </>
  );
}
function RejectWhy({ w }) {
  if (!w) return null;
  const reason = w.reason || 'No reason recorded';
  const tip = [w.by && `Rejected by: ${w.by}`, w.on && `Rejected on: ${longDay(w.on)}`, `Reason: ${reason}`, w.detail && `Detail: ${w.detail}`, w.clientSaid && `Client said: ${w.clientSaid}`, w.at && `At: ${w.at}`].filter(Boolean).join(' · ');
  return (
    <div className="hd-sub" title={tip} style={{ maxWidth: 240 }}>
      {/* WHO AND WHICH DAY FIRST (founder 2026-12-10: "ey date na reject ayyaru, evaru reject chesaro kuda teliyali"), the reason under it */}
      <b className="hd-rejby">{`By ${w.side || 'nobody recorded'}`}{w.on ? ` · ${longDay(w.on)}` : ''}</b>
      {(w.who || w.sheet) && <div>{w.who ? `entered by ${w.who}` : 'from the imported sheet'}</div>}
      <div>{reason}{w.detail ? ` - ${String(w.detail).slice(0, 80)}` : ''}{w.at ? <span className="cell-muted">{` · at ${w.at}`}</span> : null}</div>
    </div>
  );
}
