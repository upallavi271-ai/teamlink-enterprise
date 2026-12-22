import { useEffect, useState } from 'react';
import api from '../api';

// "Accept your letters": the appointment and appraisal letters the employee has read. A one-time code goes to their own mobile (or email),
// and typing it back accepts the letter; the copy kept in their documents then says it was accepted electronically.
// This is a plain electronic acceptance, not an Aadhaar eSign (backend/src/utils/letterAccept.js).
const when = (iso) => {
  try { return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }); } catch { return ''; }
};

function OneLetter({ letter, onChanged }) {
  const [step, setStep] = useState('idle'); // idle | sent
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function send() {
    setBusy('send'); setError('');
    try {
      const r = await api.post(`/employees/me/letters/${letter.kind}/accept/send`);
      setSentTo(r.data.sentTo); setStep('sent'); setCode(''); setWait(45);
    } catch (e) {
      setError(e.response?.data?.error || 'The code could not be sent. Please try again.');
    } finally { setBusy(''); }
  }
  async function confirm() {
    setBusy('confirm'); setError('');
    try {
      await api.post(`/employees/me/letters/${letter.kind}/accept/confirm`, { code });
      setStep('idle'); setCode('');
      onChanged();
    } catch (e) {
      setError(e.response?.data?.error || 'The letter could not be accepted. Please try again.');
    } finally { setBusy(''); }
  }

  if (letter.state === 'accepted') {
    return (
      <div style={{ marginBottom: 10 }}>
        <strong>{letter.title}</strong>
        <div><span className="status approved">✓ Accepted</span> <span className="small-muted">on {when(letter.at)}. One-time code sent by {letter.via}. Ref {letter.ref}.</span></div>
      </div>
    );
  }
  return (
    <div style={{ marginBottom: 12 }}>
      <strong>{letter.title}</strong>
      {letter.state === 'changed' && <div className="small-muted">Your letter was updated after you accepted it. Please read it again and accept again.</div>}
      {step === 'idle' && (
        <div style={{ marginTop: 6 }}>
          <button type="button" className="btn btn-primary btn-sm" disabled={!!busy} onClick={send}>{busy === 'send' ? 'Sending…' : 'Accept with OTP'}</button>
        </div>
      )}
      {step === 'sent' && (
        <div style={{ marginTop: 6 }}>
          <div className="small-muted" style={{ marginBottom: 6 }}>A 6-digit code was sent by {sentTo}. Enter it to accept your {letter.title.toLowerCase()}.</div>
          <div className="verify-inline-row">
            <input
              inputMode="numeric" maxLength={6} placeholder="6-digit OTP" value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (code.length === 6) confirm(); } }}
              style={{ width: 130 }}
            />
            <button type="button" className="btn btn-sm btn-primary" onClick={confirm} disabled={code.length !== 6 || !!busy}>{busy === 'confirm' ? 'Accepting…' : 'Accept letter'}</button>
            <button type="button" className="btn btn-sm" onClick={send} disabled={!!busy || wait > 0}>{wait > 0 ? `Send again (${wait}s)` : 'Send again'}</button>
          </div>
        </div>
      )}
      {error && <div className="error-text" style={{ marginTop: 6 }}>{error}</div>}
    </div>
  );
}

export default function LetterAccept({ onAccepted }) {
  const [letters, setLetters] = useState(null);
  const load = () => api.get('/employees/me/letters/accept').then((r) => setLetters(r.data.letters || [])).catch(() => setLetters([]));
  useEffect(() => { load(); }, []);
  if (!letters || !letters.length) return null;
  return (
    <div className="card section">
      <h3>Accept your letters</h3>
      <div className="small-muted" style={{ marginBottom: 10 }}>
        Read your letter first. To accept it, press Accept with OTP: a 6-digit code goes to your own mobile (or your email if SMS is not available). The letter in your documents then shows that you accepted it, with the date and time.
      </div>
      {letters.map((l) => (
        <OneLetter key={l.kind} letter={l} onChanged={() => { load(); if (onAccepted) onAccepted(); }} />
      ))}
    </div>
  );
}
