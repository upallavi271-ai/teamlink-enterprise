// THE LIMITED PAGE FOR SOMEONE WHO HAS LEFT (Exited / Relieved).
// Their login is not closed for good: it opens to this one page, where they can download their own payslips and their offer,
// joining, appointment, appraisal, resignation, relieving and service letters (founder 2026-12-14; appraisal and letters made from the record 2027-01-02). No menu, no other screen: the server
// refuses every other request (backend/src/utils/formerAccess.js), so this page is also all there is to see.
// Beyond the downloads it offers only a password change and how to reach HR.
import { useEffect, useState } from 'react';
import api from '../api';
import { useAuth } from '../context/AuthContext.jsx';
import ChangePasswordCard from '../components/ChangePasswordCard.jsx';
import logo from '../assets/teamlink-full-logo.png';

const dmy = (d) => (d ? `${String(d).slice(8, 10)}-${String(d).slice(5, 7)}-${String(d).slice(0, 4)}` : '—');
const monthName = (m) => (/^\d{4}-\d{2}$/.test(String(m || '')) ? new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }) : String(m || ''));

// The letters in the order they are given in a job, joining first.
const ORDER = ['Internship Offer Letter', 'Internship Completion Certificate', 'Offer Letter', 'Joining Letter', 'Appointment Letter', 'Appointment Letter (Team Leader)', 'Appraisal Letter', 'Resignation Letter', 'Resignation Acceptance Letter', 'Relieving Letter', 'Service Certificate', 'Experience Letter'];
const inOrder = (list) => [...list].sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));

// The file comes through the API (it needs the sign-in), so it is fetched as a blob and saved from here.
async function readError(err, fallback) {
  try {
    const d = err.response && err.response.data;
    if (d && typeof d.text === 'function') return (JSON.parse(await d.text()).error) || fallback;
    return (d && d.error) || fallback;
  } catch { return fallback; }
}
function nameFrom(res, fallback) {
  const m = /filename="?([^";]+)"?/i.exec(String((res.headers && res.headers['content-disposition']) || ''));
  return m ? m[1] : fallback;
}
function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const card = { background: 'var(--paper-raised, #fff)', border: '1px solid var(--line, #ddd)', borderRadius: 12, padding: 20, marginBottom: 16 };
const h2 = { margin: '0 0 4px', fontSize: 16 };
const sub = { margin: '0 0 14px', color: 'var(--ink-soft, #667)', fontSize: 13, lineHeight: 1.5 };
const line = { display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0', borderTop: '1px solid var(--line, #ddd)' };
const small = { fontSize: 12, color: 'var(--ink-soft, #667)' };

export default function FormerShell() {
  const { user, logout } = useAuth();
  const f = (user && user.former) || {};
  const [letters, setLetters] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [payslips, setPayslips] = useState(null);
  const [hr, setHr] = useState(null); // how to reach HR: the company's own public contact
  const [changing, setChanging] = useState(false);

  useEffect(() => {
    api.get('/former/me')
      .then((r) => setLetters(inOrder(r.data.letters || [])))
      .catch(async (e) => { setLetters([]); setError(await readError(e, 'Could not load your letters. Please try again.')); });
    api.get('/former/payslips')
      .then((r) => setPayslips(r.data || []))
      .catch(async (e) => { setPayslips([]); setError(await readError(e, 'Could not load your payslips. Please try again.')); });
    api.get('/public/company-contact').then((r) => setHr(r.data || null)).catch(() => {});
  }, []);

  async function download(key, url, fallbackName) {
    setBusy(key); setError('');
    try {
      const res = await api.get(url, { responseType: 'blob' });
      saveBlob(res.data, nameFrom(res, fallbackName));
    } catch (e) { setError(await readError(e, 'The download did not work. Please try again, or ask HR.')); }
    setBusy('');
  }

  const Btn = ({ k, onClick, children, primary }) => (
    <button type="button" style={{ flexShrink: 0 }} className={`btn${primary ? ' btn-primary' : ''}`} disabled={!!busy} onClick={onClick}>{busy === k ? 'Preparing…' : children}</button>
  );

  return (
    <div style={{ minHeight: '100vh', background: 'var(--paper, #f4f5f3)' }}>
      <header style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, padding: '10px 20px', borderBottom: '1px solid var(--line, #ddd)', background: 'var(--paper-raised, #fff)' }}>
        <img src={logo} alt="TeamLink Consultants" style={{ height: 36, maxWidth: '60%', objectFit: 'contain' }} />
        <span style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, fontSize: 13 }}>
          <span>{user.name}{f.employeeCode ? ` · ${f.employeeCode}` : ''}</span>
          <button type="button" className="btn btn-sm" onClick={() => setChanging((v) => !v)}>{changing ? 'Close' : 'Change password'}</button>
          <button type="button" className="btn btn-sm" onClick={logout}>Sign out</button>
        </span>
      </header>
      <main style={{ maxWidth: 720, margin: '0 auto', padding: '24px 16px' }}>
        {changing && <ChangePasswordCard style={{ maxWidth: 'none', marginBottom: 16 }} />}

        <div style={{ ...card, background: 'var(--navy-tint, #eef3f7)' }}>
          <h2 style={h2}>Thank you, {user.name}</h2>
          <p style={{ ...sub, margin: 0 }}>
            We wish you the very best ahead. {f.lastWorkingDate ? `Your last working day with TeamLink was ${dmy(f.lastWorkingDate)}. ` : ''}
            You can download your letters and payslips here{f.accessUntil ? ` until ${dmy(f.accessUntil)}` : ''}.
          </p>
        </div>

        {error && <div className="notice red" style={{ marginBottom: 16 }}>{error}</div>}

        <section style={card}>
          <h2 style={h2}>Your letters</h2>
          {letters === null && <p style={sub}>Loading…</p>}
          {letters && !letters.length && <p style={sub}>No letter is on file for you yet. Please ask HR.</p>}
          {letters && letters.length > 0 && (
            <div>
              {letters.map((l) => (
                <div key={l.id} style={line}>
                  <span><b>{l.label === 'Service Certificate' ? 'Service Certificate (Experience Letter)' : l.label}</b>{l.uploadedAt ? <><br /><span style={small}>Added on {dmy(String(l.uploadedAt).slice(0, 10))}</span></> : null}</span>
                  <Btn k={`l-${l.id}`} primary onClick={() => download(`l-${l.id}`, `/former/letters/${l.id}/file`, l.fileName || `${l.label}.pdf`)}>Download</Btn>
                </div>
              ))}
            </div>
          )}
        </section>

        <section style={card}>
          <h2 style={h2}>Your payslips</h2>
          {payslips === null && <p style={sub}>Loading…</p>}
          {payslips && !payslips.length && <p style={sub}>No payslip is available for you. Please ask HR if you need one.</p>}
          {payslips && payslips.length > 0 && (
            <div>
              {payslips.map((p) => (
                <div key={p.id} style={line}>
                  <b>{monthName(p.month)}</b>
                  <Btn k={`p-${p.id}`} primary onClick={() => download(`p-${p.id}`, `/former/payslips/${p.id}/pdf`, `Payslip-${p.month}.pdf`)}>Download</Btn>
                </div>
              ))}
            </div>
          )}
        </section>

        <section style={card}>
          <h2 style={h2}>Need anything else?</h2>
          <p style={{ ...sub, margin: 0 }}>
            For a missing document or any question, please contact HR
            {hr && hr.email ? <> at <a href={`mailto:${hr.email}`}>{hr.email}</a></> : null}
            {hr && hr.phone ? <> or <a href={`tel:${String(hr.phone).replace(/\s+/g, '')}`} style={{ whiteSpace: 'nowrap' }}>{hr.phone}</a></> : null}.
          </p>
        </section>
      </main>
    </div>
  );
}
