// "Walk-in QR" on Internal Hiring (founder 2026-12-05: walk-in candidates scan a QR and fill their details; it lands in the internal
// hiring ATS). HR / Admin make one QR per internal opening, print or download it, switch it off and on, and see how many registered
// today (server: routes/walkin.js; the candidate's page: pages/WalkinForm.jsx).
import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import { Modal } from '../proto.jsx';

const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;

function printQr(f) {
  const w = window.open('', '_blank', 'noopener,width=700,height=900');
  if (!w) return;
  const title = (f.requirement && f.requirement.title) || 'Walk-in interview';
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:40px;color:#14213d}h1{font-size:30px;margin:0 0 6px}p{font-size:18px;margin:4px 0}img{width:420px;height:420px;margin:24px auto}</style></head><body><h1>Walk-in interview</h1><p>${title}</p><img src="${f.qr}" alt="QR"/><p><b>Scan with your phone camera and fill your details</b></p><p style="font-size:13px;color:#5b6478">${f.url}</p><script>setTimeout(function(){window.print()},300)</script></body></html>`);
  w.document.close();
}

function WalkinModal({ onClose }) {
  const [data, setData] = useState(null);
  const [pick, setPick] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const load = useCallback(() => {
    api.get('/walkin').then((r) => { setData(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Could not load the walk-in QR forms.')));
  }, []);
  useEffect(load, [load]);
  const make = async () => {
    setErr(''); setMsg('');
    try { const r = await api.post('/walkin', { requirementId: pick }); setMsg(r.data.message); setPick(''); load(); } catch (e) { setErr(errOf(e, 'Could not make the QR.')); }
  };
  const toggle = async (f) => {
    setErr(''); setMsg('');
    try { const r = await api.post(`/walkin/${f.code}`, { active: !f.active }); setMsg(r.data.message); load(); } catch (e) { setErr(errOf(e, 'Could not change it.')); }
  };
  const copy = async (f) => { try { await navigator.clipboard.writeText(f.url); setMsg('Link copied.'); } catch { setMsg(f.url); } };
  const free = data ? data.openings.filter((o) => !data.forms.some((f) => f.requirementId === o.id)) : [];
  return (
    <Modal title="Walk-in QR" onClose={onClose} wide footer={<button type="button" className="btn" onClick={onClose}>Close</button>}>
      <p className="small-muted" style={{ marginTop: 0 }}>Walk-in candidates scan the QR and fill their details on their phone. Each one lands straight in Internal Hiring as a candidate on that opening (source "Walk-in QR"), with all their answers in a note. The opening's TL and recruiter get a notice.</p>
      {err && <div className="error-text">{err}</div>}
      {msg && <div className="notice green" style={{ margin: '6px 0' }}>{msg}</div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && (
        <>
          {data.forms.map((f) => (
            <div key={f.code} style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'flex-start', border: '1px solid var(--line, #d6dbe4)', borderRadius: 12, padding: 12, margin: '10px 0' }}>
              <img src={f.qr} alt={`QR for ${f.requirement ? f.requirement.title : 'walk-in'}`} style={{ width: 150, height: 150, background: '#fff', borderRadius: 8, opacity: f.open ? 1 : 0.35 }} />
              <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                <b>{f.requirement ? `${f.requirement.reqCode || ''} ${f.requirement.title}`.trim() : 'Opening not found'}</b>
                <div className="small-muted">{f.open ? 'Taking registrations' : (f.active ? 'The opening is closed: the page says registrations are closed' : 'Switched off')}</div>
                <div style={{ margin: '6px 0' }}>{`Registered today: ${f.today} · in all: ${f.total}`}</div>
                <div className="small-muted" style={{ wordBreak: 'break-all' }}>{f.url}</div>
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => printQr(f)}>Print</button>
                  <a className="btn btn-sm" href={f.qr} download={`walkin-qr-${(f.requirement && f.requirement.reqCode) || f.code}.png`}>Download</a>
                  <button type="button" className="btn btn-sm" onClick={() => copy(f)}>Copy link</button>
                  <a className="btn btn-sm" href={f.url} target="_blank" rel="noreferrer">Open the form</a>
                  <button type="button" className="btn btn-sm btn-ghost" onClick={() => toggle(f)}>{f.active ? 'Switch off' : 'Switch on'}</button>
                </div>
                {/* the QR already printed opens the Google Form: a script in its sheet sends every answer here (routes/walkin.js googleScript) */}
                <details style={{ marginTop: 10 }}>
                  <summary style={{ cursor: 'pointer', fontWeight: 600 }}>{`Connect the Google Form (the QR already printed)${f.googleCount ? ` · ${f.googleCount} came from Google` : ''}`}</summary>
                  <ol className="small-muted" style={{ margin: '6px 0', paddingLeft: 18 }}>
                    <li>Open the Google sheet where the form&apos;s answers go (with the Google login that owns it).</li>
                    <li>Extensions → Apps Script. Delete what is there, paste the script (button below), press Save.</li>
                    <li>At the top pick <b>setup</b>, press Run, and allow when Google asks. From now on every answer comes here the moment it is submitted.</li>
                    <li>Pick <b>sendAllOld</b> and press Run once: the answers already in the sheet come too (a row sent before is skipped).</li>
                  </ol>
                  <button type="button" className="btn btn-sm btn-primary" onClick={async () => { try { await navigator.clipboard.writeText(f.googleScript); setMsg('Script copied. Paste it in the sheet: Extensions → Apps Script.'); } catch { setMsg('Select the script below and copy it.'); } }}>Copy script</button>
                  <pre style={{ maxHeight: 160, overflow: 'auto', fontSize: 11, background: 'var(--surface-2, #f6f8fb)', padding: 8, borderRadius: 8, marginTop: 6, whiteSpace: 'pre-wrap' }}>{f.googleScript}</pre>
                  <div className="small-muted">The script holds this QR&apos;s key: keep it inside the sheet, do not share it.</div>
                </details>
              </div>
            </div>
          ))}
          <div style={{ borderTop: '1px solid var(--line, #d6dbe4)', paddingTop: 12, marginTop: 8 }}>
            <b>Make a QR for an opening</b>
            {!data.openings.length
              ? <div className="small-muted" style={{ marginTop: 4 }}>There is no open internal opening yet. Press "+ New internal opening" (for example "Recruiter"), then come back here.</div>
              : !free.length ? <div className="small-muted" style={{ marginTop: 4 }}>Every open internal opening already has a QR.</div>
                : (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 6 }}>
                    <select className="input" style={{ minWidth: 260, width: 'auto' }} value={pick} onChange={(e) => setPick(e.target.value)}>
                      <option value="">Pick the internal opening…</option>
                      {free.map((o) => <option key={o.id} value={o.id}>{`${o.reqCode || ''} ${o.title}`.trim()}</option>)}
                    </select>
                    <button type="button" className="btn btn-primary" disabled={!pick} onClick={make}>Make QR</button>
                  </div>
                )}
          </div>
        </>
      )}
    </Modal>
  );
}

export default function WalkinQrButton() {
  const [can, setCan] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { api.get('/walkin/access').then((r) => setCan(!!r.data.canManage)).catch(() => setCan(false)); }, []);
  if (!can) return null;
  return (
    <>
      <button type="button" className="btn" title="A QR walk-in candidates scan to register; they land in Internal Hiring" onClick={() => setOpen(true)}>Walk-in QR</button>
      {open && <WalkinModal onClose={() => setOpen(false)} />}
    </>
  );
}
