import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../api';
import useClientFilters from '../components/ats/useClientFilters.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import TabsPage from '../components/TabsPage.jsx';
import { Panel, PanelPad, PanelHead, AssignRow, EmptyMini, ScopeNote, TwoCol, Status, Modal } from '../components/proto.jsx';
import { ApprovalChainLine } from '../components/ApprovalChain.jsx';
import LeaveRequestScreen from './leave/LeaveRequestScreen.jsx'; // the ONE leave screen: the leave, the chain, who approved and when, Approve / Reject
import { dates as leaveDates } from './leave/EmployeeLeaves.jsx'; // "21 Dec 2026 – 22 Dec 2026"
import { isAdmin, isHR as hasHrmsAdmin, can } from '../permissions';
import Combo from '../components/Combo.jsx';
import EmployeeStatusTag from '../components/EmployeeStatusTag.jsx';
import { hrStatusOf, employeeStatusMatches, EMPLOYEE_STATUS_CHOICES, ALL_EMPLOYEE_STATUSES, DEFAULT_EMPLOYEE_STATUS } from '../hrStatus';
import ExportMenu from '../components/ExportMenu.jsx';
import DataIoBar from '../components/dataio/DataIoBar.jsx';
// Requests list (team, designation, approved-by, comments), Approve · Reject ·
// Reassign with the TL rule, month-wise balance + report, TL rule setting.
import {
  LeaveRequestsTable, TlRuleSetting, PartChip,
} from './leave/LeaveExtras.jsx';
import { MonthlyBalance, MonthlyReport } from './leave/LeaveMonthWise.jsx'; // month-wise leave: one view, the leave behind every number
// Balances (one employee / all employees month-wise / all employees now) and
// the holiday calendar with the full Add Holiday form.
import LeaveBalancesTab from './leave/LeaveBalancesTab.jsx';
import HolidayCalendar from './leave/HolidaysTab.jsx';
import LeaveKpiCards from './leave/LeaveKpiCards.jsx';

const today = () => new Date().toISOString().slice(0, 10);

// The employee cancels their OWN leave (founder 2026-10-30). Pending, or approved and not yet started: cancelled at once and kept
// in the history (who, when, why). Approved and already started: it goes to HR as "Cancellation Requested" (backend POST /leave/:id/cancel).
async function cancelOwnLeave(r, onDone, onError) {
  const started = r.status === 'Approved' && !r.canSelfCancel;
  const reason = window.prompt(started
    ? `This leave (${r.fromDate} to ${r.toDate}) has already started, so HR confirms the cancellation.\n\nWhy are you cancelling? (optional)`
    : `Cancel your ${r.type} leave from ${r.fromDate} to ${r.toDate}?\n\nWhy are you cancelling? (optional)`, '');
  if (reason === null) return; // closed the box: nothing happens
  try {
    const { data } = await api.post(`/leave/${r.id}/cancel`, { reason });
    if (data && data.message) window.alert(data.message);
    onDone();
  } catch (e) { onError(e.response?.data?.error || 'Could not cancel this leave'); }
}
function OwnCancelButton({ r, onDone, onError }) {
  if (!r.mine || !(r.canSelfCancel || r.status === 'Approved')) return null;
  return <button className="btn btn-sm" onClick={() => cancelOwnLeave(r, onDone, onError)}>{r.canSelfCancel ? 'Cancel leave' : 'Request Cancellation'}</button>;
}

// THE APPROVAL WORKFLOW (§15, spec item 2): Employee → TL → STL → HR → Assistant Manager → Manager → Super Admin. The chain, who approved
// and when, and the Approve / Reject controls are the ONE leave screen (./leave/LeaveRequestScreen.jsx). Nothing there decides who may
// act: the server sends `canAct` (your turn) / `canDirect` (Super Admin), and approving out of turn is answered 403 by the API.

// "each level approval required aa / visibility-only aa separate ga define
// cheyyali" — the chain is the MODEL, this panel is the POLICY. It applies to
// the NEXT request raised; a request already climbing keeps the levels and due
// dates it was raised with.
function ApprovalLevelsPanel({ canConfigure }) {
  const [levels, setLevels] = useState([]);
  const [error, setError] = useState('');

  function load() {
    api.get('/leave/approval-levels').then((res) => setLevels(res.data.levels)).catch(() => setLevels([]));
  }
  useEffect(load, []);

  async function save(level, patch) {
    setError('');
    try {
      const res = await api.put(`/leave/approval-levels/${level.level}`, patch);
      setLevels(res.data.levels);
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save that level');
    }
  }

  return (
    <Panel>
      <PanelHead title="⑤ Approval Workflow Levels" />
      <div style={{ padding: '8px 18px 4px' }} className="cell-muted">
        {['Employee', ...levels.filter((l) => l.active && !l.paused).map((l) => l.label)].join(' → ')}. The levels come from
        Administration → Organization Structure. Each level is either a
        <b> required approver</b> (the request stops and waits) or <b>visibility only</b> (they see it, it never waits on them).
        A level with nobody in the employee&apos;s department is skipped, and says so on the request.
      </div>
      {error && <div className="error-text">{error}</div>}
      {levels.map((l) => (
        <AssignRow key={l.level} style={l.active ? undefined : { opacity: 0.55 }}>
          <span>
            {l.label}
            {!l.active && <> <span className="status pending">Off</span></>}
            {l.paused && <> <span className="status pending">Paused — skipped</span></>}
            <br />
            <span className="cell-muted" style={{ fontSize: 11.5 }}>
              {l.mode === 'required' ? 'Required approver' : 'Visibility only — never gates'}
              {l.slaHours ? ` · due ${l.slaHours}h after it arrives` : ' · no due date'}
            </span>
          </span>
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span className={`status ${l.mode === 'required' ? 'pending' : 'applied'}`}>{l.mode === 'required' ? 'Required' : 'Visibility'}</span>
            {canConfigure && (
              <Combo
                value={l.mode}
                onChange={(e) => save(l, { mode: e.target.value })}
                style={{ minWidth: 150 }}
              >
                <option value="required">Required approver</option>
                <option value="visibility">Visibility only</option>
              </Combo>
            )}
            {canConfigure && (
              <button className="btn btn-sm" onClick={() => { const v = prompt(`Hours before ${l.label} is overdue (blank for none)`, l.slaHours ?? ''); if (v !== null) save(l, { slaHours: v === '' ? null : Number(v) }); }}>Due</button>
            )}
            {canConfigure && <button className="btn btn-sm" onClick={() => save(l, { active: !l.active })}>{l.active ? 'Remove from chain' : 'Add to chain'}</button>}
          </span>
        </AssignRow>
      ))}
    </Panel>
  );
}

function capLabel(t) {
  return t.unit === 'unpaid' ? 'Unpaid' : `${t.cap}/${t.unit}`;
}

// LEAVE BALANCE CARDS (founder 2026-10-26: "when an employee applies leave the leave cards must show"): one card per leave type -
// what is available now (balance minus pending), "x left of y", and what is waiting. `avail` = GET /leave/availability types.
export function LeaveBalanceCards({ avail, picked, onPick }) {
  if (!avail || !avail.length) return null;
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 8, marginBottom: 12 }}>
      {avail.map((t) => (
        <button
          key={t.type} type="button" onClick={onPick ? () => onPick(t.type) : undefined}
          style={{ textAlign: 'left', border: `1px solid ${picked === t.type ? 'var(--navy)' : 'var(--line)'}`, borderTop: `3px solid ${t.limited && t.available <= 0 ? 'var(--red, #c0392b)' : 'var(--navy)'}`, borderRadius: 8, padding: '8px 10px', background: picked === t.type ? 'var(--navy-tint, #eef3fb)' : 'var(--paper-raised, #fff)', cursor: onPick ? 'pointer' : 'default' }}
        >
          <div style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: '.05em', color: 'var(--ink-faint)', fontWeight: 700 }}>{t.type}</div>
          <div style={{ fontSize: 20, fontWeight: 600, lineHeight: 1.2 }}>{t.limited ? t.available : '∞'}</div>
          <div style={{ fontSize: 11, color: 'var(--ink-soft)' }}>
            {t.limited ? `${t.remaining} left of ${t.total}` : 'No limit'}{t.pending ? ` · ${t.pending} waiting` : ''}
          </div>
        </button>
      ))}
    </div>
  );
}

// WHO ELSE IS ON LEAVE THEN (founder 2026-10-26): a reminder of the colleagues in the same team / department who are on leave (or have
// asked for it) on the chosen dates. Only a reminder: applying is never blocked by it.
// TEAM LIMIT (founder 2026-11-25): the same call also says how many people of the employee's own team (Education Team-A, Team-B ...) may be
// on leave on one day and how many slots are left on the chosen dates; onTeamLimit hands that to the form, which stops a full team.
function WhoElseOnLeave({ from, to, employeeId, onTeamLimit = null }) {
  const [data, setData] = useState(null);
  useEffect(() => {
    if (!from || !to || to < from) { setData(null); if (onTeamLimit) onTeamLimit(null); return undefined; }
    let alive = true;
    api.get('/leave/who-else', { params: { from, to, employeeId: employeeId || undefined } })
      .then((r) => { if (alive) { setData(r.data); if (onTeamLimit) onTeamLimit(r.data.teamLimit || null); } })
      .catch(() => { if (alive) { setData(null); if (onTeamLimit) onTeamLimit(null); } });
    return () => { alive = false; };
  }, [from, to, employeeId]); // eslint-disable-line react-hooks/exhaustive-deps
  const tl = data ? data.teamLimit : null;
  const tlDays = tl ? tl.days.filter((d) => d.taken > 0) : [];
  const dmy = (d) => `${d.slice(8, 10)}-${d.slice(5, 7)}`;
  if (!data || (!data.team.length && !data.department.length && !(tl && tlDays.length))) return null;
  const line = (p) => `${p.name} (${p.fromDate.slice(8, 10)}-${p.fromDate.slice(5, 7)}${p.toDate !== p.fromDate ? ` to ${p.toDate.slice(8, 10)}-${p.toDate.slice(5, 7)}` : ''}${p.status === 'Pending' ? ', asked' : ''})`;
  return (
    <>
    {tl && tlDays.length > 0 && (
      <div className={`notice ${tl.blocked ? 'red' : 'amber'}`} style={{ display: 'block', marginBottom: 10, fontSize: 12.5 }} data-testid="team-limit">
        <b>Team leave limit — {tl.teamName}:</b> only {tl.limit} people of this team can be on leave on the same day.{' '}
        {tl.days.filter((d) => d.taken > 0).slice(0, 6).map((d) => (
          <span key={d.date} style={{ display: 'block' }}>
            {dmy(d.date)}: <b>{d.taken} of {tl.limit}</b> slots taken ({d.people.map((p) => `${p.name}${p.status === 'asked' ? ', asked' : ''}`).join(', ')}) —{' '}
            {d.full ? <b>full</b> : <>{d.left} slot{d.left === 1 ? '' : 's'} left</>}
          </span>
        ))}
        {tlDays.length > 6 && <span style={{ display: 'block' }}>and {tlDays.length - 6} more day(s)…</span>}
        {tl.blocked && <b style={{ display: 'block', marginTop: 4 }}>You cannot apply for the full day(s) above. Choose other dates.</b>}
      </div>
    )}
    {(data.team.length > 0 || data.department.length > 0) && (
    <div className="notice amber" style={{ display: 'block', marginBottom: 10, fontSize: 12.5 }}>
      <b>Reminder:</b>{' '}
      {data.team.length > 0 && <>in your team{data.teamName ? ` (${data.teamName})` : ''} <b>{data.team.length}</b> {data.team.length === 1 ? 'person is' : 'people are'} on leave on these dates: {data.team.map(line).join(', ')}. </>}
      {data.department.length > 0 && <>In your department ({data.departmentName}) <b>{data.department.length}</b> more: {data.department.slice(0, 8).map(line).join(', ')}{data.department.length > 8 ? ` and ${data.department.length - 8} more` : ''}. </>}
      {!(tl && tl.blocked) && 'You can still apply.'}
    </div>
    )}
    </>
  );
}

// The prototype's Apply Leave modal (openApplyLeaveModal, line 3908).
function ApplyLeaveModal({ types, employees, isHR, canOverride, onClose, onSaved }) {
  const [form, setForm] = useState({ employeeId: '', type: types[0]?.name || '', dayMode: 'full', halfDay: 'First Half', days: 1, fromDate: '', toDate: '', reason: '', handoverToIds: [], handoverNotes: '' });
  // WORK HANDOVER (founder 2026-11-04): who takes over, what to hand over, and documents - all right here in the apply form
  const [handPeople, setHandPeople] = useState([]);
  const [handFiles, setHandFiles] = useState([]);
  useEffect(() => {
    api.get('/leave/handover-people', { params: { employeeId: isHR && form.employeeId ? form.employeeId : undefined } })
      .then((r) => { const list = r.data.people || []; setHandPeople(list); setForm((f) => ({ ...f, handoverToIds: f.handoverToIds.filter((id) => list.some((p) => p.id === id)) })); })
      .catch(() => setHandPeople([]));
  }, [isHR, form.employeeId]);
  const [error, setError] = useState('');
  const [avail, setAvail] = useState(null);
  const [override, setOverride] = useState(false);
  const [teamLimit, setTeamLimit] = useState(null); // the team's slots for the chosen dates (who-else)
  const [overrideTeam, setOverrideTeam] = useState(false);
  const teamFull = !!(teamLimit && teamLimit.blocked && !(canOverride && overrideTeam));
  const half = form.dayMode === 'half';

  // What is available right now (balance on record minus pending) — the same
  // figure the server validates against.
  useEffect(() => {
    if (isHR && !form.employeeId) { setAvail(null); return; }
    api.get('/leave/availability', { params: { employeeId: isHR ? form.employeeId : undefined } })
      .then((r) => setAvail(r.data.types || [])).catch(() => setAvail(null));
  }, [isHR, form.employeeId]);
  const a = (avail || []).find((t) => t.type === form.type);
  // Sundays and company festival days are not counted (founder, 2026-10-15): the server says how many days
  // of the chosen dates a leave really uses, and the Days box starts at that number.
  const [count, setCount] = useState(null); // { calendarDays, countedDays, skipped: [{ date, reason }] }
  useEffect(() => {
    if (half || !form.fromDate || !form.toDate || form.toDate < form.fromDate) { setCount(null); return undefined; }
    let alive = true;
    api.get('/leave/day-count', { params: { from: form.fromDate, to: form.toDate } }).then((r) => {
      if (!alive) return;
      setCount(r.data);
      setForm((f) => ({ ...f, days: r.data.countedDays }));
    }).catch(() => { if (alive) setCount(null); });
    return () => { alive = false; };
  }, [form.fromDate, form.toDate, half]);
  // WHO WILL APPROVE WHICH DAYS (founder 2026-11-25 / 27: pay-month rule), told before the leave is sent.
  const [preview, setPreview] = useState(null);
  useEffect(() => {
    if (!form.fromDate || (!half && (!form.toDate || form.toDate < form.fromDate)) || (isHR && !form.employeeId)) { setPreview(null); return undefined; }
    let alive = true;
    api.get('/leave/split-preview', {
      params: {
        from: form.fromDate, to: half ? form.fromDate : form.toDate, days: half ? undefined : Number(form.days) || undefined,
        halfDay: half ? form.halfDay : undefined, employeeId: isHR ? form.employeeId : undefined,
      },
    }).then((r) => { if (alive) setPreview(r.data.split); }).catch(() => { if (alive) setPreview(null); });
    return () => { alive = false; };
  }, [form.fromDate, form.toDate, form.days, form.halfDay, form.employeeId, half, isHR]);
  // THE FIRST LEAVE OF THE PAY MONTH IS SICK LEAVE (founder 2026-12-04): how many of these days will come out of Sick Leave.
  const [asSick, setAsSick] = useState(null);
  useEffect(() => {
    if (!form.type || !form.fromDate || (!half && (!form.toDate || form.toDate < form.fromDate)) || (isHR && !form.employeeId)) { setAsSick(null); return undefined; }
    let alive = true;
    api.get('/leave/sick-preview', {
      params: {
        type: form.type, from: form.fromDate, to: half ? form.fromDate : form.toDate, days: half ? undefined : Number(form.days) || undefined,
        halfDay: half ? form.halfDay : undefined, employeeId: isHR ? form.employeeId : undefined,
      },
    }).then((r) => { if (alive) setAsSick(r.data.sick); }).catch(() => { if (alive) setAsSick(null); });
    return () => { alive = false; };
  }, [form.type, form.fromDate, form.toDate, form.days, form.halfDay, form.employeeId, half, isHR]);
  const calSpan = form.fromDate && form.toDate ? Math.max(1, Math.round((new Date(form.toDate) - new Date(form.fromDate)) / 86400000) + 1) : null;
  const allOff = !!(count && count.calendarDays > 0 && count.countedDays === 0);
  const span = count ? count.countedDays : calSpan;
  const days = half ? 0.5 : Number(form.days) || 0;
  // the day counted as Sick Leave needs none of this type's balance
  const over = !!(a && a.limited && days - (asSick ? asSick.days : 0) > a.available);

  async function submit() {
    setError('');
    if (!form.fromDate || (!half && !form.toDate)) { setError(half ? 'Choose the date.' : 'From and To dates are required.'); return; }
    if (!half && form.toDate < form.fromDate) { setError('To date cannot be before From date.'); return; }
    if (allOff) { setError('These dates are all Sundays or company holidays, so no leave is needed for them.'); return; }
    if (!half && (days <= 0 || (span && days > span))) { setError(`Days must be between 0.5 and ${span || 1}.`); return; }
    if (over && !(canOverride && override)) { setError(`Not enough ${form.type} balance: ${a.available} day(s) available, ${days} requested.`); return; }
    if (teamFull) { setError(teamLimit.message); return; }
    try {
      const made = await api.post('/leave', {
        handoverToIds: form.handoverToIds.length ? form.handoverToIds : undefined,
        handoverNotes: form.handoverNotes || undefined,
        employeeId: isHR ? form.employeeId : undefined,
        type: form.type,
        fromDate: form.fromDate,
        toDate: half ? form.fromDate : form.toDate,
        days,
        halfDay: half ? form.halfDay : undefined,
        reason: form.reason,
        overrideBalance: canOverride && override ? true : undefined,
        overrideTeamLimit: canOverride && overrideTeam ? true : undefined,
      });
      // the handover documents, one by one, once the leave exists
      const failed = [];
      for (const file of handFiles) {
        const fd = new FormData();
        fd.append('file', file);
        // eslint-disable-next-line no-await-in-loop
        try { await api.post(`/leave/${made.data.id}/handover-files`, fd); } catch (e) { failed.push(`${file.name}: ${e.response?.data?.error || 'not added'}`); }
      }
      if (failed.length) window.alert(`The leave was applied, but some documents were not added:\n${failed.join('\n')}`); // eslint-disable-line no-alert
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not submit the request');
    }
  }

  return (
    <Modal
      title="Apply Leave"
      onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={teamFull} title={teamFull ? 'Your team is full on these dates' : undefined} onClick={submit}>Submit</button></>}
    >
      {isHR && (
        <div className="field">
          <label>Employee</label>
          <Combo value={form.employeeId} onChange={(e) => setForm({ ...form, employeeId: e.target.value })}>
            <option value="">Select employee</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Combo>
        </div>
      )}
      <LeaveBalanceCards avail={avail} picked={form.type} onPick={(type) => { if (types.some((t) => t.name === type)) setForm({ ...form, type }); }} />
      <div className="field">
        <label>Type</label>
        <Combo value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>
          {types.map((t) => <option key={t.id}>{t.name}</option>)}
        </Combo>
        {a && (
          <div className={`lvx-avail${over ? ' bad' : ''}`}>
            {a.limited
              ? <>Available: <b>{a.available}</b> day(s) — {a.remaining} left of {a.total}{a.pending ? `, ${a.pending} pending` : ''}.</>
              : <>No entitlement limit on {a.type}{a.pending ? ` · ${a.pending} day(s) pending` : ''}.</>}
          </div>
        )}
      </div>
      {/* FULL DAY / HALF DAY */}
      <div className="lvx-halfday">
        <label><input type="radio" name="dayMode" checked={!half} onChange={() => setForm({ ...form, dayMode: 'full' })} /> Full day</label>
        <label><input type="radio" name="dayMode" checked={half} onChange={() => setForm({ ...form, dayMode: 'half' })} /> Half day</label>
        {half && (
          <Combo value={form.halfDay} onChange={(e) => setForm({ ...form, halfDay: e.target.value })} style={{ minWidth: 140 }}>
            <option>First Half</option>
            <option>Second Half</option>
          </Combo>
        )}
      </div>
      <div className="grid-2">
        <div className="field"><label>{half ? 'Date' : 'From'}</label><input type="date" value={form.fromDate} onChange={(e) => setForm({ ...form, fromDate: e.target.value, toDate: form.toDate && form.toDate >= e.target.value ? form.toDate : e.target.value, days: form.toDate && form.toDate >= e.target.value ? form.days : 1 })} /></div>
        {!half && <div className="field"><label>To</label><input type="date" value={form.toDate} min={form.fromDate || undefined} onChange={(e) => { const to = e.target.value; const n = form.fromDate && to ? Math.max(1, Math.round((new Date(to) - new Date(form.fromDate)) / 86400000) + 1) : 1; setForm({ ...form, toDate: to, days: n }); }} /></div>}
        {!half && <div className="field"><label>Days</label><input type="number" min="0.5" step="0.5" max={span || undefined} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} /></div>}
        {half && <div className="field"><label>Days</label><input value="0.5" disabled /></div>}
      </div>
      {!half && count && count.skipped.length > 0 && (
        <div className="lvx-muted" style={{ marginBottom: 8 }}>
          {allOff
            ? 'These dates are all Sundays or company holidays, so no leave is needed.'
            : <>Counted: <b>{count.countedDays}</b> day{count.countedDays === 1 ? '' : 's'} of {count.calendarDays}. Not counted: {count.skipped.map((s) => `${s.date.slice(8, 10)}-${s.date.slice(5, 7)} (${s.reason})`).join(', ')}.</>}
        </div>
      )}
      {asSick && !allOff && (
        <div className="notice amber" style={{ display: 'block', marginBottom: 10, fontSize: 12.5 }} data-testid="sick-preview">
          <b>{asSick.days} of {asSick.ofDays} day{asSick.ofDays === 1 ? '' : 's'} will count as {asSick.type}</b>: the first leave of the pay month{asSick.months.length ? ` (${asSick.months.join(', ')})` : ''}. The rest comes out of {form.type}.
        </div>
      )}
      {preview && !allOff && (
        <div className="notice amber" style={{ display: 'block', marginBottom: 10, fontSize: 12.5 }} data-testid="split-preview">
          <b>Who will approve this leave.</b>
          {preview.months.map((m) => <div key={m.key}>Pay month {m.rangeText}: {m.usedBefore} day(s) already applied. The first {preview.limit}{m.carried > 0 ? ` + ${m.carried} carried-forward day(s)` : ''} need the TL{preview.hrName ? ' and HR' : ''}.</div>)}
          {preview.parts.map((p) => {
            const lead = preview.leadName ? `${isHR ? 'the TL' : 'your TL'} (${preview.leadName})` : '';
            const hr = preview.hrName ? `HR (${preview.hrName})` : '';
            return (
              <div key={p.fromDate}>
                {leaveDates(p.fromDate, p.toDate)} — {p.days} day{p.days === 1 ? '' : 's'}: <b>{p.kind === 'sa' || (!lead && !hr) ? 'the Super Admin' : [lead, hr].filter(Boolean).join(', then ')}</b>
              </div>
            );
          })}
          {preview.parts.length > 1 && <div>Each part is approved or rejected on its own.</div>}
        </div>
      )}
      <WhoElseOnLeave from={form.fromDate} to={half ? form.fromDate : form.toDate} employeeId={isHR ? form.employeeId : undefined} onTeamLimit={setTeamLimit} />
      {teamLimit && teamLimit.blocked && canOverride && (
        <label className="lvx-muted" style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={overrideTeam} onChange={(e) => setOverrideTeam(e.target.checked)} /> Apply beyond the team limit (HR override, recorded in the audit log)
        </label>
      )}
      <div className="field"><label>Reason</label><textarea rows="2" value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
      {/* several people can take over (a checkbox list); who is listed follows the rule on the server: a TL sees the TLs and their own
          department, everybody else their own department (founder 2026-11-04) */}
      <div className="field"><label>Work handed over to {form.handoverToIds.length > 0 && <span className="small-muted">({form.handoverToIds.length} picked)</span>}</label>
        {handPeople.length === 0
          ? <div className="small-muted">Nobody to pick (your department has no one else working).</div>
          : (
            <div style={{ maxHeight: 180, overflowY: 'auto', border: '1px solid var(--line, #e5e7eb)', borderRadius: 8, padding: '6px 10px' }}>
              {handPeople.map((p) => (
                <label key={p.id} style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '4px 0', fontWeight: 400, cursor: 'pointer' }}>
                  <input type="checkbox" style={{ width: 'auto' }} checked={form.handoverToIds.includes(p.id)}
                    onChange={(e) => setForm((f) => ({ ...f, handoverToIds: e.target.checked ? [...f.handoverToIds, p.id] : f.handoverToIds.filter((x) => x !== p.id) }))} />
                  <span>{p.name}{p.employeeCode ? ` · ${p.employeeCode}` : ''}{p.department ? ` · ${p.department}` : ''}{p.lead ? ' · TL' : ''}</span>
                </label>
              ))}
            </div>
          )}
      </div>
      <div className="field"><label>What to hand over (reports, pending work)</label>
        <textarea rows="3" value={form.handoverNotes} maxLength={3000} placeholder="For example: send the daily candidate report to the TL at 6 PM; call back the 3 candidates in the sheet" onChange={(e) => setForm({ ...form, handoverNotes: e.target.value })} />
      </div>
      <div className="field"><label>Documents for the handover (PDF, picture, Word, Excel - up to 10)</label>
        <input type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.webp,.doc,.docx,.xls,.xlsx,.csv" onChange={(e) => setHandFiles(Array.from(e.target.files || []).slice(0, 10))} />
        {handFiles.length > 0 && <div className="small-muted">{handFiles.map((f) => f.name).join(', ')}</div>}
      </div>
      {over && canOverride && (
        <label className="lvx-muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={override} onChange={(e) => setOverride(e.target.checked)} /> Apply beyond the balance (HR override)
        </label>
      )}
      {error && <div className="error-text">{error}</div>}
    </Modal>
  );
}

// ONE FILTER BAR FOR EVERY LEAVE TAB. Employee ID, name, department, leave
// type, a date range (a request matches when its dates overlap the range) and
// status — all working together over whatever the server already scoped.
const LEAVE_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancellation Requested', 'Cancelled'];
const EMPTY_LEAVE_FILTERS = { code: '', name: '', department: '', empStatus: '', type: '', from: '', to: '', status: '' };
// ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the request lists open on the people who are still here (Active = everybody who has not left,
// notice period included); Exited / Relieved are one choice away and their status is written beside the name. The Reports and Per employee
// tabs keep opening on everybody: their cards and footer totals are sums of the very rows on screen.
const OPENING_LEAVE_FILTERS = { ...EMPTY_LEAVE_FILTERS, empStatus: DEFAULT_EMPLOYEE_STATUS };

// hrms-24 §3 — the filter bar, as the server-side export's query. The export
// runs the Leave list's own scoped query with these narrowing it, so the file
// holds exactly the matching rows (routes/insights.js).
function leaveExportParams(f) {
  return {
    code: f.code, name: f.name, department: f.department, empStatus: f.empStatus,
    type: f.type, status: f.status, leaveFrom: f.from, leaveTo: f.to,
  };
}

function leaveMatches(r, f, { skipRequestFields = false } = {}) {
  const e = r.employee || r;
  if (f.code && !String(e.employeeCode || '').toLowerCase().includes(f.code.trim().toLowerCase())) return false;
  if (f.name && !String(e.name || '').toLowerCase().includes(f.name.trim().toLowerCase())) return false;
  if (f.department && e.department !== f.department) return false;
  // The person's status: Active / Exited / Relieved (hrStatus.js groups), or Notice Period / Inactive / Suspended.
  // WHOLE HISTORY (founder 2026-11-20): a typed name or ID looks at everybody - people who have left too - unless a status was picked on purpose
  const searching = !!(f.code || f.name) && f.empStatus === DEFAULT_EMPLOYEE_STATUS;
  if (f.empStatus && !searching && !employeeStatusMatches(f.empStatus, e.employmentStatus)) return false;
  if (skipRequestFields) return true;
  if (f.type && r.type !== f.type) return false;
  if (f.status && r.status !== f.status) return false;
  const start = r.fromDate || '';
  const end = r.toDate || r.fromDate || '';
  if (f.from && end && end < f.from) return false;
  if (f.to && start && start > f.to) return false;
  return true;
}

function LeaveFilterBar({ filters, setFilters, departments, types, children, requestFields = true, opening = EMPTY_LEAVE_FILTERS }) {
  const set = (k, v) => setFilters((f) => ({ ...f, [k]: v }));
  // "Clear" returns to the opening view of the tab (Active employees first where the tab opens on Active), not to everybody.
  const on = Object.keys(opening).some((k) => String(filters[k] || '') !== String(opening[k] || ''));
  return (
    <div className="filter-row" style={{ marginTop: 14, marginBottom: 12 }}>
      <input placeholder="Employee ID" value={filters.code} onChange={(e) => set('code', e.target.value)} />
      <input placeholder="Employee name" value={filters.name} onChange={(e) => set('name', e.target.value)} />
      <Combo value={filters.department} onChange={(e) => set('department', e.target.value)}>
        <option value="">All departments</option>
        {departments.map((d) => <option key={d}>{d}</option>)}
      </Combo>
      <Combo value={filters.empStatus} title="Employee status: Active = everybody who has not left (including probation and notice period)" onChange={(e) => set('empStatus', e.target.value)}>
        <option value="">{ALL_EMPLOYEE_STATUSES}</option>
        {EMPLOYEE_STATUS_CHOICES.map((s) => <option key={s}>{s}</option>)}
      </Combo>
      {requestFields && (
        <>
          <Combo value={filters.type} onChange={(e) => set('type', e.target.value)}>
            <option value="">All leave types</option>
            {/* only the leave types in use: a paused one is not offered (founder 2026-11-14) */}
            {types.filter((t) => t.active !== false).map((t) => <option key={t.id || t.name} value={t.name}>{t.code ? `${t.name} (${t.code})` : t.name}</option>)}
          </Combo>
          <input type="date" aria-label="From" title="From" value={filters.from} onChange={(e) => set('from', e.target.value)} />
          <input type="date" aria-label="To" title="To" value={filters.to} onChange={(e) => set('to', e.target.value)} />
          <Combo value={filters.status} onChange={(e) => set('status', e.target.value)}>
            <option value="">All statuses</option>
            {LEAVE_STATUSES.map((s) => <option key={s}>{s}</option>)}
          </Combo>
        </>
      )}
      {on && <button className="btn btn-sm" onClick={() => setFilters(opening)}>Clear</button>}
      {children}
    </div>
  );
}

function DashboardTab({ user, isHR, canEditPolicy, canApprove, canConfigure, reloadKey, onReload }) {
  const [chainFor, setChainFor] = useState(null);
  const [requests, setRequests] = useState([]);
  const [types, setTypes] = useState([]);
  const [reasons, setReasons] = useState([]);
  const [caps, setCaps] = useState(null);
  const [onLeave, setOnLeave] = useState(null);
  const [filters, setFilters] = useState(OPENING_LEAVE_FILTERS);
  const [error, setError] = useState('');

  // The person's own leave cards on top of the page (founder 2026-10-26); a login with no employee record gets none.
  const [myAvail, setMyAvail] = useState(null);
  function load() {
    api.get('/leave/availability').then((r) => setMyAvail(r.data.types || [])).catch(() => setMyAvail(null));
    api.get('/leave').then((res) => setRequests(res.data));
    api.get('/leave/types').then((res) => setTypes(res.data));
    api.get('/leave/reasons').then((res) => setReasons(res.data));
    api.get('/leave/concurrency-policy').then((res) => setCaps(res.data));
    if (isHR) api.get('/leave/on-leave-today').then((res) => setOnLeave(res.data)).catch(() => setOnLeave(null));
  }
  useEffect(load, [isHR, reloadKey]);

  const [policyMsg, setPolicyMsg] = useState('');
  async function saveSandwich(on) {
    setPolicyMsg('');
    try {
      const res = await api.put('/leave/sandwich-policy', { sandwichLeave: on });
      setCaps((c) => ({ ...c, sandwichLeave: res.data.sandwichLeave }));
      setPolicyMsg(`Saved. Holidays between leave days are ${res.data.sandwichLeave ? 'now counted as leave' : 'no longer counted as leave'}.`);
    } catch (e) { setPolicyMsg(e.response?.data?.error || 'Could not save. Try again.'); }
  }

  async function saveTeamLimit(patch) {
    try {
      const res = await api.put('/leave/team-limit', patch);
      setCaps((c) => ({ ...c, teamLeaveLimit: res.data.teamLeaveLimit }));
      setPolicyMsg(res.data.teamLeaveLimit.enabled ? `Saved. At most ${res.data.teamLeaveLimit.limit} people of one team can be on leave on the same day.` : 'Saved. The team leave limit is off.');
    } catch (e) { setPolicyMsg(e.response?.data?.error || 'Could not save. Try again.'); }
  }

  // The first leave of every pay month counts as Sick Leave (founder 2026-12-04).
  async function saveSickFirst(enabled) {
    setPolicyMsg('');
    try {
      const res = await api.put('/leave/sick-first', { enabled });
      setCaps((c) => ({ ...c, sickFirst: res.data.sickFirst }));
      setPolicyMsg(res.data.sickFirst.enabled ? 'Saved. The first leave of every pay month now counts as Sick Leave.' : 'Saved. Leave counts only under the type applied for.');
    } catch (e) { setPolicyMsg(e.response?.data?.error || 'Could not save. Try again.'); }
  }

  // Leave approval by pay month: first days Team Lead then HR, the rest Super Admin (founder 2026-11-25 / 27).
  async function saveSplit(enabled) {
    setPolicyMsg('');
    try {
      const res = await api.put('/leave/split-approval', { enabled });
      setCaps((c) => ({ ...c, splitApproval: res.data.splitApproval }));
      setPolicyMsg(res.data.splitApproval.enabled ? 'Saved. New leaves follow the pay-month approval rule.' : 'Saved. New leaves follow the earlier rule (the TL decides short leaves, longer ones go to HR / the Super Admin).');
    } catch (e) { setPolicyMsg(e.response?.data?.error || 'Could not save. Try again.'); }
  }

  async function saveCaps(patch) {
    const res = await api.put('/leave/concurrency-policy', patch);
    // The PUT echoes the whole HrConfig row, where escalationOrder is still the
    // raw comma string — keep the parsed array the GET gave us.
    setCaps({
      ...caps,
      concurrentLeaveCapPct: res.data.concurrentLeaveCapPct,
      concurrentLeaveCapFlat: res.data.concurrentLeaveCapFlat,
      leaveReasonThresholdDays: res.data.leaveReasonThresholdDays,
    });
  }

  // Approvals of leaveReasonThresholdDays or more need one of the configured
  // reasons; rejections always need free text.
  async function decide(request, status) {
    setError('');
    const body = { status };
    if (status === 'Rejected') {
      const why = prompt(`Reject ${request.employee?.name || 'this'} leave request — reason (the employee sees this):`, '');
      if (why === null) return;
      if (!why.trim()) { setError('A rejection reason is required.'); return; }
      body.rejectReason = why.trim();
    }
    if (status === 'Approved') {
      const days = request.days || 1;
      const active = reasons.filter((r) => r.active);
      if (caps && days >= caps.leaveReasonThresholdDays && active.length) {
        const list = active.map((r, i) => `${i + 1}. ${r.label}`).join('\n');
        const pick = prompt(`Approve leave — ${days} day(s). Reason:\n${list}`, '1');
        if (pick === null) return;
        body.approvalReason = (active[(Number(pick) || 1) - 1] || active[0]).label;
      }
    }
    try {
      const res = await api.patch(`/leave/${request.id}/decision`, body);
      // a TL's leave approved by HR waits for the Super Admin (founder 2026-10-28)
      if (res && res.data && res.data.sentToSuperAdmin) window.alert(`Sent to the Super Admin for final approval. ${request.employee?.name || 'This'} leave stays Pending until the Super Admin approves.`);
      onReload();
    } catch (err) {
      setError(err.response?.data?.error || 'Could not record the decision');
    }
  }

  async function requestCancel(id) { await api.patch(`/leave/${id}/cancel-request`); onReload(); }
  // Super Admin: a leave request made twice by mistake goes completely
  const mayDeleteRequest = user && user.role === 'SUPER_ADMIN' && !user.hrSuper;
  async function deleteRequest(r) {
    if (!window.confirm(`Delete this ${r.type} request of ${r.employee?.name || 'this employee'} (${r.fromDate})? It cannot be brought back.`)) return;
    try { await api.delete(`/leave/${r.id}`); onReload(); } catch (e) { window.alert(e.response?.data?.error || 'Could not delete it.'); }
  }

  async function editCap(type) {
    const v = prompt(`Annual/monthly cap for ${type.name} (${type.unit})`, type.cap);
    if (v === null) return;
    await api.put(`/leave/types/${type.id}`, { cap: Number(v) || 0 });
    onReload();
  }
  async function toggleType(type) { await api.put(`/leave/types/${type.id}`, { active: !type.active }); onReload(); }
  async function addType() {
    const name = prompt('Leave type name?');
    if (!name || !name.trim()) return;
    const code = prompt('Short code (e.g. CL)?', '') || name.slice(0, 2).toUpperCase();
    const cap = Number(prompt('Cap per year?', '12')) || 0;
    await api.post('/leave/types', { name: name.trim(), code, cap, unit: 'yr' });
    onReload();
  }
  async function addReason() {
    const label = prompt('Approval reason?');
    if (!label || !label.trim()) return;
    await api.post('/leave/reasons', { label: label.trim() });
    onReload();
  }
  async function toggleReason(reason) { await api.put(`/leave/reasons/${reason.id}`, { active: !reason.active }); onReload(); }

  const lvf = useClientFilters('leaverequests', requests.filter((r) => leaveMatches(r, filters)), { days: (r) => r.days, applied: (r) => r.createdAt, location: (r) => r.employee?.location }, null, { noun: 'requests', storageKey: 'lv-dash' });
  const scoped = lvf.rows;
  // Only genuinely pending requests are "pending" here (not people who left, repeats or very old ones).
  const pending = scoped.filter((r) => r.status === 'Pending' && (!r.pendingState || r.pendingState === 'genuine'));
  const departments = [...new Set(requests.map((r) => r.employee?.department).filter(Boolean))].sort();

  return (
    <div>
      {/* No charts and no Sync with Pulse here (founder 2026-11-02: "charts thisai and sync with pulse remove that"): my balance, the filters,
          then the lists. */}
      {myAvail && myAvail.length > 0 && (
        <Panel style={{ marginBottom: 14 }}>
          <PanelHead title="My leave balance" />
          <div style={{ padding: '10px 14px 2px' }}><LeaveBalanceCards avail={myAvail} /></div>
        </Panel>
      )}

      <LeaveFilterBar filters={filters} setFilters={setFilters} departments={departments} types={types} opening={OPENING_LEAVE_FILTERS}>
        <span className="small-muted" style={{ alignSelf: 'center' }}>{scoped.length} of {requests.length}</span>
        <span style={{ marginLeft: 'auto' }}>
          <ExportMenu url="/insights/leave/export" params={leaveExportParams(filters)} note="The requests matching these filters" />
        </span>
      </LeaveFilterBar>
      {lvf.bar}

      {error && <div className="error-text">{error}</div>}

      <TwoCol>
        {/* ① Approval chain — WHERE EACH REQUEST CURRENTLY SITS */}
        <Panel>
          <PanelHead title="① Pending Leave Requests" />
          {pending.length === 0
            ? <EmptyMini>No pending requests.</EmptyMini>
            : pending.slice(0, 8).map((r) => {
              const wf = r.workflow;
              // ACTING IS THE CURRENT OWNER'S ALONE. The matrix half comes
              // from the engine (canApprove); the ownership half is the
              // resolved owner of the step the request is actually on. A
              // Manager made view-only in Role Catalog fails the first half
              // and simply has no buttons. Either way the API is what
              // refuses — out-of-turn is answered 403, not merely hidden.
              const isOwner = !!wf && wf.currentOwnerUserId === user?.id;
              // A Super Admin may decide directly from any step — recorded as
              // a Direct Super Admin Approval, never as somebody else's turn.
              const isSA = user?.role === 'SUPER_ADMIN' || user?.hrmsRole === 'SUPER_ADMIN';
              const mayDecide = canApprove && (isOwner || isSA);
              const direct = mayDecide && !isOwner;
              return (
                <AssignRow key={r.id}>
                  <span>
                    {r.employee?.name || 'You'}<br />
                    <span className="cell-muted" style={{ fontSize: 11.5 }}>
                      {r.type} · {r.fromDate}{r.toDate && r.toDate !== r.fromDate ? ` → ${r.toDate}` : ''}
                    </span>
                    {r.split && <> <PartChip split={r.split} /></>}
                    {wf && wf.currentOwnerName && (
                      <div style={{ fontSize: 11.5, marginTop: 3 }}>
                        Waiting for <b>{wf.currentOwnerName}</b>
                        {wf.overdue && <> <span className="status overdue">Overdue</span></>}
                      </div>
                    )}
                    {wf && <ApprovalChainLine workflow={wf} compact />}
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {/* It opens the request with its chain, the reason, the employee's comments, the TL rule, Approve / Reject and the reassign picker. */}
                    <button className={`btn btn-sm${mayDecide ? ' btn-primary' : ''}`} title={mayDecide ? (direct ? 'Approve or reject now - the levels still waiting are skipped' : 'Approve, reject or reassign') : 'See who approves this request'} onClick={() => setChainFor(r.id)}>{mayDecide ? 'Approve / Reject' : 'View'}</button>
                    {/* No Delete here (founder 2026-11-14): a pending request is decided with Approve / Reject. */}
                  </span>
                </AssignRow>
              );
            })}
        </Panel>

        {/* ② Leave types & policy */}
        <Panel>
          <PanelHead title="② Leave Types & Policy">
            {canEditPolicy && <button className="btn btn-sm" onClick={addType}>+ Add</button>}
          </PanelHead>
          {types.map((t) => (
            <AssignRow key={t.id} style={t.active ? undefined : { opacity: 0.55 }}>
              <span>
                {t.name} ({t.code})
                {t.carries && <> <span className="status active">Carries forward</span></>}
                {!t.active && <> <span className="status pending">Paused</span></>}
              </span>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span className="cell-muted">{capLabel(t)}</span>
                {canEditPolicy && <button className="btn btn-sm" onClick={() => editCap(t)}>Edit</button>}
                {canEditPolicy && <button className="btn btn-sm" onClick={() => toggleType(t)}>{t.active ? 'Pause' : 'Resume'}</button>}
              </span>
            </AssignRow>
          ))}
          {caps && (
            <>
              <AssignRow>
                <span>
                  <b>Concurrent Leave Cap</b><br />
                  <span className="cell-muted" style={{ fontSize: 11.5 }}>Max % of a department that can be on leave for the same dates at once.</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b>{caps.concurrentLeaveCapPct}%</b>
                  {canEditPolicy && <button className="btn btn-sm" onClick={() => { const v = prompt('New value for Concurrent Leave Cap %', caps.concurrentLeaveCapPct); if (v !== null) saveCaps({ concurrentLeaveCapPct: Number(v) || 0 }); }}>Edit</button>}
                </span>
              </AssignRow>
              <AssignRow>
                <span>
                  <b>Concurrent Leave Cap — Flat Headcount</b><br />
                  <span className="cell-muted" style={{ fontSize: 11.5 }}>Absolute max people from one department on leave at once — the stricter cap wins.</span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <b>{caps.concurrentLeaveCapFlat}</b>
                  {canEditPolicy && <button className="btn btn-sm" onClick={() => { const v = prompt('New value for Flat headcount cap', caps.concurrentLeaveCapFlat); if (v !== null) saveCaps({ concurrentLeaveCapFlat: Number(v) || 0 }); }}>Edit</button>}
                </span>
              </AssignRow>
              {/* TEAM LEAVE LIMIT (founder 2026-11-25): at most N people of ONE team on leave on one day */}
              {caps.teamLeaveLimit && (
                <AssignRow>
                  <span>
                    <b>Team leave limit</b><br />
                    <span className="cell-muted" style={{ fontSize: 11.5 }}>
                      {caps.teamLeaveLimit.enabled
                        ? `At most ${caps.teamLeaveLimit.limit} people of the same team (for example Education Team-A) can be on leave on the same day. The next person cannot apply for that day. Every team is counted on its own; people with no team are not limited.`
                        : 'Off: people can apply even when their team is already away.'}
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <b>{caps.teamLeaveLimit.enabled ? `${caps.teamLeaveLimit.limit} per team` : 'Off'}</b>
                    {canEditPolicy && <button className="btn btn-sm" onClick={() => { const v = prompt('How many people of one team may be on leave on the same day?', caps.teamLeaveLimit.limit); if (v !== null && Number(v) >= 1) saveTeamLimit({ limit: Number(v), enabled: true }); }}>Edit</button>}
                    {canEditPolicy && <button className="btn btn-sm" onClick={() => saveTeamLimit({ enabled: !caps.teamLeaveLimit.enabled })}>{caps.teamLeaveLimit.enabled ? 'Switch off' : 'Switch on'}</button>}
                  </span>
                </AssignRow>
              )}
              {/* LEAVE APPROVAL BY PAY MONTH (founder 2026-11-25 / 27) */}
              {caps.splitApproval && (
                <AssignRow>
                  <span>
                    <b>Leave approval by pay month</b><br />
                    <span className="cell-muted" style={{ fontSize: 11.5 }}>
                      {!caps.splitApproval.enabled
                        ? `Off: the TL decides a leave of up to ${caps.splitApproval.limit} days; a longer one goes to HR / the Super Admin.`
                        : caps.splitApproval.blockedBy
                          ? `On, but doing nothing now. ${caps.splitApproval.blockedBy}`
                          : `The first ${caps.splitApproval.limit} days of leave in a pay month need the Team Lead and then HR (STL and Manager only see them). Every further day of that month needs the Super Admin only. Carry-forward leave days saved from the earlier pay months are added to the Team Lead's days. A leave crossing the limit is split, and each part is approved or rejected on its own. A TL's own leave still goes to the Super Admin. The number is the TL Approval Rule limit below. Leaves already applied are not changed.`}
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`status ${caps.splitApproval.applies ? 'active' : 'hold'}`}>{caps.splitApproval.enabled ? 'On' : 'Off'}</span>
                    {canEditPolicy && <button className="btn btn-sm" data-testid="split-switch" onClick={() => saveSplit(!caps.splitApproval.enabled)}>{caps.splitApproval.enabled ? 'Switch off' : 'Switch on'}</button>}
                  </span>
                </AssignRow>
              )}
              {/* THE FIRST LEAVE OF THE MONTH IS SICK LEAVE (founder 2026-12-04) */}
              {caps.sickFirst && (
                <AssignRow>
                  <span>
                    <b>First leave of the month is Sick Leave</b><br />
                    <span className="cell-muted" style={{ fontSize: 11.5 }}>
                      {caps.sickFirst.enabled
                        ? 'On: the first leave day of every pay month counts as Sick Leave, even when Casual or Planned Leave was applied for. A month with no leave carries its Sick Leave day forward. Counted for all of 2026. Salary is not changed.'
                        : 'Off: leave counts only under the type applied for.'}
                    </span>
                  </span>
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span className={`status ${caps.sickFirst.enabled ? 'active' : 'hold'}`}>{caps.sickFirst.enabled ? 'On' : 'Off'}</span>
                    {canEditPolicy && <button className="btn btn-sm" data-testid="sick-switch" onClick={() => saveSickFirst(!caps.sickFirst.enabled)}>{caps.sickFirst.enabled ? 'Switch off' : 'Switch on'}</button>}
                  </span>
                </AssignRow>
              )}
              {/* HRMS item 6 — the sandwich rule. */}
              <AssignRow>
                <span>
                  <b>Holiday between two leave days</b><br />
                  <span className="cell-muted" style={{ fontSize: 11.5 }}>
                    {caps.sandwichLeave
                      ? 'Counted as leave. Example: leave on Saturday and Monday — Sunday (the week off) is leave too.'
                      : 'Not counted. A holiday or weekly off stays a day off, even between two leave days.'}
                  </span>
                </span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className={`status ${caps.sandwichLeave ? 'active' : 'hold'}`}>{caps.sandwichLeave ? 'On' : 'Off'}</span>
                  {canConfigure && <button className="btn btn-sm" onClick={() => saveSandwich(!caps.sandwichLeave)}>{caps.sandwichLeave ? 'Turn off' : 'Turn on'}</button>}
                </span>
              </AssignRow>
              {policyMsg && <div className="small-muted" style={{ padding: '4px 18px 8px' }}>{policyMsg}</div>}
            </>
          )}
        </Panel>
      </TwoCol>

      <TwoCol>
        {/* ③ Approval reasons */}
        <Panel>
          <PanelHead title="③ Leave Approval Reasons">
            {canEditPolicy && <button className="btn btn-sm" onClick={addReason}>+ Add</button>}
          </PanelHead>
          <div style={{ padding: '8px 18px 4px' }} className="cell-muted">
            Shown as options when approving a leave request of {caps?.leaveReasonThresholdDays ?? 4}+ days.
          </div>
          {reasons.map((r) => (
            <AssignRow key={r.id} style={r.active ? undefined : { opacity: 0.55 }}>
              <span>{r.label}{!r.active && <> <span className="status pending">Paused</span></>}</span>
              <span>{canEditPolicy && <button className="btn btn-sm" onClick={() => toggleReason(r)}>{r.active ? 'Pause' : 'Resume'}</button>}</span>
            </AssignRow>
          ))}
        </Panel>

        {/* ④ Department-wise */}
        <Panel>
          <PanelHead title="④ Employees on Leave — Department Wise" />
          {onLeave && onLeave.total === 0 && <EmptyMini>No one on leave today.</EmptyMini>}
          {(onLeave?.departments || []).map((d) => (
            <AssignRow key={d.department}>
              <span>{d.department}</span>
              <span><span className={`status ${d.onLeave > 0 ? 'pending' : 'active'}`}>{d.onLeave} on leave</span></span>
            </AssignRow>
          ))}
          {!onLeave && <EmptyMini>Not available for your role.</EmptyMini>}
        </Panel>
      </TwoCol>

      <ApprovalLevelsPanel canConfigure={canEditPolicy} />

      <TlRuleSetting canConfigure={canConfigure} split={caps?.splitApproval} key={`tl-${caps?.splitApproval?.enabled}`} />

      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="All leave requests" />
        {/* Team, designation, who approved / decided it and the employee's
            comments — the full list is on the Requests tab. */}
        <LeaveRequestsTable
          requests={scoped}
          onOpen={setChainFor}
          decidable={(r) => canApprove && r.status === 'Pending'}
          limit={10}
          renderActions={(r) => (
            <>
              {mayDeleteRequest && !['Approved', 'Cancellation Requested'].includes(r.status) && <button type="button" className="btn btn-sm btn-danger" onClick={() => deleteRequest(r)}>Delete</button>}
              {/* Confirming a cancellation is a DECISION, so it needs the
                  approve permission. */}
              {canApprove && r.status === 'Cancellation Requested' && <button className="btn btn-sm" onClick={() => decide(r, 'Cancelled')}>Confirm Cancel</button>}
              <OwnCancelButton r={r} onDone={onReload} onError={setError} />
              {!r.mine && !isHR && r.status === 'Approved' && <button className="btn btn-sm" onClick={() => requestCancel(r.id)}>Request Cancellation</button>}
            </>
          )}
        />
      </Panel>

      {chainFor && (
        <LeaveRequestScreen
          requestId={chainFor}
          onClose={() => setChainFor(null)}
          onActed={onReload}
        />
      )}
    </div>
  );
}

// REQUESTS — every request this login may see (HR / TL / Manager: their scope;
// an employee: their own), with Team, Designation, who approved / decided it
// and the employee's comments. Open → the request, its chain and Approve ·
// Reject · Reassign.
function RequestsTab({ isHR, canApprove, reloadKey, onReload }) {
  const [requests, setRequests] = useState([]);
  const [types, setTypes] = useState([]);
  const [filters, setFilters] = useState(OPENING_LEAVE_FILTERS);
  // A notice / email link opens the approval card straight away: /leave?tab=requests&open=<id>
  const [urlParams] = useSearchParams();
  const [openId, setOpenId] = useState(urlParams.get('open') || null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get('/leave').then((res) => setRequests(res.data)).catch((e) => setError(e.response?.data?.error || 'Could not load leave requests'));
    api.get('/leave/types').then((res) => setTypes(res.data)).catch(() => setTypes([]));
  }, [reloadKey]);
  const lvf = useClientFilters('leaverequests', requests.filter((r) => leaveMatches(r, filters)), { days: (r) => r.days, applied: (r) => r.createdAt, location: (r) => r.employee?.location }, null, { noun: 'requests', storageKey: 'lv-requests' });
  const scoped = lvf.rows;
  const departments = [...new Set(requests.map((r) => r.employee?.department).filter(Boolean))].sort();
  async function confirmCancel(r) {
    setError('');
    try { await api.patch('/leave/' + r.id + '/decision', { status: 'Cancelled' }); onReload(); } catch (e) { setError(e.response?.data?.error || 'Could not cancel'); }
  }
  async function requestCancel(id) { await api.patch('/leave/' + id + '/cancel-request'); onReload(); }
  return (
    <div>
      <LeaveFilterBar filters={filters} setFilters={setFilters} departments={departments} types={types} opening={OPENING_LEAVE_FILTERS}>
        <span className="small-muted" style={{ alignSelf: 'center' }}>{scoped.length} of {requests.length}</span>
        {filters.empStatus === DEFAULT_EMPLOYEE_STATUS && requests.some((r) => !employeeStatusMatches(DEFAULT_EMPLOYEE_STATUS, r.employee?.employmentStatus)) && (
          <span className="small-muted" style={{ alignSelf: 'center' }}>
            · {requests.filter((r) => !employeeStatusMatches(DEFAULT_EMPLOYEE_STATUS, r.employee?.employmentStatus)).length} request(s) of people who have left are not shown — choose Employee status → All
          </span>
        )}
        <span style={{ marginLeft: 'auto' }}>
          {/* Export all (these filters) · Export one employee · Import leave
              history with the compulsory sample (backend src/io/leaveHistory.js).
              The export's columns ARE the import sample's. */}
          <DataIoBar ioKey="leave-history" exportUrl="/insights/leave/export" params={leaveExportParams(filters)} onImported={onReload} />
        </span>
      </LeaveFilterBar>
      {lvf.bar}
      {error && <div className="error-text">{error}</div>}
      <Panel>
        <PanelHead title="Leave requests" />
        {/* HRMS item 23: the list scrolls inside its card (header stays put). */}
        <div className="lvk-scroll">
        <LeaveRequestsTable
          requests={scoped}
          onOpen={setOpenId}
          decidable={(r) => canApprove && r.status === 'Pending'}
          renderActions={(r) => (
            <>
              {canApprove && r.status === 'Cancellation Requested' && <button className="btn btn-sm" onClick={() => confirmCancel(r)}>Confirm Cancel</button>}
              <OwnCancelButton r={r} onDone={onReload} onError={setError} />
              {!r.mine && !isHR && r.status === 'Approved' && <button className="btn btn-sm" onClick={() => requestCancel(r.id)}>Request Cancellation</button>}
            </>
          )}
        />
        </div>
      </Panel>
      {openId && <LeaveRequestScreen requestId={openId} onClose={() => setOpenId(null)} onActed={onReload} />}
    </div>
  );
}

// Reports: the filterable request log plus the remaining/total balance grid.
// ---------------------------------------------------------------------------
// REPORTS — LAYOUT FIXED BY THE USER (2026-09-29). Keep, in this order:
//   1. "Leave Requests Report" card: Export ▾ in the head; filter grid
//      Employee ID · Employee name · All departments · All employee statuses ·
//      All leave types · from · to · All statuses · All roles · "N of M";
//      then the request table.
//   2. "Month-wise Leave Report" (search · leave type · year · Export Excel;
//      CODE · EMPLOYEE · TEAM · DESIGNATION · TYPE · CREDITED · JAN…DEC ·
//      TAKEN · PENDING · CLOSING).
//   3. "Leave Balances" grid.
// Do not restructure or swap these for a shared filter component.
// ---------------------------------------------------------------------------
function ReportsTab({ reloadKey, canExport }) {
  const [requests, setRequests] = useState([]);
  const [reqState, setReqState] = useState('loading'); // loading | ok | error
  const [retryTick, setRetryTick] = useState(0);
  const [balances, setBalances] = useState(null);
  const [filters, setFilters] = useState(EMPTY_LEAVE_FILTERS);
  const [role, setRole] = useState('');
  const [roles, setRoles] = useState([]);
  const [types, setTypes] = useState([]);
  const [balanceTick, setBalanceTick] = useState(0); // a balance import re-reads the grid

  useEffect(() => {
    api.get('/leave/balances').then((res) => setBalances(res.data));
  }, [reloadKey, balanceTick]);

  useEffect(() => {
    let alive = true;
    setReqState('loading');
    // One quiet retry: a read that lands while the API is restarting must not
    // leave the report empty.
    const read = (attempt) => api.get('/leave')
      .then((res) => { if (alive) { setRequests(Array.isArray(res.data) ? res.data : []); setReqState('ok'); } })
      .catch(() => { if (!alive) return; if (attempt === 0) setTimeout(() => read(1), 1500); else setReqState('error'); });
    read(0);
    api.get('/leave/types').then((res) => setTypes(res.data)).catch(() => setTypes([]));
    api.get('/employees')
      .then((res) => setRoles([...new Set(res.data.map((e) => e.designation).filter(Boolean))].sort()))
      .catch(() => setRoles([]));
    return () => { alive = false; };
  }, [reloadKey, retryTick]);

  const scoped = requests.filter((r) => leaveMatches(r, filters) && (!role || r.employee?.designation === role));
  // The balance grid is per person, so only the person filters apply to it.
  const balanceRows = (balances?.rows || []).filter((r) => leaveMatches(r, filters, { skipRequestFields: true }));
  const departments = [...new Set([
    ...requests.map((r) => r.employee?.department),
    ...(balances?.rows || []).map((r) => r.department),
  ].filter(Boolean))].sort();

  return (
    <div>
      {/* HRMS item 23: a quick summary of the requests the filters below pick. */}
      {reqState === 'ok' && <LeaveKpiCards requests={scoped} />}
      <Panel style={{ marginTop: 16 }}>
        <PanelHead title="Leave Requests Report">
          <ExportMenu url="/insights/leave/export" params={{ ...leaveExportParams(filters), role }} note="The requests matching these filters" />
        </PanelHead>
        <div style={{ padding: '0 18px' }}>
          <LeaveFilterBar filters={filters} setFilters={setFilters} departments={departments} types={types}>
            <Combo value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="">All roles</option>
              {roles.map((r) => <option key={r}>{r}</option>)}
            </Combo>
            <span className="cell-muted" style={{ fontSize: 12, alignSelf: 'center' }}>{reqState === 'loading' ? 'Loading…' : `${scoped.length} of ${requests.length}`}</span>
          </LeaveFilterBar>
        </div>
        {reqState === 'error' && (
          <div className="error-text" style={{ margin: '0 18px 10px' }}>
            Could not load the leave requests. <button className="btn btn-sm" onClick={() => setRetryTick((t) => t + 1)}>Retry</button>
          </div>
        )}
        {reqState === 'loading' ? <EmptyMini>Loading leave requests…</EmptyMini> : <LeaveRequestsTable requests={scoped} />}
      </Panel>

      {/* MONTH-WISE — taken per month for everyone in scope, with export. */}
      <MonthlyReport canExport={canExport} allowRelieved />

      <Panel style={{ marginTop: 16 }}>
        <PanelHead title={<>Leave Balances <span className="cell-muted" style={{ fontSize: 12 }}>(remaining / total — paused leave types are hidden)</span></>}>
          {/* Balances: export everyone in scope / one employee, import with the
              compulsory sample (backend src/io/leaveBalances.js). */}
          <DataIoBar ioKey="leave-balances" params={{ type: filters.type }} onImported={() => setBalanceTick((t) => t + 1)} />
        </PanelHead>
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr>
                <th>Code</th><th>Employee</th><th>Department</th>
                {(balances?.types || []).map((t) => <th key={t.code} title={t.name} style={{ textAlign: 'center' }}>{t.code}</th>)}
              </tr>
            </thead>
            <tbody>
              {balanceRows.map((r) => (
                <tr key={r.employeeId}>
                  <td><b>{r.employeeCode}</b></td><td>{r.name}</td><td className="cell-muted">{r.department || '—'}</td>
                  {r.balances.map((b) => <td key={b.code} style={{ textAlign: 'center' }}>{b.total == null ? '—' : `${b.remaining} / ${b.total}`}</td>)}
                </tr>
              ))}
              {balanceRows.length === 0 && <tr><td colSpan={3 + (balances?.types.length || 0)} className="small-muted" style={{ padding: 16 }}>No balances yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

// PER-EMPLOYEE ROLLUP (founder 2026-11-12): one row per employee - ID, name, department, status, their leave counts by status
// (Approved / Pending / Rejected / Cancelled), days taken and the current balance - everything about one person in one place, with
// the department / employee-status filters on top. Reads GET /leave/rollup.
function RollupTab({ canExport }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState('');
  // ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the list opens on the people who are still here; the footer totals still count everybody listed
  // (they are figures, not a view), and a line says how many exited / relieved people are not shown.
  const [filters, setFilters] = useState({ code: '', name: '', department: '', empStatus: DEFAULT_EMPLOYEE_STATUS });
  const [sortBy, setSortBy] = useState('name');
  const [includeRelieved, setIncludeRelieved] = useState(false);
  useEffect(() => {
    let live = true; setLoading(true);
    api.get('/leave/rollup', { params: includeRelieved ? { includeRelieved: 1 } : {} })
      .then((r) => { if (live) { setRows(r.data.rows || []); setErr(''); } })
      .catch((e) => { if (live) setErr(e?.response?.data?.error || 'Could not load the rollup.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [includeRelieved]);
  const departments = [...new Set(rows.map((r) => r.department).filter(Boolean))].sort();
  const scoped = rows.filter((r) => leaveMatches(r, filters, { skipRequestFields: true }));
  const scopedAll = rows.filter((r) => leaveMatches(r, { ...filters, empStatus: '' }, { skipRequestFields: true }));
  const sorted = [...scoped].sort((a, b) => {
    if (sortBy === 'pending') return b.pending - a.pending || String(a.name).localeCompare(String(b.name));
    if (sortBy === 'approved') return b.approved - a.approved || String(a.name).localeCompare(String(b.name));
    if (sortBy === 'days') return b.daysTaken - a.daysTaken || String(a.name).localeCompare(String(b.name));
    if (sortBy === 'balance') return a.balance - b.balance || String(a.name).localeCompare(String(b.name));
    return String(a.name).localeCompare(String(b.name));
  });
  const tot = scopedAll.reduce((o, r) => ({ approved: o.approved + r.approved, pending: o.pending + r.pending, rejected: o.rejected + r.rejected, cancelled: o.cancelled + r.cancelled, days: o.days + r.daysTaken }), { approved: 0, pending: 0, rejected: 0, cancelled: 0, days: 0 });
  const C = { textAlign: 'center' };
  return (
    <Panel>
      <PanelPad>
        <ScopeNote>One row per employee: their leave counts by status (approved, pending, rejected, cancelled), days taken and the current leave balance - everything about one person in one place. Filter by department or employee status.</ScopeNote>
        <LeaveFilterBar filters={filters} setFilters={setFilters} departments={departments} types={[]} requestFields={false} opening={OPENING_LEAVE_FILTERS}>
          <Combo value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort by">
            <option value="name">Sort: Name</option>
            <option value="pending">Sort: Most pending</option>
            <option value="approved">Sort: Most approved</option>
            <option value="days">Sort: Most days taken</option>
            <option value="balance">Sort: Lowest balance</option>
          </Combo>
          <label className="small-muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <input type="checkbox" checked={includeRelieved} onChange={(e) => setIncludeRelieved(e.target.checked)} style={{ width: 'auto' }} /> Include people who left
          </label>
        </LeaveFilterBar>
        {err && <div className="notice red">{err}</div>}
        {loading ? <EmptyMini>Loading…</EmptyMini> : (
          <div className="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Employee ID</th><th>Employee</th><th>Department</th><th>Status</th>
                  <th style={C} title="Approved leave requests">Approved</th>
                  <th style={C} title="Waiting for a decision">Pending</th>
                  <th style={C}>Rejected</th>
                  <th style={C}>Cancelled</th>
                  <th style={C} title="Approved leave days taken">Days taken</th>
                  <th style={C} title="Remaining / entitled, across all leave types">Balance</th>
                </tr>
              </thead>
              <tbody>
                {sorted.map((r) => (
                  <tr key={r.employeeId}>
                    <td><b>{r.employeeCode}</b></td>
                    <td>{r.name}<EmployeeStatusTag employmentStatus={r.employmentStatus} />{r.designation && <div className="cell-muted">{r.designation}</div>}</td>
                    <td className="cell-muted">{r.department || '—'}{r.team ? <div className="cell-muted">{r.team}</div> : null}</td>
                    <td><Status>{hrStatusOf(r.employmentStatus)}</Status></td>
                    <td style={C}>{r.approved || '—'}</td>
                    <td style={C}>{r.pending ? <b style={{ color: '#b45309' }}>{r.pending}</b> : '—'}</td>
                    <td style={C}>{r.rejected || '—'}</td>
                    <td style={C}>{r.cancelled || '—'}</td>
                    <td style={C}>{r.daysTaken || '—'}</td>
                    <td style={C}>{r.entitled ? `${r.balance} / ${r.entitled}` : '—'}</td>
                  </tr>
                ))}
                {!sorted.length && <tr><td colSpan={10} className="small-muted" style={{ padding: 16 }}>No employees match these filters.</td></tr>}
              </tbody>
            </table>
            <div className="small-muted" style={{ marginTop: 8 }}>{`${scoped.length} ${scoped.length === 1 ? 'employee' : 'employees'} shown · ${tot.approved} approved, ${tot.pending} pending, ${tot.rejected} rejected, ${tot.cancelled} cancelled · ${Math.round(tot.days * 100) / 100} days taken.`}
              {scopedAll.length !== scoped.length ? ` These figures count all ${scopedAll.length} people on the list, including ${scopedAll.length - scoped.length} who left (choose Employee status → All to see them).` : ''}</div>
          </div>
        )}
      </PanelPad>
    </Panel>
  );
}

export default function Leave() {
  const { user } = useAuth();
  const isHR = hasHrmsAdmin(user);
  const canEditPolicy = isAdmin(user);
  // READ FROM THE ENGINE, NEVER FROM A ROLE NAME. A Manager or Assistant
  // Manager made view-only in Role Catalog loses `approve` on Leave &
  // Holidays and therefore loses the buttons — and gets them back the moment
  // the catalog grants it, with no code change here.
  const canApprove = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'approve');
  // Same rule for the holidays desk: the API guards POST /leave/holidays with
  // the CREATE action, so the tab asks the engine that same question. isAdmin()
  // was too narrow — HR holds HRMS edit rights and the API already lets HR in.
  const canManageHolidays = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'create');
  // HR leave settings (TL approval rule), the balance override and export.
  const canConfigure = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'configure');
  // Edit / delete a holiday: the API guards both with `edit` (HR / Admin / SA).
  const canEditHolidays = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'edit');
  const canExport = can(user, 'hrms', 'hrms', 'Leave & Holidays', 'export');
  const [applyOpen, setApplyOpen] = useState(false);
  const [types, setTypes] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [urlTab] = useSearchParams();
  const [tab, setTab] = useState(urlTab.get('tab') || 'dashboard');

  useEffect(() => {
    api.get('/leave/types').then((res) => setTypes(res.data.filter((t) => t.active)));
    if (isHR) api.get('/employees').then((res) => setEmployees(res.data)).catch(() => setEmployees([]));
  }, [isHR, reloadKey]);

  const banner = canEditPolicy
    ? <ScopeNote amber>Full, unrestricted access — configures Leave Types/Policy and every approval cap itself.</ScopeNote>
    : canApprove
      ? <ScopeNote>You can action requests and read the policy. Only a Super Admin changes leave types and caps.</ScopeNote>
      : null; // a plain employee, who cannot action requests, is not told about powers they do not have

  return (
    <>
      <TabsPage
        title="Leave Management"
        subtitle={<>Signed in as: <b>{user?.name}</b></>}
        value={tab}
        onChange={setTab}
        head={<button className="btn btn-primary" onClick={() => setApplyOpen(true)}>Apply Leave</button>}
        banner={banner}
        tabs={[
          { key: 'dashboard', label: 'Dashboard', element: <DashboardTab user={user} isHR={isHR} canEditPolicy={canEditPolicy} canApprove={canApprove} canConfigure={canConfigure} reloadKey={reloadKey} onReload={() => setReloadKey((k) => k + 1)} /> },
          { key: 'requests', label: 'Requests', element: <RequestsTab isHR={isHR} canApprove={canApprove} reloadKey={reloadKey} onReload={() => setReloadKey((k) => k + 1)} /> },
          { key: 'monthly', label: 'Month-wise Balance', element: <LeaveBalancesTab canExport={canExport} /> },
          { key: 'reports', label: 'Reports', element: <ReportsTab reloadKey={reloadKey} canExport={canExport} /> },
          { key: 'rollup', label: 'Per employee', element: <RollupTab canExport={canExport} /> },
          // Managing holidays is a WRITE, so it follows the create permission
          // and not a role name — HR manages holidays, a view-only Manager does not.
          { key: 'holidays', label: 'Holidays', element: <HolidayCalendar canManage={canManageHolidays} canEdit={canEditHolidays} canExport={canExport} /> },
        ]}
      />
      {applyOpen && (
        <ApplyLeaveModal
          types={types}
          employees={employees}
          isHR={isHR}
          canOverride={canConfigure}
          onClose={() => setApplyOpen(false)}
          onSaved={() => { setApplyOpen(false); setReloadKey((k) => k + 1); }}
        />
      )}
    </>
  );
}
