import { useCallback, useEffect, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// ASK FOR AN UPDATE, on the candidate's profile (founder 2026-11-30): when the step has waited more than 2 days, the recruiter asks their
// team lead, the team lead asks (or forwards to) the client's BDE, the BDE records that the client was asked and answers here. The answer
// goes to the TL and the recruiter, and the recruiter gets a task to tell the candidate. Server: utils/updateRequests.js.
// ---------------------------------------------------------------------------
const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export default function UpdateRequestBox({ app, onFlash }) {
  const [st, setSt] = useState(null);
  const [mode, setMode] = useState(''); // ask | answer | forward | client
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    if (!app || !app.id) return;
    api.get(`/ats/applications/${app.id}/update-request`).then((r) => setSt(r.data)).catch(() => setSt(null));
  }, [app && app.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);
  if (!st) return null;
  const open = st.open && st.open[0];
  if (!open && !st.canAsk && !(st.history && st.history.length)) return null;

  async function go(kind) {
    setBusy(true); setErr('');
    try {
      let r;
      if (kind === 'ask') r = await api.post(`/ats/applications/${app.id}/update-request`, { note: text });
      else r = await api.post(`/ats/update-requests/${st.mine.id}/${kind}`, kind === 'answer' ? { answer: text } : { note: text });
      if (onFlash) onFlash(r.data.message || 'Saved.');
      setMode(''); setText(''); load();
    } catch (e) { setErr((e.response && e.response.data && e.response.data.error) || 'That did not work. Please try again.'); }
    setBusy(false);
  }
  const start = (m, preset = '') => { setMode(m); setText(preset); setErr(''); };
  const box = { border: '1px solid var(--line, rgba(127,127,127,.25))', borderRadius: 8, padding: 10, marginTop: 10, display: 'grid', gap: 6 };

  return (
    <div style={box} data-testid="update-request">
      <b style={{ fontSize: 13 }}>Update on this candidate</b>
      {open ? (
        <div className="small-muted" style={{ fontSize: 12.5 }}>
          {`Asked by ${open.askedBy || 'someone'} on ${day(open.since)} - now with ${open.with} (${open.role === 'BDE' ? 'BDE' : 'team lead'}).`}
          {open.question && <div style={{ marginTop: 2 }}>{`Question: ${open.question}`}</div>}
          {open.log.map((l) => <div key={l}>{l}</div>)}
        </div>
      ) : st.canAsk ? (
        <div className="small-muted" style={{ fontSize: 12.5 }}>{`The step has not moved for ${st.waitingDays} days${st.about ? ` (waiting for ${st.about})` : ''}.`}</div>
      ) : null}
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {!open && st.canAsk && !mode && <button type="button" className="btn btn-sm btn-primary" onClick={() => start('ask')}>{`Ask ${st.askTo === 'BDE' ? 'the BDE' : 'the team lead'} for update`}</button>}
        {open && st.mine && !mode && (
          <>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => start('answer')}>Give the update</button>
            {st.mine.canForward && open.role === 'TL' && <button type="button" className="btn btn-sm" onClick={() => start('forward')}>Forward to BDE</button>}
            {st.mine.canAskClient && open.role === 'BDE' && <button type="button" className="btn btn-sm" onClick={() => start('client')}>I asked the client</button>}
          </>
        )}
      </div>
      {mode && (
        <div style={{ display: 'grid', gap: 6 }}>
          <textarea
            rows={2}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={mode === 'answer' ? 'The update (what the client said, the interview result, the joining date ...)' : mode === 'ask' ? 'Your question (leave empty for the usual question)' : 'A note (optional)'}
            style={{ width: '100%', font: 'inherit', padding: 6 }}
          />
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || (mode === 'answer' && text.trim().length < 3)} onClick={() => go(mode)}>
              {busy ? 'Saving…' : { ask: 'Send the question', answer: 'Save the update', forward: 'Forward to BDE', client: 'Save' }[mode]}
            </button>
            <button type="button" className="btn btn-sm" onClick={() => setMode('')}>Cancel</button>
          </div>
        </div>
      )}
      {err && <div className="notice red"><span>{err}</span></div>}
      {(st.history || []).slice(0, 2).map((h) => (
        <div key={h.id} className="small-muted" style={{ fontSize: 12 }}>{`${day(h.at)} · ${h.by}: ${h.answer}`}</div>
      ))}
    </div>
  );
}
