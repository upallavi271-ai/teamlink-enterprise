import { useEffect, useMemo, useState } from 'react';
import api from '../../api';

// CLIENT MEET LINKS (founder 2026-12-07: "okoka client ki okoka link ... link akkada display avvali, pakkana oka tab lo, so interview
// conduct chesey time, bde vallu aahh link ni copy cheskoni book cheskuntaru"). One standing interview link per client
// (backend utils/clientMeet.js): Copy it while booking; an online interview booked without a link gets it by itself.
// "Keep this link" saves the link the client's interviews used last; nothing is saved without a press.
const fmtDay = (v) => { if (!v) return ''; const d = new Date(v); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); };

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {
    try { const t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select(); const ok = document.execCommand('copy'); t.remove(); return ok; } catch { return false; }
  }
}

export default function ClientMeetLinks() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const [dept, setDept] = useState('');
  const [only, setOnly] = useState(''); // '' | 'with' | 'without'
  const [edit, setEdit] = useState(null); // { clientId, url }
  const [busy, setBusy] = useState('');
  const [note, setNote] = useState(null); // { ok, text }
  const [copied, setCopied] = useState('');

  const load = () => api.get('/ats/client-meet-links').then((r) => { setD(r.data); setErr(''); }).catch((e) => setErr(e.response?.data?.error || 'Could not load the client links.'));
  useEffect(() => { load(); }, []);

  const depts = useMemo(() => [...new Set((d?.rows || []).map((r) => r.department).filter(Boolean))].sort(), [d]);
  const rows = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return (d?.rows || []).filter((r) => (!dept || r.department === dept)
      && (!only || (only === 'with' ? !!r.url : !r.url))
      && (!words.length || words.every((w) => `${r.client} ${r.department || ''} ${r.url || ''}`.toLowerCase().includes(w))));
  }, [d, q, dept, only]);

  async function save(clientId, url) {
    setBusy(clientId); setNote(null);
    try {
      const r = await api.put(`/ats/client-meet-links/${encodeURIComponent(clientId)}`, { url });
      setNote({ ok: true, text: r.data.warning ? `${r.data.message} ${r.data.warning}` : r.data.message });
      setEdit(null);
      await load();
    } catch (e) { setNote({ ok: false, text: e.response?.data?.error || 'Could not save the link.' }); } finally { setBusy(''); }
  }
  async function copy(r) {
    if (await copyText(r.url)) { setCopied(r.clientId); setTimeout(() => setCopied((c) => (c === r.clientId ? '' : c)), 1800); }
  }

  if (err) return <div className="notice red">{err}</div>;
  if (!d) return <div className="small-muted" style={{ padding: 16 }}>Loading the client links…</div>;
  const total = d.rows.length;
  return (
    <section className="cml">
      <style>{`
        .cml-bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0 0 10px}
        .cml-bar input[type=search]{flex:1 1 240px;min-width:0;height:36px;padding:0 10px;border:1px solid var(--line,#dde3e1);border-radius:8px}
        .cml-bar select{height:36px;border:1px solid var(--line,#dde3e1);border-radius:8px;padding:0 8px;background:#fff}
        .cml-tbl{width:100%;border-collapse:collapse;background:#fff;border:1px solid var(--line,#dde3e1);border-radius:10px;overflow:hidden;table-layout:fixed}
        .cml-tbl th{font-size:12px;font-weight:700;color:var(--ink-soft,#56666e);text-align:left;padding:9px 12px;background:var(--paper,#f4f7f6);border-bottom:1px solid var(--line,#dde3e1)}
        .cml-tbl td{padding:9px 12px;border-bottom:1px solid var(--line,#eef1f0);vertical-align:middle;font-size:14px}
        .cml-tbl tr:last-child td{border-bottom:0}
        .cml-link{display:flex;gap:8px;align-items:center;min-width:0}
        .cml-link a{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
        .cml-none{color:var(--ink-soft,#56666e)}
        .cml-acts{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
        .cml-edit{display:flex;gap:6px;align-items:center}
        .cml-edit input{flex:1;min-width:0;height:32px;padding:0 8px;border:1px solid var(--line,#dde3e1);border-radius:6px}
        @media (max-width:760px){.cml-tbl,.cml-tbl tbody,.cml-tbl tr,.cml-tbl td{display:block;width:100%}.cml-tbl thead{display:none}.cml-tbl tr{border-bottom:1px solid var(--line,#dde3e1);padding:6px 0}.cml-tbl td{border:0;padding:4px 12px}.cml-acts{justify-content:flex-start}}
      `}</style>
      <p className="small-muted" style={{ margin: '0 0 10px' }}>
        One meeting link per client: copy it while booking. An online interview booked without a link gets its client&apos;s link by itself, and the first link a client&apos;s interview gets becomes its link. {d.withLink} of {total} clients have a link.
      </p>
      <div className="cml-bar">
        <input type="search" placeholder="Search client or link…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search clients" />
        {depts.length > 1 && (
          <select value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">
            <option value="">All departments</option>
            {depts.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
        )}
        <select value={only} onChange={(e) => setOnly(e.target.value)} aria-label="With or without a link">
          <option value="">With or without a link</option>
          <option value="with">{`With a link (${d.withLink})`}</option>
          <option value="without">{`No link yet (${total - d.withLink})`}</option>
        </select>
      </div>
      {note && <div className={`notice ${note.ok ? 'green' : 'red'}`} style={{ marginBottom: 10 }}>{note.text}</div>}
      <table className="cml-tbl">
        <colgroup><col style={{ width: '30%' }} /><col style={{ width: '13%' }} /><col /><col style={{ width: 230 }} /></colgroup>
        <thead><tr><th>Client</th><th>Department</th><th>Meeting link</th><th style={{ textAlign: 'right' }}>Actions</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.clientId}>
              <td><b>{r.client}</b>{r.inactive && <span className="small-muted"> · Inactive</span>}</td>
              <td className="small-muted">{r.department || '—'}</td>
              <td>
                {edit && edit.clientId === r.clientId ? (
                  <div className="cml-edit">
                    <input autoFocus value={edit.url} placeholder="https://meet.google.com/abc-defg-hij" onChange={(e) => setEdit({ ...edit, url: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') save(r.clientId, edit.url); if (e.key === 'Escape') setEdit(null); }} aria-label={`Meeting link for ${r.client}`} />
                  </div>
                ) : r.url ? (
                  <div className="cml-link">
                    <a href={r.url} target="_blank" rel="noreferrer" title={r.url}>{r.url.replace(/^https:\/\//, '')}</a>
                  </div>
                ) : r.lastUsed ? (
                  <div className="cml-none" title={r.lastUsed}>No link saved. Last used{r.lastUsedAt ? ` (${fmtDay(r.lastUsedAt)})` : ''}: {r.lastUsed.replace(/^https:\/\//, '')}</div>
                ) : <span className="cml-none">No link yet</span>}
                {r.url && r.byName && !(edit && edit.clientId === r.clientId) && <div className="small-muted" style={{ fontSize: 12 }}>{`Set by ${r.byName}${r.at ? ` · ${fmtDay(r.at)}` : ''}`}</div>}
              </td>
              <td>
                <div className="cml-acts">
                  {edit && edit.clientId === r.clientId ? (
                    <>
                      <button type="button" className="btn btn-sm btn-primary" disabled={busy === r.clientId} onClick={() => save(r.clientId, edit.url)}>{busy === r.clientId ? 'Saving…' : 'Save'}</button>
                      <button type="button" className="btn btn-sm" onClick={() => setEdit(null)}>Cancel</button>
                    </>
                  ) : (
                    <>
                      {r.url && <button type="button" className="btn btn-sm btn-primary" onClick={() => copy(r)}>{copied === r.clientId ? 'Copied ✓' : 'Copy link'}</button>}
                      {!r.url && r.lastUsed && d.mayEdit && <button type="button" className="btn btn-sm btn-primary" disabled={busy === r.clientId} onClick={() => save(r.clientId, r.lastUsed)}>Keep this link</button>}
                      {d.mayEdit && <button type="button" className="btn btn-sm" onClick={() => setEdit({ clientId: r.clientId, url: r.url || '' })}>{r.url ? 'Change' : 'Add link'}</button>}
                      {d.mayEdit && r.url && <button type="button" className="btn btn-sm" disabled={busy === r.clientId} onClick={() => { if (window.confirm(`Remove ${r.client}'s meeting link? Interviews already booked keep theirs.`)) save(r.clientId, ''); }}>Remove</button>}
                    </>
                  )}
                </div>
              </td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={4} className="cml-none">No client matches.</td></tr>}
        </tbody>
      </table>
    </section>
  );
}
