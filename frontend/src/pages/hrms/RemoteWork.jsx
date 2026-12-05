// Remote, field and outstation work: a section inside Attendance & Time (HR gap area 11). It never changes attendance or pay.
import { useState } from 'react';
import api from '../../api';
import { useData, useAct, Wait, Tabs, getFile } from './Complaints.jsx';
import { FieldsForm, Table, Heading, fmt, rs } from './RegisterKit.jsx';
import Fold from '../../components/Fold.jsx';
import './DocRegister.css';

const phonePlace = () => new Promise((resolve) => {
  if (!navigator.geolocation) { resolve({}); return; }
  navigator.geolocation.getCurrentPosition((p) => resolve({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracyM: p.coords.accuracy }), () => resolve({}), { timeout: 8000 });
});
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

function Request({ r, ctx, onChange }) {
  const [note, setNote] = useState('');
  const [ticks, setTicks] = useState([]);
  const [visit, setVisit] = useState('');
  const { busy, act, notes } = useAct();
  const run = async (fn, msg) => { if (await act(fn, msg)) { setVisit(''); setNote(''); onChange(); } };
  const away = (r.state && r.state.toLowerCase() !== ctx.settings.homeState.toLowerCase()) || (r.country && r.country.toLowerCase() !== 'india');
  const needsChecks = ctx.hr && away && ['Remote work', 'Relocation'].includes(r.type);
  const onNow = r.mine && r.status === 'Approved' && today() >= r.fromDate && today() <= r.toDate;
  return (
    <div className="drg-mine" style={{ display: 'block' }}>
      <b>{r.type}</b> <span className={`drg-pill drg-${r.status === 'Approved' ? 'good' : r.status === 'Pending' ? 'warn' : 'mute'}`}>{r.status}</span> <span className="small-muted">{r.employeeName} · {fmt(r.fromDate)} to {fmt(r.toDate)} · {[r.place, r.state, r.country].filter(Boolean).join(', ')}</span>
      <div style={{ whiteSpace: 'pre-wrap' }}>{r.purpose}</div>
      {r.decisionNote && <div className="small-muted">{r.decidedByName}: {r.decisionNote}</div>}
      {!!r.assessment.length && <div className="small-muted">Checked: {r.assessment.join('; ')}</div>}
      {!!r.visits.length && <ul className="drg-timeline">{r.visits.map((v) => <li key={v.id}>{fmt(v.onDate)}: {v.note}{v.latitude ? <a href={`https://maps.google.com/?q=${v.latitude},${v.longitude}`} target="_blank" rel="noreferrer" style={{ marginLeft: 8 }}>place</a> : null}</li>)}</ul>}
      {onNow && <div className="drg-filters"><input type="text" value={visit} onChange={(e) => setVisit(e.target.value)} placeholder="Where you are, what you did" aria-label="Visit note" /><button type="button" className="btn btn-sm btn-primary" disabled={busy || visit.trim().length < 3} onClick={() => run(async () => api.post(`/remote-work/requests/${r.id}/visits`, { note: visit, ...(await phonePlace()) }), 'Noted.')}>Note a visit</button></div>}
      {r.canDecide && (
        <>
          {needsChecks && <div>{ctx.checks.map((c) => <label key={c} className="drg-check"><input type="checkbox" checked={ticks.includes(c)} onChange={() => setTicks(ticks.includes(c) ? ticks.filter((x) => x !== c) : [...ticks, c])} /> Checked: {c}</label>)}</div>}
          <div className="drg-filters"><input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (needed to reject)" aria-label="Note" />
            <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => run(() => api.put(`/remote-work/requests/${r.id}`, { status: 'Approved', note, assessment: ticks }), 'Approved.')}>Approve</button>
            <button type="button" className="btn btn-sm" disabled={busy} onClick={() => run(() => api.put(`/remote-work/requests/${r.id}`, { status: 'Rejected', note }), 'Rejected.')}>Reject</button></div>
        </>
      )}
      {r.mine && ['Pending', 'Approved'].includes(r.status) && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { if (window.confirm('Cancel this request?')) run(() => api.put(`/remote-work/requests/${r.id}`, { status: 'Cancelled' }), 'Cancelled.'); }}>Cancel my request</button>}
      {notes}
    </div>
  );
}

function Requests({ ctx, scope }) {
  const { data, error, load } = useData(`/remote-work/requests?scope=${scope}`);
  return (
    <>
      {scope === 'mine' && ctx.enabled && ctx.hasRecord && <FieldsForm title="Ask for outstation duty, a field visit, remote work or a move" submit="Send request" onSubmit={(v) => api.post('/remote-work/requests', v)} onDone={load} fields={[
        { key: 'type', label: 'Kind', type: 'select', options: ctx.types }, { key: 'place', label: 'Place' }, { key: 'fromDate', label: 'From', type: 'date' }, { key: 'toDate', label: 'To', type: 'date' }, { key: 'state', label: 'State' }, { key: 'country', label: 'Country' }, { key: 'purpose', label: 'Why', type: 'long' }]} />}
      {scope === 'all' && <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile('/remote-work/export', { what: 'register', format: 'xlsx' }, 'Remote and field requests.xlsx')}>Download Excel</button></div>}
      {!data && <Wait error={error} />}
      {data && !data.rows.length && <div className="small-muted drg-empty">{scope === 'approve' ? 'Nothing is waiting for you.' : 'No request.'}</div>}
      {data && data.rows.map((r) => <Request key={r.id} r={r} ctx={ctx} onChange={load} />)}
    </>
  );
}

function Reports() {
  const { data, error } = useData('/remote-work/reports');
  if (!data) return <Wait error={error} />;
  return (
    <>
      <div className="drg-off">{data.note}</div>
      <div className="drg-filters"><span className="drg-grow" /><button type="button" className="btn btn-sm" onClick={() => getFile('/remote-work/export', { what: 'reconcile', format: 'xlsx' }, 'Outstation and claims check.xlsx')}>Download Excel</button></div>
      <Heading>Approved days away with no attendance (last 90 days)</Heading><Table empty="None." head={['Name', 'Kind', 'Period', 'Days with no attendance', 'Days with no visit noted']} rows={data.missing.map((m, i) => <tr key={i}><td>{m.name}</td><td>{m.type} · {m.place}</td><td>{fmt(m.fromDate)} to {fmt(m.toDate)}</td><td>{m.noAttendance.length}</td><td>{m.noVisitDays}</td></tr>)} />
      <Heading>Travel claims with no approved outstation duty</Heading><Table empty="None." head={['Name', 'Claim', 'Amount', 'Date']} rows={data.travelNoDuty.map((c, i) => <tr key={i}><td>{c.name}</td><td>{c.title}</td><td>{rs(c.amount)}</td><td>{fmt(c.date)}</td></tr>)} />
      <Heading>Late nights and Sundays (last 4 weeks)</Heading><Table empty="Nobody over the limits." head={['Name', 'Department', 'Late nights', 'Sundays']} rows={data.fatigue.map((f) => <tr key={f.id}><td>{f.name}</td><td>{f.department}</td><td>{f.lateDays}</td><td>{f.sundays}</td></tr>)} />
      <Heading>Moved, salary not looked at since</Heading><Table empty="None." head={['Name', 'New place', 'From']} rows={data.allowances.map((a, i) => <tr key={i}><td>{a.name}</td><td>{a.place} {a.state}</td><td>{fmt(a.fromDate)}</td></tr>)} />
      <Heading>Punches the checks doubted</Heading><Table empty="None." head={['Name', 'Date', 'Time', 'Place check', 'Accuracy (m)', 'Identity check']} rows={data.punchExceptions.map((p, i) => <tr key={i}><td>{p.name}</td><td>{fmt(p.date)}</td><td>{p.time}</td><td>{p.location || '—'}</td><td>{p.accuracyM ?? '—'}</td><td>{p.check || '—'}</td></tr>)} />
    </>
  );
}

function Section({ ctx, reload }) {
  const tabs = [];
  if (ctx.enabled && ctx.hasRecord) tabs.push(['mine', 'My requests']);
  if (ctx.approver) tabs.push(['approve', 'Waiting for me']);
  if (ctx.hr) tabs.push(['all', 'Everybody'], ['reports', 'Checks'], ['setup', 'Switch & limits']);
  const [tab, setTab] = useState(tabs.length ? tabs[0][0] : '');
  const at = tabs.some(([k]) => k === tab) ? tab : (tabs[0] || [''])[0];
  const { busy, act, notes } = useAct();
  return (
    <>
      {!ctx.enabled && ctx.hr && <div className="drg-off"><b>Switched off.</b> Employees see nothing new yet.</div>}
      <Tabs label="Remote and field work" tabs={tabs} value={at} onChange={setTab} />
      {['mine', 'approve', 'all'].includes(at) && <Requests key={at} ctx={ctx} scope={at} />}
      {at === 'reports' && <Reports />}
      {at === 'setup' && (ctx.superAdmin ? (
        <>
          <div className="drg-setrow"><div><b>Remote and field requests are {ctx.enabled ? 'ON' : 'OFF'}</b><div className="small-muted">Attendance, leave and pay are never changed by these requests.</div></div>
            <button type="button" className={`btn btn-sm${ctx.enabled ? '' : ' btn-primary'}`} disabled={busy} onClick={async () => { if (window.confirm(ctx.enabled ? 'Switch it off?' : 'Switch it on? Employees will be able to send requests.') && await act(() => api.put('/remote-work/settings', { enabled: !ctx.enabled }), 'Saved.')) reload(); }}>{ctx.enabled ? 'Switch off' : 'Switch on'}</button></div>
          {notes}
          <FieldsForm title="Limits" initial={ctx.settings} onSubmit={(v) => api.put('/remote-work/settings', { ...v, enabled: ctx.enabled })} onDone={reload} fields={[{ key: 'lateAfter', label: 'A check-out at or after this hour is late (24 hour)', type: 'number' }, { key: 'lateDaysLimit', label: 'List after this many late nights in 4 weeks', type: 'number' }, { key: 'weekendDaysLimit', label: 'List after this many Sundays in 4 weeks', type: 'number' }, { key: 'homeState', label: 'Home state' }]} />
        </>
      ) : <div className="small-muted">Only the Super Admin switches this on or changes the limits.</div>)}
    </>
  );
}

// INSIDE the Regularization tab of Attendance (founder 2026-12-05: "not a separate tab"); ?section=remote (bell notices) opens it.
export function RemoteFold() {
  const { data, load } = useData('/remote-work/context');
  const show = !!data && (data.enabled || data.hr);
  return show ? <Fold id="remote" title="Remote & field work"><Section ctx={data} reload={load} /></Fold> : null;
}
