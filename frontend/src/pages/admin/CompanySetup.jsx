import { useEffect, useRef, useState } from 'react';
import api from '../../api';
import PasswordAlertSetting from '../../components/PasswordAlertSetting.jsx';

// Company Setup — the prototype's companySetupView() (line 9693), field for
// field: a two-column screen with Company Information and Employment Policies
// on the left, Departments, Working Locations and Teams on the right.

// THE COMPANY STAMP AND SIGNATURE on every TeamLink letter, printed above "Authorised Signatory / HR Department".
// TeamLink's own stamp and signature is built in (2026-12-22). When the signatory changes, HR (no developer) chooses a photo of the new
// stamp and signature here: it is shrunk, the paper turned transparent and shown BEFORE it is saved; "Use the built-in one" goes back.
function LetterSignatoryCard() {
  const [sig, setSig] = useState(null);
  const [name, setName] = useState('');
  const [title, setTitle] = useState('');
  const [picture, setPicture] = useState(null); // the cleaned new picture (a data URL), shown before it is saved
  const [rot, setRot] = useState(0);
  const [preview, setPreview] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const source = useRef(null); // the chosen photo, kept so it can be turned
  const sourceKind = useRef('image/jpeg');

  function apply(s) {
    setSig(s); setName(s.name || ''); setTitle(s.title || ''); setPicture(null); setRot(0); source.current = null;
  }
  useEffect(() => {
    api.get('/admin/letter-signatory').then((r) => apply(r.data)).catch(() => setErr('Could not load the stamp and signature.'));
  }, []);
  useEffect(() => {
    if (!sig || !sig.hasSignature) { setPreview(''); return undefined; }
    let url = '';
    api.get('/admin/letter-signatory/picture', { responseType: 'blob' })
      .then((r) => { url = URL.createObjectURL(r.data); setPreview(url); })
      .catch(() => setPreview(''));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [sig && sig.signatureUpdatedAt, sig && sig.hasSignature, sig && sig.builtIn]); // eslint-disable-line react-hooks/exhaustive-deps

  // the photo, turned and shrunk (the longest side 1200 px), as a data URL
  function sendable(bmp, turns) {
    const sideways = turns % 2 === 1;
    const w = sideways ? bmp.height : bmp.width;
    const h = sideways ? bmp.width : bmp.height;
    const k = Math.min(1, 1200 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    g.translate(c.width / 2, c.height / 2); g.rotate((turns * Math.PI) / 2); g.scale(k, k);
    g.drawImage(bmp, -bmp.width / 2, -bmp.height / 2);
    return sourceKind.current === 'image/png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.88);
  }
  async function show(turns) {
    if (!source.current) return;
    setBusy(true); setErr(''); setMsg('');
    try {
      const r = await api.post('/admin/letter-signatory/preview', { signatureDataUrl: sendable(source.current, turns) });
      setPicture(r.data.dataUrl); setRot(turns);
    } catch (e) {
      setPicture(null);
      setErr(e.response?.data?.error || 'That picture could not be read.');
    } finally { setBusy(false); }
  }
  async function chooseFile(e) {
    const f = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!/^image\/(png|jpeg)$/.test(f.type)) { setErr('Choose a PNG or JPEG picture.'); return; }
    if (f.size > 15 * 1024 * 1024) { setErr('That picture is larger than 15 MB. Use a smaller picture.'); return; }
    try {
      source.current = await createImageBitmap(f, { imageOrientation: 'from-image' });
      sourceKind.current = f.type;
    } catch { setErr('That file could not be opened as a picture.'); return; }
    await show(0);
  }
  const turn = (d) => show((rot + d + 4) % 4);

  async function save({ builtIn = false } = {}) {
    setBusy(true); setErr(''); setMsg('');
    try {
      const body = { name: name.trim(), title: title.trim() };
      if (builtIn) body.signatureDataUrl = '';
      else if (picture) body.signatureDataUrl = picture;
      const r = await api.put('/admin/letter-signatory', body);
      apply(r.data);
      setMsg(builtIn ? 'The built-in stamp and signature is back. Letters made from now on use it.' : 'Saved. Letters made from now on use this stamp and signature.');
    } catch (e) {
      setErr(e.response?.data?.error || 'That could not be saved.');
    } finally { setBusy(false); }
  }

  const shown = picture || preview;
  return (
    <div className="card section">
      <h3 style={{ fontSize: 14, marginBottom: 6 }}>Company stamp and signature</h3>
      <div className="small-muted" style={{ marginBottom: 10 }}>
        Printed above "Authorised Signatory / HR Department" on every letter (offer, appointment, appraisal, relieving, service and internship letters).
        TeamLink's own stamp and signature is already built in. If the signatory ever changes, choose a photo of the new stamp and signature below.
      </div>
      {err && <div className="error-text" style={{ marginBottom: 8 }}>{err}</div>}
      {msg && <div className="notice" style={{ marginBottom: 8 }}>{msg}</div>}
      <div className="field">
        <label>{picture ? 'New stamp and signature (not saved yet)' : (sig && sig.builtIn ? 'In use now: the built-in stamp and signature' : 'In use now: the picture uploaded here')}</label>
        <div style={{ border: '1px solid var(--line, #d9dce1)', borderRadius: 4, background: '#fff', padding: 8, display: 'inline-block', minWidth: 200, minHeight: 80 }}>
          {shown ? <img alt="Stamp and signature" src={shown} style={{ height: 120, display: 'block' }} /> : <span className="small-muted">No picture.</span>}
        </div>
      </div>
      <div className="field">
        <label>Choose a new photo <span className="small-muted">(PNG or JPEG. Crop close to the stamp and signature, on plain white paper, in good light. The white paper is removed for you.)</span></label>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input type="file" accept="image/png,image/jpeg" onChange={chooseFile} disabled={busy} />
          {source.current && picture && (
            <>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => turn(-1)}>Turn left</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => turn(1)}>Turn right</button>
            </>
          )}
          {busy && <span className="small-muted">Working…</span>}
        </div>
      </div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="btn btn-primary btn-sm" disabled={busy || !picture} onClick={() => save()}>Save new stamp and signature</button>
        {picture && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => { setPicture(null); setRot(0); source.current = null; setErr(''); }}>Cancel</button>}
        {sig && !sig.builtIn && !picture && <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={() => save({ builtIn: true })}>Use the built-in one</button>}
      </div>
      <details style={{ marginTop: 12 }}>
        <summary className="small-muted" style={{ cursor: 'pointer' }}>Name and title (optional)</summary>
        <div className="grid-2" style={{ marginTop: 8 }}>
          <div className="field"><label>Name</label>
            <input type="text" value={name} placeholder="e.g. the CEO's name" onChange={(e) => setName(e.target.value)} /></div>
          <div className="field"><label>Title</label>
            <input type="text" value={title} placeholder="e.g. Chief Executive Officer" onChange={(e) => setTitle(e.target.value)} /></div>
        </div>
        <button className="btn btn-sm" disabled={busy} onClick={() => save()}>Save name and title</button>
      </details>
      {sig && sig.updatedByName && <div className="small-muted" style={{ marginTop: 8 }}>Last saved by {sig.updatedByName}.</div>}
      <div className="small-muted" style={{ marginTop: 6 }}>A letter already saved in someone's Documents keeps the stamp it was made with. Open the employee's HR letters and save it again to give it the new one.</div>
    </div>
  );
}

export default function CompanySetup() {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({ name: '', email: '', phone: '', hq: '', address: '' });
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function apply(res) {
    setData(res);
    setForm({
      name: res.name || '', email: res.email || '', phone: res.phone || '',
      hq: res.hq || '', address: res.address || '',
    });
  }

  useEffect(() => {
    api.get('/admin/company').then((res) => apply(res.data)).catch(() => setError('Could not load the company profile.'));
  }, []);

  async function save() {
    setError(''); setNotice('');
    try {
      const res = await api.put('/admin/company', form);
      apply(res.data);
      setNotice('Company information saved.');
    } catch (err) {
      setError(err.response?.data?.error || 'That change could not be saved.');
    }
  }

  if (!data) return <div className="page-head"><h1>Company Setup</h1></div>;

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  return (
    <div>
      <div className="page-head">
        <div><h1>Company Setup</h1>
          <div className="page-sub">Company profile, departments, locations and working teams</div></div>
      </div>

      {error && <div className="error-text">{error}</div>}
      {notice && <div className="notice" style={{ marginBottom: 12 }}>{notice}</div>}

      <div className="two-col">
        <div>
          <div className="card section">
            <h3 style={{ fontSize: 14, marginBottom: 12 }}>Company Information</h3>
            <div className="grid-2">
              <div className="field"><label>Company Name</label>
                <input type="text" value={form.name} onChange={(e) => set({ name: e.target.value })} /></div>
              <div className="field"><label>Contact Email</label>
                <input type="text" value={form.email} onChange={(e) => set({ email: e.target.value })} /></div>
              <div className="field"><label>Contact Phone</label>
                <input type="text" value={form.phone} onChange={(e) => set({ phone: e.target.value })} /></div>
              <div className="field"><label>Headquarters</label>
                <input type="text" value={form.hq} onChange={(e) => set({ hq: e.target.value })} /></div>
            </div>
            <div className="field"><label>Address</label>
              <textarea rows="2" value={form.address} onChange={(e) => set({ address: e.target.value })} /></div>
            <button className="btn btn-primary btn-sm" onClick={save}>Save Company Info</button>
          </div>
          <LetterSignatoryCard />
          <PasswordAlertSetting />
          <div className="card">
            <h3 style={{ fontSize: 14, marginBottom: 10 }}>Employment Policies</h3>
            {data.policies.map((p) => (
              <div className="kv" key={p}><span className="k">{p}</span><span className="status active">Active</span></div>
            ))}
          </div>
        </div>
        <div>
          <div className="card section">
            <h3 style={{ fontSize: 13, marginBottom: 10 }}>Departments</h3>
            {data.departments.map((d) => <span className="skillpill" key={d}>{d}</span>)}
            <div className="small-muted" style={{ marginTop: 8 }}>
              Departments are shared across HRMS and ATS requirement creation.
            </div>
          </div>
          <div className="card section">
            <h3 style={{ fontSize: 13, marginBottom: 10 }}>Working Locations</h3>
            {data.locations.map((l) => <span className="skillpill" key={l}>{l}</span>)}
          </div>
          <div className="card">
            <h3 style={{ fontSize: 13, marginBottom: 10 }}>Teams</h3>
            {/* Real teams from the Departments & Teams admin, not a fixed list. */}
            {data.teams.map((t) => (
              <div className="kv" key={`${t.department}/${t.name}`}>
                <span className="k">{t.name}</span><span>{t.department}</span>
              </div>
            ))}
            {data.teams.length === 0 && <div className="empty-mini">No teams yet — add them under Departments &amp; Teams.</div>}
          </div>
        </div>
      </div>
    </div>
  );
}
