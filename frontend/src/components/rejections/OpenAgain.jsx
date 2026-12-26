// ---------------------------------------------------------------------------
// OPEN A REJECTED PERSON AGAIN (user 2026-12-26: a candidate said "call me after two months, I have exams", the recruiter closed it with
// "Write my own reason" and there was no way back).
//
// Nothing new on the server: it is the ordinary step move out of Rejected - to Hold with a "remind me on" day (which comes back as the
// recruiter's Hold review task), or back to Check by recruiter. The server's own role, scope and "not for this client" rules apply, and
// its words are shown when it refuses. Offered on a client's "no" too (user 2026-12-26: recruiters also mark "Client" when the
// candidate said no).
// ---------------------------------------------------------------------------
import { useState } from 'react';
import { createPortal } from 'react-dom';
import api from '../../api';
import Modal from '../Modal.jsx';
import { useAuth } from '../../context/AuthContext.jsx';
import { canMoveToStage } from '../../permissions';

const istDay = (plus = 0) => new Date(Date.now() + 330 * 60000 + plus * 86400000).toISOString().slice(0, 10);
const dayWords = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export default function OpenAgain({ applicationId, name, job, was, onDone }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [when, setWhen] = useState('later');
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');

  const bde = String((user && user.atsRole) || '').toUpperCase() === 'BDE';
  if (bde || !(canMoveToStage(user, 'HOLD') || canMoveToStage(user, 'RECRUITER_REVIEW'))) return null;

  const start = () => { setWhen('later'); setDay(istDay(60)); setNote(was || ''); setError(''); setSaved(''); setOpen(true); };
  const close = () => { setOpen(false); if (saved && onDone) onDone(saved); };

  async function save() {
    setBusy(true);
    setError('');
    const words = note.trim();
    try {
      const res = await api.patch(`/applications/${applicationId}/stage`, when === 'later'
        ? { stage: 'HOLD', reasonCategory: 'Other', reasonDetail: words, comment: words, reviewOn: day }
        : { stage: 'RECRUITER_REVIEW', comment: words });
      // a step that first needs an approval answers in its own words
      if (res.data && res.data.approvalRequired) setSaved(res.data.message || 'Sent for approval.');
      else setSaved(when === 'later' ? `Opened again. On hold, reminder on ${dayWords(day)}.` : 'Opened again. Now at Check by recruiter.');
    } catch (err) {
      setError(err.response?.data?.error || 'Could not open it again. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="btn btn-sm" onClick={start}>↺ Open again</button>
      {open && createPortal(
        <Modal title={`Open again${name ? ` · ${name}` : ''}`} onClose={close} keepOpen
          foot={saved
            ? <button type="button" className="btn btn-sm btn-primary" onClick={close}>OK</button>
            : (
              <>
                <button type="button" className="btn btn-sm" disabled={busy} onClick={close}>Cancel</button>
                <button type="button" className="btn btn-sm btn-primary" disabled={busy || (when === 'later' && !day)} onClick={save}>{busy ? 'Saving…' : 'Open again'}</button>
              </>
            )}
        >
          {saved ? <div role="status">{saved}</div> : (
            <div style={{ display: 'grid', gap: 10, fontSize: 13, textAlign: 'left' }}>
              {job && <div className="cell-muted">{job}</div>}
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <input type="radio" name={`again-${applicationId}`} checked={when === 'later'} onChange={() => setWhen('later')} style={{ width: 'auto' }} />
                <span>Call later, remind me on</span>
                <input type="date" aria-label="Remind me on" value={day} min={istDay(0)} max={istDay(366)} onChange={(e) => { setDay(e.target.value); setWhen('later'); }} style={{ width: 'auto' }} />
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <input type="radio" name={`again-${applicationId}`} checked={when === 'now'} onChange={() => setWhen('now')} style={{ width: 'auto' }} />
                <span>Available now (Check by recruiter)</span>
              </label>
              <label style={{ display: 'grid', gap: 4 }}>
                <span>Note</span>
                <textarea rows={3} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              {error && <div className="error-text">{error}</div>}
            </div>
          )}
        </Modal>,
        document.body,
      )}
    </>
  );
}
