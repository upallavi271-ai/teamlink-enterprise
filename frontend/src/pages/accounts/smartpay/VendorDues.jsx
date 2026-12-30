// Everything pending for one vendor / category, paid oldest first on one proof (founder 2026-12-30). Server: routes/savedQr.js.
import { useEffect, useState } from 'react';
import api from '../../../api';
import { money2 } from '../../invoices/invFormat';

const round = (n) => Math.round(n * 100) / 100;

export function useVendorDues(owner, billId) {
  const [data, setData] = useState({ bills: [], total: 0 });
  const [read, setRead] = useState('');
  const kind = owner?.kind; const name = owner?.name;
  useEffect(() => {
    let live = true;
    setData({ bills: [], total: 0 });
    if (name) api.get('/saved-qr/pending', { params: { kind, name } }).then((r) => { if (live && r.data.bills.some((b) => b.id === billId)) setData(r.data); }).catch(() => {});
    return () => { live = false; };
  }, [kind, name, billId]);
  // the running totals: what can be paid as whole bills, oldest first
  const steps = data.bills.reduce((a, b) => [...a, round((a[a.length - 1] || 0) + b.amount)], []);
  return {
    ...data,
    read,
    setRead,
    covered: (amt) => data.bills.filter((b, i) => steps[i] <= amt + 0.005),
    nearest: (amt) => [[...steps].reverse().find((s) => s <= amt), steps.find((s) => s > amt)].filter(Boolean),
    readProof: async (file) => {
      const fd = new FormData(); fd.append('file', file);
      setRead('Reading the proof…');
      try { return (await api.post(`/saved-qr/read-proof?possible=${steps.join(',')}`, fd)).data.amount; } catch { return null; }
    },
  };
}

export function DuesList({ bills, covered, leftOver }) {
  return (
    <div style={{ margin: '0 0 12px', maxHeight: 180, overflow: 'auto' }} data-testid="vendor-dues">
      {bills.map((b) => (
        <div key={b.id} style={{ display: 'flex', gap: 8, fontSize: 13 }}>
          <span aria-label={covered.includes(b) ? 'will be paid' : 'stays pending'}>{covered.includes(b) ? '☑' : '☐'}</span>
          <span style={{ flex: 1 }}>{b.date} · {b.code} · {b.category}</span>
          <b>{money2(b.amount)}</b>
        </div>
      ))}
      {Math.abs(leftOver) > 0.005 && <div className="notice amber" style={{ marginTop: 6 }}><span>{money2(leftOver)} does not make up a whole bill. Change the amount so the ticked bills add up to it.</span></div>}
    </div>
  );
}
