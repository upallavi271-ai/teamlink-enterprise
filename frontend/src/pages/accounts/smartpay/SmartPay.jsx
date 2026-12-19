// ACCOUNTS -> SMART SCAN & PAY.  Plan and rules: docs/smart-scan-pay.md
// Sections: Scan & Pay, Company Bank Payments, Personal UPI Payments, Payment History, Pending, Failed, Payment Receipts.
// Same access as Office & Expenses (Super Admin, Admin, Accounts); the server enforces every rule again.
import { useCallback, useEffect, useState } from 'react';
import api from '../../../api';
import TabsPage from '../../../components/TabsPage.jsx';
import { useKeptState } from '../../../utils/useKeptState.js';
import ScanPay from './ScanPay.jsx';
import PaymentList from './PaymentList.jsx';
import PaymentModal from './PaymentModal.jsx';
import { errMsg } from './smartPayUi';
import './smartPay.css';

const COMPANY = { method: 'COMPANY_BANK' };
const PERSONAL = { method: 'PERSONAL_UPI' };
const PENDING = { status: 'pending' };
const FAILED = { status: 'failed' };
const RECEIPTS = { receipt: '1' };

export default function SmartPay() {
  const [meta, setMeta] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const [openId, setOpenId] = useState(null);
  const [tab, setTab] = useKeptState('smartpay.tab', 'scan');

  const loadMeta = useCallback(() => api.get('/smart-pay/meta').then((r) => { setMeta(r.data); setErr(''); }).catch((e) => setErr(errMsg(e, 'Could not load Smart Scan & Pay.'))), []);
  useEffect(() => { loadMeta(); }, [loadMeta, tick]);
  const changed = () => setTick((t) => t + 1);

  const prov = meta?.provider;
  const providerNote = prov && !prov.enabled && (
    <div className="notice amber" style={{ margin: '0 14px 10px' }}>
      <span>
        <b>Company bank payments are switched off.</b> No authorised bank / payment provider is connected, so TeamLink cannot send or verify a company payment, and it will not pretend to.
        Still needed: {prov.missing.join(', ')}. See the plan (docs/smart-scan-pay.md).
      </span>
    </div>
  );
  const list = (title, fixed, extra = {}) => (
    <PaymentList title={title} fixed={fixed} meta={meta} refreshKey={tick} onOpen={setOpenId} {...extra} />
  );
  const tabs = [
    { key: 'scan', label: 'Scan & Pay', element: <ScanPay meta={meta} onCreated={changed} onOpen={(id) => { setOpenId(id); }} /> },
    { key: 'company', label: 'Company Bank Payments', element: list('Company bank payments', COMPANY, { note: prov?.enabled ? <div className="small-muted" style={{ padding: '0 14px 8px' }}>Paid from {prov.accountLabel} through {prov.provider}. Approval is needed; paid only when the bank confirms.</div> : providerNote, show: ['q', 'dates', 'status', 'category'], emptyText: 'No company bank payments yet.' }) },
    { key: 'personal', label: 'Personal UPI Payments', element: list('Personal UPI payments (employee paid, reimbursable)', PERSONAL, { show: ['q', 'dates', 'status', 'category'], emptyText: 'No personal UPI payments yet.' }) },
    { key: 'history', label: 'Payment History', element: list('Payment history', {}) },
    { key: 'pending', label: `Pending Payments${meta?.counts?.pending ? ` (${meta.counts.pending})` : ''}`, element: list('Pending payments', PENDING, { show: ['q', 'dates', 'method', 'category'], emptyText: 'Nothing is waiting.' }) },
    { key: 'failed', label: `Failed Payments${meta?.counts?.failed ? ` (${meta.counts.failed})` : ''}`, element: list('Failed, rejected and cancelled payments', FAILED, { show: ['q', 'dates', 'method', 'category'], emptyText: 'No failed payments.' }) },
    { key: 'receipts', label: 'Payment Receipts', element: list('Payment receipts', RECEIPTS, { show: ['q', 'dates', 'method', 'status', 'category'], emptyText: 'No receipts uploaded yet.' }) },
  ];

  return (
    <>
      {err && <div className="notice red" style={{ marginBottom: 10 }}><span>{err}</span></div>}
      {!meta && !err && <div className="small-muted" style={{ padding: 10 }}>Loading…</div>}
      {meta && (
        <TabsPage
          title="Smart Scan & Pay"
          subtitle="Scan a UPI QR, confirm the details, pay, and keep the proof - booked in Expenses only after it is verified."
          tabs={tabs}
          value={tab}
          onChange={setTab}
          banner={tab === 'scan' && prov && !prov.enabled ? (
            <div className="notice amber" style={{ marginBottom: 10 }}><span>Company bank payments are switched off until an authorised bank / payment provider is connected. Personal UPI payments work now.</span></div>
          ) : null}
        />
      )}
      {openId && <PaymentModal id={openId} meta={meta} onClose={() => setOpenId(null)} onChanged={changed} />}
    </>
  );
}
