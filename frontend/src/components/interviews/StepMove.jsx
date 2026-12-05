// MOVE THE STEP AFTER THE CLIENT'S ANSWER (founder 2026-12-05: "selected pakkana joined, dropped, replaced ilaa pedithey, bde vallu ...
// ahh step ki move chestharu ... bde tl ki approve / reject ani velethey chaalu"). On a Selected person's interview row the BDE picks
// Joined / Dropped (or, once joined, Left / Replaced); it waits for the BDE TL's Approve / Reject (server: routes/stepRequests.js).
// useStepRequests  loads the waiting requests for the rows on screen
// StepMove         the row's button, its waiting chip and the BDE TL's Approve / Reject
// StepApprovals    the BDE TL's box of everything waiting
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';

const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const dmy = (d) => (d ? String(d).split('-').reverse().join('/') : '');
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const TONE = { JOINED: '#047857', DROPPED: '#b91c1c', LEFT: '#b45309', REPLACED: '#1d4ed8' };

export function useStepRequests(ids) {
  const key = (ids || []).join(',');
  const [state, setState] = useState({ mayAsk: false, mayDecide: false, pending: [], rejected: {}, waiting: [] });
  const load = useCallback(() => {
    const one = key ? api.get('/step-requests', { params: { ids: key } }).then((r) => r.data).catch(() => null) : Promise.resolve(null);
    const all = api.get('/step-requests').then((r) => r.data).catch(() => null);
    Promise.all([one, all]).then(([a, b]) => {
      setState({
        mayAsk: !!((a && a.mayAsk) || (b && b.mayAsk)), mayDecide: !!((a && a.mayDecide) || (b && b.mayDecide)),
        pending: (a && a.pending) || [], rejected: (a && a.rejected) || {}, waiting: (b && b.pending) || [],
      });
    });
  }, [key]);
  useEffect(load, [load]);
  return { ...state, reload: load };
}

function Decide({ rq, onDone }) {
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const go = async (yes) => {
    setBusy(true); setErr('');
    try {
      const r = await api.post(`/step-requests/${rq.id}/${yes ? 'approve' : 'reject'}`, yes ? {} : { note });
      onDone(r.data.message);
    } catch (e) { setErr(errOf(e, 'Could not save. Try again.')); setBusy(false); }
  };
  return (
    <span className="stepmv-decide">
      {!rejecting && <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => go(true)}>Approve</button>}
      {!rejecting && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setRejecting(true)}>Reject</button>}
      {rejecting && (
        <span className="stepmv-rej">
          <input className="input" style={{ minWidth: 180 }} placeholder="Why rejected (the BDE sees this)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className="btn btn-sm btn-danger" disabled={busy || !note.trim()} onClick={() => go(false)}>Reject</button>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => setRejecting(false)}>Back</button>
        </span>
      )}
      {err && <span className="error-text" style={{ display: 'block' }}>{err}</span>}
    </span>
  );
}

const what = (rq) => [rq.day ? dmy(rq.day) : '', rq.ctc ? `CTC ₹${Number(rq.ctc).toLocaleString('en-IN')} a year` : '', rq.location || '', rq.designation || '', rq.reportingPerson ? `reports to ${rq.reportingPerson}` : '', rq.reason || '', rq.note || ''].filter(Boolean).join(' · ');

// "Selected with 35000" / "75k+ 3k epf" -> 35000 / 75000 (the monthly pay the feedback says), else null
function payFromFeedback(row) {
  const t = String((row.clientFeedback && row.clientFeedback.overall) || row.feedback || (row.internalFeedback && row.internalFeedback.overall) || '');
  const m = t.match(/(\d[\d,.]*)\s*(k|lakh|lpa|l)?\b/i);
  if (!m) return null;
  let n = Number(m[1].replace(/,/g, ''));
  if (!Number.isFinite(n) || n <= 0) return null;
  const u = (m[2] || '').toLowerCase();
  if (u === 'k') n *= 1000;
  if (u === 'lakh' || u === 'l' || u === 'lpa') return { amount: Math.round(n * 100000), per: 'year' };
  return n >= 100000 ? { amount: n, per: 'year' } : { amount: n, per: 'month' };
}
const inr = (n) => Number(n || 0).toLocaleString('en-IN');

function MoveDialog({ row, onClose, onDone }) {
  const [opts, setOpts] = useState(null);
  const [to, setTo] = useState('');
  const [day, setDay] = useState(todayIst());
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const fb = payFromFeedback(row);
  const [pay, setPay] = useState(fb ? String(fb.amount) : '');
  const [per, setPer] = useState(fb ? fb.per : 'month');
  const [place, setPlace] = useState('');
  const [desig, setDesig] = useState('');
  const [rPerson, setRPerson] = useState('');
  const [rContact, setRContact] = useState('');
  const [confirm, setConfirm] = useState(null); // the CTC check asks "is this right?"
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get(`/step-requests/options/${row.id}`).then((r) => {
      setOpts(r.data);
      if (r.data.moves.length === 1) setTo(r.data.moves[0].to);
      const d = r.data.defaults || {};
      setPlace(d.location || ''); setDesig(d.designation || '');
      if (!fb && d.ctc) { setPay(String(d.ctc)); setPer('year'); }
    }).catch((e) => setErr(errOf(e, 'Could not load the steps.')));
  }, [row.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const needDay = to === 'JOINED' || to === 'LEFT';
  const needReason = to === 'DROPPED' || to === 'LEFT';
  const joined = to === 'JOINED';
  const yearly = Math.round(Number(String(pay).replace(/,/g, '')) * (per === 'month' ? 12 : 1)) || 0;
  const missing = !to || (needDay && !day) || (needReason && !reason.trim()) || (joined && (!yearly || !place.trim()));
  const send = async (confirmCtc = false) => {
    setBusy(true); setErr('');
    try {
      const r = await api.post('/step-requests', {
        applicationId: row.id, to, day: needDay ? day : undefined, reason: needReason ? reason : undefined, note,
        ...(joined ? { ctc: yearly, confirmCtc, location: place, designation: desig, reportingPerson: rPerson, reportingContact: rContact } : {}),
      });
      onDone(r.data.message);
    } catch (e) {
      const d = e && e.response && e.response.data;
      if (d && d.needsConfirm) { setConfirm(d.error); setBusy(false); return; }
      setErr(errOf(e, 'Could not send. Try again.')); setBusy(false);
    }
  };
  const direct = opts && opts.mayDecide;
  return (
    <Modal
      title={`Move ${row.candidate.name} to the next step`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Not now</button>
          <button type="button" className="btn btn-primary" disabled={busy || missing} onClick={() => send(!!confirm)}>
            {busy ? 'Sending…' : confirm ? 'Yes, the CTC is right' : direct ? 'Move now' : 'Send to BDE TL'}
          </button>
        </>
      )}
    >
      {!opts && !err && <div className="small-muted">Loading…</div>}
      {err && <div className="error-text">{err}</div>}
      {opts && !opts.moves.length && <div className="small-muted">{`${row.candidate.name} has no next step to record from here.`}</div>}
      {opts && opts.moves.length > 0 && (
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="small-muted">{`${row.requirement?.title || ''}${row.requirement?.client?.name ? ` · ${row.requirement.client.name}` : ''}`}</div>
          <div className="stepmv-picks" role="radiogroup" aria-label="What happened">
            {opts.moves.map((m) => (
              <label key={m.to} className={`stepmv-pick${to === m.to ? ' on' : ''}`} style={to === m.to ? { borderColor: TONE[m.to], color: TONE[m.to] } : null}>
                <input type="radio" name="stepmv" checked={to === m.to} onChange={() => { setTo(m.to); setConfirm(null); }} /> {m.label}
              </label>
            ))}
          </div>
          <div className={joined ? 'stepmv-grid' : ''}>
            {needDay && (
              <label className="field">
                <span>{joined ? 'Joining date *' : 'Left on *'}</span>
                <input type="date" className="input" value={day} max={todayIst()} onChange={(e) => setDay(e.target.value)} />
              </label>
            )}
            {joined && (
              <label className="field">
                <span>CTC *</span>
                <span className="stepmv-pay">
                  <input className="input" inputMode="numeric" value={pay} onChange={(e) => { setPay(e.target.value.replace(/[^\d,]/g, '')); setConfirm(null); }} placeholder="35000" />
                  <select className="input" value={per} onChange={(e) => { setPer(e.target.value); setConfirm(null); }} aria-label="Per month or per year">
                    <option value="month">per month</option>
                    <option value="year">per year</option>
                  </select>
                </span>
                {yearly > 0 && <span className="small-muted">{`₹${inr(yearly)} a year${per === 'month' ? ` (₹${inr(Number(String(pay).replace(/,/g, '')))} × 12)` : ` (₹${inr(Math.round(yearly / 12))} a month)`}`}</span>}
              </label>
            )}
            {joined && (
              <label className="field">
                <span>Joined at (city / branch) *</span>
                <input className="input" value={place} maxLength={120} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. Hyderabad" />
              </label>
            )}
            {joined && (
              <label className="field">
                <span>Designation</span>
                <input className="input" value={desig} maxLength={120} onChange={(e) => setDesig(e.target.value)} placeholder="e.g. Assistant Professor - CSE" />
              </label>
            )}
            {joined && (
              <label className="field">
                <span>Reporting person</span>
                <input className="input" value={rPerson} maxLength={120} onChange={(e) => setRPerson(e.target.value)} placeholder="Name and role at the client" />
              </label>
            )}
            {joined && (
              <label className="field">
                <span>Reporting person's phone / mail</span>
                <input className="input" value={rContact} maxLength={160} onChange={(e) => setRContact(e.target.value)} />
              </label>
            )}
          </div>
          {confirm && <div className="stepmv-warn">{confirm}</div>}
          {needReason && (
            <label className="field">
              <span>{to === 'DROPPED' ? 'Why did they not join? *' : 'Why did they leave? *'}</span>
              <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={to === 'DROPPED' ? 'e.g. Took another offer' : 'e.g. Resigned'} />
            </label>
          )}
          <label className="field">
            <span>Note for the BDE TL (optional)</span>
            <textarea className="input" rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="What the client said" />
          </label>
          <div className="small-muted">{direct ? 'You approve these, so it is done at once.' : 'Nothing changes until the BDE TL approves. They get a notice now.'}{joined ? ' On Joined the invoice is made from this CTC, as on the Joining screen.' : ''}</div>
        </div>
      )}
    </Modal>
  );
}

export function StepMove({ row, step, selected, onDone }) {
  const [open, setOpen] = useState(false);
  if (!step) return null;
  const rq = (step.pending || []).find((x) => x.applicationId === row.id);
  const no = step.rejected && step.rejected[row.id];
  const done = (msg) => { setOpen(false); onDone(msg); };
  if (rq) {
    return (
      <div className="stepmv">
        <span className="stepmv-chip" style={{ color: TONE[rq.to], borderColor: TONE[rq.to] }} title={what(rq)}>{`→ ${rq.label}`}</span>
        <span className="ivv3-sub2" style={{ display: 'block' }} title={what(rq)}>{`Waiting for BDE TL · asked by ${rq.askedByName || 'BDE'}${rq.day ? ` · ${dmy(rq.day)}` : ''}`}</span>
        {step.mayDecide && <Decide rq={rq} onDone={done} />}
      </div>
    );
  }
  if (!selected || !step.mayAsk) {
    return no ? <div className="ivv3-sub2 stepmv-no" title={no.decisionNote || ''}>{`${no.label} rejected by ${no.decidedByName || 'BDE TL'}${no.decisionNote ? `: ${no.decisionNote}` : ''}`}</div> : null;
  }
  return (
    <div className="stepmv">
      <button type="button" className="btn btn-sm stepmv-btn" onClick={() => setOpen(true)} title="Joined, Dropped, Left or Replaced - after talking to the client. The BDE TL approves it.">Move step ▾</button>
      {no && <div className="ivv3-sub2 stepmv-no" title={no.decisionNote || ''}>{`${no.label} rejected by ${no.decidedByName || 'BDE TL'}${no.decisionNote ? `: ${no.decisionNote}` : ''}`}</div>}
      {open && <MoveDialog row={row} onClose={() => setOpen(false)} onDone={done} />}
    </div>
  );
}

export function StepApprovals({ step, onDone, startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  if (!step || !step.mayDecide || !(step.waiting || []).length) return null;
  const list = step.waiting;
  return (
    <section className="stepmv-box">
      <button type="button" className="stepmv-box-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <b>{`${list.length} step move${list.length === 1 ? '' : 's'} waiting for your approval`}</b>
        <span className="small-muted">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && (
        <table className="table stepmv-table">
          <thead><tr><th>Candidate</th><th>Move to</th><th>Details</th><th>Asked by</th><th /></tr></thead>
          <tbody>
            {list.map((rq) => (
              <tr key={rq.id}>
                <td><b>{rq.candidateName}</b><div className="ivv3-sub2">{`${rq.requirementTitle || ''}${rq.clientName ? ` · ${rq.clientName}` : ''}`}</div></td>
                <td><span className="stepmv-chip" style={{ color: TONE[rq.to], borderColor: TONE[rq.to] }}>{rq.label}</span></td>
                <td style={{ maxWidth: 320, whiteSpace: 'normal' }}>{what(rq) || '—'}</td>
                <td>{rq.askedByName || '—'}<div className="ivv3-sub2">{new Date(rq.askedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</div></td>
                <td style={{ whiteSpace: 'nowrap' }}><Decide rq={rq} onDone={onDone} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
