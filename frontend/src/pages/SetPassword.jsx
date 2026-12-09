import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import api from '../api';
import { TeamLinkMark } from '../components/Logo.jsx';

// The page the "your sign-in details" email lands on. Outside the login wall,
// because the employee has no password yet — the single-use token in the URL
// is the only thing that grants access, and it grants exactly one thing:
// setting this one login's password.
//
// HR never sees this password, it is never emailed and it is never logged.
// See backend/src/utils/employeeInvite.js.

export default function SetPassword() {
  const { token } = useParams();
  const navigate = useNavigate();
  const [state, setState] = useState({ loading: true });
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  // "This password is already used by your other login on this email": a hint, asked once; pressing the button again uses it anyway.
  const [sameHint, setSameHint] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    api.get(`/public/set-password/${token}`)
      .then((res) => {
        // A candidate's portal invite must confirm the email with a code first.
        if (res.data && res.data.portalInvite) { navigate(`/portal-invite/${token}`, { replace: true }); return; }
        setState({ loading: false, ...res.data });
      })
      .catch((err) => setState({ loading: false, invalid: err.response?.data?.error || 'This link is not valid.' }));
  }, [token]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    if (password.length < 8) return setError('Choose a password of at least 8 characters.');
    if (password !== confirm) return setError('The two passwords do not match.');
    setSaving(true);
    try {
      if (state.hasOtherLogins && !sameHint) {
        const chk = await api.post(`/public/set-password/${token}/check`, { password }).catch(() => ({ data: {} }));
        if (chk.data && chk.data.sameAsOther) { setSameHint(true); setSaving(false); return; }
      }
      await api.post(`/public/set-password/${token}`, { password });
      setDone(true);
      setTimeout(() => navigate('/login'), 4000);
    } catch (err) {
      setError(err.response?.data?.error || (state.role === 'Client' ? 'That did not work. Ask your TeamLink contact to send a new link.' : 'That did not work. Ask HR to send a new link.'));
    } finally {
      setSaving(false);
    }
  }

  if (state.loading) return <div className="login-shell"><div className="login-card">Checking your link…</div></div>;

  return (
    <div className="login-shell">
      <div className="login-card">
        <div className="logo-lockup"><TeamLinkMark width={168} /></div>
        <h1 style={{ fontSize: 20, marginBottom: 6 }}>Set your password</h1>

        {state.invalid ? (
          <>
            <div className="error-text">{state.invalid}</div>
            <div className="small-muted" style={{ marginTop: 10 }}>
              Sign-in links work once and expire. Ask the person who invited you to send a new one.
            </div>
            <Link className="btn" style={{ marginTop: 14 }} to="/login">Back to sign in</Link>
          </>
        ) : done ? (
          <>
            <div className="notice">
              Your password is set. Sign in with your email and this password. Taking you to the sign-in screen…
            </div>
            <Link className="btn btn-primary" style={{ marginTop: 14 }} to="/login">Sign in now</Link>
          </>
        ) : (
          <form onSubmit={submit}>
            <div className="page-sub" style={{ marginBottom: 14 }}>
              Hello {state.name}. This link works once and expires on{' '}
              {state.expiresAt ? new Date(state.expiresAt).toLocaleString('en-GB') : 'its expiry date'}.
            </div>
            {state.role && (
              <div className="field"><label>This password is for</label>
                <input value={`${state.role} login`} disabled style={{ fontWeight: 700 }} />
                <span className="small-muted">It opens this login only. Your other logins keep their own passwords.</span>
              </div>
            )}
            <div className="field"><label>Email</label><input value={state.email || ''} disabled /></div>
            <div className="field"><label>New password</label>
              <input type="password" required minLength={8} autoComplete="new-password"
                value={password} onChange={(e) => { setPassword(e.target.value); setSameHint(false); }} /></div>
            <div className="field"><label>Confirm password</label>
              <input type="password" required minLength={8} autoComplete="new-password"
                value={confirm} onChange={(e) => setConfirm(e.target.value)} /></div>
            {error && <div className="error-text">{error}</div>}
            {sameHint && (
              <div className="notice amber" style={{ display: 'block', marginTop: 8 }} data-testid="same-password-hint">
                This password is already used by your other login on this email. Choose a different one so each login can be opened
                separately. If you keep it, TeamLink will ask which login to open each time you sign in.
              </div>
            )}
            <button className="btn btn-primary" type="submit" disabled={saving} style={{ marginTop: 10, width: '100%' }}>
              {saving ? 'Saving…' : (sameHint ? 'Use this password anyway' : 'Set password and continue')}
            </button>
            <div className="small-muted" style={{ marginTop: 12 }}>
              {/* 2026-11-25: "My Profile" is the employee's first-day step; a client login has no such step, so it is told what the first page holds instead */}
              {state.role === 'Client'
                ? 'After signing in, the first page shows what you can do. You can add this page to your phone\'s home screen from the browser menu, so it opens like an app.'
                : 'After signing in, open My Profile, fill in the rest of your details and submit them for review. Once they are approved the profile locks.'}
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
