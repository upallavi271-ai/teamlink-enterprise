// BANK-WISE STATEMENTS (Accounts spec S4) — Bank & Reconciliation.
//
// One button per bank (GET /api/banks). Pressing a bank asks the server for
// THAT bank's lines only (GET /api/banks/:bankId/transactions) — the date
// range, the reconciled filter and the paging all run on the server, so the
// screen never filters or mixes banks itself.
//
// The URL holds the whole state (?bankId&from&to&status&page): a refresh keeps
// it, Back / Forward step through it, a missing or unknown bankId falls back to
// the first bank (and the URL is corrected in place). Each request carries an
// AbortController and a request number, so a slow answer for a bank you have
// already left can never paint over the bank you are on.
//
// ANY ROW opens that line in the "Bank statement line" window (BankLineModal.jsx) without leaving the page:
// Enter / Space on a focused row does the same. The window shows the row's own figures at once and asks
// GET /banks/:bankId/transactions/:txnId for what the line is filed as (read only, same permission and bank scope).
import {
  useCallback, useEffect, useRef, useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../../api';
import { useKeptParams } from '../../utils/useKeptState.js';
import PeriodPicker, { ALL_TIME } from '../../components/accounts/PeriodPicker.jsx';
import ScrollSync from '../../components/accounts/ScrollSync.jsx';
import './bank-s6.css';
import Combo from '../../components/Combo.jsx';
import BankLineModal from './BankLineModal.jsx';

// A click on a control inside a row keeps its own action; only the empty part of the row opens the line.
const OWN_ACTION = 'a, button, input, select, textarea, label, summary, [data-no-row]';

const STATUS = [['all', 'All lines'], ['unreconciled', 'Unreconciled'], ['reconciled', 'Reconciled']];
const STATUS_TO_API = { all: 'all', reconciled: 'true', unreconciled: 'false' };
const LIMIT = 25;
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// 1,25,000.00 — Indian grouping with paise.
const amt = (n) => Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// DD-MM-YYYY
const ddmmyyyy = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}-${m[2]}-${m[1]}` : (iso || '—');
};

function readParams(sp) {
  const from = sp.get('from') || '';
  const to = sp.get('to') || '';
  const status = STATUS_TO_API[sp.get('status')] ? sp.get('status') : 'all';
  const page = Math.max(1, Number.parseInt(sp.get('page') || '1', 10) || 1);
  return {
    q: (sp.get('q') || '').slice(0, 80),
    bankId: sp.get('bankId') || '',
    from: ISO.test(from) ? from : '',
    to: ISO.test(to) ? to : '',
    status,
    page,
  };
}

// Page buttons around the current one: 1 … 4 5 [6] 7 8 … 20
function pageList(page, total) {
  const set = new Set([1, total, page - 2, page - 1, page, page + 1, page + 2].filter((n) => n >= 1 && n <= total));
  const out = [];
  [...set].sort((a, b) => a - b).forEach((n, i, arr) => {
    if (i && n - arr[i - 1] > 1) out.push('…');
    out.push(n);
  });
  return out;
}

export default function BankStatements() {
  const [sp, setSp] = useSearchParams();
  // Coming back to Bank & Reconciliation reopens the same bank, dates, status and page (utils/useKeptState.js).
  useKeptParams('bank.statements', ['bankId', 'from', 'to', 'status', 'page', 'q']);
  const P = readParams(sp);
  const [banks, setBanks] = useState(null);
  const [banksErr, setBanksErr] = useState('');
  const [res, setRes] = useState(null); // the last answer that belongs to the screen
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState('');
  const [retry, setRetry] = useState(0);
  const seq = useRef(0);
  // The line open in the window: { row, el } and what the server said about it.
  const [open, setOpen] = useState(null);
  const [lineData, setLineData] = useState({ id: null, detail: null, failed: false });
  const lineSeq = useRef(0);

  // Change the URL (one history step per change, so Back / Forward work).
  const go = useCallback((patch, { replace = false } = {}) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => {
      if (v == null || v === '' || (k === 'status' && v === 'all') || (k === 'page' && Number(v) === 1)) next.delete(k);
      else next.set(k, String(v));
    });
    setSp(next, { replace });
  }, [sp, setSp]);
  const goRef = useRef(go);
  goRef.current = go;

  const loadBanks = useCallback(() => {
    setBanksErr('');
    api.get('/banks')
      .then((r) => setBanks(r.data))
      .catch((e) => setBanksErr(e.response?.data?.error || 'The banks could not be loaded.'));
  }, []);
  useEffect(loadBanks, [loadBanks]);

  // A missing or unknown bankId → the first bank, corrected in the URL in place.
  const valid = banks && banks.some((b) => b.id === P.bankId);
  useEffect(() => {
    if (!banks || !banks.length || valid) return;
    go({ bankId: banks[0].id, page: 1 }, { replace: true });
  }, [banks, valid, go]);

  // The search box: what is typed is asked for after a short pause.
  const [typed, setTyped] = useState(P.q);
  useEffect(() => { setTyped(P.q); }, [P.q]);
  useEffect(() => {
    if (typed.trim() === P.q) return undefined;
    const t = setTimeout(() => goRef.current({ q: typed.trim(), page: 1 }, { replace: true }), 400);
    return () => clearTimeout(t);
  }, [typed, P.q]);

  // The statement for the bank in the URL — fetched on the server, stale
  // answers thrown away.
  useEffect(() => {
    if (!valid) return undefined;
    const id = seq.current + 1;
    seq.current = id;
    const ctl = new AbortController();
    setLoading(true);
    setErr('');
    const params = { page: P.page, limit: LIMIT, reconciled: STATUS_TO_API[P.status] };
    if (P.from) params.from = P.from;
    if (P.to) params.to = P.to;
    if (P.q) params.q = P.q;
    api.get(`/banks/${encodeURIComponent(P.bankId)}/transactions`, { params, signal: ctl.signal })
      .then((r) => {
        if (id !== seq.current) return; // a newer request owns the screen
        setRes({ ...r.data, forBank: P.bankId });
        // Past the last page (lines removed, a narrower filter typed into the URL) → the last page.
        if (r.data.total > 0 && P.page > r.data.totalPages) goRef.current({ page: r.data.totalPages }, { replace: true });
      })
      .catch((e) => {
        if (id !== seq.current || ctl.signal.aborted || e.code === 'ERR_CANCELED') return;
        setErr(e.response?.data?.error || 'The statement could not be loaded.');
      })
      .finally(() => { if (id === seq.current) setLoading(false); });
    return () => ctl.abort();
  }, [valid, P.bankId, P.from, P.to, P.status, P.page, P.q, retry]);

  // The open line's details. Only the newest answer counts; closing (or opening another line) drops the old one.
  useEffect(() => {
    if (!open) return undefined;
    const id = lineSeq.current + 1;
    lineSeq.current = id;
    const ctl = new AbortController();
    setLineData({ id: open.row.id, detail: null, failed: false });
    api.get(`/banks/${encodeURIComponent(open.bankId)}/transactions/${encodeURIComponent(open.row.id)}`, { signal: ctl.signal })
      .then((r) => { if (id === lineSeq.current) setLineData({ id: open.row.id, detail: r.data, failed: false }); })
      .catch((e) => { if (id === lineSeq.current && !ctl.signal.aborted && e.code !== 'ERR_CANCELED') setLineData({ id: open.row.id, detail: null, failed: true }); });
    return () => ctl.abort();
  }, [open]);
  // Another bank, another page or another filter: the window closes (it belonged to the old list).
  useEffect(() => { setOpen(null); }, [P.bankId, P.from, P.to, P.status, P.page, P.q]);
  const openLine = (row, el) => setOpen({ row, el, bankId: P.bankId });
  const onRowClick = (row) => (e) => {
    if (e.target.closest && e.target.closest(OWN_ACTION) && e.target.closest(OWN_ACTION) !== e.currentTarget) return;
    openLine(row, e.currentTarget);
  };
  const onRowKey = (row) => (e) => {
    if (e.target !== e.currentTarget) return; // a control inside the row keeps its own keys
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openLine(row, e.currentTarget); }
  };

  const period = P.from && P.to ? { from: P.from, to: P.to, preset: 'custom' } : ALL_TIME;
  // Another bank's lines are never shown under this bank's button, not even dimmed.
  const mine = res && res.forBank === P.bankId ? res : null;
  const rows = mine ? mine.data : [];
  const shownBank = banks?.find((b) => b.id === (res?.forBank || P.bankId));
  const totalPages = mine?.totalPages || 1;

  return (
    <section className="s6-card bks" aria-labelledby="bks-title">
      <div className="s6-card-head">
        <div>
          <h3 id="bks-title" className="s6-serif">Statement by bank</h3>
          <div className="s6-sub">Pick a bank — only that bank&rsquo;s lines are shown, newest first.</div>
        </div>
      </div>

      {banksErr && (
        <div className="s6-dash amber" role="alert">
          <span>{banksErr}</span>
          <button type="button" className="s6-btn" onClick={loadBanks}>Retry</button>
        </div>
      )}
      {!banks && !banksErr && <div className="s6-sub">Loading banks…</div>}
      {banks && !banks.length && <div className="s6-sub">No bank on file yet — press <b>Add bank or credit card</b> above.</div>}

      {banks && banks.length > 0 && (
        <>
          <div className="bks-banks" role="tablist" aria-label="Banks">
            {banks.map((b) => (
              <button
                key={b.id}
                type="button"
                role="tab"
                aria-selected={b.id === P.bankId}
                className={`s6-pill-btn${b.id === P.bankId ? ' on' : ''}`}
                onClick={() => { if (b.id !== P.bankId) go({ bankId: b.id, page: 1 }); }}
              >
                {b.name}
              </button>
            ))}
          </div>

          <div className="bks-filters">
            <label className="bks-field" style={{ flex: '1 1 260px', maxWidth: 420 }}>
              <span className="s6-label">Client / person</span>
              <input type="search" className="s6-search" style={{ maxWidth: 'none' }} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search a client, candidate or any name" aria-label="Search a client or person" />
            </label>
            <PeriodPicker
              presets
              value={period}
              onChange={(v) => go({ from: v?.from || '', to: v?.to || '', page: 1 })}
            />
            <label className="bks-field">
              <span className="s6-label">Reconciled</span>
              <Combo value={P.status} onChange={(e) => go({ status: e.target.value, page: 1 })}>
                {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Combo>
            </label>
            <span className="bks-count s6-sub" aria-live="polite">
              {mine ? `${mine.total ? `${mine.total} line${mine.total === 1 ? '' : 's'}` : 'No lines'}${shownBank ? ` · ${shownBank.name}` : ''}` : ''}
            </span>
          </div>

          {mine && mine.found && (
            <div className="s6-dash green" role="status" data-testid="bks-found" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'baseline', fontSize: 15 }}>
              <span>{mine.found.q ? <>&ldquo;{mine.found.q}&rdquo; in </> : 'All lines in '}{shownBank?.name}{P.from ? ', this period' : ''}{P.status !== 'all' ? `, ${P.status}` : ''}: <b>{mine.total}</b> statement line{mine.total === 1 ? '' : 's'}</span>
              <span>Came in <b className="s6-green" style={{ fontSize: 20 }}>₹{amt(mine.found.credit)}</b> ({mine.found.creditCount} line{mine.found.creditCount === 1 ? '' : 's'})</span>
              <span>Went out <b className="s6-red" style={{ fontSize: 20 }}>₹{amt(mine.found.debit)}</b> ({mine.found.debitCount})</span>
              <span style={{ flexBasis: '100%', display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center' }}>
                <span>Imported from <b>{mine.found.files}</b> statement file{mine.found.files === 1 ? '' : 's'}: <b>{mine.found.imported}</b> line{mine.found.imported === 1 ? '' : 's'}{mine.total > mine.found.imported ? ` (${mine.total - mine.found.imported} added by hand)` : ''}</span>
                <button type="button" className="s6-btn sm" onClick={() => go({ status: 'reconciled', page: 1 })}>Matched: <b>{mine.found.matched}</b></button>
                <button type="button" className="s6-btn sm s6-danger" onClick={() => go({ status: 'unreconciled', page: 1 })}>Not matched yet: <b>{mine.found.unmatched}</b></button>
                {P.status !== 'all' && <button type="button" className="s6-btn sm" onClick={() => go({ status: 'all', page: 1 })}>Show all lines</button>}
              </span>
            </div>
          )}

          {err && (
            <div className="s6-dash red" role="alert">
              <span>{err}</span>
              <button type="button" className="s6-btn" onClick={() => setRetry((n) => n + 1)}>Retry</button>
            </div>
          )}

          <div aria-busy={loading}>
          <ScrollSync className={`s6-tbl bks-tbl${loading ? ' is-loading' : ''}`} deps={[rows.length, P.bankId]}>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>In / Out</th>
                  <th>Description</th>
                  <th className="num">Out (Debit)</th>
                  <th className="num">In (Credit)</th>
                  <th className="num">Balance</th>
                  <th>Ref no</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((t) => (
                  <tr
                    key={t.id}
                    className="bks-row"
                    tabIndex={0}
                    aria-haspopup="dialog"
                    title="Open this bank line"
                    data-txn={t.id}
                    onClick={onRowClick(t)}
                    onKeyDown={onRowKey(t)}
                  >
                    <td className="s6-mono">{ddmmyyyy(t.txnDate)}</td>
                    <td>{t.credit ? <span className="s6-pill green">IN ↓</span> : <span className="s6-pill red">OUT ↑</span>}</td>
                    <td className="bks-desc">{t.description}</td>
                    <td className="num s6-mono s6-red">{t.debit ? amt(t.debit) : '—'}</td>
                    <td className="num s6-mono s6-green">{t.credit ? amt(t.credit) : '—'}</td>
                    <td className="num s6-mono">{t.balance == null ? '—' : amt(t.balance)}</td>
                    <td className="s6-mono">{t.referenceNo || '—'}</td>
                    <td>
                      {t.reconciled
                        ? <span className="s6-pill green">Reconciled</span>
                        : <span className="s6-pill red">Unreconciled</span>}
                    </td>
                  </tr>
                ))}
                {mine && !rows.length && !loading && !err && (
                  <tr><td colSpan="8" className="bks-empty">No transactions found</td></tr>
                )}
                {!mine && (loading || !err) && (
                  <tr><td colSpan="8" className="bks-empty">Loading…</td></tr>
                )}
              </tbody>
            </table>
          </ScrollSync>
          </div>

          {mine && mine.total > 0 && (
            <nav className="bks-pager" aria-label="Pages">
              <button type="button" className="s6-btn" disabled={P.page <= 1 || loading} onClick={() => go({ page: P.page - 1 })}>‹ Prev</button>
              {pageList(Math.min(P.page, totalPages), totalPages).map((n, i) => (n === '…'
                ? <span key={`gap${i}`} className="s6-sub">…</span>
                : (
                  <button
                    key={n}
                    type="button"
                    className={`s6-btn${n === P.page ? ' s6-primary' : ''}`}
                    aria-current={n === P.page ? 'page' : undefined}
                    disabled={loading}
                    onClick={() => go({ page: n })}
                  >
                    {n}
                  </button>
                )))}
              <button type="button" className="s6-btn" disabled={P.page >= totalPages || loading} onClick={() => go({ page: P.page + 1 })}>Next ›</button>
              <span className="s6-sub">Page {Math.min(P.page, totalPages)} of {totalPages} · {mine.total} line(s)</span>
            </nav>
          )}
        </>
      )}
      {open && (
        <BankLineModal
          row={open.row}
          bank={banks && banks.find((b) => b.id === open.bankId)}
          detail={lineData.id === open.row.id ? lineData.detail : null}
          loading={lineData.id !== open.row.id || (!lineData.detail && !lineData.failed)}
          failed={lineData.id === open.row.id && lineData.failed}
          returnFocusTo={open.el}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}
