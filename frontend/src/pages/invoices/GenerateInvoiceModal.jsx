// "Generate invoices" (founder 2026-11-28): pick a client and a month, and the candidates who joined that month come in by
// themselves. Each line can be changed before anything is made - take it out, change the CTC or the amount before GST, switch
// GST and TDS on or off. Beside it: what of that month is already invoiced for the client, and whether it was sent.
// Each ticked line is raised through the same joining -> invoice path as "+ New join"
// (POST /invoices/joinings/:applicationId/raise); an amount typed over the fee is then saved with the invoice edit
// (PATCH /invoices/:id), so the server recalculates every figure.
import { useEffect, useMemo, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import Combo from '../../components/Combo.jsx';
import { money2, fmtD } from './invFormat';
import { sendInvoice } from './invoiceShare.js';

const monthOf = (d) => String(d || '').slice(0, 7);
const dayOf = (d) => String(d || '').slice(0, 10);
const lastDay = (m) => { const [y, mm] = m.split('-').map(Number); return `${m}-${String(new Date(Date.UTC(y, mm, 0)).getUTCDate()).padStart(2, '0')}`; };

export default function GenerateInvoiceModal({ rows = [], onClose, onDone, onView }) {
  const [joins, setJoins] = useState(null);
  const [loadErr, setLoadErr] = useState('');
  const [clientId, setClientId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const pickMonth = (m) => { setFrom(m ? `${m}-01` : ''); setTo(m ? lastDay(m) : ''); };
  const fromMonth = (m) => { setFrom(m ? `${m}-01` : ''); if (m && (!to || monthOf(to) < m)) setTo(lastDay(m)); };
  const toMonth = (m) => { setTo(m ? lastDay(m) : ''); if (m && (!from || monthOf(from) > m)) setFrom(`${m}-01`); };
  const [copy, setCopy] = useState('client'); // which client copy "View & send" opens: 'client' (total) or 'tds'
  const [edit, setEdit] = useState({}); // applicationId -> changes typed by the person
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState([]);

  const load = () => api.get('/invoices/joinings')
    .then((r) => setJoins(r.data.rows || []))
    .catch((e) => setLoadErr(e.response?.data?.error || 'The joinings could not be loaded.'));
  useEffect(() => { load(); }, []);

  const clients = useMemo(() => {
    const m = new Map();
    (joins || []).forEach((r) => { if (r.clientId) m.set(r.clientId, { name: r.client, waiting: (m.get(r.clientId)?.waiting || 0) + 1 }); });
    rows.forEach((r) => { if (r.clientId && !m.has(r.clientId)) m.set(r.clientId, { name: r.client, waiting: 0 }); });
    return [...m.entries()].sort((a, b) => b[1].waiting - a[1].waiting || String(a[1].name).localeCompare(String(b[1].name)));
  }, [joins, rows]);

  const months = useMemo(() => {
    const s = new Set();
    (joins || []).filter((r) => r.clientId === clientId).forEach((r) => { if (r.joiningDate) s.add(monthOf(r.joiningDate)); });
    rows.filter((r) => r.clientId === clientId).forEach((r) => { if (r.joiningDate) s.add(monthOf(r.joiningDate)); });
    return [...s].sort().reverse();
  }, [joins, rows, clientId]);
  useEffect(() => {
    if (!clientId) { pickMonth(''); return; }
    const waiting = (joins || []).filter((r) => r.clientId === clientId && r.joiningDate).map((r) => monthOf(r.joiningDate)).sort();
    pickMonth(waiting.pop() || months[0] || '');
    setReport([]);
  }, [clientId]); // eslint-disable-line react-hooks/exhaustive-deps

  const inPeriod = (r) => r.clientId === clientId && dayOf(r.joiningDate) >= from && dayOf(r.joiningDate) <= to;
  const ready = !!(clientId && from && to && from <= to);
  // a candidate dropped in the ATS is not offered for invoicing at all (founder 2026-11-30)
  const waiting = ready ? (joins || []).filter((r) => inPeriod(r) && !r.leftAfterJoining && r.joiningStatus !== 'Dropped') : [];
  const raised = ready ? rows.filter((r) => inPeriod(r) && r.status !== 'Cancelled') : [];

  const lineOf = (r) => {
    const e = edit[r.applicationId] || {};
    const ctc = e.ctc !== undefined ? e.ctc : (r.offeredCtc != null ? String(r.offeredCtc) : '');
    const fee = Number(r.feePercent);
    const fromCtc = Number(ctc) > 0 && fee > 0 ? Math.round((Number(ctc) * fee) / 100) : (r.billing != null ? r.billing : null);
    const amount = e.amount !== undefined ? e.amount : (fromCtc != null ? String(fromCtc) : '');
    const gst = e.gst !== undefined ? e.gst : Number(r.taxDefaults?.gstPercent ?? r.gstPercent) > 0;
    const tds = e.tds !== undefined ? e.tds : Number(r.taxDefaults?.tdsPercent ?? r.tdsPercent) > 0;
    const on = e.on !== undefined ? e.on : !r.leftAfterJoining && r.joiningStatus !== 'Dropped';
    const usualGst = Number(r.taxDefaults?.gstPercent ?? r.gstPercent) || 18;
    const usualTds = Number(r.taxDefaults?.tdsPercent ?? r.tdsPercent) || 10;
    const gstPct = e.gstPct !== undefined ? e.gstPct : String(usualGst);
    const tdsPct = e.tdsPct !== undefined ? e.tdsPct : String(usualTds);
    const a = Number(amount) || 0;
    const gstAmt = gst ? Math.round(a * (Number(gstPct) || 0)) / 100 : 0;
    const tdsAmt = tds ? Math.round(a * (Number(tdsPct) || 0)) / 100 : 0;
    const rateChanged = (gst && Number(gstPct) !== usualGst) || (tds && Number(tdsPct) !== usualTds);
    return { ctc, amount, gst, tds, on, gstPct, tdsPct, gstAmt, tdsAmt, rateChanged, receive: a + gstAmt - tdsAmt };
  };
  const set = (id, patch) => setEdit((s) => ({ ...s, [id]: { ...(s[id] || {}), ...patch } }));
  const picked = waiting.filter((r) => lineOf(r).on);
  const sums = picked.reduce((s, r) => { const l = lineOf(r); return { amount: s.amount + (Number(l.amount) || 0), gst: s.gst + l.gstAmt, tds: s.tds + l.tdsAmt }; }, { amount: 0, gst: 0, tds: 0 });
  const total = sums.amount + sums.gst;
  const done = raised.reduce((s, r) => ({ value: s.value + (Number(r.invoiceValue) || 0), gst: s.gst + (Number(r.gst) || 0), tds: s.tds + (Number(r.tds) || 0) }), { value: 0, gst: 0, tds: 0 });
  // Every candidate of this client in one press: a GST invoice, or a normal one without GST.
  const allGst = (on) => setEdit((s) => ({ ...s, ...Object.fromEntries(waiting.map((r) => [r.applicationId, { ...(s[r.applicationId] || {}), gst: on }])) }));
  const sentCount = raised.filter((r) => r.sentDate || r.sentVia).length;

  // "View invoice" and "Send to client": ONE sheet with every candidate invoiced for this client in the period.
  const sheet = raised.slice(0, 100);
  const viewAll = () => onView({ ids: sheet.map((r) => r.id), invoiceNumber: sheet[0].invoiceNumber, client: sheet[0].client, mode: copy, combined: true });
  const [sendDoc, setSendDoc] = useState(null); // the sheet being sent
  useEffect(() => { setSendDoc(null); }, [clientId, from, to]);
  const openSend = async () => {
    try {
      const r = await api.get('/invoices/group/document', { params: { ids: sheet.map((x) => x.id).join(','), combined: 1 } });
      setSendDoc(r.data);
    } catch (e) { window.alert(e.response?.data?.error || 'The invoice could not be opened.'); }
  };

  const generate = async () => {
    const bad = picked.find((r) => { const l = lineOf(r); return !(Number(l.ctc) > 0) || !(Number(l.amount) > 0); });
    if (bad) { window.alert(`${bad.name}: enter the annual CTC and the amount before GST.`); return; }
    const badRate = picked.find((r) => { const l = lineOf(r); return (l.gst && !(Number(l.gstPct) > 0)) || (l.tds && !(Number(l.tdsPct) > 0)); });
    if (badRate) { window.alert(`${badRate.name}: enter the GST / TDS percentage, or switch it off.`); return; }
    if (!window.confirm(`Generate ${picked.length} invoice(s): amount ${money2(sums.amount)} + GST ${money2(sums.gst)} = ${money2(total)}, TDS ${money2(sums.tds)}?`)) return;
    setBusy(true);
    const out = [];
    for (const r of picked) {
      const l = lineOf(r);
      try {
        const res = await api.post(`/invoices/joinings/${r.applicationId}/raise`, {
          offeredCtc: Number(l.ctc), joiningDate: r.joiningDate, gstApplicable: l.gst, tdsApplicable: l.tds,
        });
        if (Math.abs(Number(res.data.amount) - Number(l.amount)) > 0.5 || l.rateChanged) {
          await api.patch(`/invoices/${res.data.id}`, {
            amount: Number(l.amount), gstApplicable: l.gst, tdsApplicable: l.tds, ...(l.gst ? { gstPercent: Number(l.gstPct) } : {}), ...(l.tds ? { tdsPercent: Number(l.tdsPct) } : {}),
          });
        }
        out.push({ ok: true, text: `${r.name}: ${res.data.invoiceNumber} generated.` });
      } catch (e) { out.push({ ok: false, text: `${r.name}: ${e.response?.data?.error || 'could not be generated.'}` }); }
    }
    setReport(out);
    setEdit({});
    await load();
    setBusy(false);
    onDone();
  };

  return (
    <Modal
      title="Generate invoices"
      size="xwide"
      onClose={onClose}
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          {sheet.length > 0 && !sendDoc && (
            <>
              {onView && <button type="button" className="btn btn-primary" onClick={viewAll} title="One invoice sheet with every candidate of this client in the period">👁 View invoice ({sheet.length})</button>}
              <button type="button" className="btn btn-primary" onClick={openSend}>✉ Send to client</button>
            </>
          )}
          {sendDoc && (
            <>
              <span className="small-muted">Send to {sendDoc.client?.name}{sendDoc.client?.email ? ` · ${sendDoc.client.email}` : ' · no email saved'} (attach the PDF saved from View):</span>
              {['Email', 'WhatsApp', 'Share'].map((how) => <button key={how} type="button" className="btn btn-primary" onClick={() => sendInvoice(window, how, sendDoc, sheet.map((x) => x.id), () => { setSendDoc(null); onDone(); }, copy)}>{how}</button>)}
              <button type="button" className="btn" onClick={() => setSendDoc(null)}>Back</button>
            </>
          )}
          <button type="button" className="btn btn-gold" disabled={busy || !picked.length} onClick={generate}>{busy ? 'Generating…' : `Generate ${picked.length || ''} invoice${picked.length === 1 ? '' : 's'}`}</button>
        </>
      )}
    >
      {loadErr && <div className="notice red"><span>{loadErr}</span></div>}
      {!joins && !loadErr && <div className="small-muted">Loading the joinings…</div>}
      {joins && (
        <>
          <div className="inv-pickrow">
            <label className="field" style={{ flex: 2 }}>
              <span>Client</span>
              <Combo value={clientId} onChange={(e) => setClientId(e.target.value)}>
                <option value="">Choose a client…</option>
                {clients.map(([id, c]) => <option key={id} value={id}>{`${c.name}${c.waiting ? ` · ${c.waiting} waiting for an invoice` : ''}`}</option>)}
              </Combo>
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>From month</span>
              <input type="month" value={monthOf(from)} onChange={(e) => fromMonth(e.target.value)} disabled={!clientId} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>To month</span>
              <input type="month" value={monthOf(to)} onChange={(e) => toMonth(e.target.value)} disabled={!clientId} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Joined from</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} disabled={!clientId} />
            </label>
            <label className="field" style={{ flex: 1 }}>
              <span>Joined to</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} disabled={!clientId} />
            </label>
          </div>
          {report.length > 0 && (
            <div className="notice green" style={{ marginBottom: 10 }}>
              <span>{report.map((x) => <div key={x.text} style={x.ok ? undefined : { color: 'var(--red)' }}>{x.text}</div>)}</span>
            </div>
          )}
          {clientId && from && to && from > to && <div className="notice red"><span>“Joined from” is after “Joined to”.</span></div>}
          {ready && (
            <>
              <div className="notice" style={{ marginBottom: 10 }}>
                <span>
                  This period: <b>{raised.length}</b> already invoiced (<b>{sentCount}</b> sent, <b>{raised.length - sentCount}</b> not sent)
                  {' '}· <b>{waiting.length}</b> joined and not invoiced yet.
                </span>
              </div>
              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
                {waiting.length > 0 && (
                  <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                    <b>Invoice to this client:</b>
                    <button type="button" className={`btn btn-sm ${waiting.every((r) => lineOf(r).gst) ? 'btn-primary' : ''}`} onClick={() => allGst(true)}>With GST</button>
                    <button type="button" className={`btn btn-sm ${waiting.every((r) => !lineOf(r).gst) ? 'btn-primary' : ''}`} onClick={() => allGst(false)}>Normal (no GST)</button>
                  </span>
                )}
                <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <b>When sending, show:</b>
                  <select value={copy} onChange={(e) => setCopy(e.target.value)} style={{ padding: '4px 8px' }}>
                    <option value="client">Total amount only</option>
                    <option value="tds">Total with GST, TDS and net payable</option>
                  </select>
                </label>
              </div>
              <h4 style={{ fontSize: 12, color: 'var(--ink-soft)', margin: '0 0 8px' }}>TO BE INVOICED</h4>
              {!waiting.length ? <p className="small-muted">Nobody of this client who joined in this period is waiting for an invoice.</p> : (
                <div className="tbl-wrap">
                  <table>
                    <thead>
                      <tr><th>Include</th><th>Candidate</th><th>Joined</th><th>Annual CTC (₹)</th><th>Fee</th><th>Amount before GST (₹)</th><th>GST %</th><th>TDS %</th><th className="num">To receive</th></tr>
                    </thead>
                    <tbody>
                      {waiting.map((r) => {
                        const l = lineOf(r);
                        return (
                          <tr key={r.applicationId} style={l.on ? undefined : { opacity: 0.55 }}>
                            <td><input type="checkbox" aria-label={`Include ${r.name}`} checked={l.on} onChange={(e) => set(r.applicationId, { on: e.target.checked })} /></td>
                            <td><b>{r.name}</b>{(r.leftAfterJoining || r.joiningStatus === 'Dropped') && <div><span className="status priority-high">Dropped in the ATS</span></div>}</td>
                            <td style={{ whiteSpace: 'nowrap' }}>{fmtD(r.joiningDate)}</td>
                            <td><input type="number" min="0" style={{ width: 120 }} value={l.ctc} onChange={(e) => set(r.applicationId, { ctc: e.target.value, amount: undefined })} /></td>
                            <td>{r.feePercent != null ? `${r.feePercent}%` : '—'}</td>
                            <td><input type="number" min="0" step="0.01" style={{ width: 120 }} value={l.amount} onChange={(e) => set(r.applicationId, { amount: e.target.value })} /></td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <input type="checkbox" aria-label={`GST for ${r.name}`} checked={l.gst} onChange={(e) => set(r.applicationId, { gst: e.target.checked })} />{' '}
                              {l.gst ? <><input type="number" min="0" step="0.01" aria-label={`GST percent for ${r.name}`} style={{ width: 62 }} value={l.gstPct} onChange={(e) => set(r.applicationId, { gstPct: e.target.value })} />% · {money2(l.gstAmt)}</> : 'No GST'}
                            </td>
                            <td style={{ whiteSpace: 'nowrap' }}>
                              <input type="checkbox" aria-label={`TDS for ${r.name}`} checked={l.tds} onChange={(e) => set(r.applicationId, { tds: e.target.checked })} />{' '}
                              {l.tds ? <><input type="number" min="0" step="0.01" aria-label={`TDS percent for ${r.name}`} style={{ width: 62 }} value={l.tdsPct} onChange={(e) => set(r.applicationId, { tdsPct: e.target.value })} />% · {money2(l.tdsAmt)}</> : 'No TDS'}
                            </td>
                            <td className="num">{money2(l.receive)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
              {picked.length > 0 && (
                <p data-testid="gen-totals" style={{ margin: '10px 0 0' }}>
                  <b>{picked.length}</b> selected: amount <b>{money2(sums.amount)}</b> · GST <b>{money2(sums.gst)}</b> · total <b>{money2(total)}</b> · TDS <b>{money2(sums.tds)}</b> · to receive <b>{money2(total - sums.tds)}</b>
                </p>
              )}
              {raised.length > 0 && (
                <>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '16px 0 8px' }}>
                    <h4 style={{ fontSize: 12, color: 'var(--ink-soft)', margin: 0 }}>ALREADY INVOICED IN THIS PERIOD</h4>
                    <span className="small-muted">total {money2(done.value)} · GST {money2(done.gst)} · TDS {money2(done.tds)}</span>
                    <span style={{ flex: 1 }} />
                    {onView && <button type="button" className="btn btn-sm btn-gold" onClick={() => onView({ ids: raised.map((r) => r.id), invoiceNumber: raised[0].invoiceNumber, client: raised[0].client, mode: copy, combined: true })}>One sheet for all {raised.length}: view &amp; send</button>}
                  </div>
                  <div className="tbl-wrap">
                    <table>
                      <thead><tr><th>Invoice</th><th>Candidate</th><th className="num">Amount</th><th>GST</th><th>TDS</th><th>Sent to client?</th><th>Send</th></tr></thead>
                      <tbody>
                        {raised.map((r) => (
                          <tr key={r.id}>
                            <td className="inv-mono"><a href={`/invoices/${r.id}`} target="_blank" rel="noreferrer">{r.invoiceNumber || '—'}</a></td>
                            <td>{r.candidateName || '—'}</td>
                            <td className="num">{money2(r.invoiceValue)}</td>
                            <td>{r.gstApplicable ? `${r.gstPercent}%` : 'No'}</td>
                            <td>{r.tdsApplicable ? `${r.tdsPercent}%` : 'No'}</td>
                            <td>{r.sentDate || r.sentVia ? <span className="status priority-low">Sent{r.sentVia ? ` · ${r.sentVia}` : ''}{r.sentDate ? ` · ${fmtD(r.sentDate)}` : ''}</span> : <span className="status priority-high">Not sent</span>}</td>
                            <td>{onView && <button type="button" className="btn btn-sm" onClick={() => onView({ ids: [r.id], invoiceNumber: r.invoiceNumber, client: r.client, mode: copy })}>View &amp; send</button>}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}
    </Modal>
  );
}
