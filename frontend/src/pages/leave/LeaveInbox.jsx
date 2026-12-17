// ---------------------------------------------------------------------------
// THE LEAVE INBOX (founder 2026-12-17, layout "C": "pick a name, see everything").
// Left: the requests, one line each. Right: the picked one - who, which dates, why, the balance, the last leaves, Approve / Reject,
// and below that everything the one leave screen shows (details, leave history, approval chain).
// Nothing here decides who may act: the same LeaveDecidePanel as the one leave screen draws Approve / Reject when the server says so.
// On a narrow screen (phone) only the list shows and a tap opens the one leave screen.
// ---------------------------------------------------------------------------
import { useEffect, useState } from 'react';
import api from '../../api';
import { Panel, PanelHead, EmptyMini, SectionLabel, Status } from '../../components/proto.jsx';
import ApprovalChain from '../../components/ApprovalChain.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx';
import { LeaveFacts, LeaveDecidePanel, RevokeButton } from './LeaveExtras.jsx';
import EmployeeLeaves, { SplitNote, SplitOffer, dates } from './EmployeeLeaves.jsx';
import { ChainSteps, ChainHistory } from './LeaveChainScreen.jsx';
import './LeaveChainScreen.css';
import './LeaveInbox.css';

const NARROW = '(max-width: 900px)';
function useNarrow() {
  const [narrow, setNarrow] = useState(() => window.matchMedia(NARROW).matches);
  useEffect(() => {
    const m = window.matchMedia(NARROW);
    const f = () => setNarrow(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return narrow;
}

const daysText = (r) => (r.halfDay ? 'Half day' : `${Number(r.days ?? 1)} day${Number(r.days ?? 1) === 1 ? '' : 's'}`);
const dmy = (v) => new Date(`${String(v).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const tone = (s) => (s === 'Pending' ? 'wait' : s === 'Approved' ? 'ok' : 'ask');

// The picked request. It is remounted for every pick (key), so an answer for an earlier pick can never show under another name.
function LeaveDetail({ id, actions, onActed }) {
  const [shown, setShown] = useState(id); // a leave in parts can switch to another part
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    api.get(`/leave/${shown}/workflow`)
      .then((res) => { if (alive) { setData(res.data); setError(''); } })
      .catch((err) => { if (alive) setError(err.response?.data?.error || 'Could not load this leave.'); });
    return () => { alive = false; };
  }, [shown, tick]);
  const reload = () => { setTick((t) => t + 1); onActed(); };
  const openOther = (other) => { setData(null); setShown(other); };

  if (error && !data) return <div className="error-text">{error}</div>;
  if (!data) return <EmptyMini>Loading…</EmptyMini>;
  const { leave, workflow: wf } = data;
  const e = leave.employee || {};
  const balances = (data.employeeLeave?.balances || []).filter((b) => b.limited);
  const last = (data.employeeLeave?.requests || []).slice(0, 3);
  return (
    <div data-testid="leave-detail">
      <div className="lvi-title">{e.name}<EmployeeStatusTag employee={e} /> · {leave.type} · {dates(leave.fromDate, leave.toDate)} ({daysText(leave)})</div>
      <div className="lvi-sub">
        {[e.code, e.department, e.team].filter(Boolean).join(' · ')}
        {leave.appliedAt ? ` · applied ${dmy(leave.appliedAt)}` : ''} · LV-{String(leave.id).slice(-4).toUpperCase()} <Status>{leave.status}</Status>
      </div>
      <div className="lvi-reason"><span>Reason:</span> {leave.reasonText || 'No reason written'}</div>
      {leave.status === 'Pending' && wf?.currentOwnerName && <div className="lvi-line">Waiting for <b>{wf.currentOwnerName}</b>{wf.overdue && <> <span className="status overdue">Overdue</span></>}</div>}
      {leave.status === 'Cancellation Requested' && <div className="lvi-line"><b>Asked to cancel</b> this approved leave</div>}

      {balances.length > 0 && (
        <div className="lvi-bals">
          {balances.map((b) => <div key={b.type} className="lvi-bal"><span>{b.type}</span><b>{b.available}</b> left</div>)}
        </div>
      )}
      {data.carry && data.carry.left > 0 && (
        <div className="lvi-line">Carry-forward leave: <b>{data.carry.left} day{Number(data.carry.left) === 1 ? '' : 's'}</b>{data.carry.until ? `, usable till ${dmy(data.carry.until)}` : ''}</div>
      )}
      {data.sickDays > 0 && leave.status !== 'Rejected' && leave.status !== 'Cancelled' && (
        <div className="lvi-line" data-testid="sick-note"><b>{data.sickDays} day of this leave counts as Sick Leave</b>: it is the first leave of its pay month.</div>
      )}
      {data.employeeLeave && (
        <div className="lvi-line">
          Last leaves: {last.length === 0 ? 'none in the records' : last.map((r) => `${dates(r.fromDate, r.toDate)} ${r.type} (${r.status})`).join(' · ')}
        </div>
      )}

      <SplitOffer leaveId={leave.id} offer={data.canSplit} onDone={() => { setData(null); reload(); }} />
      <LeaveDecidePanel key={`${leave.id}-${leave.days}`} data={data} onDone={reload} />
      <div className="lvi-acts">
        {actions}
        {leave.canRevoke && <RevokeButton r={leave} name={e.name} onDone={reload} onError={setError} />}
      </div>
      {error && <div className="error-text">{error}</div>}

      <SplitNote split={data.split} currentId={leave.id} onOpenPart={openOther} />
      <SectionLabel style={{ marginTop: 16 }}>About this leave</SectionLabel>
      <div className="lvx-split"><b>Joining date:</b> {e.joinedOn ? dmy(e.joinedOn) : 'not recorded'}</div>
      <LeaveFacts leave={leave} handoffs={data.handoffs} early={data.earlyLogout} source={data.source} pulse={data.pulse} handover={data.handover} />
      <EmployeeLeaves data={data.employeeLeave} name={e.name} />
      {wf && <><SectionLabel style={{ marginTop: 14 }}>Approval chain</SectionLabel><ApprovalChain workflow={wf} recordStatus={leave.status} /></>}
      <SectionLabel style={{ marginTop: 16 }}>Who approved, and when</SectionLabel>
      <ChainSteps steps={(wf && wf.steps) || []} />
      <SectionLabel style={{ marginTop: 16 }}>{`Everything that happened (${(data.history || []).length})`}</SectionLabel>
      <ChainHistory history={data.history || []} />
    </div>
  );
}

export default function LeaveInbox({ title, note, list, emptyText, showStatus = false, onOpen, onActed, renderActions }) {
  const narrow = useNarrow();
  const [pick, setPick] = useState(null);
  const [q, setQ] = useState('');
  const find = q.trim().toLowerCase();
  const rows = find ? list.filter((r) => `${r.employee?.name || ''} ${r.employee?.employeeCode || ''}`.toLowerCase().includes(find)) : list;
  const selected = rows.find((r) => r.id === pick) || rows[0] || null; // a decided request leaves the list: the next one shows
  return (
    <Panel style={{ marginTop: 14 }}>
      <PanelHead title={`${title} (${list.length})`} />
      {note && <div className="lvi-note">{note}</div>}
      {list.length === 0 ? <EmptyMini>{emptyText}</EmptyMini> : (
        <div className="lvi">
          <div className="lvi-left">
            <input type="search" className="lvi-search" placeholder="Search name or employee ID" aria-label="Search name or employee ID" value={q} onChange={(e) => setQ(e.target.value)} />
            <div className="lvi-list">
              {rows.length === 0 && <EmptyMini>No one by that name or ID here.</EmptyMini>}
              {rows.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  className={`lvi-row lvi-${tone(r.status)}${!narrow && selected?.id === r.id ? ' on' : ''}`}
                  onClick={() => (narrow ? onOpen(r.id) : setPick(r.id))}
                  data-testid="leave-row"
                >
                  <span className="lvi-name">{r.employee?.name || 'You'}<EmployeeStatusTag employee={r.employee} /></span>
                  <span className="lvi-what">{r.type} · {dates(r.fromDate, r.toDate)} · {daysText(r)}{r.split && r.split.of > 1 ? ` · part ${r.split.part} of ${r.split.of}` : ''}</span>
                  {showStatus && <span className="lvi-what">{r.status}</span>}
                  {r.status === 'Cancellation Requested' && <span className="lvi-what">Asked to cancel</span>}
                </button>
              ))}
            </div>
          </div>
          {!narrow && (
            <div className="lvi-right">
              {selected ? <LeaveDetail key={selected.id} id={selected.id} actions={renderActions(selected)} onActed={onActed} /> : <EmptyMini>Pick a name on the left.</EmptyMini>}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
