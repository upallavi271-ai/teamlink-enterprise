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

const what = (rq) => [rq.day ? dmy(rq.day) : '', rq.reason || '', rq.note || ''].filter(Boolean).join(' · ');

function MoveDialog({ row, onClose, onDone }) {
  const [opts, setOpts] = useState(null);
  const [to, setTo] = useState('');
  const [day, setDay] = useState(todayIst());
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  useEffect(() => {
    api.get(`/step-requests/options/${row.id}`).then((r) => { setOpts(r.data); if (r.data.moves.length === 1) setTo(r.data.moves[0].to); })
      .catch((e) => setErr(errOf(e, 'Could not load the steps.')));
  }, [row.id]);
  const needDay = to === 'JOINED' || to === 'LEFT';
  const needReason = to === 'DROPPED' || to === 'LEFT';
  const send = async () => {
    setBusy(true); setErr('');
    try {
      const r = await api.post('/step-requests', { applicationId: row.id, to, day: needDay ? day : undefined, reason: needReason ? reason : undefined, note });
      onDone(r.data.message);
    } catch (e) { setErr(errOf(e, 'Could not send. Try again.')); setBusy(false); }
  };
  const direct = opts && opts.mayDecide;
  return (
    <Modal
      title={`Move ${row.candidate.name} to the next step`}
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Not now</button>
          <button type="button" className="btn btn-primary" disabled={busy || !to || (needDay && !day) || (needReason && !reason.trim())} onClick={send}>
            {busy ? 'Sending…' : direct ? 'Move now' : 'Send to BDE TL'}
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
                <input type="radio" name="stepmv" checked={to === m.to} onChange={() => setTo(m.to)} /> {m.label}
              </label>
            ))}
          </div>
          {needDay && (
            <label className="field">
              <span>{to === 'JOINED' ? 'Joined on' : 'Left on'}</span>
              <input type="date" className="input" value={day} max={todayIst()} onChange={(e) => setDay(e.target.value)} />
            </label>
          )}
          {needReason && (
            <label className="field">
              <span>{to === 'DROPPED' ? 'Why did they not join?' : 'Why did they leave?'}</span>
              <input className="input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder={to === 'DROPPED' ? 'e.g. Took another offer' : 'e.g. Resigned'} />
            </label>
          )}
          <label className="field">
            <span>Note for the BDE TL (optional)</span>
            <textarea className="input" rows={2} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder="What the client said" />
          </label>
          <div className="small-muted">{direct ? 'You approve these, so it is done at once.' : 'Nothing changes until the BDE TL approves. They get a notice now.'}</div>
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
