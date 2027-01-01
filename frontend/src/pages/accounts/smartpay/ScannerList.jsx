// All saved scanners in one place with what is pending on each (founder 2027-01-01). Server: routes/savedQr.js /pending-all.
import { money2 } from '../../invoices/invFormat';

export default function ScannerList({ rows, onPay }) {
  if (!rows.length) return null;
  const total = rows.reduce((s, x) => s + x.total, 0);
  return (
    <div style={{ marginTop: 16 }} data-testid="scanner-list">
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontWeight: 600, marginBottom: 4 }}><span>Scanners</span><span>Total pending {money2(total)}</span></div>
      {rows.map((x) => (
        <div key={`${x.kind}:${x.name}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, padding: '8px 0', borderTop: '1px solid var(--line, #e5e7eb)' }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <b>{x.name}</b>
            <div className="small-muted" style={{ wordBreak: 'break-all' }}>{x.upiId || 'No scanner saved yet'}</div>
          </div>
          <div style={{ textAlign: 'right' }}>
            <b>{x.total > 0 ? money2(x.total) : '—'}</b>
            <div className="small-muted">{x.count ? `${x.count} bill${x.count > 1 ? 's' : ''} pending` : 'Nothing pending'}</div>
          </div>
          <div style={{ width: 130, textAlign: 'right' }}>
            {x.total > 0 && <button type="button" className={`btn btn-sm${x.upiId ? ' btn-primary' : ''}`} onClick={() => onPay(x)}>{x.upiId ? 'Scan & Pay' : 'Add scanner'}</button>}
          </div>
        </div>
      ))}
    </div>
  );
}
