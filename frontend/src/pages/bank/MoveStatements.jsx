// MOVE STATEMENT FILES TO THE RIGHT ACCOUNT (founder 2026-11-30). Super Admin only. Preview first: it says how many
// lines move, which extra copies are removed and which bill was booked twice. Applying saves a copy of every changed
// record as a file first. Server: POST /bank/relocate (utils/bankRelocate.js).
import { useState } from 'react';
import api from '../../api';
import Modal from '../../components/Modal.jsx';
import { money2, fmtD } from '../invoices/invFormat';

export default function MoveStatements({ account, accounts, files, onClose, onDone }) {
  const others = (accounts || []).filter((a) => a.id !== account.id);
  const [to, setTo] = useState(others[0]?.id || '');
  const [picked, setPicked] = useState([]);
  const [seen, setSeen] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const ask = async (applyIt) => {
    setBusy(true); setError('');
    try {
      const r = await api.post('/bank/relocate', { fromAccountId: account.id, toAccountId: to, files: picked, apply: applyIt });
      if (applyIt) {
        setDone(`${r.data.move} line(s) moved to ${r.data.to}; ${r.data.duplicates.length} extra cop(ies) removed.`);
        setSeen(null); setPicked([]); onDone?.();
      } else setSeen(r.data);
    } catch (e) { setError(e.response?.data?.error || 'That did not work. Nothing was changed.'); }
    setBusy(false);
  };
  const saveCopy = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(seen, null, 1)], { type: 'application/json' }));
    a.download = `bank-move-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
  };
  const twice = (seen?.duplicates || []).filter((d) => d.removeBill);

  return (
    <Modal title={`Move statement files out of ${account.bank}`} note="For a statement imported into the wrong account" onClose={onClose} size="wide"
      footer={(
        <>
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <button type="button" className="btn" disabled={busy || !picked.length || !to} onClick={() => ask(false)}>Preview</button>
          {seen && !seen.blocked.length && (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => { saveCopy(); ask(true); }}>
              Save a copy and move {seen.move} line(s)
            </button>
          )}
        </>
      )}>
      {error && <div className="notice red" role="alert"><span>{error}</span></div>}
      {done && <div className="notice" role="status"><span>{done}</span></div>}
      <p>
        Move to{' '}
        <select value={to} onChange={(e) => { setTo(e.target.value); setSeen(null); }} aria-label="Account the lines belong to">
          {others.map((a) => <option key={a.id} value={a.id}>{a.bank}{a.name ? ` · ${a.name}` : ''}</option>)}
        </select>
      </p>
      <div style={{ display: 'grid', gap: 4, marginBottom: 10 }}>
        {files.map((f) => (
          <label key={f.name} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input type="checkbox" checked={picked.includes(f.name)} onChange={(e) => { setSeen(null); setPicked(e.target.checked ? [...picked, f.name] : picked.filter((x) => x !== f.name)); }} />
            <span>{f.name} <span className="small-muted">({f.lines} line(s) in this account)</span></span>
          </label>
        ))}
      </div>
      {seen && (
        <div data-testid="move-preview">
          <p><b>{seen.move}</b> line(s) will move from {seen.from} to {seen.to}. <b>{seen.duplicates.length}</b> line(s) are already there: the extra copy is removed. <b>{twice.length}</b> bill(s) booked twice will be deleted.</p>
          {seen.blocked.length > 0 && <div className="notice red"><span>Nothing can be moved yet: {seen.blocked.map((b) => `${fmtD(b.date)} ${money2(b.amount)} (${b.why})`).join('; ')}.</span></div>}
          {twice.length > 0 && (
            <div className="tbl-wrap" style={{ maxHeight: 260 }}>
              <table>
                <thead><tr><th>Date</th><th>Category</th><th className="num">Amount</th><th>Bill deleted</th><th>Bill kept</th></tr></thead>
                <tbody>
                  {twice.map((d) => (
                    <tr key={d.removeBill.code}><td>{fmtD(d.date)}</td><td>{d.removeBill.category}</td><td className="num">{money2(d.amount)}</td><td>{d.removeBill.code}</td><td>{d.keepBill.code}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
