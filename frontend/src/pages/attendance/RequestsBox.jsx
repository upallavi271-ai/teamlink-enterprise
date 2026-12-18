// ---------------------------------------------------------------------------
// REQUESTS - one box on the Attendance Dashboard for late coming, early logout and regularization (founder 2026-12-17: "2 chey" -
// one box for both with Waiting / History / + Apply - and "early logout avuthuna kuda hrms lo update chesukovali").
//   Waiting (n)  everything not decided yet that this login may see; the approver approves or rejects in the row (or ticks many).
//   History      the same three kinds, all statuses, who decided and why.
//   + Apply      pick Late coming / Early logout / Regularization.
// Late coming and early logout are the /late-permissions requests (early logout = kind 'EarlyOut'); regularization is
// /attendance/regularizations. An approved early logout is ON RECORD ONLY: no attendance or pay rule changes.
// ---------------------------------------------------------------------------
import { useEffect, useRef, useState } from 'react';
import api from '../../api';
import { useAuth } from '../../context/AuthContext.jsx';
import Modal from '../../components/Modal.jsx';
import Combo from '../../components/Combo.jsx';
import Pager, { usePaged } from '../../components/Pager.jsx';
import ExportMenu from '../../components/ExportMenu.jsx';
import EmployeeStatusTag from '../../components/EmployeeStatusTag.jsx';
import { Panel } from '../../components/proto.jsx';
import { can, isSuperAdmin } from '../../permissions';
import { TellWhyDialog } from './LatePermission.jsx';
import LateCounts from './LateCounts.jsx';
import RequestHistory, { historyRows, RegularizeDayDialog, KIND_SAY, KIND_TONE, ordinal } from './RequestHistory.jsx';
import './late-permission.css';

const todayStr = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const addDaysStr = (iso, n) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const dayName = (iso) => { const d = new Date(`${iso}T00:00:00`); return Number.isNaN(d.getTime()) ? String(iso || '') : d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }); };
const t12 = (t) => { const m = /^(\d{1,2}):(\d{2})/.exec(String(t || '')); if (!m) return ''; const h = Number(m[1]); return `${h % 12 === 0 ? 12 : h % 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}`; };
const REQUEST_WORDS = { late: 'late coming', early: 'early logout', reg: 'regularization' };

export default function RequestsBox({ isHR, canDecide, want }) {
  const { user } = useAuth();
  // the Super Admin is not an employee: nothing to apply for, only to decide
  const superAdmin = !user?.hrSuper && (user?.role === 'SUPER_ADMIN' || user?.hrmsRole === 'SUPER_ADMIN');
  const canConfigure = can(user, 'hrms', 'hrms', 'Attendance & Time', 'configure');
  const seesCounts = canDecide || can(user, 'hrms', 'hrms', 'Attendance & Time', 'export');
  const [reg, setReg] = useState(null);
  const [late, setLate] = useState(null);
  const [view, setView] = useState(want && want.history ? 'history' : 'waiting');
  const [type, setType] = useState((want && want.kind) || 'all');
  const [dept, setDept] = useState('');
  const [q, setQ] = useState('');
  const [ticked, setTicked] = useState([]); // row keys
  const [rejecting, setRejecting] = useState(null); // rows being rejected
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [apply, setApply] = useState(null); // { kind } while the + Apply popup is open
  const [dialog, setDialog] = useState(null); // the late coming / early logout popup
  const [regDay, setRegDay] = useState(null); // the regularization popup
  const [rules, setRules] = useState(null);
  const [showCounts, setShowCounts] = useState(false);
  const box = useRef(null);

  function load() {
    api.get('/attendance/regularizations').then((r) => setReg(r.data)).catch(() => setReg([]));
    api.get('/late-permissions').then((r) => setLate(r.data)).catch(() => setLate([]));
  }
  useEffect(load, []);
  // a link (bell, e-mail, phone menu) names a kind: show it and bring the box into view
  useEffect(() => {
    if (!want || (!want.kind && !want.history)) return undefined;
    setView(want.history ? 'history' : 'waiting');
    setType(want.kind || 'all');
    const t = setTimeout(() => box.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 400);
    return () => clearTimeout(t);
  }, [want]);

  const all = historyRows(reg, late);
  const seesOthers = isHR || canDecide;
  const own = (r) => !!r.employee?.userId && r.employee.userId === user?.id;
  const open = (r) => canDecide && r.status === 'Pending' && !own(r);
  const myTurn = (r) => open(r) && r.ownerUserId === user?.id;
  // the Super Admin (and Internal HR) may decide a request that is waiting on someone else (the server checks it) - except that Internal HR does not jump
  // over the steps of a correction that needs the TL and HR (and the Super Admin): the 3rd of a month and later (founder 2026-12-18)
  const mayDecide = (r) => myTurn(r) || (open(r) && (isSuperAdmin(user) || (!!user?.internalHr && !r.multi)));
  // own requests; HR / TL may also cancel a late coming or early logout they added for somebody, or one that is not theirs to decide
  const mayCancel = (r) => r.status === 'Pending' && (own(r) || (r.kind !== 'reg' && canDecide && isHR && (!mayDecide(r) || r.appliedBy === user?.name)));

  const pending = all.filter((r) => r.status === 'Pending');
  const depts = [...new Set(pending.map((r) => r.employee?.department).filter(Boolean))].sort();
  const needle = q.trim().toLowerCase();
  const shown = pending
    .filter((r) => (type === 'all' || r.kind === type) && (!dept || r.employee?.department === dept)
      && (!needle || `${r.employee?.name || ''} ${r.employee?.employeeCode || ''}`.toLowerCase().includes(needle)))
    .sort((a, b) => Number(myTurn(b)) - Number(myTurn(a)));
  const page = usePaged(shown, 10);
  const mine = shown.filter(myTurn);
  const forMe = pending.filter(myTurn).length;
  const tickedRows = shown.filter((r) => ticked.includes(r.key) && myTurn(r));
  const allTicked = mine.length > 0 && mine.every((r) => ticked.includes(r.key));
  const loading = reg === null || late === null;

  // One decision for any mix of rows: late coming + early logout go in one call, regularizations one by one.
  async function decide(rows, status, reason) {
    setBusy(true); setError(''); setInfo('');
    let done = 0; const failed = [];
    const lates = rows.filter((r) => r.kind !== 'reg');
    if (lates.length) {
      try {
        const d = (await api.post('/late-permissions/bulk-decision', { ids: lates.map((r) => r.id), status, ...(reason ? { reason } : {}) })).data;
        done += d.done;
        if (d.skipped) failed.push(...d.skippedList.map((s) => s.error));
      } catch (e) { failed.push(e.response?.data?.error || 'Could not record the decision.'); }
    }
    for (const r of rows.filter((x) => x.kind === 'reg')) {
      try { await api.patch(`/attendance/regularizations/${r.id}/decision`, { status, ...(reason ? { reason } : {}) }); done += 1; } // eslint-disable-line no-await-in-loop
      catch (e) { failed.push(e.response?.data?.error || 'Could not record the decision.'); }
    }
    if (done) setInfo(`${done} ${status.toLowerCase()}.`);
    if (failed.length) setError(`${failed.length} could not be ${status.toLowerCase()}: ${[...new Set(failed)].join('; ')}`);
    setBusy(false); setRejecting(null); setWhy(''); setTicked([]); load();
  }
  async function cancel(r) {
    setError(''); setInfo('');
    try {
      await api.patch(r.kind === 'reg' ? `/attendance/regularizations/${r.id}/cancel` : `/late-permissions/${r.id}/cancel`);
      setInfo('Cancelled.');
    } catch (e) { setError(e.response?.data?.error || 'Could not cancel the request.'); }
    load();
  }
  async function openAttachment(id) {
    try {
      const r = await api.get(`/late-permissions/${id}/attachment`, { responseType: 'blob' });
      window.open(URL.createObjectURL(r.data), '_blank', 'noopener');
    } catch { setError('Could not open the attachment.'); }
  }
  async function openRules() {
    setError('');
    try { const r = await api.get('/late-permissions/settings'); setRules({ pastDays: r.data.pastDays, monthlyAllowance: r.data.monthlyAllowance }); }
    catch (e) { setError(e.response?.data?.error || 'Could not open the rules.'); }
  }
  async function saveRules(e) {
    e.preventDefault(); setError(''); setInfo('');
    try {
      await api.put('/late-permissions/settings', { pastDays: Number(rules.pastDays), monthlyAllowance: Number(rules.monthlyAllowance) });
      setRules(null); setInfo('Saved.');
    } catch (err) { setError(err.response?.data?.error || 'Could not save.'); }
  }

  const tabButton = (k, label) => (
    <button type="button" role="tab" aria-selected={view === k} className={`btn btn-sm${view === k ? ' btn-primary' : ''}`} onClick={() => setView(k)}>{label}</button>
  );

  return (
    <div ref={box} className="lp" style={{ scrollMarginTop: 90, marginBottom: 14 }} data-testid="requests-box">
      <Panel>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', padding: '14px 18px 10px' }}>
          <h3 style={{ fontSize: 16, margin: '0 6px 0 0' }}>Requests</h3>
          <div role="tablist" aria-label="Requests" style={{ display: 'flex', gap: 6 }}>
            {tabButton('waiting', loading ? 'Waiting' : `Waiting (${pending.length})`)}
            {tabButton('history', 'History')}
          </div>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {!isHR && seesCounts && <button type="button" className="btn btn-sm" aria-expanded={showCounts} onClick={() => setShowCounts(!showCounts)}>Late counts</button>}
            {canConfigure && <button type="button" className="btn btn-sm" onClick={openRules}>Rules</button>}
            {!superAdmin && <button type="button" className="btn btn-sm btn-primary" onClick={() => setApply({ kind: '' })}>+ Apply</button>}
          </div>
        </div>
        {error && <div className="notice red" style={{ margin: '0 18px 10px' }}>{error}</div>}
        {info && <div className="notice green" style={{ margin: '0 18px 10px' }}>{info}</div>}

        {view === 'waiting' && (
          <div role="tabpanel">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', padding: '0 18px 10px' }}>
              {[['all', 'All'], ['late', 'Late coming'], ['early', 'Early logout'], ['reg', 'Regularization']].map(([k, label]) => (
                <button key={k} type="button" className={`btn btn-sm${type === k ? ' btn-primary' : ''}`} aria-pressed={type === k} onClick={() => setType(k)}>{label} {k === 'all' ? pending.length : pending.filter((r) => r.kind === k).length}</button>
              ))}
              {seesOthers && depts.length > 1 && (
                <select aria-label="Department" value={dept} onChange={(e) => setDept(e.target.value)} style={{ width: 'auto', minWidth: 150 }}>
                  <option value="">All departments</option>
                  {depts.map((d) => <option key={d} value={d}>{d}</option>)}
                </select>
              )}
              {seesOthers && <input aria-label="Search a person" placeholder="Search a name or code" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 190 }} />}
            </div>
            {canDecide && forMe > 0 && <div className="lp-waiting"><b>{forMe}</b> waiting for your decision.</div>}
            {mine.length > 0 && (
              <div className="lp-bulk">
                <label><input type="checkbox" checked={allTicked} onChange={(e) => setTicked(e.target.checked ? mine.map((r) => r.key) : [])} /> Tick all waiting on me ({mine.length})</label>
                <button type="button" className="btn btn-primary btn-sm" disabled={busy || !tickedRows.length} onClick={() => decide(tickedRows, 'Approved')}>Approve ticked ({tickedRows.length})</button>
                <button type="button" className="btn btn-sm" disabled={busy || !tickedRows.length} onClick={() => { setRejecting(tickedRows); setWhy(''); }}>Reject ticked</button>
              </div>
            )}
            <div className="tbl-wrap">
              <table>
                <thead><tr>{mine.length > 0 && <th />}{seesOthers && <th>Person</th>}<th>Type</th><th>Day</th><th>Reason</th><th /></tr></thead>
                <tbody>
                  {page.slice.map((r) => (
                    <tr key={r.key}>
                      {mine.length > 0 && <td>{myTurn(r) && <input type="checkbox" aria-label="Tick" checked={ticked.includes(r.key)} onChange={(e) => setTicked((t) => (e.target.checked ? [...t, r.key] : t.filter((x) => x !== r.key)))} />}</td>}
                      {seesOthers && <td><b>{r.employee?.name || '—'}</b><EmployeeStatusTag employee={r.employee} /><div className="small-muted">{r.employee?.employeeCode}{r.employee?.department ? ` · ${r.employee.department}` : ''}</div></td>}
                      <td><span className={`lp-chip tone-${KIND_TONE[r.kind]}`}>{KIND_SAY[r.kind]}</span>{r.monthNo ? <div className="small-muted">{ordinal(r.monthNo)} this month</div> : null}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{dayName(r.date)}<div className="small-muted">{r.asked}</div></td>
                      <td className="cell-muted">
                        {r.reason || '—'}
                        {r.hasAttachment ? <div><button type="button" className="lp-link" onClick={() => openAttachment(r.id)}>Open attachment</button></div> : null}
                        {r.appliedBy && r.employee?.name && r.appliedBy !== r.employee.name ? <div className="small-muted">Asked by {r.appliedBy}</div> : null}
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {mayDecide(r) && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => decide([r], 'Approved')}>Approve</button>}{' '}
                        {mayDecide(r) && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { setRejecting([r]); setWhy(''); }}>Reject</button>}{' '}
                        {mayCancel(r) && <button type="button" className="btn btn-sm" onClick={() => cancel(r)}>Cancel request</button>}
                        {!mayDecide(r) && r.waitingOn ? <div className="small-muted">With {r.waitingOn}</div> : null}
                        {r.chainText ? <div className="small-muted" title="Everyone who has to approve, in order">{r.chainText}</div> : null}
                      </td>
                    </tr>
                  ))}
                  {loading && <tr><td colSpan="6" className="small-muted" style={{ padding: 16 }}>Loading…</td></tr>}
                  {!loading && shown.length === 0 && <tr><td colSpan="6" className="small-muted" style={{ padding: 16 }}>{pending.length === 0 ? 'Nothing is waiting.' : 'No waiting requests match these choices.'}</td></tr>}
                </tbody>
              </table>
            </div>
            {page.total > 0 && <Pager page={page} noun="requests" />}
          </div>
        )}

        {view === 'history' && (
          <div role="tabpanel">
            <RequestHistory reg={reg} late={late} seesOthers={seesOthers} isHR={isHR} startType={type} onChanged={load} />
          </div>
        )}
      </Panel>

      {!isHR && showCounts && seesCounts && <LateCounts />}

      {rejecting && (
        <Modal title="Why are you rejecting?" onClose={() => setRejecting(null)} footer={<><button type="button" className="btn" onClick={() => setRejecting(null)}>Close</button><button type="button" className="btn btn-primary" disabled={busy || why.trim().length < 3} onClick={() => decide(rejecting, 'Rejected', why.trim())}>Reject {rejecting.length > 1 ? `${rejecting.length} requests` : `the ${REQUEST_WORDS[rejecting[0].kind]} request`}</button></>}>
          <div className="field"><label>Reason (the person will read this)</label><textarea rows={3} value={why} maxLength={300} onChange={(e) => setWhy(e.target.value)} /></div>
          {rejecting.some((r) => r.kind === 'late') && <div className="small-muted">A rejected late coming still counts the day as late.</div>}
        </Modal>
      )}
      {rules && (
        <Modal title="Late coming rules" onClose={() => setRules(null)}>
          <form onSubmit={saveRules}>
            <div className="field"><label>Days back a person can tell why (late coming and early logout)</label><input type="number" min="0" max="30" value={rules.pastDays} onChange={(e) => setRules({ ...rules, pastDays: e.target.value })} /></div>
            <div className="field"><label>Late coming requests per person per month (0 = no limit)</label><input type="number" min="0" max="31" value={rules.monthlyAllowance} onChange={(e) => setRules({ ...rules, monthlyAllowance: e.target.value })} /></div>
            <button className="btn btn-sm btn-primary" type="submit">Save</button>
          </form>
        </Modal>
      )}
      {apply && (
        <ApplyPopup
          kind={apply.kind} isHR={isHR} canDecide={canDecide} userId={user?.id}
          onPick={(kind) => { if (kind === 'reg') { setApply(null); setRegDay({ date: addDaysStr(todayStr(), -1), pick: true }); } else setApply({ kind }); }}
          onClose={() => setApply(null)}
          onOpen={(d) => { setApply(null); setDialog(d); }}
        />
      )}
      {dialog && <TellWhyDialog {...dialog} onClose={() => setDialog(null)} onDone={() => { setView('waiting'); setType('all'); load(); }} />}
      {regDay && <RegularizeDayDialog day={regDay} onClose={() => setRegDay(null)} onDone={() => { setView('waiting'); setType('all'); load(); }} />}
    </div>
  );
}

// "+ Apply": first which request, then (late coming / early logout) the day - one button per day that has nothing on record yet.
function ApplyPopup({ kind, isHR, canDecide, userId, onPick, onClose, onOpen }) {
  const [pastDays, setPastDays] = useState(7);
  const [days, setDays] = useState(null); // my days of the last pastDays
  const [people, setPeople] = useState([]);
  const [depts, setDepts] = useState([]);
  const [pickDept, setPickDept] = useState('');
  const [forPerson, setForPerson] = useState({ employeeId: '', date: todayStr() });
  const early = kind === 'early';
  const onBehalf = !!(isHR && canDecide);

  useEffect(() => {
    if (!kind) return;
    api.get('/late-permissions/settings').then((r) => r.data.pastDays).catch(() => 7).then((n) => {
      setPastDays(n);
      api.get('/attendance/my-days', { params: { from: addDaysStr(todayStr(), -n), to: todayStr() } })
        .then((r) => setDays(r.data.rows || [])).catch(() => setDays([]));
    });
  }, [kind]);
  // Only people who still work here (the server list), narrowed by department.
  useEffect(() => {
    if (!kind || !onBehalf) return;
    api.get('/late-permissions/people', { params: pickDept ? { department: pickDept } : {} })
      .then((r) => { setPeople(r.data.people || []); setDepts(r.data.departments || []); })
      .catch(() => { setPeople([]); setDepts([]); });
  }, [kind, onBehalf, pickDept]);

  if (!kind) {
    const choice = (k, label, hint) => (
      <button type="button" className="lp-pick" onClick={() => onPick(k)}><b>{label}</b><span className="small-muted">{hint}</span></button>
    );
    return (
      <Modal title="What do you want to apply for?" onClose={onClose}>
        <div className="lp-picks">
          {choice('late', 'Late coming', 'You came late, or will come late')}
          {choice('early', 'Early logout', 'You left early, or will leave early')}
          {choice('reg', 'Regularization', 'A check-in or check-out is missing or wrong (ask within 2 working days)')}
        </div>
      </Modal>
    );
  }
  const list = (days || []).filter((d) => (early
    ? d.earlyLogout && d.checkOut && d.earlyState === 'none'
    : (d.late || d.lateExcused) && d.lateState === 'none' && d.checkIn));
  const person = people.find((p) => p.id === forPerson.employeeId) || {};
  return (
    <Modal title={early ? 'Early logout' : 'Late coming'} onClose={onClose}>
      <div className="lp">
        {days === null && <div className="small-muted">Loading your days…</div>}
        {days !== null && list.length > 0 && (
          <div className="lp-mydays">
            {list.map((d) => (
              <div key={d.date} className="lp-myday">
                <div><b>{dayName(d.date)}</b><div className="small-muted">{early ? `You left at ${t12(d.checkOut)}` : `You came at ${t12(d.checkIn)}`}</div></div>
                <button type="button" className="btn btn-primary" onClick={() => onOpen({ date: d.date, kind: early ? 'EarlyOut' : 'Explain' })}>{early ? 'Tell why I left early' : 'Tell why I was late'}</button>
              </div>
            ))}
          </div>
        )}
        {days !== null && list.length === 0 && <div className="notice green">{early ? `No early logout without a reason in the last ${pastDays} days.` : `No late day without a reason in the last ${pastDays} days.`}</div>}
        <div style={{ marginTop: 10 }}>
          <button type="button" className="btn btn-sm" onClick={() => onOpen(early ? { date: todayStr(), kind: 'EarlyOut' } : { date: addDaysStr(todayStr(), 1), kind: 'Advance' })}>{early ? 'I will leave early (tell in advance)' : 'I will be late (tell in advance)'}</button>
        </div>
        {onBehalf && (
          <div className="lp-onbehalf">
            <b>Add for somebody</b> <span className="small-muted">(HR, or a TL for their own team) — it says it was asked by you</span>
            <div className="lp-onbehalf-row">
              {depts.length > 1 && (
                <Combo value={pickDept} onChange={(e) => { setPickDept(e.target.value); setForPerson({ ...forPerson, employeeId: '' }); }} aria-label="Department of the person">
                  <option value="">All departments</option>
                  {depts.map((d) => <option key={d.name} value={d.name}>{d.name} ({d.count})</option>)}
                </Combo>
              )}
              <Combo value={forPerson.employeeId} onChange={(e) => setForPerson({ ...forPerson, employeeId: e.target.value })} aria-label="Person">
                <option value="">{people.length ? 'Pick the person' : 'No active employees match'}</option>
                {people.filter((p) => p.userId !== userId).map((p) => <option key={p.id} value={p.id}>{p.name} ({p.employeeCode})</option>)}
              </Combo>
              <input type="date" value={forPerson.date} max={todayStr()} onChange={(e) => setForPerson({ ...forPerson, date: e.target.value })} aria-label="Day" />
              <button type="button" className="btn btn-sm" disabled={!forPerson.employeeId} onClick={() => onOpen({ date: forPerson.date, kind: early ? 'EarlyOut' : 'Explain', employeeId: forPerson.employeeId, employeeName: person.name })}>Add</button>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}
