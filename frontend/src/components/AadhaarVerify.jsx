import { useEffect, useRef, useState } from 'react';
import api from '../api';
import { useFieldLayout } from '../utils/employeeFieldLayout';

// ---------------------------------------------------------------------------
// THE AADHAAR BOX WITH ITS OTP, on the employee's own form (founder 2026-12-05: "adhar number kuda dani pakkane otp") — the
// same way as Phone and Email. It replaces the separate "Identity verification" card.
//
//   12 digits typed ── Send OTP ──▶ a 6-digit SMS from TeamLink to the number in the Phone box
//                   ◀── Verify ──── typed back here → "Checked only"
//
// WHAT IT IS NOT: a UIDAI check. Nothing here talks to UIDAI; the server tests the number's format and the code proves the
// phone (utils/employeeVerification.js). So the screen says "Checked only", never "Verified", for a check done this way.
//
// THE FULL NUMBER IS NEVER SAVED (Aadhaar Act): the box shows the last four digits on file as XXXX XXXX 1234. What is typed
// stays in this component only — never in the profile form's state, so Submit cannot send it — and is dropped once the code
// has gone. It lives inside the profile <form>, so every button is type="button" and Enter does not submit the form. The box
// stays usable while the form is locked: HR does not approve this check.
// ---------------------------------------------------------------------------
export default function AadhaarVerify({ phone, info, refreshKey = 0, onSent, onVerified }) {
  const FL = useFieldLayout();
  const box = useRef(null);
  // null = not typing: the box shows what is on file. Otherwise the digits being typed.
  const [typed, setTyped] = useState(null);
  const [state, setState] = useState(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);

  const read = () => api.get('/employees/me/verify/aadhaar-state')
    .then((r) => { setState(r.data); setWait(r.data.resendWait || 0); return r.data; })
    .catch(() => { setState(null); return null; });

  // Read on opening, and again when the Phone box sends a code of its own (it replaces ours).
  useEffect(() => {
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

  const known = state || info || {};
  const onFile = known.last4 || null;
  const digits = typed || '';
  const typing = digits.length > 0;
  const pending = !typing && state && state.pending ? state.pending : null;
  const channelDown = !!(state && state.channel && !state.channel.deliverable);
  // while a code is out, or a new number is being typed, the labels must not speak for the number on file
  const settled = !typing && !pending;
  const verified = settled && !!known.verified;
  const checked = settled && !verified && !!onFile && !!known.note;
  const unchecked = settled && !verified && !!onFile && !known.note;
  const mobile = String(phone || '').trim();

  const masked = (last4) => `XXXX XXXX ${last4}`;
  let shown = '';
  if (typed !== null) shown = typed;
  else if (pending && pending.last4) shown = masked(pending.last4);
  else if (onFile) shown = masked(onFile);

  async function send() {
    setError(''); setNote('');
    if (digits.length !== 12) {
      setError(pending ? 'For a new code, type the 12-digit number in the box again, then press Resend OTP.' : 'Type your 12-digit Aadhaar number in the box above, then press Send OTP.');
      if (box.current) box.current.focus();
      return;
    }
    if (!mobile) { setError('Add your mobile number in the Phone box first — the code is sent to it.'); return; }
    setBusy('send'); setCode('');
    try {
      const r = await api.post('/employees/me/verify/start', { kind: 'AADHAAR', aadhaar: digits, mobile });
      // The full number has done its job. Leave the box too: typing into the masked "XXXX XXXX 1234" would mix the two.
      if (box.current) box.current.blur();
      setTyped(null);
      await read();
      setNote(`Code sent by SMS to ${r.data.mobile}. It expires in ${r.data.ttlMinutes} minutes.`);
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
      const r = await api.post('/employees/me/verify/confirm', { otp: code, kind: 'AADHAAR' });
      setCode('');
      await read();
      setNote('Aadhaar number checked, and your mobile number is verified.');
      if (onVerified) onVerified({ verification: r.data.verification, phone: r.data.phone });
    } catch (e) {
      setError(e.response?.data?.error || 'Could not verify that code.');
      read();
    } finally { setBusy(''); }
  }

  const enter = (fn) => (e) => { if (e.key === 'Enter') { e.preventDefault(); fn(); } };

  return (
    <>
      <label className="field">
        <span>{FL.label('aadhaarNumber', 'Aadhaar number')}</span>
        <input
          ref={box} inputMode="numeric" autoComplete="off" data-testid="aadhaar-number" value={shown}
          placeholder={typed !== null && onFile ? `All 12 digits (on file: ${masked(onFile)})` : '12 digits'}
          onFocus={() => { if (typed === null) setTyped(''); }}
          onBlur={() => { if (typed === '') setTyped(null); }}
          // the masked "XXXX XXXX 1234" is never part of what is typed, even if a key lands before the box has cleared
          onChange={(e) => { setTyped(e.target.value.replace(/X{4}\s*X{4}\s*\d{4}/, '').replace(/\D/g, '').slice(0, 12)); setError(''); setNote(''); }}
          onKeyDown={enter(send)}
        />
        {FL.help('aadhaarNumber') ? <small className="cell-muted">{FL.help('aadhaarNumber')}</small> : null}
      </label>
      <div className="verify-inline" data-testid="aadhaar-verify">
        <div className="verify-inline-row">
          {verified && <span className="status approved" data-testid="aadhaar-verified">✓ Aadhaar verified</span>}
          {checked && <span className="status hold" data-testid="aadhaar-checked">Checked only</span>}
          {unchecked && <span className="status pending" data-testid="aadhaar-unchecked">On file · not checked</span>}
          {pending && <span className="status pending">Waiting for the OTP</span>}
          {!pending && !verified && !checked && !unchecked && <span className="status priority-high" data-testid="aadhaar-not-verified">Not verified</span>}
          {!verified && (
            <button type="button" className="btn btn-sm" onClick={send} disabled={!!busy || channelDown || wait > 0} data-testid="aadhaar-send">
              {busy === 'send' ? 'Sending…' : wait > 0 ? `Resend in ${wait}s` : pending ? 'Resend OTP' : 'Send OTP'}
            </button>
          )}
        </div>
        {pending && (
          <div className="verify-inline-row">
            <input
              inputMode="numeric" maxLength={6} placeholder="6-digit OTP" value={code} data-testid="aadhaar-otp"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={enter(() => { if (code.length === 6) verify(); })}
              style={{ width: 130 }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={verify} disabled={code.length !== 6 || !!busy} data-testid="aadhaar-verify-btn">
              {busy === 'verify' ? 'Verifying…' : 'Verify'}
            </button>
            <span className="small-muted">{pending.attemptsLeft} attempt(s) left</span>
          </div>
        )}
        {channelDown && !verified && <div className="notice amber" style={{ margin: 0 }}>{state.channel.reason} A code cannot reach your phone until that is connected.</div>}
        {digits.length === 12 && onFile && digits.slice(-4) !== onFile && (
          <div className="small-muted">The number on file ends {onFile}. Once the code is confirmed, this one (ending {digits.slice(-4)}) replaces it.</div>
        )}
        {note && <div className="small-muted">{note}</div>}
        {error && <div className="error-text">{error}</div>}
        {verified && known.note && <div className="small-muted" style={{ fontSize: 11.5 }}>{known.note}</div>}
        <div className="small-muted" style={{ fontSize: 11.5 }}>
          Only the last 4 digits are saved. The OTP is TeamLink&apos;s SMS to your Phone number; it is not an Aadhaar (UIDAI) verification.
        </div>
      </div>
    </>
  );
}
