// OUR COMPANY'S PAPERS, SHARED WITH ANYONE (founder 2026-12-04: "company related gst, pan etc... ee documents anni verey clients ledha existing
// clients ki pdfs share cheyyali" -> "sir evarikaina share cheyyalai anukuntey chesey laaga").
// The Clients page button "📎 Company documents" (Super Admin / Admin / HR - the server decides, GET /company-documents/access):
//   1. Add each paper once (GST certificate, PAN, MSME ...), with its expiry; a renewed one is a "New copy" (every share then gives the new one).
//   2. Tick the papers, then share: with clients (their portal, Company documents) or by a link anyone can open (WhatsApp / mail) till it expires.
//   3. Every share is listed: who, what, when, opened how often; "Take back" closes it. Nothing is ever deleted (a paper is archived).
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Modal from '../Modal.jsx';

const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const day = (d) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');
const sizeOf = (n) => (n ? (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`) : '');
const EXP_TONE = { Expired: '#b42318', 'Expiring soon': '#b54708', Valid: '#067647' };

async function openDoc(id) {
  const r = await api.get(`/company-documents/${id}/file`, { responseType: 'blob' });
  const href = URL.createObjectURL(r.data);
  window.open(href, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

function AddPaper({ types, onDone, replace }) {
  const [file, setFile] = useState(null);
  const [title, setTitle] = useState(replace ? replace.title : '');
  const [docType, setDocType] = useState(replace ? replace.docType : (types[0] || 'Other'));
  const [expiry, setExpiry] = useState(replace ? (replace.expiryDate || '') : '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const save = async () => {
    if (!file) { setErr('Choose the PDF (or JPG / PNG) first.'); return; }
    setBusy(true); setErr('');
    const fd = new FormData();
    fd.append('file', file); fd.append('title', title); fd.append('docType', docType); fd.append('expiryDate', expiry);
    try {
      const r = replace ? await api.patch(`/company-documents/${replace.id}`, fd) : await api.post('/company-documents', fd);
      onDone(r.data && r.data.message);
    } catch (e) { setErr(errOf(e, 'Could not save the file.')); } finally { setBusy(false); }
  };
  return (
    <div style={{ border: '1px solid var(--line, #e4e4e7)', borderRadius: 8, padding: 12, margin: '8px 0 12px', display: 'grid', gap: 8 }}>
      <b>{replace ? `New copy of "${replace.title}"` : 'Add a company paper'}</b>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <select className="input" value={docType} onChange={(e) => setDocType(e.target.value)} aria-label="Type">{types.map((t) => <option key={t}>{t}</option>)}</select>
        <input className="input" style={{ flex: '1 1 200px' }} placeholder="Name shown (e.g. GST certificate - Telangana)" value={title} onChange={(e) => setTitle(e.target.value)} />
        <label className="small-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Valid till <input className="input" type="date" value={expiry} onChange={(e) => setExpiry(e.target.value)} /></label>
      </div>
      <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" onChange={(e) => setFile(e.target.files && e.target.files[0])} />
      <div className="small-muted">PDF, JPG or PNG, up to 5 MB.{replace ? ' The old file is kept on the server; everyone it is shared with gets the new one.' : ''}</div>
      {err && <div className="notice red"><span>{err}</span></div>}
      <div><button type="button" className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : (replace ? 'Save new copy' : 'Add')}</button></div>
    </div>
  );
}

function ShareBox({ picked, docs, onDone }) {
  const [mode, setMode] = useState('clients');
  const [clients, setClients] = useState(null);
  const [q, setQ] = useState('');
  const [chosen, setChosen] = useState([]);
  const [recipient, setRecipient] = useState('');
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [link, setLink] = useState(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { api.get('/company-documents/clients').then((r) => setClients((r.data && r.data.rows) || [])).catch(() => setClients([])); }, []);
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (clients || []).filter((c) => !s || c.name.toLowerCase().includes(s)).slice(0, 60);
  }, [clients, q]);
  const names = docs.filter((d) => picked.includes(d.id)).map((d) => d.title);
  const toggle = (id) => setChosen((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id]));
  const share = async () => {
    setBusy(true); setErr(''); setLink(null);
    try {
      const body = mode === 'link' ? { docIds: picked, link: { recipient, days: Number(days) } } : { docIds: picked, clientIds: chosen };
      const r = await api.post('/company-documents/share', body);
      if (mode === 'link') setLink(r.data.link);
      onDone(r.data && r.data.message, mode === 'link');
      if (mode !== 'link') setChosen([]);
    } catch (e) { setErr(errOf(e, 'Could not share.')); } finally { setBusy(false); }
  };
  const copy = async () => { try { await navigator.clipboard.writeText(link); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch { setCopied(false); } };
  const wa = link ? `https://wa.me/?text=${encodeURIComponent(`Our company documents (${names.join(', ')}): ${link}`)}` : null;
  return (
    <div style={{ border: '1px solid var(--line, #e4e4e7)', borderRadius: 8, padding: 12, margin: '8px 0 12px', display: 'grid', gap: 8 }}>
      <b>{`Share ${picked.length} paper${picked.length === 1 ? '' : 's'}: `}<span style={{ fontWeight: 400 }}>{names.join(', ')}</span></b>
      <div style={{ display: 'flex', gap: 6 }}>
        <button type="button" className={`btn btn-sm${mode === 'clients' ? ' btn-primary' : ''}`} onClick={() => setMode('clients')}>With clients (their portal)</button>
        <button type="button" className={`btn btn-sm${mode === 'link' ? ' btn-primary' : ''}`} onClick={() => setMode('link')}>Anyone, by a link</button>
      </div>
      {mode === 'clients' ? (
        <>
          <input className="input" placeholder="Search a client…" value={q} onChange={(e) => setQ(e.target.value)} />
          <div style={{ maxHeight: 220, overflowY: 'auto', border: '1px solid var(--line, #e4e4e7)', borderRadius: 6, padding: 6 }}>
            {clients === null ? <div className="small-muted">Loading clients…</div> : shown.map((c) => (
              <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '3px 2px', cursor: 'pointer' }}>
                <input type="checkbox" checked={chosen.includes(c.id)} onChange={() => toggle(c.id)} />
                <span>{c.name}</span>
                {!c.portal && <span className="small-muted" title="This client has no portal login yet - make a link for them instead">· no portal login</span>}
              </label>
            ))}
            {clients && !shown.length && <div className="small-muted">No client by that name.</div>}
          </div>
          <div className="small-muted">{chosen.length ? `${chosen.length} client${chosen.length === 1 ? '' : 's'} picked. ` : ''}They see the papers in their portal under "Company documents" and get a bell.</div>
        </>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <input className="input" style={{ flex: '1 1 220px' }} placeholder="For whom (e.g. ABC Hospitals - new client)" value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            <label className="small-muted" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>Open for
              <select className="input" value={days} onChange={(e) => setDays(e.target.value)}>{[7, 15, 30, 90, 365].map((d) => <option key={d} value={d}>{d === 365 ? '1 year' : `${d} days`}</option>)}</select>
            </label>
          </div>
          <div className="small-muted">Anyone with the link can open and download these papers, no login, until it expires or you take it back.</div>
        </>
      )}
      {err && <div className="notice red"><span>{err}</span></div>}
      {link && (
        <div className="notice" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <code style={{ wordBreak: 'break-all', flex: '1 1 260px' }}>{link}</code>
          <button type="button" className="btn btn-sm" onClick={copy}>{copied ? 'Copied' : 'Copy link'}</button>
          <a className="btn btn-sm" href={wa} target="_blank" rel="noopener noreferrer">Send on WhatsApp</a>
        </div>
      )}
      <div><button type="button" className="btn btn-primary btn-sm" disabled={busy || (mode === 'clients' && !chosen.length)} onClick={share}>{busy ? 'Sharing…' : (mode === 'link' ? 'Make the link' : 'Share')}</button></div>
    </div>
  );
}

function CompanyDocsModal({ onClose }) {
  const [data, setData] = useState(null);
  const [err, setErr] = useState('');
  const [flash, setFlash] = useState('');
  const [adding, setAdding] = useState(false);
  const [replace, setReplace] = useState(null);
  const [picked, setPicked] = useState([]);
  const [sharing, setSharing] = useState(false);
  const [showArchived, setShowArchived] = useState(false);
  const [showClosed, setShowClosed] = useState(false);
  const load = () => api.get('/company-documents').then((r) => { setData(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Could not load the company documents.')));
  useEffect(() => { load(); }, []);
  const done = (m, keepShare) => { setFlash(m || 'Done.'); setAdding(false); setReplace(null); if (!keepShare) setSharing(false); load(); };
  const act = async (fn) => { try { const r = await fn(); done(r.data && r.data.message); } catch (e) { setErr(errOf(e, 'Could not do that.')); } };
  const docs = (data && data.docs) || [];
  const live = docs.filter((d) => !d.archived);
  const listDocs = showArchived ? docs : live;
  const shares = ((data && data.shares) || []).filter((s) => showClosed || (!s.revoked && !s.expired));
  const closedCount = ((data && data.shares) || []).filter((s) => s.revoked || s.expired).length;
  const toggle = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <Modal title="📎 Company documents" note="GST, PAN, MSME … shared with anyone" size="xwide" onClose={onClose}>
      {err && <div className="notice red"><span>{err}</span></div>}
      {flash && <div className="notice"><span>{flash}</span></div>}
      {!data && !err && <div className="small-muted">Loading…</div>}
      {data && (
        <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <button type="button" className="btn btn-sm" onClick={() => { setAdding((v) => !v); setReplace(null); setFlash(''); }}>{adding ? 'Close' : '+ Add a paper'}</button>
            <button type="button" className="btn btn-primary btn-sm" disabled={!picked.length} onClick={() => { setSharing((v) => !v); setFlash(''); }} title={picked.length ? '' : 'Tick the papers to share first'}>{`Share${picked.length ? ` (${picked.length})` : ''}`}</button>
            <span className="small-muted">Tick the papers, then Share: with clients (their portal) or anyone by a link.</span>
            {docs.length > live.length && <label className="small-muted" style={{ marginLeft: 'auto' }}><input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} /> Show archived ({docs.length - live.length})</label>}
          </div>
          {adding && <AddPaper types={data.docTypes} onDone={done} />}
          {replace && <AddPaper key={replace.id} types={data.docTypes} replace={replace} onDone={done} />}
          {sharing && picked.length > 0 && <ShareBox picked={picked} docs={live} onDone={done} />}
          <table className="table" style={{ marginTop: 8 }}>
            <thead><tr><th style={{ width: 28 }} /><th>Paper</th><th>Type</th><th>Valid till</th><th>Added</th><th /></tr></thead>
            <tbody>
              {!listDocs.length && <tr><td colSpan={6} className="small-muted">No papers yet. "+ Add a paper" - the GST certificate, PAN card, MSME, incorporation, cancelled cheque.</td></tr>}
              {listDocs.map((d) => (
                <tr key={d.id} style={d.archived ? { opacity: 0.55 } : undefined}>
                  <td>{!d.archived && <input type="checkbox" aria-label={`Pick ${d.title}`} checked={picked.includes(d.id)} onChange={() => toggle(d.id)} />}</td>
                  <td><b>{d.title}</b><div className="small-muted">{[d.fileName, sizeOf(d.fileSize)].filter(Boolean).join(' · ')}{d.archived ? ' · archived' : ''}</div></td>
                  <td>{d.docType}</td>
                  <td>{d.expiryDate ? <span style={{ color: EXP_TONE[d.expiry] }}>{`${day(d.expiryDate)}${d.expiry && d.expiry !== 'Valid' ? ` · ${d.expiry}` : ''}`}</span> : '—'}</td>
                  <td>{day(d.createdAt)}<div className="small-muted">{d.uploadedByName || ''}</div></td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn btn-sm" onClick={() => openDoc(d.id).catch(() => setErr('Could not open that file.'))}>Open</button>{' '}
                    {!d.archived && <button type="button" className="btn btn-sm" onClick={() => { setReplace(d); setAdding(false); setFlash(''); }}>New copy</button>}{' '}
                    {d.archived
                      ? <button type="button" className="btn btn-sm" onClick={() => act(() => api.post(`/company-documents/${d.id}/archive?undo=1`))}>Bring back</button>
                      : <button type="button" className="btn btn-sm" title="Hide it: nobody can open it any more; the file is kept" onClick={() => { if (window.confirm(`Archive "${d.title}"? Nobody it was shared with can open it after this. The file is kept and "Bring back" undoes it.`)) act(() => api.post(`/company-documents/${d.id}/archive`)); }}>Archive</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h4 style={{ fontSize: 13, margin: '18px 0 6px', display: 'flex', alignItems: 'center', gap: 10 }}>
            Shared with
            {closedCount > 0 && <label className="small-muted" style={{ fontWeight: 400 }}><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show closed ({closedCount})</label>}
          </h4>
          <table className="table">
            <thead><tr><th>To</th><th>Papers</th><th>Shared</th><th>Opened</th><th>Status</th><th /></tr></thead>
            <tbody>
              {!shares.length && <tr><td colSpan={6} className="small-muted">Nothing shared yet.</td></tr>}
              {shares.map((s) => (
                <tr key={s.id}>
                  <td><b>{s.to}</b><div className="small-muted">{s.kind === 'LINK' ? 'Link' : 'Client portal'}</div></td>
                  <td>{s.docs.map((x) => x.title).join(', ')}</td>
                  <td>{day(s.createdAt)}<div className="small-muted">{s.sharedByName || ''}</div></td>
                  <td>{s.kind === 'LINK' ? `${s.opens} time${s.opens === 1 ? '' : 's'}${s.lastOpenedAt ? ` · last ${day(s.lastOpenedAt)}` : ''}` : '—'}</td>
                  <td>{s.revoked ? `Taken back ${day(s.revokedAt)}` : s.expired ? `Expired ${day(s.expiresAt)}` : (s.expiresAt ? `Open till ${day(s.expiresAt)}` : 'Open')}</td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {s.link && !s.revoked && !s.expired && <button type="button" className="btn btn-sm" onClick={() => { navigator.clipboard.writeText(s.link).then(() => setFlash('Link copied.')).catch(() => setFlash(s.link)); }}>Copy link</button>}{' '}
                    {!s.revoked && !s.expired && <button type="button" className="btn btn-sm" onClick={() => { if (window.confirm(s.kind === 'LINK' ? 'Close this link? It will stop opening.' : `Take back from ${s.to}? They will no longer see these papers.`)) act(() => api.post(`/company-documents/shares/${s.id}/revoke`)); }}>Take back</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </Modal>
  );
}

export default function CompanyDocsButton() {
  const [may, setMay] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => { api.get('/company-documents/access').then((r) => setMay(!!(r.data && r.data.canManage))).catch(() => setMay(false)); }, []);
  if (!may) return null;
  return (
    <>
      <button type="button" className="btn" title="Our GST, PAN, MSME … papers: share with any client or anyone by a link" onClick={() => setOpen(true)}>📎 Company documents</button>
      {open && <CompanyDocsModal onClose={() => setOpen(false)} />}
    </>
  );
}
