import { useEffect, useRef, useState } from 'react';
import api from '../api';

// ---------------------------------------------------------------------------
// MOBILE OTP, right under the Phone box (founder 2026-12-02: "phone verification and email verification — akkadey fields
// pakkane otp verification undali").
//
//   the number in the box ── Send code ──▶ a 6-digit SMS to that number
//                          ◀── Verify ───── typed back here → Verified
//
// It checks whatever number is in the box RIGHT NOW: change one digit and it reads "Not verified" until the new number is proved
// (the server compares the exact ten digits, not just the last four). The code goes by SMS or not at all — a mailed code would
// prove a mailbox, not a phone — so when no SMS gateway is ready the box says so up front instead of letting a code go nowhere.
// It lives inside the profile <form>, so every button is type="button". Same endpoints and the same one-code-a-minute /
// five-tries / ten-minutes rules as before (utils/employeeVerification.js); only the place on the screen has moved.
//
// `locked` = the form is read-only, so the Phone box cannot be typed in. A new number can still be verified (the removed
// Identity verification card allowed it): "Verify a different number" opens a small box of its own.
// `refreshKey` changes when another box sends or confirms a code (one code is outstanding at a time).
// `emergency` (founder 2026-12-05) = the same box under the Emergency Contact number: the code goes to THAT person, who reads it back.
// Confirming records only the proof; the number itself is saved with the form as before, so there is no "different number" there.
// ---------------------------------------------------------------------------
export default function PhoneVerify({ phone, locked = false, refreshKey = 0, onSent, onVerified, emergency = false }) {
  const kind = emergency ? 'EMERGENCY' : 'MOBILE';
  const tid = emergency ? 'emergency' : 'phone'; // data-testid prefix
  // null = checking the number in the Phone box
  const [other, setOther] = useState(null);
  const typed = String((locked && other !== null ? other : phone) || '').trim();
  const [state, setState] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);

  // Only the newest answer counts (founder 2026-12-05): a slow reply for a half-typed number used to arrive after the right one and leave
  // "A mobile number is 10 digits" under a full number. askedFor keeps an older complaint off the screen while the new check is on its way.
  const latest = useRef(0);
  const read = () => {
    latest.current += 1;
    const mine = latest.current;
    return api.get(`/employees/me/verify/${emergency ? 'emergency' : 'mobile'}-state`, { params: { phone: typed } })
      .then((r) => { if (mine !== latest.current) return null; setState({ ...r.data, askedFor: typed }); setWait(r.data.resendWait || 0); return r.data; })
      .catch(() => { if (mine === latest.current) setState(null); return null; });
  };

  // Re-read whenever the number in the box settles.
  useEffect(() => {
    latest.current += 1; // whatever is still on its way is about the old number
    setError(''); setNote(''); setCode('');
    if (!typed) { setState(null); return undefined; }
    const t = setTimeout(read, 400);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  // The Aadhaar box sent or confirmed a code: ours may be gone, and the one-a-minute wait applies here too.
  useEffect(() => {
    if (!refreshKey || !typed) return;
    setError(''); setNote(''); setCode('');
    read();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey]);

  // The "send again" countdown.
  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    setBusy('send'); setError(''); setNote('');
    try {
      const r = await api.post('/employees/me/verify/start', { kind, mobile: typed });
      setNote(`Code sent by SMS to ${r.data.mobile}. It expires in ${r.data.ttlMinutes} minutes.${emergency ? ' Ask your emergency contact to read it to you.' : ''}`);
      await read();
      setWait(60);
      if (onSent) onSent();
    } catch (e) {
      const d = e.response?.data;
      setError(d?.error ? `${d.error}${d.ref ? ` (ref ${d.ref})` : ''}` : 'Could not send the code.');
      if (d?.retryAfter) setWait(d.retryAfter);
    } finally { setBusy(''); }
  }

  async function verify() {
    setBusy('verify'); setError(''); setNote('');
    try {
      const r = await api.post('/employees/me/verify/confirm', { otp: code, kind });
      setCode('');
      setNote(emergency ? 'Emergency contact number verified.' : 'Mobile number verified.');
      await read();
      setOther(null);
      if (onVerified) onVerified({ verification: r.data.verification, phone: r.data.phone });
    } catch (e) {
      setError(e.response?.data?.error || 'Could not verify that code.');
      read();
    } finally { setBusy(''); }
  }

  // keyed, and drawn last in both returns, so the box being typed in is not rebuilt (and does not lose the cursor)
  const different = locked && !emergency ? (
    other === null ? (
      <div className="verify-inline-row" key="other-number">
        <button type="button" className="btn btn-sm" onClick={() => setOther('')} data-testid="phone-other">Verify a different number</button>
      </div>
    ) : (
      <div className="verify-inline-row" key="other-number">
        <input
          inputMode="numeric" maxLength={13} placeholder="New 10-digit mobile" value={other} data-testid="phone-other-number"
          onChange={(e) => setOther(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }}
          style={{ width: 170 }}
        />
        <button type="button" className="btn btn-sm" onClick={() => setOther(null)}>Cancel</button>
      </div>
    )
  ) : null;

  if (!typed) {
    return (
      <div className="verify-inline">
        <span className="small-muted">{emergency ? 'Enter the emergency contact number, then verify it with a code sent to that person.' : 'Enter your mobile number, then verify it with a code.'}</span>
        {different}
      </div>
    );
  }
  const valid = !state || state.valid;
  const verified = !!(state && state.verified);
  const pending = !!(state && state.pending);
  const channelDown = !!(state && state.channel && !state.channel.deliverable);

  return (
    <div className="verify-inline" data-testid={`${tid}-verify`}>
      <div className="verify-inline-row">
        {state && !valid && state.askedFor === typed && <span className="status pending">{state.problem || 'Enter a valid mobile number'}</span>}
        {state && valid && verified && <span className="status approved" data-testid={`${tid}-verified`}>✓ {emergency ? 'Number verified' : 'Mobile verified'}</span>}
        {state && valid && !verified && <span className="status priority-high" data-testid={`${tid}-not-verified`}>Not verified</span>}
        {state && valid && !verified && (
          <button type="button" className="btn btn-sm" onClick={send} disabled={!!busy || channelDown || wait > 0} data-testid={`${tid}-send`}>
            {busy === 'send' ? 'Sending…' : wait > 0 ? `Resend in ${wait}s` : pending ? 'Resend code' : 'Send OTP'}
          </button>
        )}
      </div>
      {state && valid && !verified && pending && (
        <div className="verify-inline-row">
          <input
            inputMode="numeric" maxLength={6} placeholder="6-digit OTP" value={code} data-testid={`${tid}-otp`}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.length === 6) verify(); } }}
            style={{ width: 130 }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={verify} disabled={code.length !== 6 || !!busy} data-testid={`${tid}-verify-btn`}>
            {busy === 'verify' ? 'Verifying…' : 'Verify'}
          </button>
          <span className="small-muted">{state.pending.attemptsLeft} attempt(s) left</span>
        </div>
      )}
      {channelDown && !verified && <div className="notice amber" style={{ margin: 0 }}>{state.channel.reason} A code cannot reach {emergency ? 'that phone' : 'your phone'} until that is connected.</div>}
      {note && <div className="small-muted">{note}</div>}
      {error && <div className="error-text">{error}</div>}
      {state && valid && !verified && !pending && !error && !channelDown && (
        <div className="small-muted" style={{ fontSize: 11.5 }}>{emergency ? 'Press Send OTP. The 6-digit code goes by SMS to your emergency contact: ask them to read it to you, then enter it here.' : 'Press Send OTP and enter the 6-digit code that arrives by SMS on this number.'}</div>
      )}
      {different}
    </div>
  );
}
