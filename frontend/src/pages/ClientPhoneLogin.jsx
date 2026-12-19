import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { TeamLinkMark } from '../components/Logo.jsx';
import { BRAND } from '../brand.js';
import { isPlayApp } from '../pwa/pwa.js';

// MOBILE SIGN-IN for the digital marketing client (the "Social posts" login), 2026-12-19. Backend: routes/clientPhoneAuth.js (utils/clientPhoneLogin.js has the story).
//   number -> code -> signed in      (a number TeamLink knows)
//   number -> code -> name, business, email -> "Waiting for TeamLink"      (a new client: nothing is made until TeamLink approves)
// Labels only, no helper paragraphs. The same answer comes for a number TeamLink knows and one it does not, until the code is right.
export default function ClientPhoneLogin() {
  const { phoneStep } = useAuth();
  const navigate = useNavigate();
  const play = isPlayApp();
  const [step, setStep] = useState('number'); // number | code | signup | waiting | declined
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [masked, setMasked] = useState('');
  const [via, setVia] = useState('');
  const [wait, setWait] = useState(0);
  const [ticket, setTicket] = useState('');
  const [form, setForm] = useState({ name: '', business: '', email: '' });
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeRef = useRef(null);

  useEffect(() => {
    if (wait <= 0) return undefined;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);
  useEffect(() => { if (step === 'code' && codeRef.current) codeRef.current.focus(); }, [step]);

  const digits = mobile.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
  const numberOk = digits.length === 10;

  async function sendCode(e) {
    if (e) e.preventDefault();
    if (!numberOk) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true); setError('');
    try {
      const r = await phoneStep('send', { mobile: digits });
      setMasked(r.masked || ''); setVia(r.sentVia || ''); setWait(r.resendInSeconds || 60); setCode(''); setStep('code');
    } catch (err) {
      const d = err.response?.data || {};
      if (d.retryAfter) setWait(d.retryAfter);
      setError(d.error || 'That did not work. Please try again in a minute.');
    } finally { setBusy(false); }
  }

  async function verifyCode(e) {
    e.preventDefault();
    if (code.length !== 6) return;
    setBusy(true); setError('');
    try {
      const r = await phoneStep('verify', { mobile: digits, code });
      if (r.signedIn) { navigate(r.user?.landingPath || '/', { replace: true }); return; }
      setMasked(r.masked || masked);
      if (r.state === 'new') { setTicket(r.ticket); setStep('signup'); }
      else if (r.state === 'declined') { setMessage(r.message || ''); setStep('declined'); }
      else setStep('waiting');
    } catch (err) {
      const d = err.response?.data || {};
      setError(d.error || 'That did not work. Please try again.');
      if (d.expired || d.locked) setCode('');
    } finally { setBusy(false); }
  }

  async function sendRequest(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await phoneStep('signup', { ticket, ...form });
      setStep('waiting');
    } catch (err) {
      const d = err.response?.data || {};
      setError(d.error || 'That did not work. Please try again.');
      if (d.expired) { setTicket(''); setStep('number'); setCode(''); }
    } finally { setBusy(false); }
  }

  const back = (to) => { setError(''); setStep(to); };
  const field = (k) => ({ value: form[k], onChange: (e) => setForm((f) => ({ ...f, [k]: e.target.value })) });

  return (
    <div className="login-shell">
      <div className="login-card" data-testid={`phone-${step}`}>
        <div className="logo-lockup">
          <TeamLinkMark width={168} />
          <div className="small-muted" style={{ marginTop: 6 }}>{play ? 'Social Posts' : BRAND.product}</div>
        </div>

        {step === 'number' && (
          <form onSubmit={sendCode}>
            <h1 style={{ fontSize: 20, margin: '8px 0 14px' }}>Sign in with mobile</h1>
            <label htmlFor="phoneNumber">Mobile number</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <span aria-hidden="true" style={{ display: 'inline-flex', alignItems: 'center', padding: '0 12px', border: '1px solid var(--border, #d1d5db)', borderRadius: 8, background: '#f8fafc', fontWeight: 600 }}>+91</span>
              <input id="phoneNumber" type="tel" inputMode="numeric" autoComplete="tel-national" autoFocus maxLength={14} value={mobile} placeholder="10-digit number"
                onChange={(e) => setMobile(e.target.value.replace(/[^\d\s+-]/g, ''))} style={{ flex: 1, minWidth: 0 }} />
            </div>
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || !numberOk || wait > 0}>
              {busy ? 'Sending…' : (wait > 0 ? `Send code (wait ${wait}s)` : 'Send code')}
            </button>
            <div style={{ marginTop: 14, textAlign: 'center' }}><Link to="/login">Sign in with email</Link></div>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={verifyCode}>
            <h1 style={{ fontSize: 20, margin: '8px 0 6px' }}>Enter the code</h1>
            <div className="small-muted" style={{ marginBottom: 12 }}>Sent to +91 {masked}{via ? ` by ${via}` : ''}</div>
            <label htmlFor="phoneCode">6-digit code</label>
            <input id="phoneCode" ref={codeRef} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} placeholder="123456"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }} />
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
              <button type="button" className="link-btn" style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 13 }} onClick={() => back('number')}>Change number</button>
              <button type="button" className="link-btn" style={{ background: 'none', border: 0, cursor: wait > 0 ? 'default' : 'pointer', fontSize: 13, opacity: wait > 0 ? 0.55 : 1 }} disabled={busy || wait > 0} onClick={() => sendCode()}>
                {wait > 0 ? `Send again in ${wait}s` : 'Send again'}
              </button>
            </div>
          </form>
        )}

        {step === 'signup' && (
          <form onSubmit={sendRequest}>
            <h1 style={{ fontSize: 20, margin: '8px 0 14px' }}>Tell us about you</h1>
            <label htmlFor="suName">Your name</label>
            <input id="suName" autoComplete="name" autoFocus required maxLength={80} {...field('name')} />
            <label htmlFor="suBiz" style={{ display: 'block', marginTop: 12 }}>Business name</label>
            <input id="suBiz" autoComplete="organization" required maxLength={120} {...field('business')} />
            <label htmlFor="suMail" style={{ display: 'block', marginTop: 12 }}>Email</label>
            <input id="suMail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={160} {...field('email')} />
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || form.name.trim().length < 2 || form.business.trim().length < 2 || !form.email.includes('@')}>
              {busy ? 'Sending…' : 'Send to TeamLink'}
            </button>
          </form>
        )}

        {step === 'waiting' && (
          <div>
            <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', margin: '10px 0 6px' }}>
              <svg width="46" height="46" viewBox="0 0 24 24" fill="none" stroke="#0090f8" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
            </div>
            <h1 style={{ fontSize: 20, margin: '4px 0 8px', textAlign: 'center' }}>Waiting for TeamLink</h1>
            <div className="small-muted" style={{ textAlign: 'center' }}>+91 {masked}</div>
            <Link className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 18, display: 'flex' }} to="/login">Back to sign in</Link>
          </div>
        )}

        {step === 'declined' && (
          <div>
            <h1 style={{ fontSize: 20, margin: '8px 0 10px' }}>Not opened</h1>
            <div className="notice" style={{ display: 'block' }}>{message || 'TeamLink could not open a login for this number.'}</div>
            <Link className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 18, display: 'flex' }} to="/login">Back to sign in</Link>
          </div>
        )}

        {play ? <div style={{ marginTop: 14, textAlign: 'center' }}><Link to="/privacy/social-posts">Privacy</Link></div> : null}
      </div>
    </div>
  );
}
