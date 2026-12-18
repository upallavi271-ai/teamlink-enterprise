import { useCallback, useEffect, useState } from 'react';
import api from '../../api';
import './clientPosts.css';
import ClientLoading from './ClientLoading.jsx'; // grey loading cards (2026-12-08)
import useReloadOnReturn from './useReloadOnReturn.js'; // read again when the app comes back after a while (2026-12-09)

// THE CLIENT LOGIN'S "MY ENQUIRIES" (2026-11-27): the enquiries TeamLink recorded for THEIR company, read only, and only where the team switched that on.
// Server: routes/portalPosts.js GET /leads -> marketing/clientLeads.js forClientLogin().
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const when = (iso) => { try { return iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }) : ''; } catch { return ''; } };
const TONE = { new: 'amber', contacted: 'blue', customer: 'green', lost: 'red' };
const thisMonth = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 7);
const monthWords = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const stepMonth = (m, by) => { const [y, mo] = m.split('-').map(Number); const t = new Date(Date.UTC(y, mo - 1 + by, 1)); return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}`; };

export default function ClientLeads() {
  const [month, setMonth] = useState(thisMonth());
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const load = useCallback(() => api.get('/portal/client/posts/leads', { params: { month } }).then((r) => { setD(r.data); setErr(''); }).catch((e) => setErr(errOf(e, 'Your enquiries could not be opened just now. Please try again.'))), [month]);
  useEffect(() => { load(); }, [load]);
  useReloadOnReturn(load);

  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-back" onClick={load}>Try again</button></div></div>;
  if (!d) return <ClientLoading label="Loading your enquiries…" />;
  const c = d.counts;
  return (
    <div className="cpx">
      <h1>My enquiries</h1>
      <div className="cpx-sub">{d.company}</div>
      {err ? <div className="cpx-msg err">{err}</div> : null}
      {!d.shared ? (
        <div className="cpx-card"><div className="cpx-body" style={{ textAlign: 'center', padding: '28px 14px' }}>
          <div className="cpx-empty-ico" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3 7l9 6 9-6" /></svg></div>
          <h3 className="cpx-title">Not shared yet</h3>
          <div className="cpx-meta">Ask your TeamLink contact to share your enquiry list.</div>
        </div></div>
      ) : (
        <>
          {/* the same ‹ month › steps as Home, and the numbers as boxes (2026-12-08; was a browser month box and small chips) */}
          <div className="cpx-month" role="group" aria-label="Month">
            <button type="button" className="cpx-step" aria-label="Previous month" disabled={month <= stepMonth(thisMonth(), -12)} onClick={() => setMonth(stepMonth(month, -1))}>‹</button>
            <b aria-live="polite">{monthWords(month)}</b>
            <button type="button" className="cpx-step" aria-label="Next month" disabled={month >= thisMonth()} onClick={() => setMonth(stepMonth(month, 1))}>›</button>
            {month !== thisMonth() ? <button type="button" className="cpx-link" onClick={() => setMonth(thisMonth())}>This month</button> : null}
          </div>
          <div className="cpx-tiles" role="group" aria-label="This month">
            {[[c.total, 'Enquiries'], [c.waiting, 'Not contacted'], [c.customers, 'Customers'], [c.callPresses, 'Call taps'], [c.whatsappPresses, 'WhatsApp taps']].map(([n, w]) => (
              <div key={w} className="cpx-tile static"><b>{n}</b><span>{w}</span></div>
            ))}
          </div>
          {!d.leads.length ? <div className="cpx-card"><div className="cpx-body cpx-meta">No enquiries in this month.</div></div> : (
            <div className="cpx-list">{d.leads.map((l) => (
              <div className="cpx-card" key={l.id}><div className="cpx-body">
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginBottom: 6 }}>
                  <span className={`cpx-chip ${TONE[l.status] || ''}`}>{l.statusWords}</span>
                  <span className="cpx-meta">{when(l.at)} · {l.sourceWords}{l.how === 'hand' ? ' · added by TeamLink' : ''}{l.times > 1 ? ` · ${l.times} times` : ''}</span>
                </div>
                <h3 className="cpx-title">{l.name || 'Name not given'}</h3>
                {l.phone || l.email ? <div className="cpx-meta">{[l.phone ? `+${l.phone}` : '', l.email || ''].filter(Boolean).join(' · ')}</div> : null}
                {l.message ? <p className="cpx-preview" style={{ whiteSpace: 'pre-wrap' }}>{l.message}</p> : null}
                {l.phone || l.email ? (
                  <div className="cpx-acts">
                    {l.phone ? <a className="cpx-act" href={`tel:+${l.phone}`}>Call</a> : null}
                    {l.phone ? <a className="cpx-act" href={`https://wa.me/${l.phone}`} target="_blank" rel="noopener noreferrer">WhatsApp</a> : null}
                    {l.email ? <a className="cpx-act" href={`mailto:${l.email}`}>Email</a> : null}
                  </div>
                ) : null}
              </div></div>
            ))}</div>
          )}
        </>
      )}
    </div>
  );
}
