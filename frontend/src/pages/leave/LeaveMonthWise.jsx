import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import { Panel, PanelHead, EmptyMini, Modal, Status } from '../../components/proto.jsx';
import Combo from '../../components/Combo.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx';
import { EMPLOYEE_STATUS_CHOICES, ALL_EMPLOYEE_STATUSES, DEFAULT_EMPLOYEE_STATUS } from '../../hrStatus';
import LeaveRequestScreen from './LeaveRequestScreen.jsx';
import './LeaveExtras.css';

// ---------------------------------------------------------------------------
// MONTH-WISE LEAVE, ONE VIEW (founder 2026-11-13: "monthly-wise dantlo ahh 3 okey tab lo kanipinchali ... planned leave 1 medha click chestey
// ahh leave yepudu thisukunaru, chain open avali").
// The three views that sat under Month-wise Balance (One employee - month-wise / All employees - month-wise / All employees - current
// balances) are ONE table now:
//   * every employee in scope, every month of the year for the chosen leave type, Credited / Taken / Pending / Closing
//     and "Balance now" (the balance on record today: the old "current balances" view)
//   * click an employee's name: their month-by-month balance for every leave type (the old "One employee" view)
//   * click a number in a month: the leave(s) behind it with their dates; one leave opens its chain straight away
//     (the one leave screen: the leave, the approval chain, who approved and when, Approve / Reject)
// The numbers and the scope are the server's (routes/leave.js /monthly, /monthly-report, /monthly-requests); this only draws them.
// ---------------------------------------------------------------------------

function saveBlob(res, fallback) {
  const name = /filename="([^"]+)"/.exec(res.headers['content-disposition'] || '')?.[1] || fallback;
  const url = URL.createObjectURL(res.data);
  const a = document.createElement('a');
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
const monthName = (k) => new Date(`${k}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
const dayText = (s) => {
  if (!s) return '';
  const d = new Date(`${String(s).slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? String(s) : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
};

// THE LEAVES BEHIND ONE NUMBER: one person, one leave type, one month. One leave opens its chain at once; several are listed first.
function LeaveMonthPeek({ employeeId, name, type, month, onClose, onActed }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get('/leave/monthly-requests', { params: { employeeId, type: type || undefined, month } })
      .then((r) => {
        if (!alive) return;
        setData(r.data);
        if (r.data.requests.length === 1 && !r.data.requests[0].asSick) setOpenId(r.data.requests[0].id);
      })
      .catch((e) => { if (alive) setError(e.response?.data?.error || 'Could not load these leaves.'); });
    return () => { alive = false; };
  }, [employeeId, type, month]);
  // one leave opens its chain at once; a number that holds a day counted as Sick is listed first, so the reason for it is seen
  const single = !!data && data.requests.length === 1;
  if (openId) {
    return <LeaveRequestScreen requestId={openId} onActed={onActed} onClose={() => { if (single) onClose(); else setOpenId(null); }} />;
  }
  const list = (data && data.requests) || [];
  return (
    <Modal title={`${name} · ${type === 'combined' ? 'Casual + Sick + Planned' : type || 'Leave'} · ${monthName(month)}`} onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Close</button>}>
      {error && <div className="error-text">{error}</div>}
      {!data && !error && <EmptyMini>Loading…</EmptyMini>}
      {data && list.length === 0 && <EmptyMini>No approved or pending leave in {monthName(month)}.</EmptyMini>}
      {(list.length > 1 || (list.length === 1 && list[0].asSick > 0)) && (
        <>
          <div className="lvx-muted" style={{ marginBottom: 8 }}>{list.length} {list.length === 1 ? 'leave touches' : 'leaves touch'} {monthName(month)}. Open one to see when it was taken, who approved it and the reason.</div>
          <div className="tbl-wrap lvx-table">
            <table>
              <thead><tr><th>Leave</th><th>From</th><th>To</th><th>Days in {monthName(month).split(' ')[0]}</th><th>Status</th><th>Reason</th><th /></tr></thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.id}>
                    <td>{r.type}{r.halfDay ? <div className="lvx-muted">{/^half day$/i.test(r.halfDay) ? 'Half day' : r.halfDay}</div> : null}
                      {r.asSick > 0 && <div className="lvx-muted" data-testid="as-sick">{r.asSick} day counted as Sick Leave (first leave of the month)</div>}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>{dayText(r.fromDate)}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>{dayText(r.toDate)}</td>
                    <td>{r.inMonth}{Number(r.days) !== Number(r.inMonth) ? <span className="lvx-muted"> of {r.days}</span> : null}</td>
                    <td><Status>{r.status}</Status></td>
                    <td className="lvx-muted">{r.reasonText ? (r.reasonText.length > 60 ? `${r.reasonText.slice(0, 60)}…` : r.reasonText) : '—'}</td>
                    <td><button className="btn btn-sm" onClick={() => setOpenId(r.id)}>Open</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Modal>
  );
}

// A number in a month: Taken, or (Pending) when nothing is approved yet. Clicking it opens the leave(s) behind it.
function MonthNumber({ taken, pending, onClick, title }) {
  if (!taken && !pending) return null;
  return (
    <button type="button" className="link-btn" style={{ fontWeight: 700 }} title={title || 'Click: when the leave was taken, who approved it'} onClick={onClick}>
      {taken || <span className="lvx-muted">({pending})</span>}
    </button>
  );
}

// CARRY-FORWARD LEAVE of the people on screen (GET /leave/carry-forward): { active, label, rows: { employeeId: { saved, left, months } } }.
// `left` = the days left now (the main number); `saved` = the days there were when this pay month started.
function useCarry(params, on, again) {
  const [carry, setCarry] = useState(null);
  const key = JSON.stringify(params);
  useEffect(() => {
    if (!on) { setCarry(null); return undefined; }
    let alive = true;
    api.get('/leave/carry-forward', { params }).then((r) => { if (alive) setCarry(r.data.active ? r.data : null); }).catch(() => { if (alive) setCarry(null); });
    return () => { alive = false; };
  }, [key, on, again]); // eslint-disable-line react-hooks/exhaustive-deps
  return carry;
}

// The running leave month so far (founder 2026-12-08): the free day, the saved days it uses, anything beyond, and what is still waiting.
const dd = (n) => `${n} day${n === 1 ? '' : 's'}`;
function ThisMonthLine({ m }) {
  if (m.away) return <div data-testid="carry-this-month"><b>This month ({m.rangeText}):</b> away (left / rejoined) - no free day.</div>;
  const parts = [];
  if (m.used > 0) {
    parts.push(`${dd(m.used)} of leave so far`);
    if (m.free > 0) parts.push(`${m.free} free day`);
    if (m.fromSaved > 0) parts.push(`${m.fromSaved} from saved`);
    if (m.beyond > 0) parts.push(`${m.beyond} beyond the saved days (LOP)`);
  } else {
    parts.push('no approved leave yet - the free day is not used');
  }
  if (m.waiting > 0) parts.push(`${dd(m.waiting)} waiting for approval (not counted until approved)`);
  if (m.sandwich > 0) parts.push(`${m.sandwich} sandwich day${m.sandwich === 1 ? '' : 's'} not counted`);
  return (
    <div data-testid="carry-this-month">
      <b>This month ({m.rangeText}) so far:</b> {parts.join(' · ')}. Saved after this month if nothing changes: <b>{m.savedAfter}</b>.
    </div>
  );
}

// the day this year's saved leave ends, e.g. "15 Dec" (from the server: it follows the company's leave months)
const dayMonth = (iso) => (iso ? new Date(`${iso}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'the leave year ends');

// Why the days left differ from the days saved when the month started ('' when they do not).
function carryNote(row) {
  const used = Math.round((row.saved - row.left) * 100) / 100;
  if (used <= 0) return '';
  if (row.away) return `${row.saved} saved before leaving ended`;
  return `${row.saved} saved at the start of this month, ${used} used by this month's leave`;
}

// One person's saved days, with the months they came from.
function CarryBox({ employeeId }) {
  const carry = useCarry({ employeeId, includeRelieved: 1 }, !!employeeId, 0);
  const mine = carry && carry.rows[employeeId];
  if (!mine) return null;
  return (
    <div className="lvx-split" data-testid="carry-box" style={{ margin: '0 18px 10px' }}>
      <div><b>Carry-forward leave: {dd(mine.left)} left</b> ({carryNote(mine) || `as of the pay month ${carry.label}`}).</div>
      <div className="lvx-muted">Each pay month has 1 free leave day. The unused ones are saved until {dayMonth(carry.until)}, and extra approved leave uses them.</div>
      {mine.current && <ThisMonthLine m={mine.current} />}
      {mine.months.length > 0 && (
        <div className="lvx-muted">{mine.months.map((m) => `${m.label}: ${m.away ? `away${m.ended > 0 ? ` (${m.ended} saved before leaving ended)` : ''}` : ''}${!m.away && m.ended > 0 ? `back (${m.ended} saved before leaving ended) ` : ''}${m.saved > 0 ? `+${m.saved} saved` : ''}${m.covered > 0 ? `${m.covered} used` : ''}${m.sandwich > 0 ? ` (${m.sandwich} sandwich day${m.sandwich === 1 ? '' : 's'} not counted)` : ''}${m.cut > 0 ? `${m.sandwich > 0 ? ' ' : ''}${m.cut} cut as LOP, no saved day used${m.late > 0 ? ` (${m.late} approved after the month closed)` : ''}` : ''}`).join(' · ')}</div>
      )}
    </div>
  );
}

// What the head of each leave type's table says about how it is credited. In the leave year of the leave policy (from 16 Dec 2026) Casual and
// Sick are released one a pay month, in turn, and lapse with it; Earned Leave is added every month and carried on, Planned Leave has no limit.
const noLimit = (t, policyYear) => !!policyYear && t.unit !== 'unpaid' && !Number(t.cap); // Planned Leave in the policy's year: no balance to count down
function typeLine(t, policyYear) {
  if (t.unit === 'unpaid') return 'unpaid';
  if (policyYear) {
    if (/^earned\b/i.test(t.type)) return '1 added every month · carried to the next year';
    if (noLimit(t, policyYear)) return 'no limit · paid from Earned Leave while any is left';
    if (/^casual\b/i.test(t.type)) return '1 released in Feb, Apr, Jun, Aug, Oct, Dec · lapses when the pay month ends';
    if (/^sick\b/i.test(t.type)) return '1 released in Jan, Mar, May, Jul, Sep, Nov · lapses when the pay month ends';
    return 'yearly entitlement';
  }
  return t.unit === 'month' ? `${t.cap} credited per month` : 'yearly entitlement';
}

// ONE EMPLOYEE, every leave type, month by month: Opening / Credited / Taken / Pending / Closing.
function EmployeeMonthTables({ data, onPeek }) {
  return (
    <div style={{ padding: '6px 18px 14px' }}>
      <div className="lvx-muted" style={{ marginBottom: 8 }}>
        <b>{data.employee.name}</b> ({data.employee.employeeCode}) · {data.employee.department || '—'}{data.employee.team ? ` · ${data.employee.team}` : ''} · {data.leaveYear}.
        {' '}{data.policyYear ? 'Months are pay months. 1 Casual or 1 Sick Leave is released each month, in turn (Sick in Jan, Mar, May ...; Casual in Feb, Apr, Jun ...) and lapses when the month ends; 1 Earned Leave is added every month. Taken = approved days.' : data.sickFirst
          ? <>Months are pay months. <b>The first leave day of each month counts as {data.sickFirst.sickType}</b>, even when Casual or Planned Leave was applied for. Taken = approved days (a half day counts 0.5).</>
          : 'Taken = approved days in the month (a half day counts 0.5; a leave spanning two months is split by calendar days).'}
        {' '}Pending is shown but not deducted.{data.policyYear ? '' : ' A yearly leave type is credited in the first month of the leave year.'} Click a number to see the leave.
      </div>
      <CarryBox employeeId={data.employee.id} />
      {data.types.map((t) => (
        <div key={t.type} className="lvx-month">
          <div className="lvx-month-head">
            <b>{t.type}</b> <span className="lvx-muted">{typeLine(t, data.policyYear)}</span>
            {t.onRecord && !noLimit(t, data.policyYear) && <span className="lvx-muted"> · balance on record: <b>{t.onRecord.remaining}</b> of {t.onRecord.total} ({t.onRecord.taken} taken)</span>}
          </div>
          {!t.creditKnown && <div className="lvx-note">The entitlement for {data.year} is not on record (the imported balances are for the current leave year), so nothing is credited — taken and pending days are still shown.</div>}
          {t.reconcileNote && <div className="lvx-note">{t.reconcileNote}</div>}
          <div className="tbl-wrap">
            <table className="lvx-mtable">
              <thead><tr><th>Month</th><th>Opening</th><th>Credited</th><th>Taken</th><th>Pending</th><th>Closing</th></tr></thead>
              <tbody>
                {t.months.map((m) => (
                  <tr key={m.month} className={m.taken || m.pending || m.credited ? '' : 'lvx-quiet'}>
                    <td>{m.label}{m.range && <div className="lvx-muted">{m.range}</div>}</td><td>{noLimit(t, data.policyYear) ? '—' : m.opening}</td><td>{m.credited || '—'}</td>
                    <td>{m.taken ? <MonthNumber taken={m.taken} onClick={() => onPeek(t.type, m.month)} /> : '—'}{m.lapsed ? <span className="lvx-muted"> ({m.lapsed} lapsed)</span> : null}</td>
                    <td>{m.pending ? <button type="button" className="link-btn" title="Click: the pending leave" onClick={() => onPeek(t.type, m.month)}>{m.pending}</button> : '—'}</td>
                    <td className={!noLimit(t, data.policyYear) && m.closing < 0 ? 'lvx-neg' : ''}>{noLimit(t, data.policyYear) ? '—' : m.closing}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td>Year</td><td /><td>{t.totals.credited}</td><td>{t.totals.taken}</td><td>{t.totals.pending}</td><td className={!noLimit(t, data.policyYear) && t.totals.closing < 0 ? 'lvx-neg' : ''}>{noLimit(t, data.policyYear) ? '—' : t.totals.closing}</td></tr></tfoot>
            </table>
          </div>
        </div>
      ))}
    </div>
  );
}

// The same table in a window: opened from an employee's name in the month-wise report.
function EmployeeMonthsModal({ employeeId, name, year, onClose, onActed }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [peek, setPeek] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get('/leave/monthly', { params: { year, employeeId } })
      .then((r) => { if (alive) setData(r.data); })
      .catch((e) => { if (alive) setError(e.response?.data?.error || 'Could not load the month-wise balance.'); });
    return () => { alive = false; };
  }, [employeeId, year]);
  return (
    <>
      <Modal title={`Month by month · ${name} · ${year}`} onClose={onClose} wide footer={<button className="btn" onClick={onClose}>Close</button>}>
        {error && <div className="error-text">{error}</div>}
        {!data && !error && <EmptyMini>Loading…</EmptyMini>}
        {data && <EmployeeMonthTables data={data} onPeek={(type, month) => setPeek({ type, month })} />}
      </Modal>
      {peek && <LeaveMonthPeek employeeId={employeeId} name={name} type={peek.type} month={peek.month} onClose={() => setPeek(null)} onActed={onActed} />}
    </>
  );
}

// MONTH-WISE BALANCE — one employee (own, or picked by HR / TL within scope). Kept for a login that sees only itself.
export function MonthlyBalance({ employees = null }) {
  const [employeeId, setEmployeeId] = useState('');
  const [pick, setPick] = useState(null); // the year chosen by hand; none = the leave year running now (the server says which: from 16 Dec 2026 it is the new policy's year)
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [peek, setPeek] = useState(null);
  const [reload, setReload] = useState(0);
  const year = pick || data?.year || new Date().getFullYear();
  useEffect(() => {
    setError('');
    if (employees && employees.length && !employeeId) return;
    api.get('/leave/monthly', { params: { year: pick || undefined, employeeId: employeeId || undefined } })
      .then((r) => setData(r.data))
      .catch((e) => { setData(null); setError(e.response?.data?.error || 'Could not load the month-wise balance.'); });
  }, [employeeId, pick, employees, reload]);
  const years = data?.years?.length ? data.years : [{ year, label: null }];

  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title="Month-wise balance">
        <span style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {employees && employees.length > 0 && (
            <label className="lvx-muted" style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
              Employee
              <Combo value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} style={{ minWidth: 280 }}>
                <option value="">Search employee by ID or name</option>
                {employees.map((e) => <option key={e.employeeId} value={e.employeeId}>{`${e.employeeCode} · ${e.name}${e.department ? ` · ${e.department}` : ''}`}</option>)}
              </Combo>
            </label>
          )}
          <Combo value={String(year)} onChange={(e) => setPick(Number(e.target.value))} style={{ minWidth: 110 }}>
            {years.map((y) => <option key={y.year} value={String(y.year)}>{y.label || `Leave year ${y.year}`}</option>)}
          </Combo>
        </span>
      </PanelHead>
      {error && <div className="error-text" style={{ margin: '8px 18px' }}>{error}</div>}
      {employees && employees.length > 0 && !employeeId && <EmptyMini>Choose an employee to see their month-by-month balance.</EmptyMini>}
      {data && (!employees || employeeId) && <EmployeeMonthTables data={data} onPeek={(type, month) => setPeek({ type, month })} />}
      {peek && data && <LeaveMonthPeek employeeId={data.employee.id} name={data.employee.name} type={peek.type} month={peek.month} onClose={() => setPeek(null)} onActed={() => setReload((n) => n + 1)} />}
    </Panel>
  );
}

// THE MONTH-WISE REPORT — taken per month for everyone in scope, with export. This is the one view of the three month-wise screens.
export function MonthlyReport({ canExport, allowRelieved = false }) {
  const [pick, setPick] = useState(null); // the year chosen by hand; none = the leave year running now (the server says which)
  const [chosenStatus, setChosenStatus] = useState(null); // Employee status chosen by hand; none = the running leave year opens on the people still here, an earlier year on everybody who was in it
  const [type, setType] = useState('Casual Leave');
  const [data, setData] = useState(null);
  const year = pick || data?.year || new Date().getFullYear();
  const earlierYear = !!(pick && data?.currentYear && pick < data.currentYear); // an earlier leave year (2026): the people who left that year are part of it
  const empStatus = chosenStatus !== null ? chosenStatus : (earlierYear ? '' : DEFAULT_EMPLOYEE_STATUS); // '' = everybody
  const [department, setDepartment] = useState('');
  const [employee, setEmployee] = useState(''); // an employee id ('' = everyone in the department)
  const [team, setTeam] = useState('');
  const [month, setMonth] = useState(''); // '01'..'12' ('' = all months)
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [peek, setPeek] = useState(null); // a number: { employeeId, name, type, month }
  const [who, setWho] = useState(null); // a name: { employeeId, name }
  useEffect(() => {
    api.get('/leave/monthly-report', { params: { year: pick || undefined, type: type || undefined, status: empStatus } })
      .then((r) => { setError(''); setData(r.data); }).catch((e) => setError(e.response?.data?.error || 'Could not load the report.'));
  }, [pick, type, empStatus, reload]);
  const all = data?.rows || [];
  const departments = useMemo(() => [...new Set(all.map((r) => r.department).filter(Boolean))].sort(), [all]);
  const teams = useMemo(() => [...new Set(all.filter((r) => !department || r.department === department).map((r) => r.team).filter(Boolean))].sort(), [all, department]);
  // The employee names: one entry per person (the rows repeat a person once per leave type), only those of the chosen department / team.
  const employees = useMemo(() => {
    const seen = new Map();
    all.forEach((r) => {
      if (department && r.department !== department) return;
      if (team && (r.team || '') !== team) return;
      if (!seen.has(String(r.id))) seen.set(String(r.id), { id: String(r.id), name: r.name, code: r.employeeCode });
    });
    return [...seen.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [all, department, team]);
  const employeeNow = employees.some((e) => e.id === employee) ? employee : ''; // a pick that the year / type / department no longer has counts as "everyone"
  const monthKeys = data?.rows?.[0]?.months?.map((m) => m.month) || [];
  // saved days end with the leave year, so they are shown with this year only
  const carry = useCarry({ includeRelieved: empStatus === DEFAULT_EMPLOYEE_STATUS ? undefined : 1 }, year === new Date().getFullYear(), reload);
  const monthKey = month ? monthKeys.find((k) => k.endsWith(`-${month}`)) || '' : '';
  const monthName = (mm) => new Date(`2000-${mm}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });
  const byPerson = useMemo(() => all.filter((r) => (!department || r.department === department) && (!team || (r.team || '') === team)
    && (!employeeNow || String(r.id) === employeeNow)), [all, department, team, employeeNow]);
  // One month picked: only the people who took (or have pending) leave in that month stay; the others had none.
  const rows = useMemo(() => (monthKey
    ? byPerson.filter((r) => { const m = r.months.find((x) => x.month === monthKey); return m && (m.taken || m.pending); })
    : byPerson), [byPerson, monthKey]);
  async function exportXlsx() {
    setError('');
    try {
      const res = await api.get('/leave/monthly-report', { params: { year, type: type || undefined, status: empStatus, format: 'xlsx' }, responseType: 'blob' });
      saveBlob(res, `leave-monthly-${year}.xlsx`);
    } catch { setError('Export is not included in your role’s permissions.'); }
  }
  const years = data?.years?.length ? data.years : [{ year, label: null }];
  const months = monthKey ? [monthKey] : monthKeys; // the month columns on screen
  const mLabel = (k) => new Date(`${k}-01T00:00:00`).toLocaleDateString('en-IN', { month: 'short' });
  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title="Month-wise Leave Report">
        <span style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <Combo value={department} onChange={(e) => { setDepartment(e.target.value); setTeam(''); setEmployee(''); }} style={{ minWidth: 150 }} title="Department">
            <option value="">All departments</option>
            {departments.map((d) => <option key={d}>{d}</option>)}
          </Combo>
          <Combo value={team} onChange={(e) => { setTeam(e.target.value); setEmployee(''); }} style={{ minWidth: 130 }}>
            <option value="">All teams</option>
            {teams.map((t) => <option key={t}>{t}</option>)}
          </Combo>
          <Combo value={employeeNow} onChange={(e) => setEmployee(e.target.value)} style={{ minWidth: 220 }} title="Employee names">
            <option value="">{department ? `All employees of ${department}` : 'All employees'}</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.name}{e.code ? ` (${e.code})` : ''}</option>)}
          </Combo>
          <Combo value={type} onChange={(e) => setType(e.target.value)} style={{ minWidth: 150 }}>
            <option value="">All leave types</option>
            <option value="combined">All leaves together (Casual + Sick + Planned)</option>
            <option>Casual Leave</option>
            {years.some((y) => y.label) && <option>Earned Leave</option>}
            <option>Planned Leave</option>
            <option>Sick Leave</option>
          </Combo>
          <Combo value={String(year)} onChange={(e) => setPick(Number(e.target.value))} style={{ minWidth: 100 }}>
            {years.map((y) => <option key={y.year} value={String(y.year)}>{y.label || String(y.year)}</option>)}
          </Combo>
          <Combo value={month} onChange={(e) => setMonth(e.target.value)} style={{ minWidth: 130 }} title="Month">
            <option value="">All months</option>
            {Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0')).map((mm) => <option key={mm} value={mm}>{monthName(mm)}</option>)}
          </Combo>
          {allowRelieved && (
          <Combo value={empStatus} onChange={(e) => setChosenStatus(e.target.value)} style={{ minWidth: 150 }} title="Employee status: Active = everybody who has not left (including probation and notice period)">
            <option value="">{ALL_EMPLOYEE_STATUSES}</option>
            {EMPLOYEE_STATUS_CHOICES.map((s) => <option key={s}>{s}</option>)}
          </Combo>
          )}
          {canExport && <button className="btn btn-sm" onClick={exportXlsx}>Export Excel</button>}
        </span>
      </PanelHead>
      {error && <div className="error-text" style={{ margin: '8px 18px' }}>{error}</div>}
      {!data ? <EmptyMini>Loading…</EmptyMini> : (
        <>
          <div className="lvx-muted" style={{ margin: '0 18px 6px', fontSize: 12 }}>
            Click a number to see the leave: the dates, who approved it and the reason. Click a name for that person&apos;s month-by-month balance. <b>Balance now</b> is the balance on record today.
            {years.find((y) => y.year === year)?.label && ` Months are pay months, 16th to 15th: Jan is 16 Dec ${year - 1} – 15 Jan ${year}. 1 Casual or Sick Leave is released each month, in turn (it lapses when the month ends); 1 Earned Leave is added every month.`}
          </div>
          <div className="lvx-muted" style={{ margin: '0 18px 6px', fontSize: 12 }} data-testid="year-rolls-note">
            {year === data?.currentYear
              ? years.find((y) => y.year === year)?.label && <><b>Leave year {year} starts fresh:</b> Casual, Sick and Earned begin on 16 Dec {year - 1} with nothing brought from the year before, and are given only to the people who are here. What everybody had in {year - 1}, with the people who left that year, stays under {year - 1}.</>
              : year < data?.currentYear && <><b>Leave year {year}:</b> everybody who was here at any time in it, including the people who left that year (their status is written beside the name), with their balance and leave as they were. Pick Employee status to narrow it.</>}
          </div>
          {type === 'combined' && (
            <div className="lvx-muted" style={{ margin: '0 18px 6px', fontSize: 12 }} data-testid="combined-note">
              <b>Casual, Sick and Planned Leave added together</b>, one line per person. Taken and Pending are all three; Credited, Closing and Balance now are Casual and Sick, because Planned Leave has no fixed number of days.
            </div>
          )}
          {monthKey && (
            <div className="lvx-muted" style={{ margin: '0 18px 6px', fontSize: 12 }}>
              <b>{monthName(month)} {year}</b>: {rows.length} {rows.length === 1 ? 'person' : 'people'} took or have pending leave this month
              {byPerson.length > rows.length ? `; the other ${byPerson.length - rows.length} had none` : ''}. Taken, Pending and Closing are for the whole year.
            </div>
          )}
          <div className="tbl-wrap lvx-table">
            <table>
              <thead>
                <tr>
                  <th>Code</th><th>Employee</th><th>Team</th><th>Designation</th><th>Type</th><th>Credited</th>
                  {months.map((k) => <th key={k} style={{ textAlign: 'center' }}>{mLabel(k)}</th>)}
                  <th title={monthKey ? 'The whole year, not only this month' : undefined}>{monthKey ? 'Taken (year)' : 'Taken'}</th>
                  <th title={monthKey ? 'The whole year, not only this month' : undefined}>{monthKey ? 'Pending (year)' : 'Pending'}</th>
                  <th title={monthKey ? 'At the end of the year' : undefined}>Closing</th>
                  <th title="The balance on record today (this leave year)">Balance now</th>
                  {carry && <th title={`Saved leave days left now: free days saved from earlier pay months of this year, less what this month's approved leave uses (they end on ${dayMonth(carry.until)})`}>Carry forward left</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={`${r.id}-${r.type}`}>
                    <td>{r.employeeCode}</td>
                    <td><button type="button" className="link-btn" title="This person, month by month, for every leave type" onClick={() => setWho({ employeeId: r.id, name: r.name })}>{r.name}</button><EmployeeStatusTag employmentStatus={r.employmentStatus} /></td>
                    <td className="lvx-muted">{r.team || '—'}</td><td className="lvx-muted">{r.designation || '—'}</td>
                    <td className="lvx-muted">{r.type}</td>
                    <td>{r.creditKnown ? r.totals.credited : <span className="lvx-muted" title="Entitlement not on record for this year">n/a</span>}</td>
                    {r.months.filter((m) => !monthKey || m.month === monthKey).map((m) => (
                      <td key={m.month} style={{ textAlign: 'center' }} title={m.pending ? `${m.pending} pending` : undefined}>
                        <MonthNumber taken={m.taken} pending={m.pending} onClick={() => setPeek({ employeeId: r.id, name: r.name, type: r.typeKey || r.type, month: m.month })} />
                      </td>
                    ))}
                    <td><b>{r.totals.taken}</b></td><td>{r.totals.pending || ''}</td>
                    <td className={!r.noLimit && r.totals.closing < 0 ? 'lvx-neg' : ''}>{r.creditKnown && !r.noLimit ? r.totals.closing : ''}</td>
                    <td title={r.onRecord ? `Entitled ${r.onRecord.total} · taken ${r.onRecord.taken}` : 'Only the current leave year has a balance on record'}>
                      {r.onRecord ? <><b>{r.onRecord.remaining}</b><span className="lvx-muted"> of {r.onRecord.total}</span></> : <span className="lvx-muted">—</span>}
                    </td>
                    {carry && (
                      <td data-testid="carry-cell">{carry.rows[r.id]
                        ? <button type="button" className="link-btn" title={`${carryNote(carry.rows[r.id]) ? `${carryNote(carry.rows[r.id])}. ` : ''}Click: the months these days were saved in`} onClick={() => setWho({ employeeId: r.id, name: r.name })}><b>{carry.rows[r.id].left}</b>{carry.rows[r.id].left < carry.rows[r.id].saved && <span className="lvx-muted"> of {carry.rows[r.id].saved}</span>}</button>
                        : <span className="lvx-muted">—</span>}</td>
                    )}
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={11 + months.length} className="small-muted" style={{ padding: 16 }}>No employees.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
      {peek && <LeaveMonthPeek employeeId={peek.employeeId} name={peek.name} type={peek.type} month={peek.month} onClose={() => setPeek(null)} onActed={() => setReload((n) => n + 1)} />}
      {who && <EmployeeMonthsModal employeeId={who.employeeId} name={who.name} year={year} onClose={() => setWho(null)} onActed={() => setReload((n) => n + 1)} />}
    </Panel>
  );
}
