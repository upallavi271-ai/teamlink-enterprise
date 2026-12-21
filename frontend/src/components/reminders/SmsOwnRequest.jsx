import { useState } from 'react';
import api from '../../api';

// "WRITE MY OWN" SMS (owner 2026-12-21: "sms lo templates builtin ve send cheyachu ... write your own option kuda pettu"). In India an SMS reaches the
// phone only when its words are a template registered on the DLT portal, so nothing typed here is scheduled or sent: the words are kept for the Admin
// to register (POST /api/ats/scheduled-messages/sms-request -> Administration > Message templates, "No DLT id"). Once the DLT Template ID is added the
// template shows in the Template list of the Schedule screens. Shown under the Template list when the way is SMS (candidate tab + Create schedule).
export default function SmsOwnRequest() {
  const [open, setOpen] = useState(false);
  const [words, setWords] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);

  const send = async () => {
    setErr(''); setDone(null);
    if (!words.trim()) { setErr('Write the words of the SMS first.'); return; }
    setBusy(true);
    try {
      const r = await api.post('/ats/scheduled-messages/sms-request', { body: words });
      setDone(r.data);
      if (r.data.state === 'requested') setWords('');
    } catch (e) {
      setErr(e.response?.data?.error || 'Could not save the words. Please try again.');
    } finally { setBusy(false); }
  };

  return (
    <div className="csx-f" data-testid="sms-own">
      <button type="button" className="btn btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide my own SMS' : '✍ Write my own SMS'}</button>
      {open && (
        <>
          <small>{'An SMS reaches the phone only when its words are registered on the DLT portal, so your own words cannot go straight away. Write them here and they are saved for your Admin to register: nothing is sent or scheduled. Where a detail changes, type '}<code>{'{#var#}'}</code>{' (at most 30 characters when it goes).'}</small>
          <textarea aria-label="My own SMS words" rows={4} maxLength={1000} value={words} placeholder="Hi {#var#}, ..." onChange={(e) => { setWords(e.target.value); setErr(''); }} />
          <small className="small-muted">{`${words.length} / 1000`}</small>
          <div>
            <button type="button" className="btn btn-sm btn-primary" disabled={busy || !words.trim()} onClick={send}>{busy ? 'Saving…' : 'Send for DLT approval'}</button>
          </div>
          {err && <small className="csx-err" role="alert">{err}</small>}
          {done && <small className={done.state === 'requested' ? 'csx-ok' : ''} role="status">{done.message}</small>}
        </>
      )}
    </div>
  );
}
