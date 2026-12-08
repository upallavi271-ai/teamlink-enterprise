import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api';
import './clientPosts.css';
import ClientLoading from './ClientLoading.jsx';

// THE CLIENT LOGIN'S "BRAND KIT" (2026-12-08). The client saves its logo and its two brand colours ONCE; every new request ("Ask for a post", a request the team logs or a request
// link for this company) starts with them, so the pictures and videos TeamLink makes come out on-brand. Server: routes/portalPosts.js GET / PUT /brand -> marketing/clientBrandKit.js
// (the company comes from the login; the logo is checked there again: PNG / JPG / WebP, under 300 KB).
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const day = (iso) => { try { return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''; } catch { return ''; } };
const MAX = 300 * 1024;
const readLogo = (file) => new Promise((resolve, reject) => {
  if (!file) { resolve(null); return; }
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) { reject(new Error('Use a PNG, JPG or WebP picture.')); return; }
  if (file.size > MAX) { reject(new Error(`The logo is too big (${Math.round(file.size / 1024)} KB). Use one under 300 KB.`)); return; }
  const r = new FileReader(); r.onload = () => resolve({ dataUrl: String(r.result), name: file.name }); r.onerror = () => reject(new Error('The logo could not be read.')); r.readAsDataURL(file);
});
const COLOURS = [['primary', 'Main'], ['secondary', 'Second']];
const BLANK = { primary: '', secondary: '' };

export default function ClientBrand() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [logo, setLogo] = useState(null); // a new logo picked, not saved yet
  const [removed, setRemoved] = useState(false);
  const [c, setC] = useState(BLANK);
  const [busy, setBusy] = useState(false);
  const file = useRef(null);
  const take = (data) => { setD(data); setC({ ...BLANK, ...(data.colors || {}) }); setLogo(null); setRemoved(false); };
  const load = useCallback(() => api.get('/portal/client/posts/brand').then((r) => { take(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Your brand kit could not be opened just now. Please try again.'))), []);
  useEffect(() => { load(); }, [load]);

  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-back" onClick={load}>Try again</button></div></div>;
  if (!d) return <ClientLoading label="Loading your brand kit…" />;

  const pick = async (e) => {
    setErr(''); setOk('');
    try { const l = await readLogo(e.target.files && e.target.files[0]); if (l) { setLogo(l); setRemoved(false); } } catch (er) { setErr(er.message); } finally { e.target.value = ''; }
  };
  const shown = logo ? logo.dataUrl : (removed ? null : d.logo);
  const was = { ...BLANK, ...(d.colors || {}) };
  const changed = !!logo || removed || c.primary !== was.primary || c.secondary !== was.secondary;
  const save = async () => {
    setBusy(true); setErr(''); setOk('');
    try {
      const body = { colors: c };
      if (logo) { body.logoDataUrl = logo.dataUrl; body.logoName = logo.name; } else if (removed) body.removeLogo = true;
      const r = await api.put('/portal/client/posts/brand', body);
      take(r.data); setOk(r.data.ok || 'Saved.');
    } catch (e) { setErr(errOf(e, 'It could not be saved. Please try again.')); } finally { setBusy(false); }
  };

  return (
    <div className="cpx">
      <h1>Brand kit</h1>
      <div className="cpx-sub">{d.company} · Used on every new post request</div>
      <div className="cpx-card"><div className="cpx-body">
        <div className="cpx-label" style={{ marginTop: 0 }}>Logo</div>
        <div className="cpx-logo">{shown ? <img src={shown} alt={`${d.company} logo`} /> : <span>No logo yet</span>}</div>
        <div className="cpx-acts">
          <button type="button" className="cpx-act" onClick={() => file.current && file.current.click()}>{shown ? 'Change logo' : 'Upload logo'}</button>
          {shown ? <button type="button" className="cpx-act" onClick={() => { setLogo(null); setRemoved(true); setOk(''); }}>Remove</button> : null}
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={pick} aria-label="Logo file" />
        <div className="cpx-meta" style={{ marginTop: 6 }}>PNG, JPG or WebP, under 300 KB</div>

        <div className="cpx-label">Colours</div>
        <div className="cpx-colors">
          {COLOURS.map(([k, l]) => (
            <div className="cpx-color" key={k}>
              <input id={`cb-${k}`} type="color" value={c[k] || '#ffffff'} onChange={(e) => { setC({ ...c, [k]: e.target.value }); setOk(''); }} />
              <label htmlFor={`cb-${k}`} className="cpx-color-main"><b>{l}</b><span className="cpx-meta">{c[k] ? c[k].toUpperCase() : 'Not set'}</span></label>
              {c[k] ? <button type="button" className="cpx-link" aria-label={`Clear the ${l.toLowerCase()} colour`} onClick={() => { setC({ ...c, [k]: '' }); setOk(''); }}>Clear</button> : null}
            </div>
          ))}
        </div>

        {err ? <div className="cpx-msg err" role="alert">{err}</div> : null}
        {ok ? <div className="cpx-msg ok" role="status">{ok}</div> : null}
        <button type="button" className="cpx-btn ok" disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
      </div></div>
      {d.updatedAt ? <div className="cpx-meta" style={{ marginTop: 10 }}>Last saved {day(d.updatedAt)}</div> : null}
    </div>
  );
}
