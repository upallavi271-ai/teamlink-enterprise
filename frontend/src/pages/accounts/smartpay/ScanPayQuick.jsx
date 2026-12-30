// SCAN & PAY right where the money is due (founder 2026-12-22: not on a separate page - at "Pending to pay" on the Dashboard and at each expense).
// 1) scan the receiver's UPI QR (camera or picture), 2) pay in the UPI app (the PIN is typed only there), 3) attach the payment proof and mark it Paid.
// Uses the existing calls only: the expense's proof + status, or the Pending-to-pay entry's proof + paid. Nothing is marked Paid without a proof file.
import { useEffect, useRef, useState } from 'react';
import api from '../../../api';
import Modal from '../../../components/Modal.jsx';
import QrScanner from './QrScanner.jsx';
import { parseUpiQr, appLinks } from '../../../utils/upiQr';
import { money2, todayIso } from '../../invoices/invFormat';
import { NEW_BILL, createBill } from './newBill';
import { qrOwner, useSavedQr, SavedQrCard, BankDoc } from './SavedQr.jsx';
import { useVendorDues, DuesList } from './VendorDues.jsx';
import './smartPay.css';

const NONE = 'none';

export default function ScanPayQuick({ heading, amount, billId, bills, pickBill, note, vendor, category, onClose, onDone }) {
  const [qr, setQr] = useState(null);
  const [pay, setPay] = useState(amount ? String(amount) : '');
  const [bill, setBill] = useState(billId || pickBill || (note && Number(amount) > 0 ? NEW_BILL : NONE));
  const [file, setFile] = useState(null);
  const [date, setDate] = useState(todayIso());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const [rescan, setRescan] = useState(false);
  const fromSaved = useRef(false); // the QR on screen is a saved one, so it goes when the owner changes
  const show = (text) => {
    const r = parseUpiQr(text);
    if (!r.ok) { setErr(r.error); return false; }
    setErr(''); setQr(r);
    if (r.amount) setPay(String(r.amount));
    return true;
  };
  // whose QR this is: the vendor / category of the expense or of the chosen bill, else the Pending-to-pay line's own words
  const picked = (bills || []).find((b) => b.id === bill);
  const owner = qrOwner(vendor || picked?.vendor, category || picked?.category, note?.text || heading);
  const [saved, saveQr] = useSavedQr(owner, (text) => {
    setRescan(false);
    if (text) { fromSaved.current = show(text); } else if (fromSaved.current) { fromSaved.current = false; setQr(null); }
  });
  const read = (text) => {
    if (!show(text)) return;
    fromSaved.current = false;
    setRescan(false);
    saveQr(text).catch((e) => setErr(e.response?.data?.error || 'The QR could not be saved for next time.'));
  };
  const [payee, setPayee] = useState(''); // the name read from the proof
  const [doc, setDoc] = useState(null); // the payee's bank details file: paying by bank needs no QR
  const canPay = !!qr || !!doc;
  const mode = qr ? 'UPI' : 'Bank Transfer';
  const n = Number(pay);
  // paying from a bill: everything pending for that vendor / category, paid oldest first on one proof
  const dues = useVendorDues(!note && billId ? owner : null, billId);
  const many = dues.bills.length > 1;
  useEffect(() => { if (many) setPay(String(dues.total)); }, [many, dues.total]);
  const covered = many ? dues.covered(n) : [];
  const leftOver = many ? Math.round((n - covered.reduce((s, b) => s + b.amount, 0)) * 100) / 100 : 0;
  const due = many ? dues.total : Number(amount) || 0;
  async function pickProof(f) {
    setFile(f); setPayee('');
    if (!f) return;
    const got = await dues.readProof(f);
    if (got.payee) setPayee(got.payee);
    if (!many) { dues.setRead(''); return; }
    const read = got.amount;
    if (read) { setPay(String(read)); setErr(''); }
    dues.setRead(read ? `The proof shows ₹${read}. Check the bills ticked above, then save.` : 'The amount could not be read from the proof - check the amount above.');
  }
  const links = qr && n > 0 ? appLinks({ upiId: qr.upiId, name: qr.name, amount: n, note: qr.note }) : [];

  async function save() {
    if (busy) return;
    if (!file) { setErr('Attach the payment proof (screenshot or receipt) first.'); return; }
    if (many && (!covered.length || Math.abs(leftOver) > 0.005)) { setErr(`The amount must cover whole bills: ₹${dues.nearest(n).join(' or ₹')}.`); return; }
    setBusy(true); setErr('');
    const fd = new FormData(); fd.append('file', file);
    if (many) {
      let done = 0;
      try {
        for (const b of covered) {
          await api.post(`/office-expenses/${b.id}/proof?keepStatus=1`, fd);
          await api.patch(`/office-expenses/${b.id}/status`, { action: 'mark_paid', paymentDate: date, paymentMode: mode });
          done += 1;
        }
        onDone(`${done} bill(s) marked paid, the proof is on each of them.`);
      } catch (e) {
        const why = e.response?.data?.error || 'Could not save - try again.';
        if (done) onDone(`${done} of ${covered.length} bill(s) were marked paid. The rest were not: ${why}`); else { setErr(why); setBusy(false); }
      }
      return;
    }
    try {
      let id = bill;
      if (id === NEW_BILL) { id = await createBill({ text: note.text, amount: n > 0 ? n : amount, date, dueDate: note.date, mode }); setBill(id); }
      if (id !== NONE) {
        await api.post(`/office-expenses/${id}/proof?keepStatus=1`, fd);
        await api.patch(`/office-expenses/${id}/status`, { action: 'mark_paid', paymentDate: date, paymentMode: mode });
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
          <button type="button" className="btn btn-primary" disabled={busy || !file || !canPay} onClick={save}>{busy ? 'Saving…' : 'I have paid - save proof'}</button>
        </>
      )}
    >
      <div data-testid="scan-pay-quick">
        {due > 0 && <div className="small-muted" style={{ marginBottom: 8 }}>{many ? `Pending for ${owner.name} (${dues.bills.length} bills)` : 'To pay'}: <b>{money2(due)}</b></div>}
        {many && <DuesList bills={dues.bills} covered={covered} leftOver={leftOver} />}
        <b>1. {saved && !rescan ? 'Scan this QR with your phone' : 'Scan the receiver\'s UPI QR'}</b>
        {saved && !rescan
          ? <SavedQrCard saved={saved} proofName={payee} amount={n > 0 ? n : 0} disabled={busy} onChange={() => setRescan(true)} />
          : (
            <div style={{ margin: '6px 0 12px' }}>
              <QrScanner onText={read} onError={setErr} disabled={busy} />
              <div className="small-muted" style={{ marginTop: 6 }}>It is saved for <b>{owner.name}</b> and shown here from next time.</div>
            </div>
          )}
        <BankDoc owner={owner} doc={doc} setDoc={setDoc} onError={setErr} />
        {canPay && (
          <>
            {qr && (<>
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
            </>)}
            {!qr && <label className="field" style={{ maxWidth: 200 }}><span>Amount ₹</span><input type="number" min="1" step="0.01" value={pay} onChange={(e) => setPay(e.target.value)} /></label>}
            <b>3. Attach the payment proof</b>
            <div style={{ display: 'grid', gap: 8, marginTop: 6 }}>
              <input type="file" accept=".doc,.docx,.pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" aria-label="Payment proof"
                onChange={(e) => { const f = e.target.files && e.target.files[0]; if (f && f.size > 5 * 1024 * 1024) { setErr(`${f.name} is larger than 5 MB.`); e.target.value = ''; setFile(null); } else { setErr(''); pickProof(f || null); } }} />
              {many && dues.read && <div className="small-muted">{dues.read}</div>}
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
