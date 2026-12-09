import { useCallback, useEffect, useRef, useState } from 'react';
import api from '../../api';
import './clientPosts.css';
import ClientLoading from './ClientLoading.jsx'; // grey loading cards (2026-12-08)
import useReloadOnReturn from './useReloadOnReturn.js'; // read again when the app comes back after a while (2026-12-09)

// THE CLIENT LOGIN'S "REPORTS" (2026-12-08): the monthly reports TeamLink shared with THEIR company, read only. Only a copy the team shared with "Share with client"
// (AI Marketing > Client plans > Monthly report) shows here. Server: routes/portalPosts.js GET /reports, /reports/:rid -> marketing/monthlyReport.js.
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const day = (iso) => { try { return iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''; } catch { return ''; } };

export default function ClientReports() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState('');
  const frame = useRef(null);
  const load = useCallback(() => api.get('/portal/client/posts/reports').then((r) => { setD(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Your reports could not be opened just now. Please try again.'))), []);
  useEffect(() => { load(); }, [load]);
  useReloadOnReturn(load);
  const show = async (id) => { setBusy(id); try { const r = await api.get(`/portal/client/posts/reports/${encodeURIComponent(id)}`); setOpen(r.data); setErr(''); window.scrollTo(0, 0); } catch (e) { setErr(errOf(e, 'That report could not be opened.')); } finally { setBusy(''); } };
  const print = () => { try { const w = frame.current.contentWindow; w.focus(); w.print(); } catch { setErr('Printing is not available here.'); } };

  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-back" onClick={load}>Try again</button></div></div>;
  if (!d) return <ClientLoading label="Loading your reports…" />;
  if (open) {
    return (
      <div className="cpx">
        <button type="button" className="cpx-back" onClick={() => setOpen(null)}>← Reports</button>
        <h1>{open.monthWords}</h1>
        <div className="cpx-sub">{d.company} · Shared {day(open.sharedAt)}</div>
        {err ? <div className="cpx-msg err">{err}</div> : null}
        <iframe ref={frame} title={`${open.monthWords} report`} srcDoc={open.html} sandbox="allow-same-origin allow-modals" style={{ width: '100%', height: '75vh', border: '1px solid #e2e8f0', borderRadius: 10, background: '#fff' }} />
        <div style={{ marginTop: 10 }}><button type="button" className="cpx-btn" onClick={print}>Print or save as PDF</button></div>
      </div>
    );
  }
  return (
    <div className="cpx">
      <h1>Reports</h1>
      <div className="cpx-sub">{d.company}</div>
      {err ? <div className="cpx-msg err">{err}</div> : null}
      {!d.items.length ? (
        <div className="cpx-card"><div className="cpx-body" style={{ textAlign: 'center', padding: '28px 14px' }}>
          <h3 className="cpx-title">No report yet</h3>
          <div className="cpx-meta">Your monthly report shows here once TeamLink shares it.</div>
        </div></div>
      ) : (
        <div className="cpx-rows">{d.items.map((r) => (
          <button type="button" className="cpx-row" key={r.id} disabled={!!busy} onClick={() => show(r.id)} style={{ width: '100%', textAlign: 'left', font: 'inherit', cursor: 'pointer' }}>
            <span className="cpx-row-thumb" aria-hidden="true">📄</span>
            <span className="cpx-row-main">
              <b className="cpx-row-title">{r.monthWords}</b>
              <span className="cpx-meta">{busy === r.id ? 'Opening…' : `Shared ${day(r.sharedAt)}`}</span>
            </span>
            <span className="cpx-row-go" aria-hidden="true">›</span>
          </button>
        ))}</div>
      )}
    </div>
  );
}
