// Smart Scan & Pay -> one payment: its details, the audit trail, and whatever the person may do next.
// A payment becomes "Verified - paid" only through the Verify button (personal UPI) or the bank provider's answer (company bank).
import { useEffect, useState } from 'react';
import api from '../../../api';
import Modal from '../../../components/Modal.jsx';
import { appLinks } from '../../../utils/upiQr';
import { inr, todayIst, errMsg, STATUS_TONE } from './smartPayUi';

const FILE_OK = ['application/pdf', 'image/png', 'image/jpeg', 'image/webp'];

export async function openReceipt(id, download) {
  const r = await api.get(`/smart-pay/${id}/receipt${download ? '' : '?inline=1'}`, { responseType: 'blob' });
  const href = URL.createObjectURL(r.data);
  if (download) {
    const a = document.createElement('a'); a.href = href; a.download = `receipt-${id}`; document.body.appendChild(a); a.click(); a.remove();
  } else window.open(href, '_blank', 'noopener');
  setTimeout(() => URL.revokeObjectURL(href), 60000);
}

export default function PaymentModal({ id, meta, onClose, onChanged }) {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [ok, setOk] = useState('');
  const [busy, setBusy] = useState(false);
  const [txnRef, setTxnRef] = useState('');
  const [file, setFile] = useState(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [day, setDay] = useState(todayIst());
  const [mode, setMode] = useState(''); // '' | verify | reject | cancel | reimburse

  const load = () => api.get(`/smart-pay/${id}`).then((r) => { setD(r.data); setTxnRef((t) => t || r.data.payment.txnRef || ''); }).catch((e) => setErr(errMsg(e, 'Could not load this payment.')));
  useEffect(() => { load(); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  async function act(path, body, done) {
    if (busy) return;
    setBusy(true); setErr(''); setOk('');
    try {
      const r = await api.post(`/smart-pay/${id}/${path}`, body);
      setOk(r.data?.pending ? 'The bank has not confirmed it yet. It stays "Sent to bank" - check again in a few minutes.' : done);
      setMode(''); setReason(''); setNote(''); setFile(null);
      await load(); onChanged();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }

  function pick(f) {
    setErr('');
    if (!f) { setFile(null); return; }
    if (!FILE_OK.includes(f.type)) { setErr('The proof must be a PDF, PNG, JPG or WebP file.'); return; }
    if (f.size > 5 * 1024 * 1024) { setErr('The proof is larger than 5 MB.'); return; }
    setFile(f);
  }

  async function submitProof() {
    if (busy) return;
    if (!/^\d{12}$/.test(txnRef.trim())) { setErr('Enter the 12-digit UPI reference (UTR) shown in your UPI app after the payment.'); return; }
    if (!file && !d.payment.hasReceipt) { setErr('Upload the payment screenshot or receipt.'); return; }
    setBusy(true); setErr(''); setOk('');
    try {
      const fd = new FormData();
      fd.append('txnRef', txnRef.trim());
      if (file) fd.append('file', file);
      await api.post(`/smart-pay/${id}/submit`, fd);
      setOk('Reference and proof saved. An approver must verify it - it is not counted as paid until then.');
      setFile(null); await load(); onChanged();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }

  if (!d) return <Modal title="Payment" onClose={onClose}>{err ? <div className="notice red"><span>{err}</span></div> : <div className="small-muted">Loading…</div>}</Modal>;
  const p = d.payment;
  const approver = !!meta?.canApprove;
  const mine = String(p.createdById) === String(meta?.me?.id) || (p.payerUserId && String(p.payerUserId) === String(meta?.me?.id));
  const personal = p.method === 'PERSONAL_UPI';
  const links = d.upiLink ? appLinks({ upiId: p.upiId, name: p.receiverName, amount: p.amount, note: p.note }) : [];

  return (
    <Modal title={`${p.code} · ${p.receiverName}`} size="wide" onClose={() => !busy && onClose()}>
      <div className="sp-actions" style={{ marginBottom: 10 }}>
        <span className={`status ${STATUS_TONE[p.status] || ''}`}>{p.statusLabel}</span>
        <span className={`sp-tag${personal ? ' emp' : ''}`}>{personal ? 'Employee paid · reimbursable' : 'Company bank'}</span>
        {p.reimbursement && <span className="small-muted">{p.reimbursement}</span>}
      </div>
      <dl className="sp-kv">
        <dt>Receiver</dt><dd>{p.receiverName}</dd>
        <dt>UPI ID</dt><dd>{p.upiId}</dd>
        <dt>Amount</dt><dd><b>{inr(p.amount)}</b></dd>
        <dt>Description</dt><dd>{p.note || '—'}</dd>
        <dt>Category</dt><dd>{p.category}{p.vendorName ? ` · ${p.vendorName}` : ''}</dd>
        <dt>Payment date</dt><dd>{p.paymentDate}</dd>
        <dt>Method</dt><dd>{p.methodLabel}{p.bankAccountLabel ? ` · ${p.bankAccountLabel}` : ''}</dd>
        {personal && <><dt>Paid by</dt><dd>{p.payerName || '—'}</dd></>}
        <dt>Transaction ref</dt><dd>{p.txnRef || '—'}{p.txnRef ? <span className="small-muted"> ({p.txnRefSource === 'PROVIDER' ? 'from the bank provider' : 'entered by the payer'})</span> : null}</dd>
        {p.approvedByName && <><dt>Approved by</dt><dd>{p.approvedByName}</dd></>}
        {p.verifiedByName && <><dt>Verified by</dt><dd>{p.verifiedByName} · {p.verifyMethod === 'BANK_STATEMENT' ? 'found on the bank statement' : p.verifyMethod === 'PROVIDER_API' ? 'bank provider confirmation' : 'proof checked'}{p.verifyNote ? ` · ${p.verifyNote}` : ''}</dd></>}
        {p.failReason && <><dt>Reason</dt><dd>{p.failReason}</dd></>}
        {p.expenseCode && <><dt>Expense</dt><dd>{p.expenseCode} (Office & Expenses)</dd></>}
        <dt>Receipt</dt>
        <dd>{p.hasReceipt ? (
          <><button type="button" className="btn btn-sm" onClick={() => openReceipt(p.id, false).catch((e) => setErr(errMsg(e, 'Could not open the receipt.')))}>View</button>{' '}
            <button type="button" className="btn btn-sm" onClick={() => openReceipt(p.id, true).catch((e) => setErr(errMsg(e, 'Could not download.')))}>Download</button> <span className="small-muted">{p.receiptName}</span></>
        ) : 'None yet'}</dd>
      </dl>

      {err && <div className="notice red" style={{ marginTop: 10 }}><span>{err}</span></div>}
      {ok && <div className="notice" style={{ marginTop: 10 }}><span>{ok}</span></div>}

      {/* personal UPI: pay, then record the real reference + proof */}
      {personal && ['AWAITING_PAYMENT', 'AWAITING_VERIFICATION'].includes(p.status) && (
        <div style={{ marginTop: 14 }}>
          <h4 style={{ fontSize: 13, margin: '0 0 6px' }}>{p.status === 'AWAITING_PAYMENT' ? '1. Pay in the UPI app' : 'Payment reference'}</h4>
          {links.length > 0 && <div className="sp-apps" style={{ marginBottom: 8 }}>{links.map((l) => <a key={l.id} href={l.href} className="btn">{l.label}</a>)}</div>}
          <h4 style={{ fontSize: 13, margin: '10px 0 6px' }}>{p.status === 'AWAITING_PAYMENT' ? '2. After paying: the real reference and proof' : 'Change the reference or proof'}</h4>
          <div className="grid-2">
            <label className="field"><span>UPI reference / UTR (12 digits)</span><input inputMode="numeric" maxLength={12} value={txnRef} onChange={(e) => setTxnRef(e.target.value.replace(/\D/g, ''))} placeholder="e.g. 412345678901" /></label>
            <label className="field"><span>Payment screenshot / receipt (PDF, PNG, JPG - 5 MB)</span><input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/*" onChange={(e) => pick(e.target.files && e.target.files[0])} /></label>
          </div>
          <div className="sp-actions">
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submitProof}>{busy ? 'Saving…' : 'Save reference & proof'}</button>
            <button type="button" className="btn" disabled={busy} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>It did not go through / cancel</button>
          </div>
        </div>
      )}

      {/* verification (an approver who did not record / pay it) */}
      {personal && p.status === 'AWAITING_VERIFICATION' && (
        <div style={{ marginTop: 14 }}>
          <h4 style={{ fontSize: 13, margin: '0 0 6px' }}>Verification</h4>
          {!approver && <div className="small-muted">An approver (Super Admin, Admin or an Accountant with approve) must verify this payment.</div>}
          {approver && mine && <div className="notice amber"><span>You recorded or paid this, so another approver must verify it.</span></div>}
          {approver && !mine && (
            <>
              <div className="small-muted" style={{ marginBottom: 6 }}>Check the receipt above against the UPI reference. Best proof: the same reference on the imported bank statement.</div>
              <div className="sp-actions">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('verify', { method: 'BANK_STATEMENT' }, 'Verified against the bank statement. The expense was created and is marked to be reimbursed.')}>Verify with bank statement</button>
                <button type="button" className="btn" disabled={busy} onClick={() => setMode(mode === 'verify' ? '' : 'verify')}>Verify - I checked the proof</button>
                <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setMode(mode === 'reject' ? '' : 'reject')}>Reject</button>
              </div>
              {mode === 'verify' && (
                <div style={{ marginTop: 8 }}>
                  <label className="field"><span>What did you check? (required)</span><input value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Receipt shows UTR, amount and receiver match" /></label>
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('verify', { method: 'PROOF_CHECKED', note }, 'Verified. The expense was created and is marked to be reimbursed.')}>Confirm verified</button>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* company bank */}
      {!personal && p.status === 'PENDING_APPROVAL' && (
        <div style={{ marginTop: 14 }}>
          {!approver ? <div className="small-muted">Waiting for an approver (not the person who requested it).</div>
            : mine ? <div className="notice amber"><span>You requested this payment, so another approver must approve it.</span></div>
              : (
                <div className="sp-actions">
                  <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('approve', {}, 'Approved. It has not been sent to the bank yet.')}>Approve</button>
                  <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setMode(mode === 'reject' ? '' : 'reject')}>Reject</button>
                </div>
              )}
        </div>
      )}
      {!personal && p.status === 'APPROVED' && approver && (
        <div className="sp-actions" style={{ marginTop: 14 }}>
          {!meta?.provider?.enabled && <div className="notice amber" style={{ flex: 1 }}><span>The bank provider is not configured, so this cannot be sent.</span></div>}
          <button type="button" className="btn btn-primary" disabled={busy || !meta?.provider?.enabled} onClick={() => act('send', {}, 'Sent to the bank. It is shown as paid only after the bank provider confirms it.')}>Send to bank</button>
          <button type="button" className="btn" disabled={busy} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>Cancel</button>
        </div>
      )}
      {!personal && p.status === 'SENT' && (
        <div className="sp-actions" style={{ marginTop: 14 }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('refresh', {}, 'Status updated from the bank provider.')}>Check status with the bank</button>
          <span className="small-muted">{p.providerStatus ? `Provider says: ${p.providerStatus}` : 'Waiting for the bank'}</span>
        </div>
      )}
      {!personal && p.status === 'PENDING_APPROVAL' && (p.createdById === meta?.me?.id) && (
        <div className="sp-actions" style={{ marginTop: 8 }}><button type="button" className="btn" disabled={busy} onClick={() => setMode(mode === 'cancel' ? '' : 'cancel')}>Cancel request</button></div>
      )}

      {(mode === 'reject' || mode === 'cancel') && (
        <div style={{ marginTop: 10 }}>
          <label className="field"><span>{mode === 'reject' ? 'Why is it rejected? (required)' : 'Why is it cancelled? (required)'}</span><input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></label>
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy || reason.trim().length < 3}
            onClick={() => act(mode, mode === 'cancel' ? { reason, failed: personal && p.status === 'AWAITING_PAYMENT' } : { reason }, mode === 'reject' ? 'Rejected. Nothing was booked.' : 'Cancelled. Nothing was booked.')}
          >
            {mode === 'reject' ? 'Confirm reject' : 'Confirm cancel'}
          </button>
        </div>
      )}

      {/* reimbursement */}
      {personal && p.status === 'VERIFIED' && !p.reimbursedOn && approver && (
        <div style={{ marginTop: 14 }}>
          <h4 style={{ fontSize: 13, margin: '0 0 6px' }}>Reimbursement</h4>
          {mode !== 'reimburse'
            ? <button type="button" className="btn" disabled={busy} onClick={() => setMode('reimburse')}>Mark reimbursed to {p.payerName || 'the employee'}</button>
            : (
              <div className="sp-actions">
                <label className="field" style={{ margin: 0 }}><span>Date the money was sent back</span><input type="date" value={day} max={todayIst()} onChange={(e) => setDay(e.target.value)} /></label>
                <button type="button" className="btn btn-primary" disabled={busy} onClick={() => act('reimburse', { date: day }, 'Reimbursement recorded on the payment and on the expense.')}>Save</button>
              </div>
            )}
        </div>
      )}

      <h4 style={{ fontSize: 13, margin: '16px 0 6px' }}>History of this payment</h4>
      <ul className="sp-trail">
        {d.audit.length === 0 && <li className="small-muted">No steps recorded yet.</li>}
        {d.audit.map((a, i) => (
          <li key={i}><b>{a.action}</b>{a.reason ? ` - ${a.reason}` : ''}<div className="small-muted">{a.by || 'system'} · {new Date(a.at).toLocaleString('en-GB')}{a.to ? ` · ${a.to}` : ''}</div></li>
        ))}
      </ul>
    </Modal>
  );
}
