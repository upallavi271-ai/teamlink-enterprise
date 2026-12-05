// THE WALK-IN CANDIDATE'S QR FORM (founder 2026-12-05: "qr scan chesi details fill chestharu ... internal hiring ats ki connect chesthey").
// No login: the QR's code is the key. The same questions as the old Google form; one press saves the person into the ATS
// (server: routes/walkin.js). Made for a phone.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import api from '../api';
import './walkin.css';

const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const EMPTY = {
  interviewDate: todayIst(), name: '', phone: '', qualification: '', location: '', email: '', experience: '', sector: '',
  motherName: '', fatherName: '', motherOccupation: '', fatherOccupation: '', siblings: '', heardFrom: '', website: '',
};

function Field({ k, label, req = false, type = 'text', v, set, bad, hint, inputMode, autoComplete }) {
  return (
    <label className={`wk-field${bad.includes(k) ? ' wk-bad' : ''}`}>
      <span>{label}{req && <b className="wk-req"> *</b>}</span>
      <input type={type} value={v[k]} inputMode={inputMode} autoComplete={autoComplete} maxLength={k === 'sector' || k === 'heardFrom' ? 300 : 160}
        onChange={(e) => set((s) => ({ ...s, [k]: e.target.value }))} />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export default function WalkinForm() {
  const { code } = useParams();
  const [info, setInfo] = useState(null);
  const [fatal, setFatal] = useState('');
  const [v, setV] = useState(EMPTY);
  const [bad, setBad] = useState([]);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState('');
  useEffect(() => {
    api.get(`/public/walkin/${code}`).then((r) => { setInfo(r.data); setV((s) => ({ ...s, interviewDate: r.data.today || s.interviewDate })); })
      .catch((e) => setFatal(e.response?.data?.error || 'This QR code does not work. Please ask the person at the desk.'));
  }, [code]);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr(''); setBad([]);
    try {
      const r = await api.post(`/public/walkin/${code}`, v);
      setDone(r.data.message);
      window.scrollTo(0, 0);
    } catch (e2) {
      const d = e2.response?.data || {};
      setErr(d.error || 'That did not save. Please try again.'); setBad(d.fields || []); setBusy(false);
    }
  };
  if (fatal) return <div className="wk-shell"><main className="wk-card"><h1>Registration</h1><div className="wk-err" role="alert">{fatal}</div></main></div>;
  if (!info) return <div className="wk-shell"><main className="wk-card"><div className="wk-muted">Loading…</div></main></div>;
  if (done) {
    return (
      <div className="wk-shell">
        <main className="wk-card wk-done">
          <div className="wk-tick" aria-hidden="true">✓</div>
          <h1>{done.split(' - ')[0]}</h1>
          <p>{done.split(' - ')[1] || ''}</p>
          <p className="wk-muted">{`${info.company} · ${info.job}`}</p>
          <button type="button" className="wk-btn wk-btn-ghost" onClick={() => { setDone(''); setV({ ...EMPTY, interviewDate: info.today || todayIst() }); setBusy(false); }}>Register another person</button>
        </main>
      </div>
    );
  }
  const p = { v, set: setV, bad };
  return (
    <div className="wk-shell">
      <main className="wk-card">
        <header className="wk-head">
          <div className="wk-co">{info.company}</div>
          <h1>Registration Form</h1>
          <p className="wk-muted">{`Walk-in interview · ${info.job}${info.location ? ` · ${info.location}` : ''}`}</p>
          <p className="wk-muted"><b className="wk-req">*</b> must be filled</p>
        </header>
        <form onSubmit={submit} noValidate>
          <Field k="interviewDate" label="Interview date" req type="date" {...p} />
          <Field k="name" label="Name of the candidate" req autoComplete="name" {...p} />
          <Field k="phone" label="Contact number" req type="tel" inputMode="numeric" autoComplete="tel" hint="10-digit mobile number" {...p} />
          <Field k="qualification" label="Qualification" req {...p} />
          <Field k="location" label="Current location" req {...p} />
          <Field k="email" label="Mail ID" type="email" autoComplete="email" {...p} />
          <fieldset className="wk-field wk-radio">
            <legend>Experience</legend>
            {['Yes', 'No'].map((o) => (
              <label key={o}><input type="radio" name="exp" checked={v.experience === o} onChange={() => setV((s) => ({ ...s, experience: o }))} /> {o}</label>
            ))}
          </fieldset>
          {v.experience === 'Yes' && <Field k="sector" label="If you have experience, in which sector?" {...p} />}
          <Field k="motherName" label="Mother name" req {...p} />
          <Field k="fatherName" label="Father name" req {...p} />
          <Field k="motherOccupation" label="Mother occupation" req {...p} />
          <Field k="fatherOccupation" label="Father occupation" req {...p} />
          <Field k="siblings" label="Siblings" req hint="e.g. 1 brother, 1 sister" {...p} />
          <Field k="heardFrom" label="From where do you know about this job?" req hint="e.g. friend, WhatsApp, Instagram, Naukri" {...p} />
          <input className="wk-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={v.website} onChange={(e) => setV((s) => ({ ...s, website: e.target.value }))} />
          {err && <div className="wk-err" role="alert">{err}</div>}
          <button type="submit" className="wk-btn" disabled={busy}>{busy ? 'Saving…' : 'Submit'}</button>
          <p className="wk-muted wk-small">{`Your details are used only by ${info.company} for this hiring.`}</p>
        </form>
      </main>
    </div>
  );
}
