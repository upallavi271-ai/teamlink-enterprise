// The saved UPI QR (founder 2026-12-29): attached once for a vendor / category, shown from then on. Server: routes/savedQr.js.
import { useEffect, useState } from 'react';
import api from '../../../api';

export const qrOwner = (vendor, category, fallback) => {
  if (String(vendor || '').trim()) return { kind: 'vendor', name: String(vendor).trim() };
  if (String(category || '').trim()) return { kind: 'category', name: String(category).trim() };
  return { kind: 'vendor', name: String(fallback || '').trim().slice(0, 120) };
};

// Loads the owner's saved QR and hands its text to onFound; returns what is saved and a way to save a new one.
export function useSavedQr(owner, onFound) {
  const [saved, setSaved] = useState(null);
  const { kind, name } = owner;
  useEffect(() => {
    let live = true;
    setSaved(null); onFound(null);
    if (name) api.get('/saved-qr', { params: { kind, name } }).then((r) => { if (live && r.data.saved) { setSaved(r.data.saved); onFound(r.data.saved.raw); } }).catch(() => {});
    return () => { live = false; };
  }, [kind, name]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (raw) => { if (name) setSaved((await api.put('/saved-qr', { kind, name, raw })).data.saved); };
  return [saved, save];
}

// The vendor's bank details as a file (PDF / photo): attach once, open whenever paying by bank.
export function BankDoc({ owner, doc, setDoc, onError }) {
  const { kind, name } = owner;
  useEffect(() => {
    let live = true;
    setDoc(null);
    if (name) api.get('/saved-qr/bank-doc', { params: { kind, name } }).then((r) => { if (live) setDoc(r.data.doc); }).catch(() => {});
    return () => { live = false; };
  }, [kind, name]); // eslint-disable-line react-hooks/exhaustive-deps
  async function attach(f) {
    if (!f) return;
    const fd = new FormData(); fd.append('file', f);
    try { setDoc((await api.post(`/saved-qr/bank-doc?${new URLSearchParams({ kind, name })}`, fd)).data.doc); } catch (e) { onError(e.response?.data?.error || 'The file could not be attached.'); }
  }
  async function view() {
    try {
      const r = await api.get('/saved-qr/bank-doc/file', { params: { kind, name }, responseType: 'blob' });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a'); a.href = url; a.download = doc.name || 'bank-details'; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch { onError('The file could not be opened.'); }
  }
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', margin: '0 0 12px' }} data-testid="bank-doc">
      <b>Bank details</b>
      {doc && <button type="button" className="btn btn-sm" onClick={view}>Open {doc.name}</button>}
      <label className="btn btn-sm" style={{ cursor: 'pointer' }}>{doc ? 'Replace' : 'Attach PDF / photo'}
        <input type="file" hidden accept=".doc,.docx,.pdf,.png,.jpg,.jpeg" onChange={(e) => { attach(e.target.files && e.target.files[0]); e.target.value = ''; }} />
      </label>
      {doc && <span className="small-muted">by {doc.by} on {String(doc.at).slice(0, 10)}</span>}
    </div>
  );
}

// The name the phone shows on scanning: taken from a payment proof, or typed once.
function PhoneName({ saved, read }) {
  const [name, setName] = useState(saved.phoneName || '');
  const [kept, setKept] = useState(saved.phoneName || '');
  const [err, setErr] = useState('');
  const save = async (v) => {
    setErr('');
    try { const r = await api.put('/saved-qr/name', { kind: saved.kind, name: saved.name, phoneName: v }); setKept(r.data.phoneName); setName(r.data.phoneName); } catch (e) { setErr(e.response?.data?.error || 'Could not save the name.'); }
  };
  // read from this proof and none kept yet: keep it
  useEffect(() => { if (read && !kept) save(read); }, [read]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div style={{ marginBottom: 6 }}>
      <label className="field" style={{ maxWidth: 240, margin: 0 }}><span>Name your phone shows</span>
        <input value={name} maxLength={60} placeholder="Filled from the payment proof" onChange={(e) => setName(e.target.value)} />
      </label>
      {name !== kept && <button type="button" className="btn btn-sm" onClick={() => save(name)}>Save name</button>}
      {err && <div className="error-text">{err}</div>}
    </div>
  );
}

export function SavedQrCard({ saved, amount, proofName, onChange, disabled }) {
  // the QR with the amount being paid in it, made again as the amount changes
  const [shown, setShown] = useState(null);
  useEffect(() => {
    let live = true;
    setShown(null);
    const t = setTimeout(() => api.get('/saved-qr', { params: { kind: saved.kind, name: saved.name, amount } }).then((r) => { if (live && r.data.saved) setShown({ ...r.data.saved, amount }); }).catch(() => {}), 400);
    return () => { live = false; clearTimeout(t); };
  }, [saved.kind, saved.name, saved.raw, amount]);
  const q = shown || saved;
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', margin: '6px 0 12px' }} data-testid="saved-qr">
      <img src={q.image} alt={`UPI QR of ${saved.name}`} width="200" height="200" />
      <div>
        <PhoneName key={`${saved.kind}:${saved.name}`} saved={saved} read={proofName} />
        {shown?.hasAmount && <div><b>₹{Number(shown.amount).toLocaleString('en-IN')} is in this QR</b></div>}
        <div className="small-muted">Saved for <b>{saved.name}</b><br />by {saved.by} on {String(saved.at).slice(0, 10)}</div>
        <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} disabled={disabled} onClick={onChange}>Change QR</button>
      </div>
    </div>
  );
}
