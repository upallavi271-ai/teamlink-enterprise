import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RemoteFold } from './hrms/RemoteWork.jsx';
import { OldDatesFold } from './hrms/EverydayControls.jsx';
import api from '../api';
import { useAuth } from '../context/AuthContext.jsx';
import TabsPage from '../components/TabsPage.jsx';
import Modal from '../components/Modal.jsx';
import { downloadCsv, to12h } from '../utils/csv.js';
import { Panel, PanelPad, PanelHead, StatRow, AssignRow, EmptyMini, TwoCol, QaRow, Status } from '../components/proto.jsx';
import { can, isAdmin, isSuperAdmin, isHR as hasHrmsAdmin, canEditAttendance, canDecideAttendance } from '../permissions';
import HistoryImport from './attendance/HistoryImport.jsx';
import Combo from '../components/Combo.jsx';
import { HR_STATUSES, hrStatusOf, employeeStatusMatches, DEFAULT_EMPLOYEE_STATUS } from '../hrStatus';
import EmployeeStatusTag from '../components/EmployeeStatusTag.jsx';
// HRMS-24 §4/§5/§10/§11 — My Attendance (live face + location check-in), team
// attendance, the monthly summary and the check-in settings live in their own files.
import MyAttendance, { downloadFrom, CheckInPanel, AwlBanner } from './attendance/MyAttendance.jsx';
// The Monthly Summary also carries the old "Reports (Monthly)" figures; the
// Team Attendance tab is gone — the Biometric list is the day-by-day view.
import { MonthlySummaryTab, PunchImageButton } from './attendance/TeamAttendance.jsx';
import { SourceFilter, PunchToggle, PunchDetails } from '../components/PunchSourceChip.jsx';
import { RangeBar, ScrollTable, matchesKpi, fmtDay, clock12, localToday, BUCKET_LABEL } from './attendance/DayReport.jsx';
import { DayStatus } from './attendance/MyAttendance.jsx';
import NotifySettings from './attendance/NotifySettings.jsx';
import CheckinSettings from './attendance/CheckinSettings.jsx';
import PolicyRules from './attendance/PolicyRules.jsx';
import FaceReview from './attendance/FaceReview.jsx'; // web check-ins today + face check review
import WorkFromHome from './attendance/WorkFromHome.jsx'; // Super Admin: who works from home (their working days read Present)
import './attendance/checkin-flow.css';
import AlertSettings from './attendance/AlertSettings.jsx';
import KpiReport from './attendance/KpiReport.jsx';
import LateComing from './attendance/LatePermission.jsx'; // Late coming: tell why I was late + approvals
import ExportMenu from '../components/ExportMenu.jsx';
import DataIoBar from '../components/dataio/DataIoBar.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import PeopleFilterBar from '../components/PeopleFilterBar.jsx';
import ListFilterBar, { useListFilters, ListEmpty } from '../components/ui/ListFilters.jsx';

// The daily-marking status filter. "On Leave" is stored as Leave; "Not marked"
// is a row with no attendance yet for the day.
const MARK_STATUSES = ['Present', 'Absent', 'Late', 'Half Day', 'On Leave', 'Not marked'];
const markStatusOf = (s) => (!s ? 'Not marked' : s === 'Leave' ? 'On Leave' : s);
const EMPTY_MARK = { q: '', department: '', empStatus: '', status: '' };

// The office's local calendar day (toISOString() would be UTC, and put the
// early morning on the previous day).
const today = () => localToday();

// The code/name/department/role filters shared by the Biometric, Punch Log and
// Reports tabs — kept in one place so all three read the same way.
function filterQuery(filters) {
  const params = new URLSearchParams();
  Object.keys(filters).forEach((k) => { if (filters[k]) params.set(k, filters[k]); });
  return params.toString();
}

// The prototype's role select lists every designation actually on file.
function useRoles(enabled) {
  const [roles, setRoles] = useState([]);
  useEffect(() => {
    if (!enabled) return;
    api.get('/employees')
      .then((res) => setRoles([...new Set(res.data.map((e) => e.designation).filter(Boolean))].sort()))
      .catch(() => setRoles([]));
  }, [enabled]);
  return roles;
}

function StatusPill({ status }) {
  if (!status) return <span className="status pending">Not marked</span>;
  const cls = ['Present', 'WFH'].includes(status) ? 'active' : status === 'Absent' ? 'rejected' : 'pending';
  return <span className={`status ${cls}`}>{status}</span>;
}

// ---- Tab 1: Dashboard -------------------------------------------------------

const KPI_NAME = {
  ...BUCKET_LABEL,
  headcount: 'Everyone (headcount)', late: 'Present - Late', earlyLogout: 'Present - Early logout', missingCheckIn: 'Present - Missing check-in', checkedIn: 'Checked in', checkedOut: 'Checked out', missingCheckOut: 'Present - Missing check-out', punched: 'People with punches',
  presentAny: 'Present on ≥ 1 day', presentAll: 'Present every working day', halfDayAny: 'Half day on ≥ 1 day', absentAny: 'Absent on ≥ 1 day',
  onLeaveAny: 'On leave on ≥ 1 day', noRecordAny: 'No device data on ≥ 1 day', lateAny: 'Late on ≥ 1 day',
};

['halfDay', 'onLeave', 'absent'].forEach((t) => Object.entries({ late: 'Late', earlyLogout: 'Early logout', missingCheckIn: 'Missing check-in', missingCheckOut: 'Missing check-out', noPunches: 'No punches', punchOnLeave: 'Punch on a leave day', leaveRejected: 'Half-day leave rejected' })
  .forEach(([n, w]) => { KPI_NAME[`${t}:${n}`] = `${BUCKET_LABEL[t]} - ${w}`; }));

function NoDataNotice({ data, to }) {
  if (!data || !data.latestDataDate || !(to > data.latestDataDate) || to > data.today) return null;
  return (
    <div className="notice att-notice">
      No punch or marked attendance has been recorded after <b>{fmtDay(data.latestDataDate)}</b> — past working days since then show as
      <b> No device data</b> (not Absent) until the device punches or an import arrive.
    </div>
  );
}

function DashboardTab({ isHR, canMark, canDecide, want, goTab, canImportHistory = false, canWfh = false }) {
  const [showHistory, setShowHistory] = useState(false);
  useEffect(() => { if (want && want.history && canImportHistory) setShowHistory(true); }, [want, canImportHistory]);
  const [wfhOpen, setWfhOpen] = useState(false);
  const [wfhSeen, setWfhSeen] = useState(0); // bumped when the window closes, so the report reads the days again
  const [range, setRange] = useState({ from: today(), to: today() });
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [showMarking, setShowMarking] = useState(true);
  const [mf, setMf] = useState(EMPTY_MARK);
  // A KPI card clicked = the list below narrowed to those people.
  const [kpi, setKpi] = useState('');
  // THE MONTHLY SUMMARY (founder 2026-11-14): one calendar button on this screen opens it; a number clicked inside it brings
  // those dates / that person back into the report below (reportPreset).
  const [showSummary, setShowSummary] = useState(false);
  const [reportPreset, setReportPreset] = useState(null);
  function fromSummary(f, t, key, q) {
    const tile = String(key || '').replace(/^pd:/, '');
    setReportPreset({ from: f, to: t, q: q || '', tile: ['present', 'absent', 'halfDay', 'onLeave', 'offDay'].includes(tile) ? tile : '', n: Date.now() });
    setShowSummary(false);
  }
  const single = range.from === range.to;
  const date = range.to;

  // Only the latest request may land (a quick ◀ ▶ must not show an older day).
  const seq = useRef(0);
  function load() {
    const mine = ++seq.current;
    setError('');
    api.get('/attendance/dashboard', { params: single ? { date } : range })
      .then((res) => { if (mine === seq.current) setData(res.data); })
      .catch((e) => { if (mine === seq.current) setError(e.response?.data?.error || 'Could not load the dashboard.'); });
  }
  useEffect(() => { if (isHR) load(); }, [range.from, range.to, isHR]); // eslint-disable-line react-hooks/exhaustive-deps

  async function mark(employeeId, status) {
    const res = await api.post('/attendance', { employeeId, date, status });
    // a Leave mark is a leave WAITING for approval (founder 2026-10-28): the server says who it waits for
    if (res && res.data && res.data.message) setMarkMsg(res.data.message);
    load();
  }
  // SUPER ADMIN POWERS (founder 2026-10-26): change the in / out times (HR too when the Super Admin allows it) and unlock a day that is
  // locked after the person's check-out. The server decides; these flags only show the buttons.
  const [perm, setPerm] = useState(null);
  const [markMsg, setMarkMsg] = useState('');
  // BULK MARKING, FROM A DATE TO A DATE (founder 2026-10-29): tick people, pick From / To, one button marks every day of the range
  // (POST /attendance/bulk - Sundays and holidays left alone unless ticked; a Leave raises one pending request per person).
  const [sel, setSel] = useState(() => new Set());
  const [bulk, setBulk] = useState({ from: '', to: '', offDays: false });
  const [bulkBusy, setBulkBusy] = useState(false);
  const bulkFrom = bulk.from || date;
  const bulkTo = bulk.to || date;
  async function bulkMark(status, label) {
    const ids = [...sel];
    if (!ids.length) { setMarkMsg('Tick the employees to mark first.'); return; }
    if (bulkTo < bulkFrom) { setMarkMsg('The From date is after the To date.'); return; }
    // eslint-disable-next-line no-alert
    if (!window.confirm(`Mark ${ids.length} employee(s) as ${label} on every day from ${fmtDay(bulkFrom)} to ${fmtDay(bulkTo)}${bulk.offDays ? ' (Sundays and holidays too)' : ' (Sundays and holidays left alone)'}?`)) return;
    setBulkBusy(true);
    try {
      const res = await api.post('/attendance/bulk', { employeeIds: ids, from: bulkFrom, to: bulkTo, status, includeOffDays: bulk.offDays });
      setMarkMsg(res.data.message || 'Marked.');
      setSel(new Set());
      load();
    } catch (e) { setMarkMsg(errOf(e, 'Could not mark these days.')); } finally { setBulkBusy(false); }
  }
  const toggleSel = (id) => setSel((cur) => { const n = new Set(cur); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  useEffect(() => { if (isHR) api.get('/attendance/time-edit-setting').then((r) => setPerm(r.data)).catch(() => setPerm(null)); }, [isHR]);
  const errOf = (e, f) => (e && e.response && e.response.data && e.response.data.error) || f;
  async function editTimes(r) {
    const ci = window.prompt(`Check-in time for ${r.name} on ${fmtDay(date)} (HH:MM, 24-hour; empty = leave it out):`, r.checkIn ? String(r.checkIn).slice(0, 5) : '');
    if (ci === null) return;
    const co = window.prompt(`Check-out time for ${r.name} (HH:MM, 24-hour; empty = leave it out):`, r.checkOut ? String(r.checkOut).slice(0, 5) : '');
    if (co === null) return;
    const reason = window.prompt('Why are the times changing? (optional)', '') || '';
    const marked = r.status && r.status !== 'Not marked' ? r.status : 'Present';
    try {
      await api.post('/attendance', { employeeId: r.employeeId, date, status: marked, checkIn: ci.trim() || null, checkOut: co.trim() || null, timesEdit: true, reason });
      setMarkMsg(`Times saved for ${r.name}: ${ci.trim() || '—'} to ${co.trim() || '—'}.`); load();
    } catch (e) { setMarkMsg(errOf(e, 'The times could not be saved.')); }
  }
  async function unlockDay(r) {
    if (!window.confirm(`Unlock ${r.name}'s attendance for ${fmtDay(date)}? They can check in once more.`)) return;
    try { await api.post('/attendance/day-unlock', { employeeId: r.employeeId, date }); setMarkMsg(`${r.name} can check in again for ${fmtDay(date)}.`); } catch (e) { setMarkMsg(errOf(e, 'Could not unlock the day.')); }
  }
  async function setHrTimeEdit(on) {
    try { const r = await api.put('/attendance/time-edit-setting', { hrMayEdit: on }); setPerm((p) => ({ ...p, hrMayEdit: r.data.hrMayEdit })); } catch (e) { setMarkMsg(errOf(e, 'Could not save the setting.')); }
  }
  const pickRange = (from, to) => { setRange({ from, to }); setKpi(''); };

  // Mark Attendance filters — all of them work together, with the KPI card.
  // Worked out before the early returns so the pager hook below always runs.
  const markingAll = (data && data.marking) || [];
  const markDepts = [...new Set(markingAll.map((r) => r.department).filter(Boolean))].sort();
  const marking = markingAll.filter((r) => {
    if (mf.q && !`${r.employeeCode || ''} ${r.name || ''}`.toLowerCase().includes(mf.q.trim().toLowerCase())) return false;
    if (mf.department && r.department !== mf.department) return false;
    if (mf.empStatus && r.hrStatus !== mf.empStatus) return false;
    if (mf.status && markStatusOf(r.status) !== mf.status) return false;
    if (!matchesKpi(r, kpi)) return false;
    return true;
  });
  const markPage = usePaged(marking, 100);

  // Staff: their check-in first, then apply / my requests (founder 2026-12-15: three tabs only).
  if (!isHR) {
    return (
      <div className="att-self">
        <CheckInPanel />
        <AwlBanner />
        <RequestsArea isHR={false} canDecide={canDecide} want={want} />
        <RemoteFold />
      </div>
    );
  }
  if (error && !data) return <div className="notice red">{error}</div>;
  if (!data) return <div className="small-muted">Loading…</div>;
  // The response in hand may still be the previous choice for a moment.
  const isRange = !!data.range;
  const k = data.kpis;

  return (
    <div className="att-day">
      <RequestsArea isHR={isHR} canDecide={canDecide} want={want} />
      {/* PEOPLE, NOT RECORDS. One day: the people on the rolls that day, each
          in exactly one bucket. A range: people with at least one such day
          and per-day averages, plus the date-wise totals. The same
          computation as the Biometric list and the Punch Log
          (routes/attendance.js dayReport()). */}
      <Panel>
        <PanelHead title="Attendance">
          {/* Data I/O for the chosen period: Export all (a summary row per
              person) · Export one employee (every day) — GET
              /api/insights/attendance/export. Attendance is imported with the
              existing Import History (old-HRMS CSV files and their samples),
              so the shared bar's own Import stays off and points there. */}
          <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
            {canWfh && <button type="button" className="btn btn-sm btn-primary" onClick={() => setWfhOpen(true)} title="Choose the employees who work from home: their working days show Present">Work from home</button>}
            <DataIoBar ioKey="attendance" exportUrl="/insights/attendance/export" params={{ from: range.from, to: range.to }} showImport={false} />
            {canImportHistory && <button type="button" className="btn btn-sm" onClick={() => setShowHistory(true)} title="Import past attendance from the old HRMS's CSV exports (sample files inside)">Import history</button>}
          </span>
        </PanelHead>
        {/* THE ATTENDANCE REPORT (user, 2026-10-05): Day / Week / Month,
            Department -> Employee, the cards and their lists, Export to Excel
            (./attendance/KpiReport.jsx). Its period also drives the daily
            marking and the regularization list below. */}
        <KpiReport key={wfhSeen} onRangeChange={(f, t) => { if (f !== range.from || t !== range.to) pickRange(f, t); }} preset={reportPreset} onOpenSummary={() => setShowSummary(true)} />
      </Panel>
      {wfhOpen && <WorkFromHome onClose={() => { setWfhOpen(false); setWfhSeen((n) => n + 1); load(); }} />}

      {/* What used to sit on the Punch log screen for HR: tries refused for being outside the office, and the face check review. */}
      <RefusedAttempts from={range.from} to={range.to} />
      <FaceReview />

      <TwoCol>
        {!isRange ? (
          <PanelPad>
            <h3 style={{ fontSize: 14, marginBottom: 10 }}>① Check-in / Check-out by method</h3>
            <div className="cell-muted" style={{ fontSize: 11.5, marginBottom: 6 }}>People on {data.date}, by the method of their first check-in / last check-out</div>
            {data.byMethod.map((m) => (
              <AssignRow flush key={m.method}>
                <span>{m.method}</span>
                <span className="cell-muted" style={{ fontSize: 12 }}>In: {m.in} · Out: {m.out}</span>
              </AssignRow>
            ))}
          </PanelPad>
        ) : (
          <PanelPad>
            <h3 style={{ fontSize: 14, marginBottom: 10 }}>① Check-in / Check-out by method</h3>
            <EmptyMini>Pick a single day to see the check-ins by method.</EmptyMini>
          </PanelPad>
        )}
        <div>
          <PanelPad>
            <h3 style={{ fontSize: 14, marginBottom: 10 }}>② Quick Actions</h3>
            <QaRow>
              {!isRange && <button className="btn btn-sm" onClick={() => setShowMarking((s) => !s)}>{showMarking ? '− Hide daily marking' : '+ Show daily marking'}</button>}
              <button className="btn btn-sm" onClick={() => goTab('methods')}>+ Configure Policies</button>
            </QaRow>
          </PanelPad>
        </div>
      </TwoCol>

      {!isRange && showMarking && (
        <Panel style={{ marginTop: 16 }}>
          <PanelHead title={`Daily marking — ${fmtDay(data.date)}${kpi ? ` · ${KPI_NAME[kpi] || kpi}` : ''}`} />
          <PeopleFilterBar
            filters={mf} setFilters={setMf} people={false} employeeStatus statusChoices={HR_STATUSES} statusAllLabel="All employee statuses" search="employee name or ID"
            departments={markDepts.length > 1 ? markDepts : undefined} statuses={MARK_STATUSES}
            shown={marking.length} total={markingAll.length} style={{ margin: '12px 18px' }}
          >
            {kpi && <button className="btn btn-sm" onClick={() => setKpi('')} title="Show everyone again">✕ {KPI_NAME[kpi] || kpi}</button>}
            {perm && perm.canChangeSetting && (
              <label className="small-muted" style={{ display: 'inline-flex', gap: 6, alignItems: 'center', marginLeft: 8 }} title="Only the Super Admin changes times unless this is on">
                <input type="checkbox" checked={!!perm.hrMayEdit} onChange={(e) => setHrTimeEdit(e.target.checked)} /> HR may change times
              </label>
            )}
          </PeopleFilterBar>
          {canMark && (
            <div className="att-bulk">
              <b>Mark many days at once</b>
              <label>From <input type="date" value={bulkFrom} onChange={(e) => setBulk((x) => ({ ...x, from: e.target.value }))} /></label>
              <label>To <input type="date" value={bulkTo} min={bulkFrom} onChange={(e) => setBulk((x) => ({ ...x, to: e.target.value }))} /></label>
              <label className="small-muted"><input type="checkbox" checked={bulk.offDays} onChange={(e) => setBulk((x) => ({ ...x, offDays: e.target.checked }))} /> Include Sundays / holidays</label>
              <span className="small-muted">{sel.size} ticked</span>
              {[['Present', 'Present'], ['Absent', 'Absent'], ['Half Day', 'Half Day'], ['On Leave', 'Leave']].map(([s, label]) => (
                <button key={s} className="btn btn-sm btn-primary" disabled={bulkBusy || !sel.size} onClick={() => bulkMark(s, label)}>{label}</button>
              ))}
            </div>
          )}
          {markMsg && <div className="small-muted" role="status" style={{ margin: '0 18px 8px' }}>{markMsg}</div>}
          <ScrollTable>
            <table>
              <thead><tr>{canMark && <th style={{ width: 30 }}><input type="checkbox" aria-label="Tick everyone on this page" checked={markPage.slice.length > 0 && markPage.slice.every((r) => sel.has(r.employeeId))} onChange={(e) => setSel((cur) => { const n = new Set(cur); markPage.slice.forEach((r) => (e.target.checked ? n.add(r.employeeId) : n.delete(r.employeeId))); return n; })} /></th>}<th>Code</th><th>Name</th><th>Department</th><th title="From punches, marks, leave, holidays">Day status</th><th title="What HR marked (the Mark buttons change this)">Marked</th><th>In</th><th>Out</th><th>Location</th><th style={{ textAlign: 'right' }}>Mark</th></tr></thead>
              <tbody>
                {markPage.slice.map((r) => (
                  <tr key={r.employeeId}>
                    {canMark && <td><input type="checkbox" aria-label={`Tick ${r.name}`} checked={sel.has(r.employeeId)} onChange={() => toggleSel(r.employeeId)} /></td>}
                    <td><b>{r.employeeCode}</b></td>
                    <td>{r.name}</td>
                    <td className="cell-muted">{r.department || '—'}</td>
                    <td>{r.dayStatus ? <DayStatus status={r.bucket === 'noRecord' ? 'No device data' : r.dayStatus} /> : '—'}</td>
                    <td><StatusPill status={r.status} /></td>
                    <td className="cell-muted">{r.checkIn ? to12h(r.checkIn) : '—'}</td>
                    <td className="cell-muted">{r.checkOut ? to12h(r.checkOut) : '—'}</td>
                    <td className="cell-muted">{r.location || '—'}</td>
                    <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                      {canMark ? [['Present', 'Present'], ['Absent', 'Absent'], ['Half Day', 'Half Day'], ['On Leave', 'Leave']].map(([s, label]) => (
                        <button key={s} className="btn btn-sm" style={{ marginLeft: 4 }} onClick={() => mark(r.employeeId, s)}>{label}</button>
                      )) : <span className="cell-muted">—</span>}
                      {perm && perm.mayEditTimes && <button className="btn btn-sm" style={{ marginLeft: 4 }} title="Change the check-in / check-out time" onClick={() => editTimes(r)}>⏱ Time</button>}
                      {perm && perm.mayUnlockDay && r.checkOut && <button className="btn btn-sm" style={{ marginLeft: 4 }} title="Let this person check in once more today (the day locks at the check-out)" onClick={() => unlockDay(r)}>🔓 Unlock</button>}
                    </td>
                  </tr>
                ))}
                {marking.length === 0 && <tr><td colSpan={canMark ? 10 : 9}><ListEmpty lf={{ activeCount: Object.values(mf).some(Boolean) || kpi ? 1 : 0, clear: () => { setMf(EMPTY_MARK); setKpi(''); } }} noun="employees" title="No employees on the rolls on this date." /></td></tr>}
              </tbody>
            </table>
          </ScrollTable>
          {markPage.total > 0 && <div style={{ padding: '0 18px' }}><Pager page={markPage} noun="employees" /></div>}
        </Panel>
      )}

      {/* What sat under the Regularization tab: remote / field work and old dates. */}
      <RemoteFold />
      <OldDatesFold />
      {showHistory && (
        <Modal title="Import history" size="xwide" onClose={() => { setShowHistory(false); load(); }}>
          <HistoryImport />
        </Modal>
      )}

      {showSummary && (
        <Modal title="Monthly summary" size="xwide" onClose={() => setShowSummary(false)}>
          <MonthlySummaryTab goList={fromSummary} />
        </Modal>
      )}
    </div>
  );
}

// Anyone's own attendance — check in / out with a live face + location, and
// their own days — is ./attendance/MyAttendance.jsx (HRMS-24 §5, §10).

// ---- (The old Tab 2, the date-wise "Biometric Attendance List", is the Dashboard report now: one filter bar, one list; its Excel / CSV are in the Dashboard Export menu.)

// The dropdown options a filter bar has seen so far on this tab: the union of
// every response's facets, so picking "Biometric" never shrinks the Method
// list to that one value (and a department filter never hides the others).
function useSeen(data, pick) {
  const [seen, setSeen] = useState({});
  useEffect(() => {
    if (!data) return;
    const p = pick(data) || {};
    setSeen((cur) => {
      const next = { ...cur };
      Object.entries(p).forEach(([k, list]) => {
        next[k] = [...new Set([...(cur[k] || []), ...(list || []).filter((v) => v && v !== '—')])].sort();
      });
      return next;
    });
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  return seen;
}

// ---- Tab 3: Punch log — every punch, and how many times each day ------------
// Founder 2026-10-29: "enni sarlu vesina employee ahh recoreds chupinchali enni
// sarlu veseru ani punch log ane tab lo". One row per person per day: Employee
// · Department · Date · Punches (how many times) · every punch time with where
// it came from (Device / Web / Import / HR) · First in · Last out. Everyone
// sees this tab; the server keeps each login to the people it may see in
// Attendance (an employee: only their own punches). Department narrows the
// Employee list. Pages come from the server; the export has every row.

const PUNCH_STATUS_CHOICES = [
  { value: 'Checked In', label: 'Still checked in (no check-out)' },
  { value: 'Checked Out', label: 'Checked out' },
];

// The short word on each punch time: where the punch came from.
const PUNCH_FROM = { web: 'Web', biometric: 'Device', bioimport: 'Import', pulse: 'Import', hr: 'HR' };
const hhmm = (t) => (t ? String(t).slice(0, 5) : '—');
// What each time is on the day (server: utils/punchIntervals.js): the day's check-in / check-out, an interval punch in between, or outside them.
const PUNCH_KIND = { checkin: 'Check-in', checkout: 'Check-out', interval: 'Interval', extra: 'Outside the day' };
const minsText = (m) => (m == null ? '' : m >= 60 ? `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m` : `${m} min`);

// Search · Department · Employee | More: Punch status · Day status · Role · Method.
// All sent to GET /attendance/punch-log, so the rows and the exports follow them.
const punchFields = (facets, seesOthers, seen, roles) => [
  { key: 'q', type: 'search', placeholder: 'Search employee name or ID…', show: seesOthers },
  {
    key: 'department', label: 'Department', allLabel: 'All departments', primary: true,
    options: (facets.department || []).map((o) => ({ value: o.value, label: `${o.label} (${o.count})` })),
    show: seesOthers && (facets.department || []).length > 1,
  },
  {
    key: 'employeeId', label: 'Employee', allLabel: 'All employees', primary: true,
    options: (facets.employeeId || []).map((o) => ({ value: o.value, label: `${o.label} (${o.count} ${o.count === 1 ? 'day' : 'days'})` })),
    show: seesOthers,
  },
  { key: 'punchStatus', label: 'Punch status', allLabel: 'Checked In & Checked Out', options: PUNCH_STATUS_CHOICES, show: seesOthers },
  { key: 'dayStatus', label: 'Day status', allLabel: 'All day statuses', options: seen.dayStatuses || [], show: seesOthers },
  { key: 'role', label: 'Role', options: roles, show: seesOthers },
  { key: 'method', label: 'Check-in method', allLabel: 'Any method', options: seen.methods || [], show: seesOthers },
];

// Check-in / check-out tries refused for being outside the office area, with how far away they were.
function RefusedAttempts({ from, to }) {
  const [rows, setRows] = useState(null);
  useEffect(() => {
    let alive = true;
    api.get('/attendance/refused-attempts', { params: { from, to } }).then((r) => { if (alive) setRows(r.data.rows || []); }).catch(() => { if (alive) setRows([]); });
    return () => { alive = false; };
  }, [from, to]);
  if (!rows || !rows.length) return null;
  return (
    <div className="ci-refused">
      <div className="notice amber">
        <b>{rows.length} check-in {rows.length === 1 ? 'try was' : 'tries were'} refused for being outside the office area</b>
        <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
          {rows.slice(0, 30).map((r) => <li key={r.id}>{r.name} ({r.employeeCode}) — {r.date}: {r.text}</li>)}
        </ul>
      </div>
    </div>
  );
}

function PunchLogTab({ isHR = false }) {
  const [range, setRange] = useState({ from: today(), to: today() });
  const [absentees, setAbsentees] = useState(false);
  const [src, setSrc] = useState(''); // Source filter: '' | web | biometric | pulse | hr
  const [openRow, setOpenRow] = useState(null);
  const [data, setData] = useState(null);
  const [facets, setFacets] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pageNo, setPageNo] = useState(1);
  const [pageSize, setPageSize] = useState(100);
  const roles = useRoles(isHR);
  const seen = useSeen(data, (d) => ({ ...(d.facets || {}), department: [], employeeId: [] }));
  // Until the first answer, assume the wider view for HR (the filters then do not jump in).
  const seesOthers = data ? !!data.seesOthers : isHR;
  const lf = useListFilters([], punchFields(facets, seesOthers, seen, roles), { server: true });
  const punchStatus = lf.params.punchStatus || '';

  // A new Department empties the Employee pick (that person may not be in it).
  const dept = lf.values.department || '';
  const firstDept = useRef(true);
  useEffect(() => {
    if (firstDept.current) { firstDept.current = false; return; }
    if (lf.values.employeeId) lf.setValue('employeeId', '');
  }, [dept]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = { ...range, ...lf.params, ...(absentees ? { absentees: '1' } : {}), ...(src ? { punchSource: src } : {}) };
  const qKey = JSON.stringify(query);
  useEffect(() => { setPageNo(1); }, [qKey, pageSize]);
  useEffect(() => {
    let alive = true;
    setError('');
    api.get(`/attendance/punch-log?${filterQuery({ ...query, page: String(pageNo), pageSize: String(pageSize) })}`)
      .then((res) => { if (alive) { setData(res.data); setFacets(res.data.facets || {}); } })
      .catch((e) => { if (alive) { setData(null); setError(e.response?.data?.error || 'Could not load the punch log.'); } });
    return () => { alive = false; };
  }, [qKey, pageNo, pageSize]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = data?.rows || [];
  const totals = data?.totals || { rows: 0, employees: 0, punches: 0 };
  const pg = data?.page || { page: 1, pages: 1, total: rows.length, pageSize };
  // The shared Pager, driven by the server's page.
  const page = {
    total: pg.total, pages: pg.pages, size: pageSize, setSize: setPageSize, page: pg.page, setPage: setPageNo,
    from: pg.total ? (pg.page - 1) * pageSize + 1 : 0, to: Math.min(pg.page * pageSize, pg.total),
  };
  const oneDay = range.from === range.to;

  async function exportAs(format) {
    setBusy(true);
    try {
      await downloadFrom('/attendance/punch-log', { ...query, format }, `punch-log-${range.from}_to_${range.to}.${format}`);
    } catch { setError('Could not export the punch log.'); } finally { setBusy(false); }
  }

  return (
    <Panel className="att-day">
      <PanelHead title={`Punch log — ${oneDay ? fmtDay(range.from) : `${fmtDay(range.from)} → ${fmtDay(range.to)}`}`}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-sm" onClick={() => exportAs('csv')} disabled={!data || busy} title="Every row matching these filters">Export CSV</button>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => exportAs('xlsx')} disabled={!data || busy} title="Every row matching these filters">Export Excel</button>
        </div>
      </PanelHead>
      <div style={{ padding: '12px 18px 0' }}>
        <RangeBar from={range.from} to={range.to} onChange={(from, to) => setRange({ from, to })} latest={data?.latestDataDate} today={data?.today} />
        {seesOthers && (
          <ListFilterBar lf={lf} storageKey="att-punch">
            <label className="small-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, margin: 0 }} title="Also list the people on the rolls with no punch that day">
              <input type="checkbox" style={{ width: 15, height: 15, minHeight: 0, minWidth: 0 }} checked={absentees && !punchStatus} disabled={!!punchStatus} onChange={(e) => setAbsentees(e.target.checked)} />
              Show people without punches
            </label>
          </ListFilterBar>
        )}
        {seesOthers && <SourceFilter value={src} onChange={setSrc} totals={data?.sourceTotals} />}
        <NoDataNotice data={data} to={range.to} />
        <div className="small-muted" style={{ fontSize: 12, margin: '0 0 8px' }}>
          <b>Punches</b> = how many times the person punched that day. Each time says where it came from:
          <b> Device</b> (biometric machine), <b>Web</b> (web / mobile check-in), <b>Import</b> (old HRMS file) or <b>HR</b> (typed or set by HR).
          <b> Time interval</b> = every punch between the check-in and the check-out, out → back, with the time away: even when HR checked the person in by hand,
          a later device punch counts as an interval. Every punch stays in the list.
        </div>
        {data && totals.rows > 0 && (
          <div style={{ margin: '0 0 8px', fontSize: 13 }}>
            <b>{totals.punches.toLocaleString()}</b> punches · <b>{totals.employees.toLocaleString()}</b> {totals.employees === 1 ? 'person' : 'people'} · <b>{totals.rows.toLocaleString()}</b> {totals.rows === 1 ? 'day' : 'days'}
          </div>
        )}
      </div>
      {error && <div className="notice red" style={{ margin: '0 18px 10px' }}>{error}</div>}
      {isHR && <RefusedAttempts from={range.from} to={range.to} />}
      {isHR && <FaceReview />}
      <ScrollTable>
        <table>
          <thead>
            <tr><th>Employee</th><th>Department</th><th>Date</th><th style={{ textAlign: 'center' }}>Punches</th><th>Punch times</th><th title="Every punch between the check-in and the check-out: out → back, and the time away. A manual check-in by HR does not stop a later device punch counting as an interval.">Time interval</th><th>First in</th><th>Last out</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const rk = `${r.employeeId}-${r.date}`;
              const list = r.punchList || [];
              return [
                <tr key={rk} title={r.dayStatus ? `${r.dateLabel}: ${r.dayStatus}` : undefined}>
                  <td style={{ whiteSpace: 'nowrap' }}><b>{r.employeeCode}</b> {r.name}</td>
                  <td className="cell-muted">{r.department || ''}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.dateLabel}</td>
                  <td style={{ textAlign: 'center', fontSize: 15 }}><b>{r.punchCount || 0}</b></td>
                  <td>
                    {list.length
                      ? (
                        <span style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 4 }}>
                          {list.map((p, i) => (
                            <span key={`${p.time}-${i}`} className={`psc-chip psc-${p.source}`} title={`${p.time} · ${PUNCH_KIND[p.kind] || (p.direction === 'Out' ? 'Out' : 'In')} · ${p.from}`}>
                              {hhmm(p.time)} <span style={{ fontWeight: 400 }}>{PUNCH_FROM[p.source] || p.from}</span>
                            </span>
                          ))}
                        </span>
                      )
                      : <span className="cell-muted">{r.dayStatus || 'No punch'}</span>}
                    {(r.allPunches || r.rawPunches || []).length > 0 && <div><PunchToggle open={openRow === rk} count={(r.allPunches || r.rawPunches).length} onClick={() => setOpenRow(openRow === rk ? null : rk)} /></div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {(r.intervals || []).length
                      ? (
                        <>
                          {r.intervals.map((iv, i) => (
                            <div key={`${iv.from}-${i}`} title={iv.to ? `${hhmm(iv.from)} (${iv.fromSource}) → ${hhmm(iv.to)} (${iv.toSource})` : `${hhmm(iv.from)} (${iv.fromSource}): no later punch`}>
                              {hhmm(iv.from)} → {iv.to ? hhmm(iv.to) : <span className="cell-muted">no return</span>}
                              {iv.minutes != null && <span className="cell-muted"> · {minsText(iv.minutes)}</span>}
                            </div>
                          ))}
                          {r.intervals.length > 1 && r.intervalMinutes > 0 && <div className="small-muted">Total {minsText(r.intervalMinutes)}</div>}
                        </>
                      )
                      : <span className="cell-muted">{list.length ? 'No interval' : '—'}</span>}
                    {r.hrSetTimes && <div className="small-muted" title="HR set the check-in / check-out by hand in Marked attendance; they stand over the device punches">HR set times</div>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>{hhmm(r.firstInTime)}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>{r.lastOutTime ? hhmm(r.lastOutTime) : <span className="cell-muted">{list.length ? 'No check-out' : '—'}</span>}</td>
                </tr>,
                openRow === rk && <tr key={`${rk}-d`}><td colSpan="8"><PunchDetails list={r.allPunches || r.rawPunches} /></td></tr>,
              ];
            })}
            {data && rows.length === 0 && (
              lf.activeCount > 0
                ? <tr><td colSpan="8"><ListEmpty lf={lf} noun="punch rows" /></td></tr>
                : <tr><td colSpan="8" className="small-muted" style={{ padding: 16 }}>No punches in these dates.</td></tr>
            )}
            {!data && !error && <tr><td colSpan="8" className="small-muted" style={{ padding: 16 }}>Loading…</td></tr>}
          </tbody>
        </table>
      </ScrollTable>
      <div style={{ padding: '4px 18px 10px' }}>
        {pg.total > 0 && <Pager page={page} noun="rows" />}
        {data && pg.pages > 1 && <div className="small-muted" style={{ fontSize: 12 }}>The export has every matching row.</div>}
      </div>
    </Panel>
  );
}

// "Reports (Monthly)" now lives inside the Monthly Summary tab
// (./attendance/TeamAttendance.jsx MonthlySummaryTab) — attendance %, the
// payroll half-day cuts and the employee-status filter came with it.

// ---- Check-in method assignment — Super Admin only ---------------------------
// One row per employee, a tick per method. Changes are held on screen until
// Save, and only the rows that changed are sent. "Tick all shown" works on
// whatever the filters leave on screen, so a whole department is two clicks.
function MethodAssignment() {
  const [data, setData] = useState(null);
  const [draft, setDraft] = useState({});
  const [anyDraft, setAnyDraft] = useState({}); // "Any location" ticks not saved yet
  const [f, setF] = useState({ q: '', department: '', method: '' });
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  function load() {
    api.get('/attendance/checkin-methods')
      .then((res) => { setData(res.data); setDraft({}); setAnyDraft({}); })
      .catch((e) => setErr(e.response?.data?.error || 'Could not load the assignments.'));
  }
  useEffect(load, []);

  if (err && !data) return <div className="notice red">{err}</div>;
  if (!data) return <div className="small-muted">Loading…</div>;

  const current = (e) => draft[e.id] || e.methods;
  const depts = [...new Set(data.employees.map((e) => e.department).filter(Boolean))].sort();
  const shown = data.employees.filter((e) => {
    const q = f.q.trim().toLowerCase();
    if (q && !`${e.employeeCode} ${e.name}`.toLowerCase().includes(q)) return false;
    if (f.department && e.department !== f.department) return false;
    if (f.method === 'none' && current(e).length) return false;
    if (f.method && f.method !== 'none' && !current(e).includes(f.method)) return false;
    return true;
  });
  const toggle = (e, key) => {
    const now = current(e);
    setDraft((d) => ({ ...d, [e.id]: now.includes(key) ? now.filter((k) => k !== key) : [...now, key] }));
  };
  const setAllShown = (key, on) => {
    setDraft((d) => {
      const next = { ...d };
      shown.forEach((e) => {
        const now = next[e.id] || e.methods;
        next[e.id] = on ? [...new Set([...now, key])] : now.filter((k) => k !== key);
      });
      return next;
    });
  };
  const anywhere = (e) => (anyDraft[e.id] === undefined ? !!e.anyLocation : anyDraft[e.id]);
  const changed = data.employees.filter((e) => (draft[e.id]
    && [...draft[e.id]].sort().join(',') !== [...e.methods].sort().join(',')) || anywhere(e) !== !!e.anyLocation);

  async function save() {
    setMsg(''); setErr(''); setSaving(true);
    try {
      const res = await api.put('/attendance/checkin-methods', {
        assignments: changed.map((e) => ({ employeeId: e.id, methods: current(e), anyLocation: anywhere(e) })),
      });
      setMsg(`${res.data.changed} employee(s) updated.`);
      load();
    } catch (e) {
      setErr(e.response?.data?.error || 'Could not save.');
    } finally { setSaving(false); }
  }

  return (
    <Panel style={{ marginTop: 16 }}>
      <PanelHead title="Assign check-in methods — Super Admin">
        <button className="btn btn-sm btn-primary" disabled={!changed.length || saving} onClick={save}>
          {saving ? 'Saving…' : changed.length ? `Save ${changed.length} change(s)` : 'Save'}
        </button>
      </PanelHead>
      <div style={{ padding: '12px 18px 0' }}>
        <div className="small-muted" style={{ marginBottom: 8 }}>
          An employee can check in only by the methods ticked here. With nothing ticked they cannot check in at all.
          {' '}<b>Any location</b>: that person may check in and out on web or phone from anywhere, not only near the office (their real location is still saved and shown). The face check stays.
        </div>
        <div className="filter-row">
          <input placeholder="Employee ID or name" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
          <Combo value={f.department} onChange={(e) => setF({ ...f, department: e.target.value })}>
            <option value="">All departments</option>
            {depts.map((d) => <option key={d}>{d}</option>)}
          </Combo>
          <Combo value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
            <option value="">Any method</option>
            {data.methods.map((m) => <option key={m.key} value={m.key}>Has {m.label}</option>)}
            <option value="none">No method assigned</option>
          </Combo>
          <span className="small-muted" style={{ alignSelf: 'center' }}>{shown.length} employee(s)</span>
        </div>
        {msg && <div className="notice">{msg}</div>}
        {err && <div className="notice red">{err}</div>}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Code</th><th>Employee</th><th>Department</th>
              {data.methods.map((m) => (
                <th key={m.key} style={{ textAlign: 'center' }}>
                  {m.label}
                  <div style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0, marginTop: 3 }}>
                    <button type="button" className="link-btn" onClick={() => setAllShown(m.key, true)}>all</button>
                    {' · '}
                    <button type="button" className="link-btn" onClick={() => setAllShown(m.key, false)}>none</button>
                  </div>
                </th>
              ))}
              <th style={{ textAlign: 'center' }} title="Web / phone check-in from any location (for the people you tick)">Any location</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => {
              const now = current(e);
              return (
                <tr key={e.id}>
                  <td><b>{e.employeeCode}</b></td>
                  <td>{e.name}<div className="small-muted">{e.designation || ''}</div></td>
                  <td className="cell-muted">{e.department || '—'}</td>
                  {data.methods.map((m) => (
                    <td key={m.key} style={{ textAlign: 'center' }}>
                      <input
                        type="checkbox"
                        style={{ width: 16, height: 16, minHeight: 0 }}
                        aria-label={`${m.label} for ${e.name}`}
                        checked={now.includes(m.key)}
                        onChange={() => toggle(e, m.key)}
                      />
                    </td>
                  ))}
                  <td style={{ textAlign: 'center' }}>
                    <input
                      type="checkbox"
                      style={{ width: 16, height: 16, minHeight: 0 }}
                      aria-label={`Any location for ${e.name}`}
                      checked={anywhere(e)}
                      disabled={!anywhere(e) && !now.some((k) => k !== 'Biometric')}
                      title={!now.some((k) => k !== 'Biometric') ? 'Give this person a web check-in method (GPS / Location or Face Recognition) first' : 'May check in from any location'}
                      onChange={(ev) => setAnyDraft((d) => ({ ...d, [e.id]: ev.target.checked }))}
                    />
                  </td>
                </tr>
              );
            })}
            {shown.length === 0 && <tr><td colSpan={4 + data.methods.length}><ListEmpty lf={{ activeCount: f.q || f.department || f.method ? 1 : 0, clear: () => setF({ q: '', department: '', method: '' }) }} noun="employees" /></td></tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

// ---- Tab 5: Check-in Methods (usage + attendance policy) --------------------

function MethodsTab({ canEdit, canAssign, canAlerts }) {
  const [methods, setMethods] = useState([]);
  const [policy, setPolicy] = useState(null);
  const [error, setError] = useState('');

  function load() {
    api.get('/attendance/methods').then((res) => setMethods(res.data));
    api.get('/attendance/policy').then((res) => setPolicy(res.data));
  }
  useEffect(load, []);

  const [saved, setSaved] = useState('');
  async function save(patch) {
    setError(''); setSaved('');
    const next = { ...policy, ...patch };
    setPolicy(next);
    try {
      const res = await api.put('/attendance/policy', next);
      setPolicy(res.data);
      setSaved('Saved.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not save the policy');
    }
  }

  return (
    <>
    <TwoCol style={{ gridTemplateColumns: '1fr 1fr' }}>
      <PanelPad>
        <h3 style={{ fontSize: 14, marginBottom: 10 }}>Check-in Methods</h3>
        <div className="small-muted" style={{ fontSize: 12, marginBottom: 10 }}>
          Each employee may use only the methods Super Admin assigns them. Usage counts are from the punch log.
        </div>
        {methods.map((m) => (
          <AssignRow flush key={m.method}>
            <span>{m.method}</span>
            <span className="cell-muted" style={{ fontSize: 12 }}>{m.punches} punch(es) recorded</span>
          </AssignRow>
        ))}
        <div className="small-muted" style={{ fontSize: 11.5, marginTop: 10 }}>
          Web and mobile check-in (GPS / Location or Face Recognition) needs a live camera capture, matched on the server to the
          employee&apos;s registered photo with a head-turn or blink liveness step, plus the location. Biometric punches come from the fingerprint device.
        </div>
      </PanelPad>

      {policy && (
        <PanelPad>
          <h3 style={{ fontSize: 14, marginBottom: 10 }}>Attendance Policies</h3>
          {!policy.attendanceRulesFrom && <PolicyRules policy={policy} />}
          <div className="field">
            <label>Late coming: a check-in after this time is Late</label>
            <input type="time" disabled={!canEdit} defaultValue={policy.graceTime} onBlur={(e) => save({ graceTime: e.target.value })} />
            <div className="small-muted" style={{ fontSize: 11.5, marginTop: 3 }}>
              Right now: {(() => { const [hh, mm] = String(policy.graceTime || '09:15').split(':').map(Number); return `${hh % 12 === 0 ? 12 : hh % 12}:${String(mm).padStart(2, '0')} ${hh >= 12 ? 'PM' : 'AM'}`; })()}. Someone who checks in at this exact minute is on time; one minute later is Late.
            </div>
          </div>
          <div className="field">
            <label>Free late arrivals per month</label>
            <input type="number" disabled={!canEdit} defaultValue={policy.freeLateArrivalsPerMonth} onBlur={(e) => save({ freeLateArrivalsPerMonth: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Minimum hours for a half day</label>
            <input type="number" disabled={!canEdit} defaultValue={policy.halfDayHours} onBlur={(e) => save({ halfDayHours: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Minimum hours for a full day</label>
            <input type="number" disabled={!canEdit} defaultValue={policy.fullDayHours} onBlur={(e) => save({ fullDayHours: Number(e.target.value) })} />
          </div>
          {/* HRMS items 2 / 3: the working day and its two halves. */}
          <div className="grid-2">
            <div className="field">
              <label>Working day starts</label>
              <input type="time" disabled={!canEdit} defaultValue={policy.workStartTime} onBlur={(e) => save({ workStartTime: e.target.value })} />
            </div>
            <div className="field">
              <label>Working day ends</label>
              <input type="time" disabled={!canEdit} defaultValue={policy.workEndTime} onBlur={(e) => save({ workEndTime: e.target.value })} />
            </div>
            <div className="field">
              <label>First half ends / second half starts</label>
              <input type="time" disabled={!canEdit} defaultValue={policy.halfDaySplit} onBlur={(e) => save({ halfDaySplit: e.target.value })} />
            </div>
            <div className="field">
              <label>Early logout from (leaving before this = Half day)</label>
              <input type="time" disabled={!canEdit} defaultValue={policy.earlyLogoutFrom || '17:00'} onBlur={(e) => save({ earlyLogoutFrom: e.target.value })} />
            </div>
            <div className="field">
              <label>Early logout: minutes allowed before the end</label>
              <input type="number" min="0" max="240" disabled={!canEdit} defaultValue={policy.earlyLogoutGraceMinutes} onBlur={(e) => save({ earlyLogoutGraceMinutes: Number(e.target.value) })} />
            </div>
          </div>
          <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 12.5, marginBottom: 8 }}>
            <input type="checkbox" style={{ width: 16, height: 16, minHeight: 0 }} disabled={!canEdit} checked={!!policy.halfDayBySession} onChange={(e) => save({ halfDayBySession: e.target.checked })} />
            A half day needs one full half (not just the half-day hours)
          </label>
          {saved && <div className="small-muted">{saved}</div>}
          {error && <div className="error-text">{error}</div>}
          <div className="small-muted" style={{ fontSize: 11.5 }}>
            Late days beyond the free allowance become half-day cuts in the monthly report. Payroll can count late arrivals another way (Payroll policy, Late coming: for example every 3 late arrivals = 1 LOP day).
            {' '}First half {policy.workStartTime}–{policy.halfDaySplit}, second half {policy.halfDaySplit}–{policy.workEndTime}.
            {policy.attendanceRulesFrom && <>
              {' '}Leaving between {policy.earlyLogoutFrom || '17:00'} and {policy.workEndTime} is an <b>Early Logout</b> ({policy.earlyLogoutFrom || '17:00'} sharp counts as early logout).
              {' '}Leaving before {policy.earlyLogoutFrom || '17:00'}, or coming at / after {policy.halfDaySplit}, is a <b>Half Day</b>.
              {' '}No check-in and no leave or request is <b>Absent</b>.
            </>}
          </div>
        </PanelPad>
      )}
    </TwoCol>
    <CheckinSettings canEditPolicy={canEdit} isSuperAdmin={canAssign} />
    {canAssign && <MethodAssignment />}
    {/* Late / missing-punch alerts — HR settings (configure permission). */}
    {canAlerts && <AlertSettings />}
    {/* HRMS item 14: which events send an in-app note and an email. */}
    {canAlerts && <NotifySettings />}
    </>
  );
}

// ---- Regularization (kept from main — correcting a missed punch after the fact) ----
// The prototype calls regularizationModalHtml(), which it never defines, so its
// own "+ Request Regularization" button is dead; this is the working version.

const REG_STATUSES = ['Pending', 'Approved', 'Rejected', 'Cancelled'];
const EMPTY_REG = { code: '', name: '', department: '', empStatus: '', date: '', status: '' };
// ACTIVE EMPLOYEES FIRST (founder 2026-11-14): the HR / admin view opens on the people who are still here; Exited / Relieved are one choice away.
const OPENING_REG = { ...EMPTY_REG, empStatus: DEFAULT_EMPLOYEE_STATUS };

// part: 'apply' (the form), 'list' (the requests), 'all'. No approval chain is shown (founder 2026-12-15): the TL's approval applies
// the correction; a TL's own goes to the Super Admin, who can also decide any waiting request from this list.
function RegularizationTab({ isHR, canDecide, part = 'all', noEmployee = false, onChanged, onSent }) {
  const { user } = useAuth();
  const [requests, setRequests] = useState([]);
  const [form, setForm] = useState({ date: today(), requestedCheckIn: '', requestedCheckOut: '', reason: '' });
  const [rf, setRf] = useState(isHR ? OPENING_REG : EMPTY_REG);
  const [error, setError] = useState('');
  const [rejecting, setRejecting] = useState(null); // the request being rejected
  const [why, setWhy] = useState('');
  const [sent, setSent] = useState('');
  const changed = () => { if (onChanged) onChanged(); };

  function load() {
    api.get('/attendance/regularizations').then((res) => setRequests(res.data));
  }
  useEffect(load, []);

  async function cancel(id) {
    setError('');
    try { await api.patch(`/attendance/regularizations/${id}/cancel`); load(); changed(); } catch (e) {
      setError(e.response?.data?.error || 'Could not cancel the request.');
    }
  }

  // The five filters work together over every request on screen.
  const setR = (k, v) => setRf((f) => ({ ...f, [k]: v }));
  const regDepts = [...new Set(requests.map((r) => r.employee?.department).filter(Boolean))].sort();
  const shown = requests.filter((r) => {
    const e = r.employee || {};
    if (rf.code && !String(e.employeeCode || '').toLowerCase().includes(rf.code.trim().toLowerCase())) return false;
    if (rf.name && !String(e.name || '').toLowerCase().includes(rf.name.trim().toLowerCase())) return false;
    if (rf.department && e.department !== rf.department) return false;
    // the Employee status filter only exists for the HR view (the bar draws no control for anybody else)
    if (isHR && rf.empStatus && !employeeStatusMatches(rf.empStatus, e.employmentStatus)) return false;
    if (rf.date && r.date !== rf.date) return false;
    if (rf.status && r.status !== rf.status) return false;
    return true;
  });
  const regPage = usePaged(shown);
  // Requests of people who have left, hidden while Employee status is Active: a pending one can still be decided, so say so.
  const leftRequests = isHR && rf.empStatus === DEFAULT_EMPLOYEE_STATUS
    ? requests.filter((r) => !employeeStatusMatches(DEFAULT_EMPLOYEE_STATUS, r.employee?.employmentStatus)) : [];
  const leftPending = leftRequests.filter((r) => r.status === 'Pending').length;

  async function submit(e) {
    e.preventDefault();
    setError(''); setSent('');
    try { await api.post('/attendance/regularizations', form); } catch (err) { setError(err.response?.data?.error || 'Could not send the request.'); return; }
    setForm({ ...form, reason: '' });
    setSent('Sent for approval.');
    load(); changed(); if (onSent) onSent();
  }

  // The login whose turn it is approves or rejects here; the Super Admin (and Internal HR) may decide any waiting request.
  async function decide(id, status, reason) {
    setError('');
    try {
      await api.patch(`/attendance/regularizations/${id}/decision`, { status, ...(reason ? { reason } : {}) });
      setRejecting(null); setWhy('');
    } catch (e) {
      setError(e.response?.data?.error || 'Could not record the decision.');
    }
    load(); changed();
  }
  const mayDecide = (r) => canDecide && r.status === 'Pending' && !(r.employee?.userId && r.employee.userId === user?.id)
    && (r.workflow?.currentOwnerUserId === user?.id || isSuperAdmin(user) || !!user?.internalHr);

  return (
    <div>
      {part !== 'list' && !noEmployee && (
      <PanelPad>
        <h3 style={{ fontSize: 14, marginBottom: 10 }}>Apply regularization</h3>
        <form onSubmit={submit}>
          <div className="grid-2">
            <div className="field"><label>Date</label><input type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
            <div className="field"><label>Requested Check-in</label><input value={form.requestedCheckIn} onChange={(e) => setForm({ ...form, requestedCheckIn: e.target.value })} placeholder="09:15" /></div>
            <div className="field"><label>Requested Check-out</label><input value={form.requestedCheckOut} onChange={(e) => setForm({ ...form, requestedCheckOut: e.target.value })} placeholder="18:15" /></div>
            <div className="field"><label>Reason</label><input value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} /></div>
          </div>
          <button className="btn btn-primary btn-sm" type="submit">Send for approval</button>
        </form>
        {sent && <div className="notice green" style={{ marginTop: 8 }}>{sent}</div>}
        {part === 'apply' && error && <div className="notice red" style={{ marginTop: 8 }}>{error}</div>}
      </PanelPad>
      )}

      {part !== 'apply' && (
      <Panel>
        <PanelHead title="Regularization requests" />
        <PeopleFilterBar
          filters={rf} setFilters={setRf} people={isHR} employeeStatus={isHR} activeFirst={isHR}
          departments={isHR ? regDepts : undefined} statuses={REG_STATUSES}
          labels={{ date: 'Date' }} shown={shown.length} total={requests.length}
          style={{ margin: '12px 18px' }}
        >
          <input type="date" aria-label="Date" title="Date" value={rf.date} onChange={(e) => setR('date', e.target.value)} />
          {/* hrms-24 §3 — the requests matching these filters, from the
              server's own scoped query (own requests only without export). */}
          <span style={{ marginLeft: 'auto' }}>
            <ExportMenu url="/insights/regularization/export" params={rf} note="The requests matching these filters" />
          </span>
        </PeopleFilterBar>
        {error && <div className="notice red" style={{ margin: '0 18px 10px' }}>{error}</div>}
        {leftRequests.length > 0 && (
          <p className="small-muted" style={{ margin: '0 18px 8px' }}>
            Showing the people who are still here. {leftRequests.length} request(s) of people who have left are not shown{leftPending ? ' (' + leftPending + ' still pending)' : ''}: choose <b>Employee status → All</b> (or Exited / Relieved).
          </p>
        )}
        <div className="tbl-wrap">
          <table>
            <thead><tr>{isHR && <th>Code</th>}{isHR && <th>Employee</th>}{isHR && <th>Department</th>}<th>Date</th><th>Requested In</th><th>Requested Out</th><th>Reason</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {regPage.slice.map((r) => {
                const mineRow = r.employee?.userId && r.employee.userId === user?.id;
                return (
                  <tr key={r.id}>
                    {isHR && <td><b>{r.employee?.employeeCode || '—'}</b></td>}
                    {isHR && <td>{r.employee?.name}<EmployeeStatusTag employee={r.employee} /></td>}
                    {isHR && <td className="cell-muted">{r.employee?.department || '—'}</td>}
                    <td>{r.date}</td>
                    <td className="cell-muted">{r.requestedCheckIn || '—'}</td>
                    <td className="cell-muted">{r.requestedCheckOut || '—'}</td>
                    <td className="cell-muted">{r.reason || '—'}</td>
                    <td><Status>{r.status}</Status></td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {mayDecide(r) && <button className="btn btn-sm btn-primary" onClick={() => decide(r.id, 'Approved')}>Approve</button>}{' '}
                      {mayDecide(r) && <button className="btn btn-sm" onClick={() => { setRejecting(r); setWhy(''); }}>Reject</button>}{' '}
                      {mineRow && r.status === 'Pending' && <button className="btn btn-sm" onClick={() => cancel(r.id)}>Cancel request</button>}
                    </td>
                  </tr>
                );
              })}
              {shown.length === 0 && <tr><td colSpan={isHR ? 9 : 6}><ListEmpty lf={{ activeCount: Object.values(rf).some(Boolean) ? 1 : 0, clear: () => setRf(EMPTY_REG) }} noun="regularization requests" /></td></tr>}
            </tbody>
          </table>
        </div>
        {regPage.total > 0 && <Pager page={regPage} noun="requests" />}
      </Panel>
      )}
      {rejecting && (
        <Modal title="Why are you rejecting?" onClose={() => setRejecting(null)} footer={<><button type="button" className="btn" onClick={() => setRejecting(null)}>Close</button><button type="button" className="btn btn-primary" disabled={why.trim().length < 3} onClick={() => decide(rejecting.id, 'Rejected', why.trim())}>Reject the request</button></>}>
          <div className="field"><label>Reason (the person will read this)</label><textarea rows={3} value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></div>
        </Modal>
      )}
    </div>
  );
}

// APPLY AND APPROVE, ON THE DASHBOARD (founder 2026-12-15: only three tabs - Dashboard, My Attendance, Check-in Methods; regularization
// and late coming are applied for and approved here, with no approval chain).
const NOTHING_OPEN = { kind: '', apply: false, list: false };
function RequestsArea({ isHR, canDecide, want }) {
  const { user } = useAuth();
  // the Super Admin is not an employee: nothing to apply for, only to decide
  const superAdmin = !user?.hrSuper && (user?.role === 'SUPER_ADMIN' || user?.hrmsRole === 'SUPER_ADMIN');
  const [open, setOpen] = useState(want && want.kind ? want : NOTHING_OPEN);
  const [rows, setRows] = useState({ reg: null, late: null });
  const box = useRef(null);
  function load() {
    api.get('/attendance/regularizations').then((r) => setRows((x) => ({ ...x, reg: r.data }))).catch(() => setRows((x) => ({ ...x, reg: [] })));
    api.get('/late-permissions').then((r) => setRows((x) => ({ ...x, late: r.data }))).catch(() => setRows((x) => ({ ...x, late: [] })));
  }
  useEffect(load, []);
  // a link (bell, e-mail, phone menu) names a section: open it and bring it into view
  useEffect(() => {
    if (!want || !want.kind) return undefined;
    setOpen(want);
    const t = setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
    return () => clearTimeout(t);
  }, [want]);
  const counts = (list) => {
    const pending = (list || []).filter((r) => r.status === 'Pending');
    const own = (r) => !!r.employee?.userId && r.employee.userId === user?.id;
    return { all: pending.length, mine: pending.filter(own).length, forMe: pending.filter((r) => !own(r) && r.workflow?.currentOwnerUserId === user?.id).length };
  };
  const card = (kind, title) => {
    const c = counts(rows[kind]);
    const on = open.kind === kind && open.list;
    const big = canDecide ? c.forMe : c.mine;
    return (
      <div className={`att-kr-card tone-${big ? 'orange' : 'grey'}${on ? ' on' : ''}`}>
        <button type="button" className="att-kr-main" aria-expanded={on} onClick={() => setOpen(on && !open.apply ? NOTHING_OPEN : { kind, apply: false, list: true })}>
          <span className="v">{rows[kind] ? big : '…'}</span>
          <span className="l">{title}</span>
          <span className="h">{canDecide ? `waiting for you · ${c.all} waiting in all` : 'of yours waiting'}</span>
        </button>
      </div>
    );
  };
  const part = open.apply && open.list ? 'all' : open.apply ? 'apply' : 'list';
  const sent = () => setOpen((o) => ({ ...o, list: true }));
  return (
    <div ref={box} style={{ scrollMarginTop: 90, marginBottom: 14 }}>
      {!superAdmin && (
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <button type="button" className="btn btn-primary" onClick={() => setOpen({ kind: 'reg', apply: true, list: false })}>Apply regularization</button>
          <button type="button" className="btn btn-primary" onClick={() => setOpen({ kind: 'late', apply: true, list: false })}>Apply late coming</button>
        </div>
      )}
      <div className="att-kr"><div className="att-kr-cards">{card('reg', 'Regularization requests')}{card('late', 'Late coming requests')}</div></div>
      {open.kind && (
        <div style={{ marginTop: 12 }}>
          <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 6 }}><button type="button" className="btn btn-sm" onClick={() => setOpen(NOTHING_OPEN)}>Close</button></div>
          {open.kind === 'reg'
            ? <RegularizationTab isHR={isHR} canDecide={canDecide} part={part} noEmployee={superAdmin} onChanged={load} onSent={sent} />
            : <LateComing isHR={isHR} canDecide={canDecide} part={part} counts={!isHR} onChanged={load} onSent={sent} />}
        </div>
      )}
    </div>
  );
}

// Staff: their own punches, under My Attendance (it was a tab of its own).
function MyPunchLog({ want }) {
  const [show, setShow] = useState(!!(want && want.punch));
  useEffect(() => { if (want && want.punch) setShow(true); }, [want]);
  return (
    <div style={{ marginTop: 14 }}>
      <button type="button" className="btn" aria-expanded={show} onClick={() => setShow((s) => !s)}>{show ? 'Hide my punch log' : 'My punch log'}</button>
      {show && <div style={{ marginTop: 10 }}><PunchLogTab isHR={false} /></div>}
    </div>
  );
}

// Old addresses keep working: the bell, e-mails and the phone menu still name the tabs there used to be.
function placeOf(params, isHR) {
  const t = params.get('tab');
  if (params.get('section') === 'remote') return { tab: 'dashboard', want: null };
  if (t === 'late') return { tab: 'dashboard', want: { kind: 'late', apply: true, list: true } };
  if (t === 'regularization') return { tab: 'dashboard', want: { kind: 'reg', apply: true, list: true } };
  if (t === 'history') return { tab: 'dashboard', want: { history: true } };
  if (t === 'punchlog') return { tab: 'mine', want: { punch: true } };
  if (t === 'mine') return { tab: isHR ? 'mine' : 'dashboard', want: null }; // "Check in / out": staff check in on the Dashboard
  return { tab: t || 'dashboard', want: null };
}

export default function Attendance() {
  const { user } = useAuth();
  // THREE ANSWERS, NOT ONE.
  //   isHR          READ — may this login see everybody's attendance? It picks
  //                 the administration tabs over the self-service one, and a
  //                 view-only Manager (§3) keeps every one of them.
  //   canMark       WRITE — may this login mark somebody Present / Absent?
  //   canDecide     APPROVE — may it decide a regularization request?
  // The last two are the actions routes/attendance.js actually requires; a
  // Manager holds neither now, so those buttons are simply not drawn.
  const isHR = hasHrmsAdmin(user);
  const canMark = canEditAttendance(user);
  const canDecide = canDecideAttendance(user);
  const canEditPolicy = isAdmin(user);
  const canImportHistory = can(user, 'hrms', 'hrms', 'Attendance & Time', 'configure');
  const canAssignMethods = isSuperAdmin(user);
  const [asked] = useSearchParams();
  const [place, setPlace] = useState(() => placeOf(asked, isHR));
  const tab = place.tab;
  const setTab = (k) => setPlace({ tab: k, want: null });
  // a link followed while this page is already open (phone menu) moves too
  const address = asked.toString();
  useEffect(() => { setPlace(placeOf(asked, isHR)); }, [address]); // eslint-disable-line react-hooks/exhaustive-deps

  // THREE TABS (founder 2026-12-15): everything else lives inside the Dashboard or My Attendance.
  const tabs = [
    { key: 'dashboard', label: 'Dashboard', element: <DashboardTab isHR={isHR} canMark={canMark} canDecide={canDecide} want={place.want} goTab={setTab} canImportHistory={canImportHistory} canWfh={canAssignMethods} /> },
    // Super Admin is a system account, not an employee: no attendance of its own.
    ...(!user?.systemAccount ? [{ key: 'mine', label: 'My Attendance', element: isHR ? <MyAttendance /> : <><MyAttendance hideCheckIn /><MyPunchLog want={place.want} /></> }] : []),
    { key: 'methods', label: 'Check-in Methods', element: <MethodsTab canEdit={canEditPolicy} canAssign={canAssignMethods} canAlerts={canImportHistory} /> },
  ];
  // An old or not-allowed ?tab= (biometric, summary, a tab this login does not have) opens the Dashboard, not an empty page.
  const active = tabs.some((t) => t.key === tab) ? tab : 'dashboard';

  return (
    <TabsPage
      title="Attendance & Time"
      subtitle="Today’s attendance, requests to apply for and approve, your own days, and the check-in methods."
      value={active}
      onChange={setTab}
      tabs={tabs}
    />
  );
}
