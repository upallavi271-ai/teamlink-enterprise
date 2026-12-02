import { useEffect, useState } from 'react';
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
// ---------------------------------------------------------------------------
export default function PhoneVerify({ phone, onVerified }) {
  const typed = String(phone || '').trim();
  const [state, setState] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);

  const read = () => api.get('/employees/me/verify/mobile-state', { params: { phone: typed } })
    .then((r) => { setState(r.data); setWait(r.data.resendWait || 0); return r.data; })
    .catch(() => { setState(null); return null; });

  // Re-read whenever the number in the box settles.
  useEffect(() => {
    setError(''); setNote(''); setCode('');
    if (!typed) { setState(null); return undefined; }
    const t = setTimeout(read, 400);
    return () => clearTimeout(t);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typed]);

  // The "send again" countdown.
  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => Math.max(0, w - 1)), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    setBusy('send'); setError(''); setNote('');
    try {
      const r = await api.post('/employees/me/verify/start', { kind: 'MOBILE', mobile: typed });
      setNote(`Code sent by SMS to ${r.data.mobile}. It expires in ${r.data.ttlMinutes} minutes.`);
      await read();
      setWait(60);
    } catch (e) {
      const d = e.response?.data;
      setError(d?.error ? `${d.error}${d.ref ? ` (ref ${d.ref})` : ''}` : 'Could not send the code.');
      if (d?.retryAfter) setWait(d.retryAfter);
    } finally { setBusy(''); }
  }

  async function verify() {
    setBusy('verify'); setError(''); setNote('');
    try {
      const r = await api.post('/employees/me/verify/confirm', { otp: code });
      setCode('');
      setNote('Mobile number verified.');
      await read();
      if (onVerified) onVerified({ verification: r.data.verification, phone: r.data.phone });
    } catch (e) {
      setError(e.response?.data?.error || 'Could not verify that code.');
      read();
    } finally { setBusy(''); }
  }

  if (!typed) {
    return <div className="verify-inline"><span className="small-muted">Enter your mobile number, then verify it with a code.</span></div>;
  }
  const valid = !state || state.valid;
  const verified = !!(state && state.verified);
  const pending = !!(state && state.pending);
  const channelDown = !!(state && state.channel && !state.channel.deliverable);

  return (
    <div className="verify-inline" data-testid="phone-verify">
      <div className="verify-inline-row">
        {state && !valid && <span className="status pending">{state.problem || 'Enter a valid mobile number'}</span>}
        {state && valid && verified && <span className="status approved" data-testid="phone-verified">✓ Mobile verified</span>}
        {state && valid && !verified && <span className="status priority-high" data-testid="phone-not-verified">Not verified</span>}
        {state && valid && !verified && (
          <button type="button" className="btn btn-sm" onClick={send} disabled={!!busy || channelDown || wait > 0} data-testid="phone-send">
            {busy === 'send' ? 'Sending…' : wait > 0 ? `Resend in ${wait}s` : pending ? 'Resend code' : 'Send OTP'}
          </button>
        )}
      </div>
      {state && valid && !verified && pending && (
        <div className="verify-inline-row">
          <input
            inputMode="numeric" maxLength={6} placeholder="6-digit OTP" value={code} data-testid="phone-otp"
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.length === 6) verify(); } }}
            style={{ width: 130 }}
          />
          <button type="button" className="btn btn-sm btn-primary" onClick={verify} disabled={code.length !== 6 || !!busy} data-testid="phone-verify-btn">
            {busy === 'verify' ? 'Verifying…' : 'Verify'}
          </button>
          <span className="small-muted">{state.pending.attemptsLeft} attempt(s) left</span>
        </div>
      )}
      {channelDown && !verified && <div className="notice amber" style={{ margin: 0 }}>{state.channel.reason} A code cannot reach your phone until that is connected.</div>}
      {note && <div className="small-muted">{note}</div>}
      {error && <div className="error-text">{error}</div>}
      {state && valid && !verified && !pending && !error && !channelDown && (
        <div className="small-muted" style={{ fontSize: 11.5 }}>Press Send OTP and enter the 6-digit code that arrives by SMS on this number.</div>
      )}
    </div>
  );
}
