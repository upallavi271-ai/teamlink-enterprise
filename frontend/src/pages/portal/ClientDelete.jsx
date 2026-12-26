import { useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import './clientPosts.css';

// "DELETE MY ACCOUNT" (2026-12-26): the client login asks TeamLink to delete their login and data. Google Play wants this inside the app (and a web page that says how:
// /privacy/social-posts#delete). It only SENDS A REQUEST (server: routes/clientDeleteRequest.js -> marketing/clientDeleteRequest.js tells the Admins); TeamLink checks what the
// law needs kept, deletes the rest and tells the client. Two taps so it is never sent by accident: Ask -> Are you sure? -> sent.
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;

export default function ClientDelete() {
  const [step, setStep] = useState('ask'); // ask | sure | sent
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const send = async () => {
    setBusy(true); setErr('');
    try { await api.post('/portal/client/delete-request'); setStep('sent'); }
    catch (e) { setErr(errOf(e, 'Your request could not be sent. Please try again.')); }
    finally { setBusy(false); }
  };
  return (
    <div className="cpx">
      <h1>Delete my account</h1>
      {step === 'sent' ? (
        <div className="cpx-card"><div className="cpx-body">
          <div className="cpx-msg ok" role="status">Request sent</div>
          <p className="cpx-note">TeamLink will tell you when it is done.</p>
          <Link className="cpx-btn plain" style={{ textDecoration: 'none' }} to="/client-home">Back to Home</Link>
        </div></div>
      ) : (
        <div className="cpx-card"><div className="cpx-body">
          <p style={{ margin: 0 }}>Delete my login and my data.</p>
          <p className="cpx-note">Records the law needs us to keep, such as tax records of payments, stay.</p>
          {step === 'sure' ? <div className="cpx-msg info" role="status">This cannot be undone. Are you sure?</div> : null}
          {err ? <div className="cpx-msg err" role="alert">{err}</div> : null}
          {step === 'ask' ? (
            <button type="button" className="cpx-btn no" onClick={() => { setErr(''); setStep('sure'); }}>Ask to delete my account</button>
          ) : (
            <div className="cpx-actions">
              <button type="button" className="cpx-btn no" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Yes, delete'}</button>
              <button type="button" className="cpx-btn plain" disabled={busy} onClick={() => { setErr(''); setStep('ask'); }}>No, go back</button>
            </div>
          )}
          <Link className="cpx-link" to="/privacy/social-posts">How we use your data</Link>
        </div></div>
      )}
    </div>
  );
}
