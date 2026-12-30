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

export function SavedQrCard({ saved, amount, onChange, disabled }) {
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
        {shown?.hasAmount && <div><b>₹{Number(shown.amount).toLocaleString('en-IN')} is in this QR</b></div>}
        <div className="small-muted">Saved for <b>{saved.name}</b><br />by {saved.by} on {String(saved.at).slice(0, 10)}</div>
        <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} disabled={disabled} onClick={onChange}>Change QR</button>
      </div>
    </div>
  );
}
