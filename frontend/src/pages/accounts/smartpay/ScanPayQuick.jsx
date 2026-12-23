// SCAN & PAY right where the money is due (founder 2026-12-22: not on a separate page - at "Pending to pay" on the Dashboard and at each expense).
// 1) scan the receiver's UPI QR (camera or picture), 2) pay in the UPI app (the PIN is typed only there), 3) attach the payment proof and mark it Paid.
// Uses the existing calls only: the expense's proof + status, or the Pending-to-pay entry's proof + paid. Nothing is marked Paid without a proof file.
import { useState } from 'react';
import api from '../../../api';
import Modal from '../../../components/Modal.jsx';
import QrScanner from './QrScanner.jsx';
import { parseUpiQr, appLinks } from '../../../utils/upiQr';
import { money2, todayIso } from '../../invoices/invFormat';
import { NEW_BILL, createBill } from './newBill';
import './smartPay.css';

const NONE = 'none';

export default function ScanPayQuick({ heading, amount, billId, bills, pickBill, note, onClose, onDone }) {
  const [qr, setQr] = useState(null);
  const [pay, setPay] = useState(amount ? String(amount) : '');
  const [bill, setBill] = useState(billId || pickBill || (note && Number(amount) > 0 ? NEW_BILL : NONE));
  const [file, setFile] = useState(null);
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const read = (text) => {
    const r = parseUpiQr(text);
    if (!r.ok) { setErr(r.error); return; }
    setErr(''); setQr(r);
    if (r.amount) setPay(String(r.amount));
  };
  const n = Number(pay);
  const due = Number(amount) || 0;
  const links = qr && n > 0 ? appLinks({ upiId: qr.upiId, name: qr.name, amount: n, note: qr.note }) : [];

  async function save() {
    if (busy) return;
    if (!file) { setErr('Attach the payment proof (screenshot or receipt) first.'); return; }
    setBusy(true); setErr('');
    const fd = new FormData(); fd.append('file', file);
    try {
      let id = bill;
      if (id === NEW_BILL) { id = await createBill({ text: note.text, amount: n > 0 ? n : amount, date, dueDate: note.date, mode: 'UPI' }); setBill(id); }
      if (id !== NONE) {
        await api.post(`/office-expenses/${id}/proof?keepStatus=1`, fd);
        await api.patch(`/office-expenses/${id}/status`, { action: 'mark_paid', paymentDate: date, paymentMode: 'UPI' });
      } else if (note) {
        await api.post(`/dashboard-notes/${note.id}/proof`, fd);
      }
      if (note) await api.post(`/dashboard-notes/${note.id}/paid`, { paidOn: date });
      onDone(bill !== NONE ? 'Marked paid, proof attached on Office & Expenses.' : 'Marked paid, proof attached.');
    } catch (e) { setErr(e.response?.data?.error || 'Could not save - try again.'); setBusy(false); }
  }

  return (
    <Modal
      title={`Scan & Pay · ${heading}`}
      onClose={() => !busy && onClose()}
      footer={(
        <>
          <button type="button" className="btn" disabled={busy} onClick={onClose}>Close</button>
          <button type="button" className="btn btn-primary" disabled={busy || !file || !qr} onClick={save}>{busy ? 'Saving…' : 'I have paid - save proof'}</button>
        </>
      )}
    >
      <div data-testid="scan-pay-quick">
        {due > 0 && <div className="small-muted" style={{ marginBottom: 8 }}>To pay: <b>{money2(due)}</b></div>}
        <b>1. Scan the receiver&apos;s UPI QR</b>
        <div style={{ margin: '6px 0 12px' }}><QrScanner onText={read} onError={setErr} disabled={busy} /></div>
        {qr && (
          <>
            <b>2. Pay</b>
            <div style={{ margin: '6px 0 12px' }}>
              <div><b>{qr.name || 'Name not on the QR'}</b></div>
              <div className="small-muted" style={{ wordBreak: 'break-all' }}>{qr.upiId}</div>
              <label className="field" style={{ maxWidth: 200 }}><span>Amount ₹</span><input type="number" min="1" step="0.01" value={pay} onChange={(e) => setPay(e.target.value)} /></label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {links.map((l) => <a key={l.id} className="btn btn-sm" href={l.href}>{l.label}</a>)}
              </div>
              <div className="small-muted" style={{ marginTop: 6 }}>The UPI app opens on a phone. On a computer, scan the same QR with your phone and pay there.</div>
            </div>
            <b>3. Attach the payment proof</b>
            <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
              <input type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Payment proof"
                onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f && f.size > 5 * 1024 * 1024) { setErr(`${f.name} is larger than 5 MB.`); e.target.value = ''; setFile(null); } else { setErr(''); setFile(f || null); } }} />
              <label className="field" style={{ maxWidth: 200 }}><span>Date paid</span><input type="date" value={date} max={todayIso()} onChange={(e) => setDate(e.target.value)} /></label>
              {bills && (
                <label className="field"><span>Office &amp; Expenses bill</span>
                  <select value={bill} onChange={(e) => setBill(e.target.value)}>
                    {due > 0 && <option value={NEW_BILL}>Add it to Office &amp; Expenses (new bill)</option>}
                    <option value={NONE}>Do not add to Office &amp; Expenses (keep the proof here)</option>
                    {bills.map((b) => <option key={b.id} value={b.id}>{b.expenseCode} · {b.vendor || b.category} · {money2(b.net)}</option>)}
                  </select>
                </label>
              )}
            </div>
          </>
        )}
        {err && <div className="notice red" style={{ marginTop: 8 }}><span>{err}</span></div>}
      </div>
    </Modal>
  );
}
