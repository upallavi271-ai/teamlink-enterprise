import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext.jsx';
import { TeamLinkMark } from '../components/Logo.jsx';
import { BRAND } from '../brand.js';
import { isPlayApp } from '../pwa/pwa.js';

// SIGN IN WITH A CODE for the digital marketing client (the "Social posts" login), 2026-12-19. Backend: routes/clientPhoneAuth.js (utils/clientPhoneLogin.js has the story).
//   mobile number or email -> code -> signed in      (a login TeamLink knows)  -> "Set a password" once, if the login has none (it can be skipped)
//   mobile number or email -> code -> name, business and the other contact -> "Waiting for TeamLink"      (a new client: nothing is made until TeamLink approves)
// Labels only, no helper paragraphs. The same answer comes for a known and an unknown number / email, until the code is right.
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const digitsOf = (v) => String(v).replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');

export default function ClientPhoneLogin() {
  const { phoneStep, phoneSetPassword } = useAuth();
  const navigate = useNavigate();
  const play = isPlayApp();
  const [step, setStep] = useState('who'); // who | code | password | signup | waiting | declined
  const [who, setWho] = useState('');
  const [sentTo, setSentTo] = useState(''); // what the server was given: the 10 digits or the email
  const [code, setCode] = useState('');
  const [masked, setMasked] = useState('');
  const [kind, setKind] = useState('mobile');
  const [via, setVia] = useState('');
  const [wait, setWait] = useState(0);
  const [ticket, setTicket] = useState('');
  const [form, setForm] = useState({ name: '', business: '', email: '', mobile: '' });
  const [pw, setPw] = useState({ a: '', b: '' });
  const [session, setSession] = useState(null); // the sign-in that is waiting for "choose a password" (commit() opens the app)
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

  const isEmail = who.includes('@');
  const typed = isEmail ? who.trim().toLowerCase() : digitsOf(who);
  const whoOk = isEmail ? EMAIL_RE.test(typed) : typed.length === 10;
  const shown = kind === 'mobile' ? `+91 ${masked}` : masked;

  async function sendCode(e) {
    if (e) e.preventDefault();
    if (!whoOk) { setError('Enter your 10-digit mobile number or your email.'); return; }
    setBusy(true); setError('');
    try {
      const r = await phoneStep('send', { who: typed });
      setSentTo(typed); setMasked(r.masked || ''); setKind(r.kind || (isEmail ? 'email' : 'mobile')); setVia(r.sentVia || ''); setWait(r.resendInSeconds || 60); setCode(''); setStep('code');
    } catch (err) {
      const d = err.response?.data || {};
      if (d.retryAfter) setWait(d.retryAfter);
      setError(d.error || 'That did not work. Please try again in a minute.');
    } finally { setBusy(false); }
  }

  const open = (s) => { s.commit(); navigate(s.user?.landingPath || '/', { replace: true }); };

  async function verifyCode(e) {
    e.preventDefault();
    if (code.length !== 6) return;
    setBusy(true); setError('');
    try {
      const r = await phoneStep('verify', { who: sentTo, code });
      if (r.signedIn) {
        if (r.passwordNotSet) { setSession(r); setPw({ a: '', b: '' }); setStep('password'); } else open(r);
        return;
      }
      setMasked(r.masked || masked); setKind(r.kind || kind);
      if (r.state === 'new') { setTicket(r.ticket); setStep('signup'); }
      else if (r.state === 'declined') { setMessage(r.message || ''); setStep('declined'); }
      else setStep('waiting');
    } catch (err) {
      const d = err.response?.data || {};
      setError(d.error || 'That did not work. Please try again.');
      if (d.expired || d.locked) setCode('');
    } finally { setBusy(false); }
  }

  async function savePassword(e) {
    e.preventDefault();
    if (pw.a !== pw.b) { setError('The two passwords do not match.'); return; }
    setBusy(true); setError('');
    try {
      await phoneSetPassword(pw.a, pw.b);
      open(session);
    } catch (err) {
      setError(err.response?.data?.error || 'That did not work. Please try again.');
    } finally { setBusy(false); }
  }

  async function sendRequest(e) {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      await phoneStep('signup', { ticket, name: form.name, business: form.business, ...(kind === 'mobile' ? { email: form.email } : { mobile: form.mobile }) });
      setStep('waiting');
    } catch (err) {
      const d = err.response?.data || {};
      setError(d.error || 'That did not work. Please try again.');
      if (d.expired) { setTicket(''); setStep('who'); setCode(''); }
    } finally { setBusy(false); }
  }

  const back = (to) => { setError(''); setStep(to); };
  const field = (k) => ({ value: form[k], onChange: (e) => setForm((f) => ({ ...f, [k]: e.target.value })) });
  const linkBtn = { background: 'none', border: 0, cursor: 'pointer', fontSize: 13 };

  return (
    <div className="login-shell">
      <div className="login-card" data-testid={`phone-${step}`}>
        <div className="logo-lockup">
          <TeamLinkMark width={168} />
          <div className="small-muted" style={{ marginTop: 6 }}>{play ? 'Social Posts' : BRAND.product}</div>
        </div>

        {step === 'who' && (
          <form onSubmit={sendCode}>
            <h1 style={{ fontSize: 20, margin: '8px 0 14px' }}>Sign in with a code</h1>
            <label htmlFor="codeWho">Mobile number or email</label>
            <input id="codeWho" type="text" inputMode="email" autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus maxLength={160} value={who}
              onChange={(e) => setWho(e.target.value)} />
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || !whoOk || wait > 0}>
              {busy ? 'Sending…' : (wait > 0 ? `Send code (wait ${wait}s)` : 'Send code')}
            </button>
            <div style={{ marginTop: 14, textAlign: 'center' }}><Link to="/login">Sign in with password</Link></div>
          </form>
        )}

        {step === 'code' && (
          <form onSubmit={verifyCode}>
            <h1 style={{ fontSize: 20, margin: '8px 0 6px' }}>Enter the code</h1>
            <div className="small-muted" style={{ marginBottom: 12, overflowWrap: 'anywhere' }}>Sent to {shown}{via ? ` by ${via}` : ''}</div>
            <label htmlFor="phoneCode">6-digit code</label>
            <input id="phoneCode" ref={codeRef} inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} placeholder="123456"
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} style={{ fontSize: 22, letterSpacing: 6, textAlign: 'center' }} />
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || code.length !== 6}>
              {busy ? 'Checking…' : 'Sign in'}
            </button>
            <div style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between' }}>
              <button type="button" className="link-btn" style={linkBtn} onClick={() => back('who')}>Change</button>
              <button type="button" className="link-btn" style={{ ...linkBtn, cursor: wait > 0 ? 'default' : 'pointer', opacity: wait > 0 ? 0.55 : 1 }} disabled={busy || wait > 0} onClick={() => sendCode()}>
                {wait > 0 ? `Send again in ${wait}s` : 'Send again'}
              </button>
            </div>
          </form>
        )}

        {step === 'password' && (
          <form onSubmit={savePassword}>
            <h1 style={{ fontSize: 20, margin: '8px 0 14px' }}>Set your password</h1>
            <label htmlFor="newPw">New password</label>
            <input id="newPw" type="password" autoComplete="new-password" autoFocus required maxLength={128} value={pw.a} onChange={(e) => setPw((p) => ({ ...p, a: e.target.value }))} />
            <label htmlFor="newPw2" style={{ display: 'block', marginTop: 12 }}>Confirm password</label>
            <input id="newPw2" type="password" autoComplete="new-password" required maxLength={128} value={pw.b} onChange={(e) => setPw((p) => ({ ...p, b: e.target.value }))} />
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit" disabled={busy || !pw.a || !pw.b}>
              {busy ? 'Saving…' : 'Save password'}
            </button>
            <div style={{ marginTop: 12, textAlign: 'center' }}>
              <button type="button" className="link-btn" style={linkBtn} disabled={busy} onClick={() => open(session)}>Skip for now</button>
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
            {kind === 'mobile' ? (
              <>
                <label htmlFor="suMail" style={{ display: 'block', marginTop: 12 }}>Email</label>
                <input id="suMail" type="email" autoComplete="email" autoCapitalize="none" spellCheck={false} required maxLength={160} {...field('email')} />
              </>
            ) : (
              <>
                <label htmlFor="suMobile" style={{ display: 'block', marginTop: 12 }}>Mobile number</label>
                <input id="suMobile" type="tel" inputMode="numeric" autoComplete="tel-national" maxLength={14} {...field('mobile')} />
              </>
            )}
            {error && <div className="error-text" style={{ marginTop: 10 }}>{error}</div>}
            <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', marginTop: 16 }} type="submit"
              disabled={busy || form.name.trim().length < 2 || form.business.trim().length < 2 || (kind === 'mobile' && !EMAIL_RE.test(form.email.trim()))}>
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
            <div className="small-muted" style={{ textAlign: 'center', overflowWrap: 'anywhere' }}>{shown}</div>
            <Link className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 18, display: 'flex' }} to="/login">Back to sign in</Link>
          </div>
        )}

        {step === 'declined' && (
          <div>
            <h1 style={{ fontSize: 20, margin: '8px 0 10px' }}>Not opened</h1>
            <div className="notice" style={{ display: 'block' }}>{message || 'TeamLink could not open a login for this number or email.'}</div>
            <Link className="btn" style={{ width: '100%', justifyContent: 'center', marginTop: 18, display: 'flex' }} to="/login">Back to sign in</Link>
          </div>
        )}

        {play ? <div style={{ marginTop: 14, textAlign: 'center' }}><Link to="/privacy/social-posts">Privacy</Link></div> : null}
      </div>
    </div>
  );
}
