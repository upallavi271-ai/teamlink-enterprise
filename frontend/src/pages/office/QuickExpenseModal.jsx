// "+ New Expense" (one-page spec 10) and its Edit (spec 13) — the CLEAN modal.
// Required: date, category, description, vendor / paid to, payment mode and
// amount. Optional: GST %, bill / invoice number, the bill file, status (new
// only) and notes. GST Amount = Amount × GST % and Total = Amount + GST are
// worked out as you type, and so is the TDS we cut (on the amount before GST;
// founder 2026-12-01) with what is left to pay. The Expense ID, Added By and Created At are the
// server's. The older full form (ExpenseModal.jsx) is still one press away —
// "Edit (full details)" — for HSN, GST treatment and the rest.
//
// ONE SCROLLING PAGE: the sections sit one below the other under their own
// headings, a field is checked when you leave it, and Save takes you to the
// first field that still needs fixing. The action bar (Cancel / Save) stays
// on screen (onepage.css .oe-qx .modal-foot). "+ Add Vendor" beside the
// Vendor box adds a vendor without leaving the form and picks it.
import { useEffect, useMemo, useRef, useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import Combo from '../../components/Combo.jsx';
import { APPROVAL, ApprovalBadge } from './approval.jsx';
import { money2, todayIso, fmtD, isSender } from './officeUtil';
import { FormSection, useJumpToInvalid } from './FormSections.jsx';
import AddVendorModal from './AddVendorModal.jsx';

export const NEW_MODES = ['Bank Transfer', 'UPI', 'Cash', 'Credit Card', 'Debit Card', 'Cheque', 'Other'];
const GST_RATES = [0, 5, 12, 18, 28];
const TDS_RATES = [0, 0.1, 1, 2, 5, 10, 20];
// Spec 11: PDF, JPG, JPEG, PNG. The server (utils/attachments.js) checks the
// file's first bytes as well and takes up to 5 MB.
const BILL_TYPES = ['application/pdf', 'image/png', 'image/jpeg', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword'];
const BILL_EXT = /\.(docx?|pdf|png|jpe?g)$/i;
const BILL_MAX = 5 * 1024 * 1024;
const r2 = (n) => Math.round(n * 100) / 100;

const when = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return String(v);
  return `${fmtD(d.toISOString().slice(0, 10))}, ${d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}`;
};

function fromRow(r) {
  return {
    expenseDate: r.expenseDate || todayIso(),
    dueDate: r.dueDate || '',
    category: r.category || '',
    description: r.description || '',
    vendor: r.vendor || '',
    paymentMode: r.paymentMode || '',
    amount: r.base != null ? String(r.base) : '',
    gstPct: String(r.gstRate ?? 0),
    tdsPct: String(Number(r.tds || 0) > 0 ? (r.tdsRate || 0) : 0),
    billNumber: r.billNumber || '',
    notes: r.remarks || r.notes || '',
    status: r.approvalStatus || r.status || 'PENDING',
    reason: '',
    howOften: r.frequency === 'This Month' ? 'thismonth' : r.frequency === 'Yearly' ? 'yearly' : r.frequency === 'One-Time' || r.frequency === 'One-time' || r.recurring === false ? 'once' : (r.frequency && r.frequency !== 'Monthly' ? 'other' : 'monthly'),
    paidByPerson: r.paidByPerson || '',
    returned: !!r.personSettledOn,
    returnedOn: r.personSettledOn || '',
  };
}
const BLANK = () => ({
  expenseDate: todayIso(), dueDate: '', category: '', description: '', vendor: '', paymentMode: '', amount: '', gstPct: '0', tdsPct: '0',
  billNumber: '', notes: '', status: 'PENDING', reason: '', howOften: 'once', paidByPerson: '', returned: false, returnedOn: '',
});

export default function QuickExpenseModal({
  row, access, options, onClose, onSaved, onOpenFull, preset,
}) {
  const editing = !!row;
  const acc = access || {};
  // a table row carries the status as `status`, the opened record as `approvalStatus`: either way a Paid bill is a correction
  const status = editing ? (row.approvalStatus || row.status || 'PENDING') : 'PENDING';
  // Editing is for a Pending expense; Super Admin / Admin may correct a
  // later one with a reason (the API's rule — routes/office.js).
  const overriding = editing && status !== 'PENDING';
  const [f, setF] = useState(() => (editing ? fromRow(row) : { ...BLANK(), ...(preset || {}) }));
  const [cats, setCats] = useState(options?.categories || []);
  const [file, setFile] = useState(null);
  const [tried, setTried] = useState(false);
  const [err, setErr] = useState('');
  const [dup, setDup] = useState(null);
  const [busy, setBusy] = useState(false);
  const [savedId, setSavedId] = useState(editing ? row.id : null);
  const [touched, setTouched] = useState({});
  const [addVendor, setAddVendor] = useState(null); // null | { name } while Add Vendor is open
  const [masterVendors, setMasterVendors] = useState([]);
  const fileRef = useRef(null);
  const formRef = useRef(null);
  const jump = useJumpToInvalid(formRef);

  // The live category list (the 13 of the spec plus every one in use).
  useEffect(() => {
    api.get('/office-expenses/categories').then((r) => {
      const names = r.data.map((c) => c.name);
      setCats((cur) => [...new Set([...names, ...cur, 'Others'])].sort((a, b) => a.localeCompare(b)));
    }).catch(() => {});
  }, []);

  // The vendor master (GET /office-expenses/vendors) joins the vendors already
  // on bills, so a vendor added with "+ Add Vendor" is in the list at once.
  useEffect(() => {
    api.get('/office-expenses/vendors').then((r) => setMasterVendors(r.data.map((v) => v.name))).catch(() => {});
  }, []);

  const set = (k) => (e) => { const v = e && e.target ? e.target.value : e; setF((cur) => ({ ...cur, [k]: v })); setDup(null); };

  // 'Others' (fruits, flowers and the like): who was paid is not asked - the description says it, and 'Paid by' names whose money.
  const others = f.category.trim() === 'Others';
  const amount = Number(f.amount);
  const gstPct = Number(f.gstPct) || 0;
  const gstAmt = Number.isFinite(amount) && amount > 0 ? r2((amount * gstPct) / 100) : 0;
  const total = Number.isFinite(amount) && amount > 0 ? r2(amount + gstAmt) : 0;
  // Editing without touching the money keeps the bill's own stored amounts.
  const moneyTouched = !editing || String(r2(amount)) !== String(r2(Number(row.base) || 0)) || gstPct !== Number(row.gstRate || 0);
  const shownGst = moneyTouched ? gstAmt : Number(row.gst || 0);
  const shownTotal = moneyTouched ? total : r2(Number(row.base || 0) + Number(row.gst || 0));
  // TDS we cut: on the amount before GST. Left as stored until the amount or the rate is changed.
  const tdsPct = Number(f.tdsPct) || 0;
  const tdsTouched = editing ? tdsPct !== Number(fromRow(row).tdsPct) : tdsPct > 0;
  const base = moneyTouched ? (amount > 0 ? amount : 0) : Number(row.base || 0);
  const shownTds = tdsTouched || (moneyTouched && tdsPct > 0) ? r2((base * tdsPct) / 100) : (editing ? Number(row.tds || 0) : 0);

  const errors = useMemo(() => {
    const e = {};
    if (!/^\d{4}-\d{2}-\d{2}$/.test(f.expenseDate)) e.expenseDate = 'Pick the expense date';
    if (!(amount > 0)) e.amount = 'Amount must be more than zero';
    else if (amount > 100000000) e.amount = 'That amount looks too large';
    if (!(gstPct >= 0 && gstPct <= 100)) e.gstPct = 'GST % is 0 to 100';
    if (overriding && !f.reason.trim()) e.reason = 'Say why this expense is being corrected';
    return e;
  }, [f, amount, gstPct, overriding]);
  const bad = (k) => (tried || touched[k]) && errors[k];
  // Checked on leaving the field (React's onBlur bubbles, so the wrapper
  // hears it for the input, the select and the type-to-search box alike).
  // Focus moving within the field (the box to its own "+ Add Vendor") is not leaving it.
  const touch = (k) => (e) => {
    if (e && e.relatedTarget && e.currentTarget && e.currentTarget.contains(e.relatedTarget)) return;
    setTouched((cur) => (cur[k] ? cur : { ...cur, [k]: true }));
  };
  const inv = (k) => (bad(k) ? 'true' : undefined);

  const pickFile = (e) => {
    const x = e.target.files && e.target.files[0];
    setErr('');
    if (!x) { setFile(null); return; }
    if (!BILL_TYPES.includes(x.type) && !/\.docx?$/i.test(x.name) && !BILL_EXT.test(x.name)) {
      setErr(`${x.name} is not a PDF, Word, JPG or PNG file.`); e.target.value = ''; setFile(null); return;
    }
    if (x.size > BILL_MAX) { setErr(`${x.name} is larger than 5 MB — attach a smaller scan.`); e.target.value = ''; setFile(null); return; }
    setFile(x);
  };

  const save = async (ev, allowDuplicate) => {
    if (ev) ev.preventDefault();
    setTried(true);
    setErr('');
    if (Object.keys(errors).length) { setErr('Fix the highlighted fields first.'); jump(); return; }
    const body = {
      form: 'quick',
      expenseDate: f.expenseDate,
      category: f.category.trim() || 'Others',
      description: f.description.trim(),
      vendor: f.vendor.trim(),
      ...(f.paymentMode ? { paymentMode: f.paymentMode } : {}),
      billNumber: f.billNumber.trim(),
      remarks: f.notes.trim(),
    };
    if (editing ? f.dueDate !== fromRow(row).dueDate : !!f.dueDate) body.dueDate = f.dueDate; // the day it is to be paid
    if (moneyTouched) {
      body.baseAmount = String(r2(amount));
      body.gstRatePct = String(gstPct);
    }
    // A bill that carries TDS keeps its TDS rate (the amount follows a new base); a changed rate is sent by itself.
    if (tdsTouched || (moneyTouched && tdsPct > 0)) body.tdsRatePct = String(tdsPct);
    // One-time or every month. A monthly one is remembered for the bank statement (the server keeps its Paid To name).
    if (f.howOften !== 'other' && (!editing || f.howOften !== fromRow(row).howOften)) {
      body.frequency = { monthly: 'Monthly', yearly: 'Yearly', thismonth: 'This Month' }[f.howOften] || 'One-Time'; // 'This Month' is paid once, and stays picked when reopened
      body.recurring = f.howOften === 'monthly';
    }
    if (!editing) {
      body.approvalStatus = f.status;
      if (allowDuplicate) body.allowDuplicate = true;
    }
    if (overriding) { body.override = true; body.overrideReason = f.reason.trim(); }
    setBusy(true);
    let id = savedId;
    try {
      if (id) await api.patch(`/office-expenses/${id}`, body);
      else {
        const r = await api.post('/office-expenses', body);
        id = r.data.id;
        setSavedId(id);
      }
    } catch (e2) {
      const d = e2.response?.data;
      if (e2.response?.status === 409 && d?.duplicateOf) setDup(d);
      else setErr(d?.error || 'The expense could not be saved.');
      setBusy(false);
      return;
    }
    // Who paid it from their own money, and whether it has been sent back to them (saved on its own - it changes no amount).
    const person = f.paidByPerson.trim();
    if (person || (editing && row.paidByPerson)) {
      try {
        await api.patch(`/office-expenses/${id}/paid-by`, { person, settledOn: person && f.returned ? (f.returnedOn || todayIso()) : '' });
      } catch (e4) {
        setErr(`The expense was saved, but who paid it could not be saved: ${e4.response?.data?.error || 'try again'}.`);
        setBusy(false);
        return;
      }
    }
    if (file) {
      const fd = new FormData();
      fd.append('file', file);
      try {
        await api.post(`/office-expenses/${id}/proof`, fd);
      } catch (e3) {
        // The expense itself is saved; Save again only retries the file.
        setErr(`The expense was saved, but ${file.name} could not be attached: ${e3.response?.data?.error || 'upload failed'}.`);
        setBusy(false);
        return;
      }
    }
    onSaved(id);
  };

  const modes = [...new Set([...NEW_MODES, ...(editing && f.paymentMode && !NEW_MODES.includes(f.paymentMode) ? [f.paymentMode] : [])])];
  const vendors = [...new Set([...(options?.vendors || []).map((v) => (typeof v === 'string' ? v : v.name)), ...masterVendors])]
    .sort((a, b) => a.localeCompare(b));
  // A vendor made in "+ Add Vendor" is picked; nothing else on the form moves.
  const vendorAdded = (v) => {
    setMasterVendors((cur) => [...new Set([...cur, v.name])]);
    setF((cur) => ({ ...cur, vendor: v.name }));
    setTouched((cur) => ({ ...cur, vendor: true }));
    setDup(null);
    setAddVendor(null);
  };
  const rates = [...new Set([...GST_RATES, ...(editing ? [Number(row.gstRate || 0)] : [])])].sort((a, b) => a - b);

  const tdsRates = [...new Set([...TDS_RATES, ...(editing ? [Number(fromRow(row).tdsPct)] : [])])].sort((a, b) => a - b);

  return (
    <Modal
      keepOpen
      title={editing ? `Edit expense · ${row.expenseCode || ''}` : 'New Expense'}
      note={editing ? (overriding ? `${APPROVAL[status]?.long || status} — correction` : null) : null}
      size="oe-qx"
      onClose={onClose}
      footer={(
        <>
          {onOpenFull && (
            <button type="button" className="btn btn-ghost" onClick={onOpenFull} disabled={busy} title="The full expense form — HSN / SAC, GST treatment, due date and more">
              {editing ? 'Edit (full details)' : 'Full form'}
            </button>
          )}
          <span style={{ marginRight: 'auto' }} />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" form="oe-qx-form" className="btn btn-primary" disabled={busy}>
            {busy ? 'Saving…' : (editing ? 'Save changes' : 'Save expense')}
          </button>
        </>
      )}
    >
      <form id="oe-qx-form" ref={formRef} className="oe-qx-grid oe-fs-form" onSubmit={save} noValidate
        // founder 2026-12-05: the form saves only on its Save button - Enter in a box used to save and close it
        onKeyDown={(e) => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') e.preventDefault(); }}>
        {overriding && (
          <div className="notice amber oe-qx-full" role="note">
            <span>
              This expense is <b>{APPROVAL[status]?.long || status}</b>. It can be edited only while Pending — as Super Admin / Admin you may
              still correct it, and the correction is written to the audit log with your reason.
            </span>
          </div>
        )}

        <div className="oe-qx-id oe-qx-full">
          <span><em>Expense ID</em><b className="num">{editing ? (row.expenseCode || '—') : 'Given on save'}</b></span>
          {editing && <span><em>Status</em><ApprovalBadge s={status} /></span>}
          {editing && <span><em>Added by</em>{row.createdBy?.name || '—'} · {when(row.createdAt)}</span>}
        </div>

        <FormSection id="oe-qx-s-expense" title="Expense" className="oe-qx-full" />
        <div className="field oe-qx-full"><span>How often is this paid?</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} role="radiogroup" aria-label="How often is this paid">
            {[['once', 'One-time payment'], ['monthly', 'Every month'], ['thismonth', 'This month'], ['yearly', 'Yearly (split monthly)'], ...(f.howOften === 'other' ? [['other', row?.frequency || 'Other']] : [])].map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={f.howOften === v} className={`btn btn-sm${f.howOften === v ? ' btn-primary' : ''}`} onClick={() => setF((c) => {
                // This month: paid once, counted in the current month - the date moves into this month if it is elsewhere.
                const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
                return { ...c, howOften: v, ...(v === 'thismonth' && String(c.expenseDate || '').slice(0, 7) !== today.slice(0, 7) ? { expenseDate: today } : {}) };
              })}>{l}</button>
            ))}
          </div>
          {f.howOften === 'yearly' && <em className="oe-qx-hint">Enter the full year's amount. Profit &amp; Loss counts 1/12 of it in each of 12 months, starting from the Expense Date's month.</em>}
          {f.howOften === 'thismonth' && <em className="oe-qx-hint">Paid once and counted in this month only - it shows under this month's payments.</em>}
          {f.howOften === 'monthly' && <em className="oe-qx-hint">When a bank statement is imported, next months' payments to the same Paid To name are filed by themselves (the name needs 4 letters or more).</em>}
        </div>
        <label className={`field${bad('expenseDate') ? ' oe-qx-bad' : ''}`} data-invalid={inv('expenseDate')} onBlur={touch('expenseDate')}><span>Expense Date</span>
          <input type="date" value={f.expenseDate} onChange={set('expenseDate')} max="2100-12-31" aria-invalid={bad('expenseDate') ? true : undefined} />
          {bad('expenseDate') && <em className="oe-qx-err">{errors.expenseDate}</em>}
        </label>
        <label className="field"><span>Payment date (when it is to be paid)</span>
          <input type="date" value={f.dueDate} onChange={set('dueDate')} max="2100-12-31" />
        </label>
        <div className={`field${bad('category') ? ' oe-qx-bad' : ''}`} data-invalid={inv('category')} onBlur={touch('category')}><span>Category (optional)</span>
          <Combo creatable={!!acc.approver} value={f.category} onChange={set('category')} placeholder="Others, if left empty" aria-label="Category">
            {[...new Set([...cats, ...(f.category ? [f.category] : [])])].map((c) => <option key={c} value={c}>{c}</option>)}
          </Combo>
          {bad('category') && <em className="oe-qx-err">{errors.category}</em>}
        </div>

        <label className={`field oe-qx-full${bad('description') ? ' oe-qx-bad' : ''}`} data-invalid={inv('description')} onBlur={touch('description')}><span>Description (optional)</span>
          <input value={f.description} maxLength={500} onChange={set('description')} placeholder="What the money was for — e.g. Cab to client meeting, Madhapur" aria-invalid={bad('description') ? true : undefined} />
          {bad('description') && <em className="oe-qx-err">{errors.description}</em>}
        </label>

        <FormSection id="oe-qx-s-vendor" title="Paid to & payment" className="oe-qx-full" />
        <div className={`field${bad('vendor') ? ' oe-qx-bad' : ''}`} data-invalid={inv('vendor')} onBlur={touch('vendor')}><span>{others ? 'Paid To (type any name)' : 'Vendor / Paid To (optional)'}</span>
          <Combo creatable value={f.vendor} onChange={set('vendor')} placeholder="Pick or type who was paid" aria-label="Vendor / Paid To">
            {[...new Set([...vendors, ...(f.vendor ? [f.vendor] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
          </Combo>
          {bad('vendor') && <em className="oe-qx-err">{errors.vendor}</em>}
          <button type="button" className="link-btn oe-addvendor"
            onClick={() => setAddVendor({ name: f.vendor && !vendors.some((x) => x.toLowerCase() === f.vendor.trim().toLowerCase()) ? f.vendor : '' })}>
            + Add Vendor
          </button>
        </div>
        <label className={`field${bad('paymentMode') ? ' oe-qx-bad' : ''}`} data-invalid={inv('paymentMode')} onBlur={touch('paymentMode')}><span>Payment Mode (optional)</span>
          <Combo value={f.paymentMode} onChange={set('paymentMode')} aria-invalid={bad('paymentMode') ? true : undefined}>
            <option value="">— Pick —</option>
            {modes.map((m) => <option key={m} value={m}>{m}</option>)}
          </Combo>
          {bad('paymentMode') && <em className="oe-qx-err">{errors.paymentMode}</em>}
        </label>

        <div className="field"><span>Paid by (from own money)</span>
          <Combo creatable value={f.paidByPerson} onChange={set('paidByPerson')} placeholder="Office account — or pick / type a name" aria-label="Paid by">
            {[...new Set(['Vasu', 'Purna', ...(f.paidByPerson ? [f.paidByPerson] : [])])].map((v) => <option key={v} value={v}>{v}</option>)}
          </Combo>
          <em className="oe-qx-hint">Leave empty when the office account paid it</em>
        </div>
        {!isSender(f.paidByPerson) && (
        <div className="field">
          <span>Money sent back to them?</span>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, flexWrap: 'wrap' }}>
            <input type="checkbox" id="oe-qx-returned" style={{ width: 18, height: 18, margin: 0, flex: '0 0 auto' }} disabled={!f.paidByPerson.trim()} checked={!!f.returned} onChange={(e) => setF((c) => ({ ...c, returned: e.target.checked, returnedOn: e.target.checked ? (c.returnedOn || todayIso()) : '' }))} />
            <label htmlFor="oe-qx-returned">{f.returned ? 'Yes, sent' : 'Not yet'}</label>
            {f.returned && <input type="date" value={f.returnedOn} onChange={set('returnedOn')} aria-label="Date the money was sent back" style={{ flex: '1 1 140px' }} />}
          </div>
        </div>
        )}

        <FormSection id="oe-qx-s-amount" title="Amount, GST & TDS" className="oe-qx-full" />
        <label className={`field${bad('amount') ? ' oe-qx-bad' : ''}`} data-invalid={inv('amount')} onBlur={touch('amount')}><span>Amount (₹, before GST)</span>
          <input type="number" min="0" step="0.01" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="0.00" aria-invalid={bad('amount') ? true : undefined} />
          {bad('amount') && <em className="oe-qx-err">{errors.amount}</em>}
        </label>
        <label className={`field${bad('gstPct') ? ' oe-qx-bad' : ''}`} data-invalid={inv('gstPct')} onBlur={touch('gstPct')}><span>GST %</span>
          <Combo value={String(gstPct)} onChange={set('gstPct')}>
            {rates.map((x) => <option key={x} value={String(x)}>{x}%</option>)}
          </Combo>
        </label>
        <label className="field"><span>TDS we cut %</span>
          <Combo value={String(tdsPct)} onChange={set('tdsPct')}>
            {tdsRates.map((x) => <option key={x} value={String(x)}>{x ? `${x}%` : 'No TDS'}</option>)}
          </Combo>
          <em className="oe-qx-hint">Worked out on the amount before GST (office rent is usually 10%)</em>
        </label>

        <div className="oe-qx-calc oe-qx-full" aria-live="polite">
          <div><span>Amount</span><b>{money2(moneyTouched ? (amount > 0 ? amount : 0) : row.base)}</b></div>
          <div><span>GST Amount{gstPct ? ` @ ${gstPct}%` : ''}</span><b>{money2(shownGst)}</b></div>
          <div className="tot"><span>Total (Amount + GST)</span><b>{money2(shownTotal)}</b></div>
          {shownTds > 0 && <div><span>TDS cut{tdsPct ? ` @ ${tdsPct}%` : ''}</span><b>− {money2(shownTds)}</b></div>}
          {shownTds > 0 && <div className="tot"><span>To pay after TDS</span><b>{money2(r2(shownTotal - shownTds))}</b></div>}
        </div>

        <FormSection id="oe-qx-s-bill" title="Bill, status & notes" className="oe-qx-full" />
        <label className="field"><span>Bill / Invoice Number</span>
          <input value={f.billNumber} maxLength={60} onChange={set('billNumber')} placeholder="The vendor's invoice number" />
        </label>
        <label className="field"><span>Bill / Invoice Upload</span>
          <input ref={fileRef} type="file" accept=".doc,.docx,.pdf,.jpg,.jpeg,.png,application/pdf,image/png,image/jpeg" onChange={pickFile} />
          <em className="oe-qx-hint">PDF, JPG, JPEG or PNG · up to 5 MB{editing && row.proofName ? ` · on file: ${row.proofName} (a new file replaces it)` : ''}</em>
        </label>

        {!editing && (
          <label className="field"><span>Status</span>
            <Combo value={f.status} onChange={set('status')} disabled={!acc.approver}>
              <option value="PENDING">Pending</option>
              {acc.approver && <option value="PAID">Paid</option>}
            </Combo>
            <em className="oe-qx-hint">{acc.approver ? 'Paid is recorded as your sign-off' : 'A new expense waits for the Accounts Admin / Approver to mark it paid'}</em>
          </label>
        )}
        {overriding && (
          <label className={`field${bad('reason') ? ' oe-qx-bad' : ''}`} data-invalid={inv('reason')} onBlur={touch('reason')}><span>Reason for the correction</span>
            <input value={f.reason} onChange={set('reason')} placeholder="e.g. Vendor sent a revised invoice" aria-invalid={bad('reason') ? true : undefined} />
            {bad('reason') && <em className="oe-qx-err">{errors.reason}</em>}
          </label>
        )}

        <label className="field oe-qx-full"><span>Notes</span>
          <textarea rows={2} maxLength={1000} value={f.notes} onChange={set('notes')} />
        </label>

        {dup && (
          <div className="notice amber oe-qx-full" role="alert">
            <span>
              {dup.error}
              <span className="oe-qx-dup-a">
                <button type="button" className="btn btn-sm" onClick={() => setDup(null)}>Go back</button>
                <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={() => save(null, true)}>Save anyway</button>
              </span>
            </span>
          </div>
        )}
        {err && <div className="notice red oe-qx-full" role="alert" style={{ marginBottom: 0 }}><span>{err}</span></div>}
      </form>
      {addVendor && (
        <AddVendorModal
          initialName={addVendor.name}
          existingNames={vendors}
          onClose={() => setAddVendor(null)}
          onSaved={vendorAdded}
        />
      )}
    </Modal>
  );
}
