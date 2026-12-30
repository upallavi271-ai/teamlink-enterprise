// ---------------------------------------------------------------------------
// RESCHEDULE / EDIT AN INTERVIEW FROM ANYWHERE (founder 2026-12-02: "reschedule button??" on a candidate row with the step
// Rescheduled / Interview fixed). The same window as the Interview Calendar's Edit: date and time, type, mode, interviewer, round,
// place, meeting link (PUT /ats/interviews/:id/details). A new day / time counts as a reschedule; a night time (9 PM - 7 AM) is
// confirmed first; the button saves once.
//   <InterviewEditModal applicationId name onClose onSaved(message) dateOnly />
// dateOnly (owner 2026-12-21, "recruiters ki kuda reschedule option evvu"): a Recruiter moves the date and time only - the window shows just those
// two and the reason, and sends nothing else (the type, mode, interviewer, place, link and round stay with the BDE).
// ---------------------------------------------------------------------------
import { interviewModeLabel } from '../../atsVocab';
import { useEffect, useState } from 'react';
import api from '../../api';
import Modal from '../Modal.jsx';

const pad2 = (n) => String(n).padStart(2, '0');
const ymdOf = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const hmOf = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; };
const h12Of = (hm) => { if (!/^\d{2}:\d{2}$/.test(hm || '')) return ''; const h = Number(hm.slice(0, 2)); return `${((h + 11) % 12) + 1}:${hm.slice(3)} ${h < 12 ? 'AM' : 'PM'}`; };
const dayOf = (iso) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const timeOf = (iso) => (iso ? new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '');

export default function InterviewEditModal({ applicationId, name, onClose, onSaved, dateOnly = false }) {
  const [row, setRow] = useState(null);
  const [v, setV] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [nightOk, setNightOk] = useState(false);
  useEffect(() => {
    api.get(`/ats/interviews/${applicationId}/one`).then((r) => {
      const x = r.data;
      setRow(x);
      setV({ date: ymdOf(x.interviewAt), time: hmOf(x.interviewAt), interviewType: x.type || 'Client Interview', interviewMode: x.mode || 'Online', interviewer: x.interviewer || '', interviewRound: x.round || 1, interviewLocation: x.location || '', interviewMeetingLink: x.meetingLink || '', reason: '' });
    }).catch((e) => setErr((e.response && e.response.data && e.response.data.error) || 'This interview could not be opened.'));
  }, [applicationId]);
  const set = (k) => (e) => setV((x) => ({ ...x, [k]: e.target.value }));
  const moved = !!(row && v) && (v.date !== ymdOf(row.interviewAt) || v.time !== hmOf(row.interviewAt));
  const hh = v && /^\d{2}:/.test(v.time) ? Number(v.time.slice(0, 2)) : null;
  const night = moved && hh !== null && (hh >= 21 || hh < 7);
  const submit = async (e) => {
    e.preventDefault();
    if (busy || (night && !nightOk)) return;
    setBusy(true); setErr('');
    const body = dateOnly ? { date: v.date, time: v.time, reason: v.reason, nightOk } : { ...v, nightOk };
    if (!moved) { delete body.date; delete body.time; }
    try {
      const r = await api.put(`/ats/interviews/${applicationId}/details`, body);
      if (onSaved) onSaved(r.data && r.data.unchanged ? 'Nothing changed.' : moved ? `Saved. ${name || 'The interview'} moved to ${dayOf(`${v.date}T${v.time}`)} ${h12Of(v.time)}. Everyone is told.` : 'Saved. Interview details changed.');
    } catch (e2) {
      setErr((e2.response && e2.response.data && e2.response.data.error) || 'That could not be saved. Please try again.');
      setBusy(false);
    }
  };
  return (
    <Modal title={`${dateOnly ? 'Reschedule interview' : 'Reschedule / edit interview'}${name ? ` — ${name}` : ''}`} onClose={onClose}>
      {err && <div className="error-text" style={{ marginBottom: 10 }}>{err}</div>}
      {!v && !err && <div className="small-muted">Loading the interview…</div>}
      {v && (
        <form onSubmit={submit}>
          <div className="small-muted" style={{ marginBottom: 10 }}>{`Now ${dayOf(row.interviewAt)} ${timeOf(row.interviewAt)} · ${row.statusLabel || ''}`}</div>
          <div className="grid-2">
            <label className="field"><span>Date</span><input id="ivm-date" type="date" required value={v.date} onChange={set('date')} /></label>
            <label className="field"><span>{`Time${v.time ? ` (${h12Of(v.time)})` : ''}`}</span><input id="ivm-time" type="time" required value={v.time} onChange={set('time')} /></label>
            {!dateOnly && <>
            <label className="field"><span>Interview type</span><select id="ivm-type" value={v.interviewType} onChange={set('interviewType')}>{['Client Interview', 'Recruiter Interview', 'TL Interview'].map((t) => <option key={t}>{t}</option>)}</select></label>
            <label className="field"><span>Mode</span><select id="ivm-mode" value={v.interviewMode} onChange={set('interviewMode')}>{['Online', 'In Person', 'Telephonic'].map((t) => <option key={t} value={t}>{interviewModeLabel(t)}</option>)}</select></label>
            <label className="field"><span>Interviewer</span><input id="ivm-who" value={v.interviewer} onChange={set('interviewer')} placeholder="Who takes the interview" /></label>
            <label className="field"><span>Round</span><input id="ivm-round" type="number" min="1" max="10" value={v.interviewRound} onChange={set('interviewRound')} /></label>
            <label className="field"><span>Location</span><input id="ivm-loc" value={v.interviewLocation} onChange={set('interviewLocation')} placeholder="Address (in person)" /></label>
            <label className="field"><span>Meeting link</span><input id="ivm-link" value={v.interviewMeetingLink} onChange={set('interviewMeetingLink')} placeholder="https://… (online)" /></label>
            </>}
          </div>
          <label className="field"><span>{moved ? 'Reason for the new time' : 'Note (optional)'}</span><input id="ivm-reason" required={moved} value={v.reason} onChange={set('reason')} placeholder={moved ? 'Why is it moving?' : 'What changed and why'} /></label>
          {night && <label className="small-muted" style={{ display: 'block', color: 'var(--danger, #b91c1c)', margin: '6px 0' }}><input type="checkbox" checked={nightOk} onChange={(e) => setNightOk(e.target.checked)} /> {`${h12Of(v.time)} is at night - tick if that is right, or change AM / PM`}</label>}
          <div className="small-muted" style={{ margin: '6px 0 10px' }}>A new date or time counts as a reschedule: everyone is told and the calendar invite is sent again.</div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="btn btn-primary" type="submit" disabled={busy || (night && !nightOk) || (dateOnly && !moved)}>{busy ? 'Saving…' : 'Save changes'}</button>
            <button className="btn" type="button" onClick={onClose}>Cancel</button>
          </div>
        </form>
      )}
    </Modal>
  );
}
