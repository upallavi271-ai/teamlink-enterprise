import { useEffect, useState } from 'react';
import api from '../../api';

// ---------------------------------------------------------------------------
// "ASK THE BDE FOR AN UPDATE" on one candidate (founder 2026-12-09: "recruiters ki, oka particular candidate gurinchi em ayina update kaavali
// antey, bde ki, ee profile yokka update kaavali, ani msg pampey laaga vundali").
//
//   <AskUpdate applicationId />   a Recruiter / TL: "Ask the BDE for an update" -> a line of what they need -> Send (bell + mail to the BDE,
//        "Give the update" on the BDE's follow-ups). The BDE sees the question on the same candidate and answers; the asker gets a bell.
// The server (routes/interviewRequest.js /update-ask, utils/profileUpdateAsk.js) decides who may ask and who answers.
// ---------------------------------------------------------------------------
const when = (d) => { try { return new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };

export default function AskUpdate({ applicationId }) {
  const [st, setSt] = useState(null);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [reply, setReply] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = () => {
    if (!applicationId) return;
    api.get(`/ats/update-ask/${applicationId}`).then((r) => setSt(r.data)).catch(() => setSt(null));
  };
  useEffect(() => { setSt(null); setOpen(false); setNote(''); setMsg(''); setErr(''); load(); }, [applicationId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!st || (!st.canAsk && !st.canAnswer && !(st.asks || []).length)) return null;

  async function send() {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api.post(`/ats/update-ask/${applicationId}`, { note });
      setMsg(r.data.message || 'Sent.'); setOpen(false); setNote(''); load();
    } catch (e) { setErr(e.response?.data?.error || 'Could not send just now. Please try again.'); } finally { setBusy(false); }
  }
  async function answer(askId) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api.post(`/ats/update-ask/${applicationId}/answer`, { askId, text: reply[askId] || '' });
      setMsg(r.data.message || 'Sent.'); setReply((x) => ({ ...x, [askId]: '' })); load();
    } catch (e) { setErr(e.response?.data?.error || 'Could not send just now. Please try again.'); } finally { setBusy(false); }
  }
  const asks = (st.asks || []).slice(0, 5);
  return (
    <div className="ask-update" style={{ margin: '8px 0' }}>
      {st.canAsk && !open && <button type="button" className="btn btn-sm" onClick={() => { setOpen(true); setMsg(''); }}>Ask the BDE for an update</button>}
      {st.canAsk && open && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <textarea rows={2} maxLength={500} style={{ flex: '1 1 260px' }} placeholder="What update do you need? e.g. Did the client give interview feedback?" value={note} onChange={(e) => setNote(e.target.value)} />
          <button type="button" className="btn btn-sm btn-primary" disabled={busy || !note.trim()} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>
          <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        </div>
      )}
      {asks.map((a) => (
        <div key={a.id} className="notice" style={{ marginTop: 6 }}>
          <div><b>{a.by}</b> asked for an update{a.to && a.to.length ? ` (to ${a.to.join(', ')})` : ''} · {when(a.at)}: “{a.note}”</div>
          {a.answer
            ? <div style={{ marginTop: 4 }}><b>{a.answer.by}</b> answered · {when(a.answer.at)}: “{a.answer.text}”</div>
            : st.canAnswer
              ? (
                <div style={{ display: 'flex', gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
                  <textarea rows={2} maxLength={1000} style={{ flex: '1 1 260px' }} placeholder="Write the update" value={reply[a.id] || ''} onChange={(e) => setReply((x) => ({ ...x, [a.id]: e.target.value }))} />
                  <button type="button" className="btn btn-sm btn-primary" disabled={busy || !(reply[a.id] || '').trim()} onClick={() => answer(a.id)}>Give the update</button>
                </div>
              )
              : <div className="small-muted" style={{ marginTop: 4 }}>Waiting for the BDE's answer.</div>}
        </div>
      ))}
      {msg && <div className="small-muted" role="status" style={{ marginTop: 4 }}>{msg}</div>}
      {err && <div className="error-text" style={{ marginTop: 4 }}>{err}</div>}
    </div>
  );
}
