// Smart Scan & Pay -> "Scan & Pay": scan (or upload) a UPI QR -> check it -> CONFIRM SCREEN -> then, and only then, a UPI app opens
// (personal UPI) or the payment goes for approval (company bank). Nothing is paid or booked here: see PaymentModal for verification.
import { useEffect, useRef, useState } from 'react';
import api from '../../../api';
import { Panel, PanelHead } from '../../../components/proto.jsx';
import QrScanner from './QrScanner.jsx';
import { parseUpiQr, appLinks } from '../../../utils/upiQr';
import { inr, todayIst, errMsg, newKey, METHODS } from './smartPayUi';

export default function ScanPay({ meta, onCreated, onOpen }) {
  const [stage, setStage] = useState('scan'); // scan | confirm | done
  const [err, setErr] = useState('');
  const [qr, setQr] = useState(null);
  const [raw, setRaw] = useState('');
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null); // { payment, upiLink, duplicate }
  const key = useRef(newKey());
  const providerOn = !!meta?.provider?.enabled;
  // the saved QRs (founder 2026-12-29): pick a vendor / category and its QR comes, nothing to scan
  const [savedList, setSavedList] = useState([]);
  useEffect(() => { if (stage === 'scan') api.get('/saved-qr').then((r) => setSavedList(r.data.list || [])).catch(() => {}); }, [stage]);
  async function pickSaved(i) {
    const x = savedList[Number(i)];
    if (!x) return;
    try {
      const r = await api.get('/saved-qr', { params: { kind: x.kind, name: x.name } });
      const v = x.kind === 'vendor' ? (meta?.vendors || []).find((y) => y.name.trim().toLowerCase() === x.name.toLowerCase()) : null;
      const c = x.kind === 'category' ? (meta?.categories || []).find((y) => y.toLowerCase() === x.name.toLowerCase()) : null;
      onText(r.data.saved.raw, { vendorId: v?.id || '', category: c || '' });
    } catch (e) { setErr(errMsg(e, 'The saved QR could not be opened.')); }
  }

  function reset() { setStage('scan'); setErr(''); setQr(null); setRaw(''); setF({}); setDone(null); key.current = newKey(); }

  function onText(text, preset) {
    setErr('');
    const r = parseUpiQr(text);
    if (!r.ok) { setErr(r.error); return; }
    setQr(r); setRaw(text);
    setF({
      amount: r.amount != null ? String(r.amount) : '', note: r.note || '', category: '', method: 'PERSONAL_UPI', paymentDate: todayIst(), vendorId: '', payerName: meta?.me?.name || '', billNumber: '', vendorGstin: '', ...(preset && preset.vendorId !== undefined ? preset : {}), receiverName: r.name || '', more: false, again: false,
    });
    key.current = newKey();
    setStage('confirm');
  }

  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  const company = f.method === 'COMPANY_BANK';

  async function confirm() {
    if (busy) return;
    setErr('');
    if (!String(f.receiverName || '').trim()) return setErr('The QR has no receiver name. Type who is being paid.');
    if (!(Number(f.amount) > 0)) return setErr('Enter the amount to pay.');
    if (!f.category) return setErr('Choose the expense category.');
    if (!f.paymentDate || f.paymentDate > todayIst()) return setErr('Payment date cannot be empty or in the future.');
    setBusy(true);
    try {
      const r = await api.post('/smart-pay', {
        idempotencyKey: key.current, qrRaw: raw, upiId: qr.upiId, receiverName: f.receiverName, amount: Number(f.amount), note: f.note, category: f.category, method: f.method, paymentDate: f.paymentDate, vendorId: f.vendorId || undefined, payerName: company ? undefined : f.payerName, billNumber: f.billNumber, vendorGstin: f.vendorGstin, allowDuplicate: f.again || undefined,
      });
      setDone(r.data); setStage('done'); onCreated();
    } catch (e) {
      const d = e.response?.data;
      if (d?.code === 'DUPLICATE') setErr(`${d.error}`); else setErr(errMsg(e, 'The payment could not be created.'));
      if (d?.code === 'DUPLICATE') set('dupe', true);
    } finally { setBusy(false); }
  }

  if (stage === 'scan') {
    return (
      <div className="sp-wrap">
        <Panel>
          <PanelHead title="Scan a UPI QR" />
          <div style={{ padding: '4px 16px 16px' }}>
            <p className="small-muted" style={{ marginTop: 0 }}>Scan the receiver&apos;s UPI QR with the camera, or upload a picture of it. You will check every detail on the next screen before anything is paid.</p>
            {err && <div className="notice red" style={{ marginBottom: 10 }}><span>{err}</span></div>}
            {savedList.length > 0 && (
              <label className="field" style={{ maxWidth: 360 }}><span>Pay a saved vendor / category</span>
                <select value="" onChange={(e) => pickSaved(e.target.value)}>
                  <option value="">Choose…</option>
                  {savedList.map((x, i) => <option key={`${x.kind}:${x.name}`} value={i}>{x.name} · {x.upiId}</option>)}
                </select>
              </label>
            )}
            <QrScanner onText={onText} onError={setErr} />
            <p className="small-muted" style={{ marginBottom: 0 }}>TeamLink never asks for or stores a UPI PIN or a bank password. The PIN is typed only inside your UPI app.</p>
          </div>
        </Panel>
      </div>
    );
  }

  if (stage === 'confirm') {
    return (
      <Panel>
        <PanelHead title="Confirm payment details">
          <button type="button" className="btn btn-sm" onClick={reset} disabled={busy}>Scan another</button>
        </PanelHead>
        <div style={{ padding: '4px 16px 16px' }}>
          <div className="notice amber" style={{ marginBottom: 10 }}><span>Check the receiver and the amount. Nothing has been paid yet - a UPI app opens only after you confirm.</span></div>
          <div className="grid-2">
            <label className="field"><span>Receiver name</span><input value={f.receiverName} readOnly={!!qr.name} onChange={(e) => set('receiverName', e.target.value)} /></label>
            <label className="field"><span>UPI ID</span><input value={qr.upiId} readOnly /></label>
            <label className="field"><span>Amount (₹){qr.amount != null ? ' - fixed in the QR' : ''}</span><input inputMode="decimal" value={f.amount} readOnly={qr.amount != null} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} /></label>
            <label className="field"><span>Payment date</span><input type="date" value={f.paymentDate} max={todayIst()} onChange={(e) => set('paymentDate', e.target.value)} /></label>
            <label className="field" style={{ gridColumn: '1 / -1' }}><span>Description</span><input value={f.note} maxLength={80} onChange={(e) => set('note', e.target.value)} placeholder="What is this payment for?" /></label>
            <label className="field"><span>Expense category</span>
              <select value={f.category} onChange={(e) => set('category', e.target.value)}>
                <option value="">Choose a category…</option>
                {(meta?.categories || []).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="field"><span>Vendor (optional)</span>
              <select value={f.vendorId} onChange={(e) => set('vendorId', e.target.value)}>
                <option value="">Not in the vendor list</option>
                {(meta?.vendors || []).map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </label>
          </div>
          <div className="field">
            <span>Payment method</span>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '6px 0', cursor: 'pointer' }}>
              <input type="radio" name="sp-method" checked={f.method === 'PERSONAL_UPI'} onChange={() => set('method', 'PERSONAL_UPI')} />
              <span><b>Personal UPI</b> <span className="sp-tag emp">employee paid · reimbursable</span><div className="small-muted">An employee pays from their own UPI app and uploads the proof. It is booked as an expense only after an approver verifies it.</div></span>
            </label>
            <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', margin: '6px 0', cursor: providerOn ? 'pointer' : 'not-allowed', opacity: providerOn ? 1 : 0.6 }}>
              <input type="radio" name="sp-method" disabled={!providerOn} checked={f.method === 'COMPANY_BANK'} onChange={() => set('method', 'COMPANY_BANK')} />
              <span><b>Company bank account</b> <span className="sp-tag">needs approval</span>
                <div className="small-muted">{providerOn ? `Paid from ${meta.provider.accountLabel} through the authorised bank provider, after an approver approves.` : 'Not switched on: no authorised bank / payment provider is connected yet.'}</div></span>
            </label>
          </div>
          {!company && (
            <label className="field"><span>Paid by (employee)</span><input value={f.payerName} maxLength={60} onChange={(e) => set('payerName', e.target.value)} /></label>
          )}
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => set('more', !f.more)}>{f.more ? '− Hide' : '+ Add'} GST invoice details (optional)</button>
          {f.more && (
            <div className="grid-2" style={{ marginTop: 8 }}>
              <label className="field"><span>Vendor bill / invoice no.</span><input value={f.billNumber} maxLength={60} onChange={(e) => set('billNumber', e.target.value)} /></label>
              <label className="field"><span>Vendor GSTIN</span><input value={f.vendorGstin} maxLength={15} onChange={(e) => set('vendorGstin', e.target.value.toUpperCase())} /></label>
            </div>
          )}
          {err && <div className="notice red" style={{ marginTop: 10 }}><span>{err}</span></div>}
          {f.dupe && (
            <label style={{ display: 'flex', gap: 8, margin: '8px 0', alignItems: 'center' }}>
              <input type="checkbox" checked={!!f.again} onChange={(e) => set('again', e.target.checked)} /> This is a second, separate payment - pay again
            </label>
          )}
          <div className="sp-actions" style={{ marginTop: 12 }}>
            <button type="button" className="btn btn-primary" disabled={busy || (f.dupe && !f.again)} onClick={confirm}>
              {busy ? 'Please wait…' : (company ? 'Confirm & send for approval' : 'Confirm & continue to UPI app')}
            </button>
            <button type="button" className="btn" disabled={busy} onClick={reset}>Cancel</button>
          </div>
        </div>
      </Panel>
    );
  }

  // stage === 'done'
  const p = done.payment;
  const links = done.upiLink ? appLinks({ upiId: p.upiId, name: p.receiverName, amount: p.amount, note: p.note }) : [];
  return (
    <Panel>
      <PanelHead title={company ? 'Sent for approval' : 'Pay in your UPI app'} />
      <div style={{ padding: '4px 16px 16px' }}>
        {done.duplicate && <div className="notice amber" style={{ marginBottom: 10 }}><span>This payment was already created ({p.code}) - nothing new was added.</span></div>}
        <dl className="sp-kv">
          <dt>Payment ID</dt><dd><b>{p.code}</b> · {p.statusLabel}</dd>
          <dt>Receiver</dt><dd>{p.receiverName} · {p.upiId}</dd>
          <dt>Amount</dt><dd><b>{inr(p.amount)}</b> · {p.category} · {p.paymentDate}</dd>
          <dt>Method</dt><dd>{METHODS[p.method]}</dd>
        </dl>
        {p.method === 'COMPANY_BANK' ? (
          <div className="notice" style={{ marginTop: 10 }}><span>An approver (not the person who requested it) must approve it, then send it to the bank. It is shown as paid only when the bank provider confirms it.</span></div>
        ) : (
          <>
            <div className="notice amber" style={{ margin: '10px 0' }}><span>Open your UPI app, check the receiver and amount there, and pay with your PIN. Then come back and record the UPI reference and proof - <b>this payment is not counted as paid until an approver verifies it.</b></span></div>
            <div className="sp-apps">
              {links.map((l) => <a key={l.id} href={l.href} className={`btn${l.id === 'any' ? ' btn-primary' : ''}`}>{l.label}</a>)}
            </div>
            {links.length === 1 && <div className="small-muted" style={{ marginTop: 6 }}>On a computer, open this page on your phone, or copy the link: <code style={{ overflowWrap: 'anywhere' }}>{done.upiLink}</code></div>}
          </>
        )}
        <div className="sp-actions" style={{ marginTop: 12 }}>
          <button type="button" className="btn btn-primary" onClick={() => onOpen(p.id)}>{company ? 'Open payment' : 'I have paid - record reference & proof'}</button>
          <button type="button" className="btn" onClick={reset}>Scan another</button>
        </div>
      </div>
    </Panel>
  );
}
