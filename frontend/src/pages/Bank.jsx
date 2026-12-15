import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import api from '../api';
import MoveStatements from './bank/MoveStatements.jsx';
import { useAuth } from '../context/AuthContext.jsx';
import { can } from '../permissions';
import Modal from '../components/Modal';
import Combo from '../components/Combo.jsx';
import ListFilterBar, { useListFilters, ListEmpty } from '../components/ui/ListFilters.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import { useKeptState } from '../utils/useKeptState.js';
import AccountsImport from '../components/AccountsImport.jsx';
import MatchPanel from './bank/MatchPanel.jsx';
import HandLoans from './bank/HandLoans.jsx';
import BankStatements from './bank/BankStatements.jsx';
import Unallocated from './bank/Unallocated.jsx';
import TxnDetail from './bank/TxnDetail.jsx';
import AutoRecon from './bank/AutoRecon.jsx';
import './bank/unallocated.css';
import ScrollSync from '../components/accounts/ScrollSync.jsx';
import { fmtD as fmtLong, todayIso as todayLocal } from './invoices/invFormat';
import './bank/bank-s6.css';

// Indian digit grouping with paise, as the accounting application prints it.
const money = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
const money2 = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const signedMoney = (n) => (n == null ? '—' : `${n < 0 ? '−' : ''}${money2(Math.abs(n))}`);

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthLabel = (k) => (/^\d{4}-\d{2}$/.test(k || '') ? `${MONTHS[Number(k.slice(5, 7)) - 1]}-${k.slice(0, 4)}` : k);
// One date format across Accounts ("18 Aug 2026") - the same as Invoices and Office.
const fmtD = (d) => fmtLong(d);
const todayIso = () => new Date().toISOString().slice(0, 10);

// The reconciliation state machine, as the accountant sees it.
const STATES = ['All', 'Needs Review', 'Unmatched', 'Matched', 'Reconciled', 'Reversed', 'Ignored'];

const STATE_CLASS = {
  Reconciled: 'priority-low',
  Matched: 'priority-medium',
  Unmatched: 'priority-high',
  'Needs Review': 'priority-medium',
  Reversed: 'priority-high',
  Ignored: '',
};

// Group the reconciliation table by month, by the statement file it came from,
// or see every line flat.
const BANK_GROUPS = [['month', 'Month'], ['imp', 'Statement file'], ['none', 'Every line, flat']];

// THE LIST FILTER STANDARD for statement lines (one account's lines and the
// reconciliation table): Search, Type and Date range always on screen, the
// line's state under More Filters, a Sort, and chips for what is on.
const lineText = (t) => [t.description, t.reference, t.category, t.counterparty, t.clientName,
  t.matchedInvoice?.invoiceNumber, t.matchedInvoice?.client, t.vendor, t.read?.client, t.read?.party, t.read?.invoiceNumber].filter(Boolean).join(' ');
// who a line is from / to, as far as the books or the app's reading know it
// Founder 2026-12-15: lines whose OTHER side is TeamLink itself (money from / to our own account) are kept apart as
// "TeamLink Internal Hiring", with money in and out. A client paying us prints our name only as the receiver, so the name
// must stand where the sender / payee is printed. A line already on a client's invoice stays where it is.
const OWN_SIDE = /^(?:IMPS-\d+-|UPI-|UPI\/|MMT\/IMPS\/\d+\/(?:[^/]*\/)?|(?:NEFT|RTGS)(?:\s*(?:CR|DR))?[- ]+[A-Z0-9]{8,}-)\s*TEAMLINK ?(?:C|HDFC)/i;
const isOwnLine = (t) => (OWN_SIDE.test(String(t.description || '')) || t.counterparty === 'TeamLink Internal Hiring') && t.linkedTo?.kind !== 'invoice' && !t.matchedInvoice;
const OWN_NAME = 'TeamLink Internal Hiring';
const whoOf = (t) => isOwnLine(t) ? OWN_NAME : t.clientName || t.matchedInvoice?.client || t.read?.client || t.read?.party || t.vendor || t.counterparty || '';
const LINE_TYPES = [{ value: 'Credit', label: 'Deposits (money in)' }, { value: 'Debit', label: 'Withdrawals (money out)' }];
const LINE_FIELDS = [
  { key: 'q', type: 'search', placeholder: 'Search narration, reference, client, invoice…', get: lineText },
  { key: 'type', label: 'Type', allLabel: 'All types', options: LINE_TYPES, get: (t) => t.type, primary: true },
  { key: 'date', type: 'daterange', label: 'Date range', get: (t) => t.date, primary: true },
  { key: 'state', label: 'Status', allLabel: 'All statuses', options: ['Needs Review', 'Unmatched', 'Matched', 'Reconciled', 'Reversed', 'Ignored'], get: (t) => t.displayState || t.state },
];
const LINE_SORTS = [
  { key: 'new', label: 'Newest first', cmp: (a, b) => String(b.date || '').localeCompare(String(a.date || '')) },
  { key: 'old', label: 'Oldest first', cmp: (a, b) => String(a.date || '').localeCompare(String(b.date || '')) },
  { key: 'amt', label: 'Amount high → low', cmp: (a, b) => (Number(b.amount) || 0) - (Number(a.amount) || 0) },
];
// The reconciliation table has its own State tabs, so its bar leaves State out.
const RECON_FIELDS = LINE_FIELDS.filter((f) => f.key !== 'state');

// Delete one statement line that no file brought in. Two presses: the first asks, the second deletes.
function DeleteLine({ txn, call }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button type="button" className="btn btn-sm" style={{ color: 'var(--red)' }} onClick={() => setAsk(true)}>Delete line</button>;
  return (
    <>
      <button type="button" className="btn btn-sm btn-danger" onClick={() => { setAsk(false); call('delete', `/bank/${txn.id}`, undefined, () => `Line of ${fmtD(txn.date)} for ${money2(txn.amount)} deleted.`); }}>Confirm delete</button>{' '}
      <button type="button" className="btn btn-sm" onClick={() => setAsk(false)}>Keep</button>
    </>
  );
}

// A month picker for statement lines: 'All months' or one month that the lines cover. The totals strip under it then reads
// "this month: N lines, money in, money out".
const monthKey = (t) => String(t.date || '').slice(0, 7);
const monthName = (k) => { const [y, m] = String(k).split('-'); return `${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(m) - 1] || m} ${y}`; };
function MonthPick({ rows, month, setMonth }) {
  const months = [...new Set((rows || []).map(monthKey).filter((k) => /^\d{4}-\d{2}$/.test(k)))].sort().reverse();
  return (
    <label className="small-muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, margin: '6px 0' }}>
      Month
      <select value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Show one month of the statement" style={{ padding: '4px 8px' }}>
        <option value="">All months</option>
        {months.map((k) => <option key={k} value={k}>{monthName(k)}</option>)}
      </select>
    </label>
  );
}

// A line that is cash over the counter or at a machine, read from the bank's own narration; every other line is money
// moved by bank (UPI, IMPS, NEFT, RTGS, cheque, card, bank charges).
const isCashLine = (t) => /cash\s*(dep|deposit|wdl|withdrawal|paid)|^\s*(atw|nwd|eaw)-|\bcdm\b|\batm\s*(cash|wdl)/i.test(t.description || '');

// What the search / filters found, in full (every page, not just the one on screen): how many statement
// lines, and the money in and out across them.
function LineTotals({ rows, filtered, month }) {
  const list = rows || [];
  const cr = list.filter((t) => t.type === 'Credit');
  const dr = list.filter((t) => t.type === 'Debit');
  const sum = (a) => a.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const st = (t) => t.displayState || t.state;
  const rec = list.filter((t) => st(t) === 'Reconciled');
  const unm = list.filter((t) => st(t) === 'Unmatched');
  const other = list.length - rec.length - unm.length;
  const split = (cash) => ({ cr: cr.filter((t) => isCashLine(t) === cash), dr: dr.filter((t) => isCashLine(t) === cash) });
  const byBank = split(false);
  const byCash = split(true);
  return (
    <div className="notice" style={{ display: 'flex', gap: 18, flexWrap: 'wrap', alignItems: 'center', margin: '8px 0' }} data-testid="bank-line-totals">
      <span>{month ? <b>{monthName(month)}: </b> : null}<b>{list.length}</b> statement line{list.length === 1 ? '' : 's'}{filtered ? ' found' : ''}</span>
      <span>Reconciled: <b>{rec.length}</b> ({money2(sum(rec))})</span>
      <span>Unmatched: <b>{unm.length}</b> ({money2(sum(unm))})</span>
      {other > 0 && <span>Other (review / matched / ignored): <b>{other}</b></span>}
      <span>Money in (deposits): <b style={{ color: 'var(--teal)' }}>{money2(sum(cr))}</b> ({cr.length})</span>
      <span>Money out (withdrawals): <b style={{ color: 'var(--red)' }}>{money2(sum(dr))}</b> ({dr.length})</span>
      <span>Net: <b>{money2(sum(cr) - sum(dr))}</b></span>
      {[['By bank transfer', byBank, 'bank-by-transfer'], ['By cash', byCash, 'bank-by-cash']].map(([label, g, id]) => (
        <span key={id} data-testid={id} style={{ flexBasis: '100%', fontSize: 15 }}>
          <b>{label}:</b> came in <b style={{ color: 'var(--teal)' }}>{money2(sum(g.cr))}</b> ({g.cr.length}) · went out <b style={{ color: 'var(--red)' }}>{money2(sum(g.dr))}</b> ({g.dr.length})
        </span>
      ))}
    </div>
  );
}

const gapColor = (g) => (g == null ? undefined : (Math.abs(g) < 1 ? 'var(--teal)' : 'var(--red)'));

export default function Bank() {
  // The same matrix answer the API enforces on every write in backend/src/routes/bank.js
  // (accounts · accounts · Bank & Reconciliation · edit). A view-only login — Manager,
  // Assistant Manager — never sees the write controls at all: they are removed from the
  // tree rather than disabled, so nothing is offered that the engine would refuse.
  const { user } = useAuth();
  const canManage = can(user, 'accounts', 'accounts', 'Bank & Reconciliation', 'edit');

  // overview → every account, side by side
  // account  → one account: all lines, recognised, excluded
  // recon    → the reconciliation table
  // The view, the account, its tab / pill and every search & filter on this
  // screen are KEPT when you leave and come back (utils/useKeptState.js).
  const [view, setView] = useKeptState('bank.view', 'overview');
  const [accounts, setAccounts] = useState([]);
  const [cashInHand, setCashInHand] = useState(0);
  const [accountId, setAccountId] = useKeptState('bank.account', '');
  const [transactions, setTransactions] = useState([]);
  const [summary, setSummary] = useState(null);
  const [position, setPosition] = useState(null);
  const [invoices, setInvoices] = useState([]);
  const [groups, setGroups] = useState([]);
  const [marks, setMarks] = useState(null);
  const [imports, setImports] = useState([]);
  const [rules, setRules] = useState([]);

  const [state, setState] = useKeptState('bank.recon.state', 'All');
  const [group, setGroup] = useKeptState('bank.recon.group', 'month');
  const [openKeys, setOpenKeys] = useState(null); // null = "anything still to match is open"
  const [clientFilter, setClientFilter] = useKeptState('bank.recon.client', 'All');
  const [tab, setTab] = useKeptState('bank.tab', 'un');
  const [pill, setPill] = useKeptState('bank.pill', 'all');
  const [per, setPer] = useState(200);
  const [page, setPage] = useState(0);

  const [picked, setPicked] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [dialog, setDialog] = useState(null); // {kind, ...}
  // S5 / S6: the proof strip, what the bank takes, and the hand-loans pill.
  const [extras, setExtras] = useState({ proof: null, charges: null, loans: null });
  const [loansOpen, setLoansOpen] = useState(false);
  // /bank?line=<txnId>&invoice=<invoiceId> — an invoice's "Open in Bank & Reconciliation": that exact
  // statement line opens in its full window (over its own account's lines, Every line tab) for anyone who
  // may see this screen; only a login with edit gets the write buttons inside it. A line that is gone says
  // so plainly and nothing else is opened.
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const deepLine = params.get('line') || '';
  const deepInvoice = params.get('invoice') || '';
  const deepShown = useRef('');
  const onDeepLoaded = useCallback((d) => {
    if (deepShown.current === d.id) return;
    deepShown.current = d.id;
    if (d.bankAccountId) setAccountId(d.bankAccountId);
    setTab('all'); setPage(0); setView('account');
  }, []);
  const closeDeep = useCallback(() => {
    deepShown.current = '';
    setParams((q) => { const n = new URLSearchParams(q); n.delete('line'); n.delete('invoice'); return n; }, { replace: true });
  }, [setParams]);
  // Back to the invoice: one step back when the invoice is what opened this page, else straight to it.
  const backToInvoice = useCallback(() => {
    if (window.history.state && window.history.state.idx > 0) navigate(-1);
    else navigate(`/invoices/${encodeURIComponent(deepInvoice)}#proof`);
  }, [navigate, deepInvoice]);

  // Only the newest load's answer is used — an older one (say the first account, asked before a deep-linked
  // line said which account it is on) must not land after it and switch the account back.
  const loadSeq = useRef(0);
  const load = useCallback(() => {
    const mine = ++loadSeq.current;
    const fresh = () => mine === loadSeq.current;
    Promise.all([
      api.get('/bank/proof').then((r) => r.data).catch(() => null),
      api.get('/bank/charges').then((r) => r.data).catch(() => ({ failed: true, months: [] })),
      api.get('/bank/hand-loans').then((r) => r.data.summary).catch(() => null),
    ]).then(([proof, charges, loans]) => setExtras({ proof, charges, loans }));
    api.get('/bank/accounts').then((a) => {
      if (!fresh()) return;
      setAccounts(a.data.accounts);
      setCashInHand(a.data.cashInHand);
      const id = a.data.accounts.some((x) => x.id === accountId) ? accountId : (a.data.accounts[0]?.id || '');
      if (id !== accountId) setAccountId(id);
      if (!id) return;
      const q = `?bankAccountId=${encodeURIComponent(id)}`;
      Promise.all([
        api.get(`/bank${q}`),
        api.get(`/bank/summary${q}`),
        api.get('/invoices'),
        api.get(`/bank/position${q}`),
        api.get(`/bank/groups${q}&group=${group}`),
        api.get(`/bank/marks${q}`),
        api.get(`/bank/imports${q}`),
        api.get('/bank/rules'),
      ]).then(([t, s, i, p, g, m, im, r]) => {
        if (!fresh()) return;
        setTransactions(t.data);
        setSummary(s.data);
        setInvoices(i.data);
        setPosition(p.data);
        setGroups(g.data);
        setMarks(m.data);
        setImports(im.data);
        setRules(r.data);
      });
    });
  }, [accountId, group]);
  useEffect(load, [load]);

  const account = accounts.find((a) => a.id === accountId) || null;
  const byId = useMemo(() => new Map(transactions.map((t) => [t.id, t])), [transactions]);
  const markById = useMemo(() => new Map((marks?.marks || []).map((m) => [m.id, m])), [marks]);

  // Every transition goes through here so the failure message from the API is
  // the one the accountant reads, rather than a silent no-op.
  async function act(id, verb, body, said) {
    setBusy(`${id}:${verb}`);
    setError('');
    setNote('');
    try {
      const res = await api.post(`/bank/${id}/${verb}`, body || {});
      if (said) setNote(said(res.data));
      else if (verb === 'reconcile' && res.data.unallocated > 0.5) {
        setNote(`Reconciled — ${money2(res.data.unallocated)} of this credit is more than the invoice owed and is left unallocated.`);
      } else if (verb === 'unmatch' && res.data.reversed > 0) {
        setNote(`Unmatched — ${money2(res.data.reversed)} went back to outstanding.`);
      }
      load();
      return res.data;
    } catch (e) {
      setError(e.response?.data?.error || 'That did not work.');
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function call(method, url, body, said) {
    setError('');
    setNote('');
    try {
      const res = await api[method](url, body);
      if (said) setNote(said(res.data));
      load();
      return res.data;
    } catch (e) {
      setError(e.response?.data?.error || 'That did not work.');
      return null;
    }
  }

  const openInvoices = invoices.filter((i) => i.status !== 'Cancelled' && i.outstanding > 0.5);
  const clientNames = useMemo(
    () => [...new Set(invoices.map((i) => i.client?.name).filter(Boolean))].sort(),
    [invoices],
  );

  // Hand loans is a popup over whichever view is open (S6).
  const goView = useCallback((v) => (v === 'loans' ? setLoansOpen(true) : setView(v)), []);
  const shared = {
    account, accounts, accountId, setAccountId, transactions, byId, summary, position, invoices,
    openInvoices, clientNames, groups, marks, markById, imports, rules, cashInHand,
    act, call, busy, picked, setPicked, setDialog, setView: goView, load, canManage,
  };
  const openReview = () => {
    const a = [...accounts].sort((x, y) => y.stat.unmatched - x.stat.unmatched)[0];
    setDialog(null);
    if (a && !accountId) setAccountId(a.id);
    setTab('un'); setPill('rev'); setPage(0); setView('account');
  };

  return (
    <div>
      {error && <div className="notice red">{error}</div>}
      {note && <div className="notice">{note}</div>}

      {view === 'overview' && (
        <Overview {...shared} extras={extras} setTab={setTab} setPill={setPill} />
      )}
      {view === 'account' && (
        <AccountView
          {...shared}
          tab={tab} setTab={setTab} pill={pill} setPill={setPill}
          per={per} setPer={setPer} page={page} setPage={setPage}
        />
      )}
      {loansOpen && (
        <HandLoans canManage={canManage} onClose={() => setLoansOpen(false)} onChanged={load} />
      )}
      {view === 'auto' && (
        <AutoRecon accounts={accounts} canManage={canManage} onBack={() => setView('overview')} onChanged={load} />
      )}
      {view === 'recon' && (
        <Recon
          {...shared}
          state={state} setState={setState}
          group={group} setGroup={setGroup}
          openKeys={openKeys} setOpenKeys={setOpenKeys}
          clientFilter={clientFilter} setClientFilter={setClientFilter}
        />
      )}

      {deepLine && (
        <TxnDetail
          key={deepLine}
          txnId={deepLine}
          transactions={transactions}
          canManage={canManage}
          invoiceId={deepInvoice || null}
          onLoaded={onDeepLoaded}
          onBack={deepInvoice ? backToInvoice : null}
          onClose={closeDeep}
          onChanged={load}
        />
      )}

      {/* write dialogs are for edit logins only; the line window ("Details") opens for every viewer, read-only without edit */}
      {dialog && (canManage || dialog.kind === 'txn') && (
        <Dialogs
          dialog={dialog} setDialog={setDialog} setNote={setNote} onReview={openReview} {...shared}
        />
      )}
    </div>
  );
}

// ===========================================================================
// 1 · Banking Overview — every account, side by side
// ===========================================================================

function Overview({
  accounts, cashInHand, setAccountId, setView, setDialog, call, canManage, extras, setTab, setPill,
}) {
  const [q, setQ] = useKeptState('bank.overview.q', '');
  const [chargeMonth, setChargeMonth] = useKeptState('bank.overview.chargeMonth', '');
  const totalUn = accounts.reduce((s, a) => s + a.stat.unmatched, 0);
  const totalBank = accounts.reduce((s, a) => s + (a.stat.inBank != null ? a.stat.inBank : a.stat.inBooks), 0);
  const totalBooks = accounts.reduce((s, a) => s + a.stat.inBooks, 0);
  const off = accounts.filter((a) => a.stat.difference != null && Math.abs(a.stat.difference) > 1);
  const fixable = off.filter((a) => a.stat.openingGap != null && Math.abs(a.stat.openingGap) > 1);

  const open = (id) => { setAccountId(id); setView('account'); };
  // "Categorise now →" / "Review now →": the account with the most lines to
  // file, on its Uncategorised tab, with the app's suggestions first.
  const review = () => {
    const a = [...accounts].sort((x, y) => y.stat.unmatched - x.stat.unmatched)[0];
    if (!a) return;
    setAccountId(a.id); setTab('un'); setPill('rev'); setView('account');
  };

  const needle = q.trim().toLowerCase();
  const shown = needle
    ? accounts.filter((b) => `${b.bank} ${b.name || ''} ${b.accNo || ''}`.toLowerCase().includes(needle))
    : accounts;

  const proof = extras.proof;
  const charges = extras.charges;
  const months = charges?.months || [];
  const pickMonth = months.find((m) => m.key === chargeMonth) || months[0] || null;
  const maxCharge = Math.max(1, ...months.map((m) => m.amount));
  const loans = extras.loans;

  return (
    <div className="s6-bank">
      <header className="s6-head" data-sticky-head>
        <div className="s6-crumb">Teamlink Accounts / Bank &amp; Reconciliation</div>
        <h1 className="s6-title">Bank &amp; Reconciliation</h1>
        <div className="s6-desc">
          Import the bank statement, match every credit to a client and invoice automatically, and keep the running balance in
          step with the passbook.
        </div>
        <div className="s6-head-row">
          <input
            className="s6-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search this page..."
            aria-label="Search this page"
          />
          <button
            type="button"
            className="s6-bell"
            title={totalUn ? `${totalUn} transaction(s) to file — open them` : 'Nothing waiting'}
            aria-label={totalUn ? `${totalUn} transactions to file` : 'Nothing waiting'}
            onClick={review}
            disabled={!totalUn}
          >
            🔔
          </button>
          <a className="s6-btn" href="/api/bank/workbook" onClick={(e) => { e.preventDefault(); downloadWorkbook(); }}>⬇ Whole workbook</a>
        </div>
      </header>

      {proof && (
        <div className={`s6-dash ${proof.missing ? 'amber' : 'green'}`}>
          <span className={`s6-pill ${proof.missing ? 'amber' : 'green'}`}>{proof.missing ? 'Proof missing' : 'Proof attached'}</span>
          <span>
            {!proof.total ? 'No payment is on file yet — each one picks up its bank line as proof when the statement is imported.'
              : proof.missing
                ? <><b>{proof.withProof} of {proof.total} payment(s)</b> have a document behind them — <b>{proof.missing}</b> still need one.</>
                : <>All {proof.total} payment(s) have a document behind them.</>}
          </span>
        </div>
      )}

      <div className="s6-section-row">
        <h2 className="s6-h2">Banking Overview</h2>
        <div className="s6-actions">
          <button type="button" className="s6-pill-btn" onClick={() => setView('loans')}>
            🤝 Hand loans
            {loans && <span className="s6-sub">· Took {money(loans.taken)} · Cleared {money(loans.repaid)} · paid out {money(loans.paidOutNoEntry)}</span>}
          </button>
          <button type="button" className="s6-btn" onClick={() => setView('recon')}>Reconciliation</button>
          <button type="button" className="s6-btn s6-primary" onClick={() => setView('auto')}>⚡ Auto-Reconcile</button>
          {canManage && <button type="button" className="s6-btn s6-gold" onClick={() => setDialog({ kind: 'import' })}>⬆ Import statement</button>}
          {canManage && <button type="button" className="s6-btn s6-primary" onClick={() => setDialog({ kind: 'account', account: null })}>Add bank or credit card</button>}
        </div>
      </div>
      {canManage && (
        <div className="s6-actions" style={{ marginBottom: 16 }}>
          <button type="button" className="s6-btn" onClick={() => setDialog({ kind: 'rules' })}>⚙ Manage transaction rules</button>
        </div>
      )}

      <section className="s6-card gold-left">
        <div className="s6-card-head">
          <div>
            <h3 className="s6-h3">What the bank takes</h3>
            <div className="s6-sub">Charges and fees the bank cut — every account, month by month</div>
          </div>
          {months.length > 0 && (
            <label className="bks-field">
              <span className="s6-label">Month</span>
              <Combo value={pickMonth?.key || ''} onChange={(e) => setChargeMonth(e.target.value)}>
                {months.map((m) => <option key={m.key} value={m.key}>{monthLabel(m.key)} · {money(m.amount)}</option>)}
              </Combo>
            </label>
          )}
        </div>
        {!charges && <div className="s6-sub">Loading…</div>}
        {charges?.failed && <div className="s6-sub">The charges could not be loaded just now — they come back on the next refresh.</div>}
        {charges && !charges.failed && !months.length && <div className="s6-sub">No bank charge on any statement yet — they show here as soon as one is imported.</div>}
        {charges && months.length > 0 && (
          <>
            <div className="s6-stats">
              <div className="s6-stat gold">
                <div className="s6-label">{monthLabel(pickMonth.key)}</div>
                <div className="v">{money(pickMonth.amount)}</div>
                <div className="c">{pickMonth.count} charge(s) that month</div>
              </div>
              <div className="s6-stat">
                <div className="s6-label">Every month on file</div>
                <div className="v">{money(charges.total)}</div>
                <div className="c">{charges.monthsCounted} month(s) counted</div>
              </div>
              <div className="s6-stat">
                <div className="s6-label">Average a month</div>
                <div className="v">{money(charges.average)}</div>
                <div className="c">over those months</div>
              </div>
              <div className="s6-stat red">
                <div className="s6-label">Not filed yet</div>
                <div className="v">{charges.notFiled}</div>
                <div className="c">{charges.notFiled ? 'still sitting on the statement' : 'every charge is filed'}</div>
              </div>
            </div>
            <div className="s6-tbl fixed">
              <table>
                <thead>
                  <tr><th className="sort">Month</th><th className="num">Charges</th><th className="num">Amount</th><th>How it compares</th></tr>
                </thead>
                <tbody>
                  {months.map((m) => (
                    <tr key={m.key}>
                      <td className="s6-mono">{monthLabel(m.key)}</td>
                      <td className="num s6-mono">{m.count}</td>
                      <td className="num s6-mono">{money(m.amount)}</td>
                      <td>
                        <div className="s6-bar">
                          <span className="s6-dot" />
                          <span className="s6-bar-track"><span className="s6-bar-fill gold" style={{ width: `${Math.max(2, (m.amount / maxCharge) * 100)}%` }} /></span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <div className="s6-balances">
        <div className="s6-stat green">
          <div className="s6-label">Cash in hand</div>
          <div className="v">{money2(cashInHand)}</div>
          <div className="c">cash receipts less cash bills</div>
        </div>
        <div className="s6-stat">
          <div className="s6-label">Bank balance</div>
          <div className="v">{money2(totalBank)}</div>
          <div className="c">what the statements say</div>
        </div>
        <div className="s6-uncat">
          <span className="big">{totalUn}</span>
          <div>
            <div className="s6-label" style={{ color: 'var(--s6-red)' }}>Uncategorised transactions</div>
            {totalUn
              ? <button type="button" className="s6-btn s6-link" onClick={review}>Categorise now →</button>
              : <span className="s6-sub">everything is filed</span>}
          </div>
        </div>
      </div>

      <section className="s6-card">
        <div className="s6-card-head">
          <div>
            <h3 className="s6-h3">All accounts</h3>
            <div className="s6-sub">{accounts.length} account{accounts.length === 1 ? '' : 's'} on file{needle ? ` · ${shown.length} match “${q.trim()}”` : ''}</div>
          </div>
        </div>
        <ScrollSync className="s6-tbl" deps={[shown.length]}>
          <table style={{ minWidth: 980 }}>
            <thead>
              <tr>
                <th className="sort">Account details</th>
                <th className="num">Uncategorised</th>
                <th className="num">Amount in bank</th>
                <th className="num">Amount in the books</th>
                <th>Status</th>
                <th />
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((b) => {
                const s = b.stat;
                const canFix = s.openingGap != null && Math.abs(s.openingGap) > 1
                  && s.difference != null && Math.abs(s.difference) > 1;
                const status = s.inBank == null
                  ? (s.lines ? 'no balance column on the statement' : 'nothing imported yet')
                  : (Math.abs(s.difference) < 1 ? 'agrees with the statement'
                    : (s.implied != null && Math.abs(s.openingGap) > 1
                      ? `out by ${signedMoney(s.difference)} — opening balance is ${money2(b.openBal)}, the statement says ${money2(s.implied)}`
                      : `out by ${signedMoney(s.difference)} — a statement is missing —`));
                return (
                  <tr key={b.id}>
                    <td>
                      <div className="s6-cell-main">{b.bank}{b.name ? ` · ${b.name}` : ''}</div>
                      <div className="s6-cell-sub">
                        {b.accNo ? `xxxx${String(b.accNo).slice(-4)}` : 'no account number'}
                        {s.last ? ` · last line ${fmtLong(s.last)}` : ' · nothing imported yet'}
                      </div>
                    </td>
                    <td className="num">
                      {s.unmatched
                        ? <button type="button" className="s6-btn s6-link s6-mono" style={{ color: 'var(--s6-red)' }} onClick={() => open(b.id)}>{s.unmatched} transaction{s.unmatched === 1 ? '' : 's'}</button>
                        : <span className="s6-pill green">all filed</span>}
                    </td>
                    <td className="num s6-mono">{s.inBank == null ? '—' : money2(s.inBank)}</td>
                    <td className="num s6-mono">{money2(s.inBooks)}</td>
                    <td className="s6-italic" style={{ minWidth: 220 }}>
                      {status}
                      {canManage && canFix && (
                        <div style={{ marginTop: 4 }}>
                          <button
                            type="button"
                            className="s6-btn sm"
                            title="Work the opening balance back from the first line the statement carries"
                            onClick={() => call('post', `/bank/accounts/${b.id}/fix-opening`, {}, (d) => `Opening balance set to ${money2(d.implied)} — the statement works it out for you.`)}
                          >
                            Fix opening
                          </button>
                        </div>
                      )}
                    </td>
                    <td><button type="button" className="s6-btn sm" onClick={() => open(b.id)}>Open</button></td>
                    <td>{canManage && <button type="button" className="s6-btn sm" aria-label="Account settings" onClick={() => setDialog({ kind: 'account', account: b })}>⚙</button>}</td>
                  </tr>
                );
              })}
              {!shown.length && <tr><td colSpan="7" className="bks-empty">{needle ? 'No account matches that search.' : 'No account yet — press Add bank or credit card.'}</td></tr>}
            </tbody>
            {shown.length > 1 && (
              <tfoot>
                <tr>
                  <td>TOTAL</td>
                  <td className="num s6-mono">{shown.reduce((s, a) => s + a.stat.unmatched, 0)}</td>
                  <td className="num s6-mono">{money2(shown.reduce((s, a) => s + (a.stat.inBank != null ? a.stat.inBank : a.stat.inBooks), 0))}</td>
                  <td className="num s6-mono">{money2(needle ? shown.reduce((s, a) => s + a.stat.inBooks, 0) : totalBooks)}</td>
                  <td colSpan="3" />
                </tr>
              </tfoot>
            )}
          </table>
        </ScrollSync>
      </section>

      {off.length > 0 && (
        <div className="s6-dash amber">
          <span>
            <b>{off.length} account{off.length === 1 ? ' does' : 's do'} not agree with the statement.</b>
            {' '}Almost always this is the <b>opening balance</b>: the app starts from the figure on the account and adds every
            line you import, so if that starting figure is wrong — or a statement was imported for a period before it — every
            total after it is out by the same amount.
            {fixable.length
              ? ` For ${fixable.length === off.length ? 'each of them' : `${fixable.length} of them`} the statement itself says what the opening balance should be. Press Fix opening on the row and the difference clears — nothing already imported is touched.`
              : ' Open the account and the reconciliation table marks the exact day a line is missing.'}
          </span>
        </div>
      )}
      <div className="s6-foot" style={{ marginBottom: 16 }}>
        <b>Amount in bank</b> is the closing balance printed on the last statement you imported.
        {' '}<b>Amount in the books</b> is this account&rsquo;s opening balance plus every line imported.
        {' '}Where they differ, a statement is missing — open the account and the table marks the exact day.
      </div>

      <BankStatements />
    </div>
  );
}

// "⬇ Whole workbook" — the file comes from the API with the login's token.
async function downloadWorkbook() {
  try {
    const r = await api.get('/bank/workbook', { responseType: 'blob' });
    const url = URL.createObjectURL(r.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bank-and-reconciliation-${todayLocal()}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    // eslint-disable-next-line no-alert
    window.alert('The workbook could not be made just now — try again in a moment.');
  }
}

// ===========================================================================
// 2 · One account — all lines, recognised, excluded
// ===========================================================================

function AccountView({
  account, accountId, transactions, setView, setDialog, act, call, busy, load,
  tab, setTab, pill, setPill, setPage, position, canManage,
}) {
  const own = transactions.filter(isOwnLine);
  const others = transactions.filter((t) => !isOwnLine(t));
  let list = tab === 'tl' ? own : transactions;
  if (tab === 'un') list = others;
  if (tab === 'un') list = list.filter((t) => t.state !== 'Reconciled' && t.state !== 'Reversed' && !t.category && !t.categoryKind && !t.excluded);
  else if (tab === 'ok') list = list.filter((t) => t.state === 'Reconciled' || t.state === 'Reversed' || t.category || t.categoryKind);
  if (tab === 'un') {
    if (pill === 'rec') list = list.filter((t) => t.read && t.read.kind !== 'none');
    else if (pill === 'pos') list = list.filter(isPossible);
    else if (pill === 'ex') list = others.filter((t) => t.excluded);
    else if (pill === 'rev') list = list.filter((t) => t.plan);
    else if (pill === 'nr') list = list.filter((t) => t.needsReview);
  }
  const [month, setMonth] = useState('');
  if (month) list = list.filter((t) => monthKey(t) === month);
  // SEARCHING A NAME LOOKS AT EVERY LINE OF THIS ACCOUNT (founder 2026-12-01: pick the bank, search a client or anyone,
  // see all their statement lines and how much came in) - not only the tab that happens to be open.
  const everyLine = month ? transactions.filter((t) => monthKey(t) === month) : transactions;
  const lf = useListFilters(everyLine, LINE_FIELDS, { sorts: LINE_SORTS, keep: 'bank.lines' });
  const found = String(lf.values.q || '').trim();
  const inTab = new Set(list.map((t) => t.id));
  const rows = found ? lf.rows : lf.rows.filter((t) => inTab.has(t.id));
  const pg = usePaged(rows, 50, 'bank.lines', `${lf.sig}|${accountId}|${tab}|${pill}|${month}`);
  const names = [...new Set(transactions.map(whoOf).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const sumOf = (type) => rows.filter((t) => t.type === type).reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const countOf = (type) => rows.filter((t) => t.type === type).length;
  if (!account) return <div className="card section">Add a bank account to begin.</div>;
  const s = account.stat;

  // Credits the narration points at an invoice for, but not clearly enough to
  // post on their own (spec 3 part 3) — waiting for a person to confirm.
  const possibleCount = others.filter((t) => !t.excluded && t.state !== 'Reconciled' && !t.category && !t.categoryKind && isPossible(t)).length;
  // S5: lines the app has a suggestion for — one-click Accept.
  const reviewCount = others.filter((t) => t.plan).length;
  // Lines the automatic pass could not settle safely (ambiguous, conflicting, nearly matching) - each carries its reason.
  const needsReviewCount = others.filter((t) => t.needsReview).length;
  // Money in that is not (fully) against an invoice yet.
  const unallocCount = transactions.filter((t) => t.type === 'Credit' && Number(t.unallocated) > 0.004 && !['Ignored', 'Reversed'].includes(t.state) && !t.category && !t.categoryKind && !t.excluded).length;
  const total = rows.length;
  // Our own lines are counted in their own tab, so they are taken off "still to file".
  const ownOpen = own.filter((t) => t.state !== 'Reconciled' && t.state !== 'Reversed' && !t.category && !t.categoryKind && !t.excluded);
  const ownOpenSum = (type) => ownOpen.filter((t) => t.type === type).reduce((a, t) => a + (Number(t.amount) || 0), 0);
  const toFile = Math.max(0, s.unmatched - ownOpen.length);
  const ownSum = (type) => own.filter((t) => t.type === type && (!month || monthKey(t) === month)).reduce((a, t) => a + (Number(t.amount) || 0), 0);
  const shown = pg.slice;

  return (
    <div>
      <div className="page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={() => setView('overview')}>← All accounts</button>
          <div>
            <h1>{account.bank}{account.name ? ` · ${account.name}` : ''}</h1>
            <div className="page-sub">{account.accNo ? `Account number xxxx${String(account.accNo).slice(-4)}` : 'No account number on file'}</div>
          </div>
        </div>
        <div className="qa-row">
          {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'import' })}>⬆ Import statement</button>}
          {canManage && <button className="btn btn-sm" onClick={() => call('post', '/bank/quick-categorise', { bankAccountId: accountId }, (d) => `${d.filed} recognised debit(s) filed.`)}>⚡ Quick categorize</button>}
          {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'entry' })}>＋ Add transaction</button>}
          {canManage && <button className="btn btn-sm" title="Look at every waiting line again - after you add a bill, a vendor or a saved narration" onClick={() => call('post', '/bank/reconsider', { bankAccountId: accountId }, (d) => `Checked ${d.checked} waiting line(s): ${d.matched} matched, ${d.needsReview} need a look.`)}>🔄 Check again</button>}
          <button className="btn btn-sm" onClick={() => setView('recon')}>🧾 Reconciliation</button>
          <button className="btn btn-sm" onClick={() => setView('loans')}>🤝 Hand loans</button>
          {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'account', account })}>⚙</button>}
        </div>
      </div>

      <div className="statbar">
        <Stat n={money2(s.inBooks)} l="Amount in the books" sub="opening balance + every line imported" />
        <Stat n={s.inBank == null ? '—' : money2(s.inBank)} l="Amount in bank" sub="closing balance printed on the statement" />
        <Stat n={s.last ? fmtD(s.last) : '—'} l="Last line" sub={`${s.lines} line(s) imported`} />
      </div>

      <div className="tabbar">
        <button className={`tab-btn ${tab === 'un' ? 'active' : ''}`} onClick={() => { setTab('un'); setPage(0); }}>
          {toFile} Uncategorised transactions
        </button>
        <button className={`tab-btn ${tab === 'tl' ? 'active' : ''}`} onClick={() => { setTab('tl'); setPage(0); }}>
          {own.length} {OWN_NAME}
        </button>
        <button className={`tab-btn ${tab === 'ok' ? 'active' : ''}`} onClick={() => { setTab('ok'); setPage(0); }}>
          {s.matched} Matched transactions
        </button>
        <button className={`tab-btn ${tab === 'all' ? 'active' : ''}`} onClick={() => { setTab('all'); setPage(0); }}>
          {s.lines + s.excluded} Every line
        </button>
        <button className={`tab-btn ${tab === 'ua' ? 'active' : ''}`} onClick={() => { setTab('ua'); setPage(0); }}>
          {unallocCount} Unallocated payments
        </button>
      </div>

      {tab === 'ua' ? (
        <Unallocated accountId={accountId} canManage={canManage} onChanged={load} onOpen={(id) => setDialog({ kind: 'txn', id, transactions, canManage })} />
      ) : (
        <>
      {tab === 'un' && (
        <div className="filter-row" style={{ alignItems: 'center' }}>
          {[['all', 'All', toFile], ['nr', 'Needs review', needsReviewCount], ['rev', 'Has a suggestion', reviewCount], ['rec', 'Recognised', s.recognised], ['pos', 'Possible matches', possibleCount], ['ex', 'Excluded', s.excluded]].map(([k, l, n]) => (
            <button key={k} className={`btn btn-sm ${pill === k ? 'btn-primary' : ''}`} onClick={() => { setPill(k); setPage(0); }}>
              {l} ({n})
            </button>
          ))}
          <span style={{ flex: 1 }} />
          <span className="small-muted">{money2(Math.max(0, s.unmatchedIn - ownOpenSum('Credit')))} in · {money2(Math.max(0, s.unmatchedOut - ownOpenSum('Debit')))} out still to file</span>
        </div>
      )}

      <MonthPick rows={transactions} month={month} setMonth={setMonth} />
      {tab === 'tl' && (
        <div className="notice" data-testid="bank-own" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'baseline', margin: '8px 0', fontSize: 16 }}>
          <span>{OWN_NAME}{month ? `, ${monthName(month)}` : ''}:</span>
          <span>In <b style={{ color: 'var(--teal)', fontSize: 20 }}>{money2(ownSum('Credit'))}</b></span>
          <span>Out <b style={{ color: 'var(--red)', fontSize: 20 }}>{money2(ownSum('Debit'))}</b></span>
          <span className="small-muted">money from and to our own TeamLink account - not a client receipt, not an expense</span>
        </div>
      )}
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', margin: '4px 0' }} data-testid="bank-who">
        <span className="small-muted">Client / person</span>
        <div style={{ flex: '0 1 420px', minWidth: 220 }}>
          <Combo creatable value={found} onChange={(e) => { lf.setValue('q', e && e.target ? e.target.value : e); setPage(0); }} placeholder="Pick or type a name" aria-label="Client or person">
            <option value="">Everyone</option>
            {[...new Set([...names, ...(found ? [found] : [])])].map((n) => <option key={n} value={n}>{n}</option>)}
          </Combo>
        </div>
        {found && <button type="button" className="btn btn-sm" onClick={() => lf.setValue('q', '')}>Clear name</button>}
      </div>
      <ListFilterBar lf={lf} storageKey="bank-lines" noun="lines" />
      {found && (
        <div className="notice" data-testid="bank-found" style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'baseline', margin: '8px 0', fontSize: 16 }}>
          <span>“{found}” in {account?.bank || 'this account'}{month ? `, ${monthName(month)}` : ''}:</span>
          <span>Came in <b style={{ color: 'var(--teal)', fontSize: 20 }}>{money2(sumOf('Credit'))}</b> ({countOf('Credit')} line{countOf('Credit') === 1 ? '' : 's'})</span>
          <span>Went out <b style={{ color: 'var(--red)', fontSize: 20 }}>{money2(sumOf('Debit'))}</b> ({countOf('Debit')})</span>
          <span className="small-muted">searched in every line, whichever tab is open</span>
        </div>
      )}
      <LineTotals rows={rows} filtered={lf.activeCount > 0 || !!month} month={month} />
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Date</th><th>Statement details</th><th className="num">Deposits</th><th className="num">Withdrawals</th>
              <th>Status / linked to</th><th>What the app thinks</th><th>Action</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <tr key={t.id} style={t.excluded ? { opacity: 0.55 } : undefined}>
                <td>{fmtD(t.date)}{t.valueDate && t.valueDate !== t.date && <div className="small-muted">value {fmtD(t.valueDate)}</div>}</td>
                <td style={{ minWidth: 320 }}>
                  <span className="small-muted">Description: </span>{String(t.description || '—').slice(0, 150)}
                  {t.reference && <span className="small-muted"> (Ref/UTR {t.reference})</span>}
                  {t.needsReview && <div className="ua-why">{t.reviewReason}</div>}
                  {' '}<button type="button" className="link-btn" onClick={() => setDialog({ kind: 'txn', id: t.id, transactions, canManage })}>Details</button>
                </td>
                <td className="num" style={{ color: 'var(--teal)' }}>
                  {t.type !== 'Credit' ? '—' : (canManage
                    ? <button type="button" className="link-btn" onClick={() => setDialog({ kind: 'catz', txn: t, tab: 'match' })}>{money2(t.amount)}</button>
                    : money2(t.amount))}
                </td>
                <td className="num" style={{ color: 'var(--red)' }}>
                  {t.type !== 'Debit' ? '—' : (canManage
                    ? <button type="button" className="link-btn" onClick={() => setDialog({ kind: 'catz', txn: t, tab: t.read?.kind === 'expense' ? 'cat' : 'match' })}>{money2(t.amount)}</button>
                    : money2(t.amount))}
                </td>
                <td>
                  <span className={`status ${STATE_CLASS[t.displayState || t.state] || ''}`}>{t.displayState || t.state}</span>
                  {(t.clientName || t.vendor) && <div className="small-muted">{t.clientName || t.vendor}</div>}
                  {t.linkedTo && <div className="small-muted">{t.linkedTo.kind === 'invoice' ? `${t.linkedTo.count} invoice(s)` : t.linkedTo.label}</div>}
                  {!isOwnLine(t) && t.difference != null && Math.abs(t.difference) > 0.004 && <div className="small-muted" title="Amount minus what it is linked to">difference {money2(t.difference)}</div>}
                </td>
                <td>
                  {isOwnLine(t) ? (
                    <><b>{OWN_NAME}</b><div className="small-muted">{t.type === 'Credit' ? 'In' : 'Out'} - our own account</div></>
                  ) : (
                    <>
                      <Thinks txn={t} />
                      {t.plan && <PlanLine txn={t} canManage={canManage} act={act} busy={busy} />}
                    </>
                  )}
                </td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {!canManage ? <span className="cell-muted">—</span> : (t.state === 'Reconciled' || t.category || t.categoryKind) ? (
                    <>
                      {t.category && !t.createdBillId && !t.billLinks && t.state !== 'Reconciled' && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'catz', txn: t, tab: 'cat' })}>✎ Edit</button>}{' '}
                      <button
                        className="btn btn-sm"
                        disabled={busy === `${t.id}:unmatch`}
                        onClick={() => ((t.state !== 'Reconciled' && (t.category || t.categoryKind)) ? act(t.id, 'uncategorise') : act(t.id, 'unmatch'))}
                      >
                        Undo
                      </button>
                    </>
                  ) : (
                    <>
                      {/* P4: a client-only line whose client has several open invoices says so. */}
                      <button className="btn btn-primary btn-sm" onClick={() => setDialog({ kind: 'catz', txn: t, tab: 'match' })}>
                        {t.type === 'Credit' && t.read?.kind === 'named' && (t.read.options || []).length > 1 ? 'Select invoice' : 'Match'}
                      </button>{' '}
                      <button className="btn btn-sm" onClick={() => setDialog({ kind: 'catz', txn: t, tab: 'cat' })}>Categorise</button>{' '}
                      <button className="btn btn-sm" onClick={() => act(t.id, 'exclude', { excluded: !t.excluded })}>{t.excluded ? 'Bring back' : 'Exclude'}</button>
                    </>
                  )}
                  {/* founder 2026-11-28: a line that came from no statement file (typed by hand / sample) can be deleted. */}
                  {canManage && !t.importBatch && !t.importFile && !t.createdBillId && !t.billLinks && t.state !== 'Reconciled' && (
                    <> <DeleteLine txn={t} call={call} /></>
                  )}
                </td>
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan="7" className={lf.activeCount ? undefined : 'empty'}>
                  {lf.activeCount ? <ListEmpty lf={lf} noun="lines" />
                    : (s.lines ? 'Nothing in this list.' : 'No lines yet. Press Import statement and choose your bank’s CSV or Excel file.')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {total > 0 && <Pager page={pg} noun="lines" />}
      <div className="small-muted" style={{ marginTop: 8 }}>
        Press a <b>deposit</b> or a <b>withdrawal</b> figure to open it — every match the app can see, and a form to file it by hand.
        {' '}<b>Exclude</b> leaves a line on file but out of the count, for a transfer you never want to categorise.
      </div>

        </>
      )}

      <DuplicatesCard position={position} accountId={accountId} call={call} canManage={canManage} />
      <HowMatchCard position={position} />
    </div>
  );
}

// S5: the app's suggestion for a line nobody has filed, with one-click Accept
// (POST /bank/:id/accept — the same match + proof the import runs on its own).
const PLAN_TONE = { high: ['green', 'sure'], medium: ['amber', 'likely'], low: ['red', 'a guess'] };
function PlanLine({ txn, canManage, act, busy }) {
  const p = txn.plan;
  const [tone, word] = PLAN_TONE[p.confidence] || PLAN_TONE.low;
  return (
    <div className="bk-plan">
      <span className={`s6-pill ${tone}`}>{word}</span>
      <span>Suggested: <b>{p.label}</b></span>
      {canManage && (
        <button
          type="button"
          className="btn btn-primary btn-sm"
          disabled={busy === `${txn.id}:accept`}
          onClick={() => act(txn.id, 'accept', { key: p.key }, (d) => `Accepted — ${d.label}. The bank line is filed as its proof${d.rule ? ` · next time "${d.rule.match}" is filed on its own` : ''}.`)}
        >
          Accept
        </button>
      )}
    </div>
  );
}

const POSSIBLE_KINDS = ['possible', 'named', 'amount', 'many', 'client'];
const isPossible = (t) => t.type === 'Credit' && t.read && (POSSIBLE_KINDS.includes(t.read.kind) || (t.read.kind === 'already' && !t.read.clear));

// The two proofs of a payment filed as an office expense: the bank statement line itself, and the bill / challan.
function ExpenseProofs({ txn }) {
  const { user } = useAuth();
  const [added, setAdded] = useState({});
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState('');
  if (!txn.bills?.length) return null;
  const canEdit = can(user, 'accounts', 'accounts', 'Office & Expenses', 'edit');
  const upload = async (id, file) => {
    if (!file) return;
    setBusy(id); setError('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await api.post(`/office-expenses/${id}/proof`, fd);
      setAdded((a) => ({ ...a, [id]: r.data.proofName || file.name }));
    } catch (e) { setError(e.response?.data?.error || 'The file could not be uploaded.'); }
    setBusy(null);
  };
  const view = async (id) => {
    setError('');
    try {
      const r = await api.get(`/office-expenses/${id}/proof/file`, { params: { inline: 1 }, responseType: 'blob' });
      window.open(URL.createObjectURL(r.data), '_blank');
    } catch (e) { setError('The file could not be opened.'); }
  };
  return (
    <div className="small-muted">
      <div>✓ Proof 1: bank statement line</div>
      {txn.bills.map((b) => {
        const name = added[b.id] || b.proofName;
        return (
          <div key={b.id}>
            {name ? '✓' : '✗'} Proof 2 ({b.code}): {name || 'bill / challan not added'}{' '}
            {(added[b.id] || b.hasFile) && <button type="button" className="link-btn" onClick={() => view(b.id)}>View</button>}{' '}
            {canEdit && (
              <label className="link-btn" style={{ cursor: 'pointer' }}>
                {busy === b.id ? 'Uploading…' : name ? 'Replace' : 'Add bill / challan'}
                <input type="file" accept=".pdf,.png,.jpg,.jpeg,.webp" hidden disabled={busy === b.id} onChange={(e) => { upload(b.id, e.target.files[0]); e.target.value = ''; }} />
              </label>
            )}
          </div>
        );
      })}
      {error && <div className="status priority-high">{error}</div>}
    </div>
  );
}

// What the app thinks a line is, before anyone has said anything.
function Thinks({ txn }) {
  if (txn.category || txn.counterparty) {
    return (
      <>
        <b>{txn.category || txn.counterparty}</b>{' '}
        <span className="status">{txn.categoryKind === 'transfer' ? 'our own transfer' : txn.categoryKind === 'hand' ? 'hand loan' : 'office expense'}</span>
        <ExpenseProofs txn={txn} />
      </>
    );
  }
  if (txn.state === 'Reconciled') {
    return (
      <>
        <b>{txn.matchedInvoice?.invoiceNumber || '—'}</b>
        {txn.clientName && <div className="small-muted">{txn.clientName}</div>}
        {txn.matchedInvoice?.candidate && <div className="small-muted">Candidate: {txn.matchedInvoice.candidate}</div>}
        <div className="small-muted">posted as a client receipt</div>
      </>
    );
  }
  const r = txn.read;
  if (!r || r.kind === 'none') return <span className="status priority-medium">not categorised</span>;
  return (
    <>
      {r.client && <b>{r.client} </b>}
      {r.party && <b>{r.party} </b>}
      <span className={`status ${r.tagClass}`}>{r.tag}</span>
      <div className="small-muted">✦ {String(r.why || '').slice(0, 90)}</div>
    </>
  );
}

// ===========================================================================
// 3 · Reconciliation — every line against the balance the bank printed
// ===========================================================================

function Recon({
  account, accounts, accountId, setAccountId, transactions, byId, summary, position, openInvoices,
  clientNames, groups, marks, markById, imports, setView, setDialog, act, call, busy, picked, setPicked,
  state, setState, group, setGroup, openKeys, setOpenKeys, clientFilter, setClientFilter, canManage,
}) {
  const [month, setMonth] = useState('');
  const lf = useListFilters(month ? transactions.filter((t) => monthKey(t) === month) : transactions, RECON_FIELDS, { keep: 'bank.recon' });
  if (!account) return <div className="card section">Add a bank account to begin.</div>;

  // The State tab, then Search / Type / Date range on top of it.
  const stateRows = state === 'All' ? lf.rows : lf.rows.filter((t) => (t.displayState || t.state) === state);
  const keep = new Set(stateRows.map((t) => t.id));
  const narrowed = lf.activeCount > 0;

  const credits = transactions.filter((t) => t.type === 'Credit');
  const debits = transactions.filter((t) => t.type === 'Debit');
  const unposted = credits.filter((t) => t.state !== 'Reconciled');
  const named = unposted.filter((t) => t.read && (t.read.kind === 'sure' || t.read.kind === 'named'));
  const recognisedDebits = debits.filter((t) => t.state !== 'Reconciled' && !t.category && !t.categoryKind && t.read && t.read.category).length;
  const readTotal = position ? Object.values(position.reading).reduce((s, n) => s + n, 0) : 0;
  const totIn = credits.reduce((s, t) => s + Number(t.amount || 0), 0);
  const totOut = debits.reduce((s, t) => s + Number(t.amount || 0), 0);

  // Until you collapse something yourself, any group with credits still to
  // match is already open — what needs doing is never hidden behind a triangle.
  const O = openKeys || Object.fromEntries(groups.filter((g) => g.open).map((g) => [g.key, 1]));
  const toggle = (k) => setOpenKeys({ ...O, [k]: O[k] ? undefined : 1 });
  const allOpen = Object.values(O).filter(Boolean).length > 0;

  const lineRow = (t, kid) => {
    if (!keep.has(t.id)) return null;
    const r = t.read;
    const tone = t.state !== 'Reconciled' && t.type === 'Credit' && r
      ? (r.kind === 'none' ? 'var(--red-tint)' : (r.kind === 'sure' || r.kind === 'named') ? 'var(--teal-tint)' : 'var(--amber-tint)')
      : '';
    const diff = (t.balance == null || t.runningBalance == null) ? null : Number((t.balance - t.runningBalance).toFixed(2));
    const main = (
      <tr key={t.id} style={tone ? { background: tone } : undefined}>
        <td>{kid ? '└ ' : ''}{fmtD(t.date)}</td>
        <td style={{ maxWidth: 340 }}>
          <span className="small-muted">Description: </span>{String(t.description || '—').slice(0, 140)}
          {t.reference && <span className="small-muted"> (Ref# {t.reference})</span>}
        </td>
        <td className="num">{t.type === 'Debit' ? money(t.amount) : '—'}</td>
        <td className="num" style={{ color: 'var(--teal)' }}>{t.type === 'Credit' ? money(t.amount) : '—'}</td>
        <td className="num">{t.balance == null ? '—' : money(t.balance)}</td>
        <td className="num">{t.runningBalance == null ? '—' : money(t.runningBalance)}</td>
        <td className="num">{diff == null ? '—' : <b style={{ color: gapColor(diff) }}>{signedMoney(diff)}</b>}</td>
        <td><Against txn={t} /></td>
        <td><span className={`status ${STATE_CLASS[t.state] || ''}`}>{t.state}</span></td>
        <td style={{ minWidth: 300 }}>
          <Actions
            txn={t}
            openInvoices={openInvoices}
            picked={picked[t.id] || ''}
            onPick={(v) => setPicked({ ...picked, [t.id]: v })}
            act={act}
            busy={busy}
            setDialog={setDialog}
            canManage={canManage}
          />
        </td>
      </tr>
    );
    if (!t.breakHere) return main;
    const bk = t.breakHere;
    return (
      <Fragment key={`${t.id}-wrap`}>
        <tr style={{ background: 'var(--amber-tint)' }}>
          <td><span className="status priority-high">gap</span></td>
          <td colSpan="8" className="small-muted">
            On <b>{fmtD(bk.date)}</b> the day does not tie — after <b>{fmtD(bk.prevDate)}</b> the balance should have reached
            {' '}{money2(bk.at.balance - bk.gap)}, but the statement prints {money2(bk.at.balance)}, a difference of
            {' '}<b>{bk.gap < 0 ? '−' : '+'}{money2(Math.abs(bk.gap))}</b>.{' '}
            {bk.gap < 0
              ? <>A payment of <b>{money(Math.abs(bk.gap))}</b> went out and was never imported.</>
              : <>A receipt of <b>{money(Math.abs(bk.gap))}</b> came in and was never imported.</>}
            {' '}<b>Download {fmtD(bk.prevDate)} to {fmtD(bk.date)}</b> from net banking again and import it — nothing here is
            deleted, the missing line simply slots in and the difference clears.
          </td>
          <td />
        </tr>
        {main}
      </Fragment>
    );
  };

  const noteRow = (n, kid) => (
    <tr key={n.id} style={{ background: 'var(--navy-tint)' }}>
      <td>{kid ? '└ ' : ''}{fmtD(n.date)}</td>
      <td><b>{n.kind}</b> — typed in by {n.recordedBy || '—'}{n.note ? <div>{n.note}</div> : null}</td>
      <td className="num">—</td>
      <td className="num">{n.cleared == null ? '—' : money(n.cleared)}</td>
      <td className="num">{n.balance == null ? '—' : money(n.balance)}</td>
      <td className="num">{n.books == null ? '—' : money(n.books)}</td>
      <td className="num">{n.gap == null ? '—' : <b style={{ color: gapColor(n.gap) }}>{signedMoney(n.gap)}</b>}</td>
      <td>
        <span className="status">note</span>
        {n.match && <div className="small-muted">watching “{n.match}”</div>}
      </td>
      <td />
      <td>
        {canManage
          ? <button className="btn btn-sm" onClick={() => call('delete', `/bank/marks/${n.id}`, undefined, () => 'Removed.')}>Delete</button>
          : <span className="cell-muted">—</span>}
      </td>
    </tr>
  );

  const groupRow = (g) => (
    <tr key={g.key} style={{ background: 'var(--line-soft)' }}>
      <td>
        <button type="button" className="link-btn" onClick={() => toggle(g.key)}>{O[g.key] ? '▾' : '▸'}</button>{' '}
        <b>{group === 'month' ? monthLabel(g.label) : g.label}</b>
      </td>
      <td className="small-muted">
        {g.rows.length} line(s){g.notes.length ? ` · ${g.notes.length} note(s)` : ''} ·
        {' '}{group === 'month' ? `to ${fmtD(g.on)}` : g.sub.replace(/(\d{4}-\d{2}-\d{2})/g, (d) => fmtD(d))}
      </td>
      <td className="num"><b>{g.out ? money(g.out) : '—'}</b></td>
      <td className="num" style={{ color: 'var(--teal)' }}><b>{g.in ? money(g.in) : '—'}</b></td>
      <td className="num">{g.bank == null ? <span className="small-muted">no balance</span> : money(g.bank)}</td>
      <td className="num">{g.books == null ? '—' : money(g.books)}</td>
      <td className="num">{g.gap == null ? '—' : <b style={{ color: gapColor(g.gap) }}>{signedMoney(g.gap)}</b>}</td>
      <td>
        {g.open
          ? <span className="status priority-high">{g.open} to match</span>
          : <span className="status priority-low">all matched</span>}
        {g.posted ? <div className="small-muted">{g.posted} posted</div> : null}
      </td>
      <td colSpan="2" />
    </tr>
  );

  let body = [];
  if (group === 'none') {
    const g = groups[0] || { rows: [], notes: [] };
    const merged = [
      ...g.rows.map((id) => ({ d: byId.get(id)?.date, t: byId.get(id) })),
      ...g.notes.map((id) => ({ d: markById.get(id)?.date, n: markById.get(id) })),
    ].filter((x) => x.t || x.n).sort((a, b) => String(b.d).localeCompare(String(a.d)));
    body = merged.map((x) => (x.t ? lineRow(x.t, false) : (narrowed ? null : noteRow(x.n, false))));
  } else {
    groups.forEach((g) => {
      // Under a search / type / date filter, a group with no line left in it
      // is left out rather than shown empty.
      if (narrowed && !g.rows.some((id) => keep.has(id))) return;
      body.push(groupRow(g));
      if (!O[g.key]) return;
      const merged = [
        ...g.rows.map((id) => ({ d: byId.get(id)?.date, t: byId.get(id) })),
        ...g.notes.map((id) => ({ d: markById.get(id)?.date, n: markById.get(id) })),
      ].filter((x) => x.t || x.n).sort((a, b) => String(b.d).localeCompare(String(a.d)));
      merged.forEach((x) => body.push(x.t ? lineRow(x.t, true) : (narrowed ? null : noteRow(x.n, true))));
    });
  }
  body = body.filter(Boolean);

  return (
    <div>
      <div className="page-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button className="btn btn-sm" onClick={() => setView('overview')}>← All accounts</button>
          <div>
            <h1>Bank &amp; Reconciliation</h1>
            <div className="page-sub">Reconciliation · every line against the balance the bank printed</div>
          </div>
        </div>
      </div>

      <div className="filter-row">
        <label>
          Bank account
          <Combo value={accountId} onChange={(e) => setAccountId(e.target.value)}>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bank}{a.accNo ? ` · ****${String(a.accNo).slice(-4)}` : ''}{a.name ? ` · ${a.name.slice(0, 22)}` : ''}
              </option>
            ))}
          </Combo>
        </label>
        <label>
          Group by
          <Combo value={group} onChange={(e) => { setGroup(e.target.value); setOpenKeys(null); }}>
            {BANK_GROUPS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Combo>
        </label>
        <label>
          Client
          <Combo value={clientFilter} onChange={(e) => setClientFilter(e.target.value)}>
            <option value="All">All</option>
            {clientNames.map((c) => <option key={c} value={c}>{c}</option>)}
          </Combo>
        </label>
        {group !== 'none' && (
          <button className="btn btn-sm" onClick={() => setOpenKeys(allOpen ? {} : Object.fromEntries(groups.map((g) => [g.key, 1])))}>
            {allOpen ? 'Collapse all' : 'Open all'}
          </button>
        )}
        <span style={{ flex: 1 }} />
        {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'import' })}>⬆ Import statement</button>}
        {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'entry' })}>＋ Entry by hand</button>}
        <button className="btn btn-sm" onClick={() => setView('loans')}>🤝 Hand loans</button>
        {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'mark' })}>✎ Note a balance</button>}
        {canManage && <button className="btn btn-sm" onClick={() => setDialog({ kind: 'account', account })}>⚙ Account details</button>}
        {canManage && <button className="btn btn-primary btn-sm" onClick={() => setDialog({ kind: 'account', account: null })}>🏦 Add account</button>}
      </div>

      <div className="statbar">
        <Stat n={money(account.stat.inBooks)} l="Bank balance" sub={`Opening ${money(account.openBal)} + ${transactions.length} line(s)`} />
        <Stat n={money(totIn)} l="Money in" sub={`${credits.length} credit(s) in this period`} />
        <Stat n={money(totOut)} l="Money out" sub={`${debits.length} debit(s) in this period`} />
        <Stat n={unposted.length} l="Waiting to be posted" sub={`${money(unposted.reduce((s, t) => s + t.amount, 0))} not yet against a client`} />
      </div>

      {position && position.openingGap != null && Math.abs(position.openingGap) > 1 && (
        <div className="notice amber">
          <span>
            <b>The statement itself says the opening balance should be {money2(position.implied)}.</b>
            {' '}The account carries {money2(account.openBal)}, which is why every month below is off by {money2(Math.abs(position.openingGap))}.
            {' '}
            {canManage && (
              <button className="btn btn-sm" onClick={() => call('post', `/bank/accounts/${account.id}/fix-opening`, {}, (d) => `Opening balance set to ${money2(d.implied)}.`)}>
                Set it to {money(position.implied)}
              </button>
            )}
          </span>
        </div>
      )}

      {clientFilter !== 'All' && <ClientPanel name={clientFilter} invoices={openInvoices} transactions={transactions} onClear={() => setClientFilter('All')} />}

      {position && readTotal > 0 && (
        <div className="notice">
          <span>
            Of the {readTotal} unmatched credit(s):
            {' '}<b>{position.reading['client named']}</b> name a client,
            {' '}<b>{position.reading['amount only — check']}</b> fit one invoice on amount alone,
            {' '}<b>{position.reading['several match']}</b> could be several invoices,
            {' '}<b>{position.reading['check invoice']}</b> name a client with nothing outstanding, and
            {' '}<b>{position.reading['no match']}</b> have no match at all.
          </span>
        </div>
      )}

      <MonthPick rows={transactions} month={month} setMonth={setMonth} />
      <ListFilterBar lf={lf} storageKey="bank-recon" noun="lines" />
      <LineTotals rows={stateRows} filtered={narrowed || state !== 'All' || !!month} month={month} />
      <div className="tabbar">
        {STATES.map((s) => (
          <button key={s} className={`tab-btn ${state === s ? 'active' : ''}`} onClick={() => setState(s)}>
            {s}{summary && s !== 'All' ? ` (${summary[s.toLowerCase()]})` : ''}
          </button>
        ))}
      </div>

      <div className="card section">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
          <h3 style={{ margin: 0 }}>{account.bank}{account.accNo ? ` · ****${String(account.accNo).slice(-4)}` : ''}</h3>
          <span className="small-muted">
            {transactions.length} line(s){unposted.length ? ` · ${unposted.length} credit(s) still to match` : ' · everything matched'}
            {' '}· grouped by {(BANK_GROUPS.find((x) => x[0] === group) || [])[1]}
          </span>
          <span style={{ flex: 1 }} />
          {canManage && named.length > 0 && (
            <button className="btn btn-sm" onClick={() => call('post', '/bank/post-all-named', { bankAccountId: accountId }, (d) => `${d.posted} credit(s) posted · ${money(d.value)} matched by client name.`)}>
              ⚡ Post all {named.length} matched credit(s)
            </button>
          )}
          {canManage && recognisedDebits > 0 && (
            <button
              className="btn btn-sm"
              title="Every debit the app already recognises becomes an office bill"
              onClick={() => call('post', '/bank/quick-categorise', { bankAccountId: accountId }, (d) => `${d.filed} recognised debit(s) filed.`)}
            >
              ✓ Categorise {recognisedDebits} recognised debit(s)
            </button>
          )}
          <span className="status priority-low" title="Set this in the Import statement dialog">auto-post on</span>
        </div>
        <div className="tbl-wrap">
          <table style={{ minWidth: 1240 }}>
            <thead>
              <tr>
                <th>Date</th><th>Statement details</th><th className="num">Withdrawals</th><th className="num">Deposits</th>
                <th className="num">Bank says</th><th className="num">This app says</th><th className="num">Difference</th>
                <th>Against</th><th>State</th><th>Action</th>
              </tr>
            </thead>
            <tbody>
              {body.length ? body : (narrowed ? <tr><td colSpan="10"><ListEmpty lf={lf} noun="lines" /></td></tr> : (
                <tr><td colSpan="10" className="empty">No lines in this period. Press <b>Import statement</b> and choose your bank&rsquo;s CSV or Excel file.</td></tr>
              ))}
            </tbody>
            {transactions.length > 0 && (
              <tfoot>
                <tr>
                  <td>TOTAL</td>
                  <td className="small-muted">{transactions.length} line(s)</td>
                  <td className="num">{money(totOut)}</td>
                  <td className="num">{money(totIn)}</td>
                  <td className="num">{position?.inBank == null ? '—' : money(position.inBank)}</td>
                  <td className="num">{money(account.stat.inBooks)}</td>
                  <td colSpan="4" />
                </tr>
              </tfoot>
            )}
          </table>
        </div>
        <div className="small-muted" style={{ marginTop: 8 }}>
          <b>Bank says</b> is the balance printed on the statement. <b>This app says</b> is your opening balance plus every line
          imported up to that point. Where they differ, a line is missing — the table marks the exact place. Rows shaded blue are
          notes typed in by hand.
        </div>
      </div>

      <BalanceLogCard marks={marks} account={account} call={call} canManage={canManage} />
      <ImportsCard imports={imports} transactions={transactions} call={call} canManage={canManage} account={account} accounts={accounts} />
      <DuplicatesCard position={position} accountId={accountId} call={call} canManage={canManage} />
      <HowMatchCard position={position} />
    </div>
  );
}

// What a credit is up against, in the accounting application's own words.
function Against({ txn }) {
  if (txn.state === 'Reconciled') {
    return (
      <>
        <b>{txn.matchedInvoice?.invoiceNumber || '—'}</b>
        <div className="small-muted">{(txn.clientName || txn.matchedInvoice?.client || '').slice(0, 26)}</div>
        {txn.matchedInvoice?.candidate && <div className="small-muted">Candidate: {txn.matchedInvoice.candidate}</div>}
        {txn.excess > 0 && <span className="status priority-medium">{money(txn.excess)} unposted</span>}
      </>
    );
  }
  if (txn.state === 'Ignored') return <span className="small-muted">{txn.ignoredReason || 'Ignored'}</span>;
  if (txn.category || txn.counterparty) {
    return (
      <>
        <b>{txn.category || txn.counterparty}</b>{' '}
        <span className="status">{txn.categoryKind === 'transfer' ? 'our own transfer' : txn.categoryKind === 'hand' ? 'hand loan' : 'office expense'}</span>
        <ExpenseProofs txn={txn} />
      </>
    );
  }
  const r = txn.read;
  if (!r) return <span className="small-muted">—</span>;
  return (
    <>
      <span className={`status ${r.tagClass}`}>{r.tag}</span>
      {r.party && <b> {r.party}</b>}
      <div className="small-muted">{r.why}</div>
      {r.client && <div><b>{r.client}</b></div>}
      {r.plan?.parts?.length > 1 && (
        <div className="small-muted">{r.plan.parts.map((p) => `${p.invoiceNumber} ${money(p.amount)}`).join(' · ')}</div>
      )}
    </>
  );
}

// The buttons a line actually offers depend on where it sits in the state machine.
function Actions({ txn, openInvoices, picked, onPick, act, busy, setDialog, canManage }) {
  const waiting = (verb) => busy === `${txn.id}:${verb}`;

  // Every button below writes, so a view-only login gets the column's placeholder
  // rather than a row of controls the API would refuse.
  if (!canManage) return <span className="cell-muted">—</span>;

  if (txn.state === 'Ignored') {
    return <button className="btn btn-sm" disabled={waiting('unignore')} onClick={() => act(txn.id, 'unignore')}>Restore</button>;
  }

  if (txn.state === 'Reconciled') {
    return (
      <>
        <span className="small-muted" style={{ marginRight: 8 }}>Closed off.</span>
        <button className="btn btn-sm" disabled={waiting('unmatch')} onClick={() => act(txn.id, 'unmatch')}>Undo</button>
      </>
    );
  }

  if (txn.state === 'Matched') {
    return (
      <div className="qa-row">
        <button className="btn btn-primary btn-sm" disabled={waiting('reconcile')} onClick={() => act(txn.id, 'reconcile')}>Reconcile</button>
        <button className="btn btn-sm" disabled={waiting('unmatch')} onClick={() => act(txn.id, 'unmatch')}>Unmatch</button>
        <button className="btn btn-sm" disabled={waiting('ignore')} onClick={() => act(txn.id, 'ignore')}>Ignore</button>
      </div>
    );
  }

  // Unmatched. Debits are never matched to an invoice — they can only be filed
  // or parked.
  if (txn.type !== 'Credit') {
    return (
      <div className="qa-row">
        <button className="btn btn-sm" onClick={() => setDialog({ kind: 'catz', txn, tab: 'match' })}>Match</button>
        <button className="btn btn-sm" onClick={() => setDialog({ kind: 'catz', txn, tab: 'cat' })}>Categorise</button>
        <button className="btn btn-sm" disabled={waiting('ignore')} onClick={() => act(txn.id, 'ignore')}>Ignore</button>
      </div>
    );
  }

  const r = txn.read;
  const sure = r && (r.kind === 'sure' || r.kind === 'named');
  const multi = r?.plan?.parts?.length > 1;
  return (
    <div className="qa-row">
      {sure && (
        <button
          className="btn btn-primary btn-sm"
          disabled={waiting('post-to-client')}
          title={multi
            ? `Settles ${r.plan.parts.map((p) => p.invoiceNumber).join(', ')} — oldest first`
            : `Posts ${money2(r.amount)} against ${r.invoiceNumber}`}
          onClick={() => act(txn.id, 'post-to-client', { client: r.client, invoiceId: r.kind === 'sure' ? r.invoiceId : undefined })}
        >
          Post{multi ? ` all ${r.plan.parts.length}` : ''} to {String(r.client || '').split(' ')[0]}
        </button>
      )}
      {/* P4 — the narration names only the client and they have several open
          invoices: pick the one this money is for, with its GST / TDS breakdown. */}
      {r && r.kind === 'named' && (r.options || []).length > 1 && (
        <button className="btn btn-sm" title="Pick which of their invoices this is — the panel shows gross, TDS and the net receivable against the bank amount" onClick={() => setDialog({ kind: 'catz', txn, tab: 'match' })}>
          Select invoice
        </button>
      )}
      {txn.suggestion && !sure && (
        <button className="btn btn-primary btn-sm" disabled={waiting('match')} onClick={() => act(txn.id, 'match')}>
          Match to {txn.suggestion.invoiceNumber}
        </button>
      )}
      <Combo value={picked} onChange={(e) => onPick(e.target.value)} style={{ maxWidth: 230 }}>
        <option value="">{r?.invoiceNumber ? '— change the invoice —' : '— choose the invoice —'}</option>
        {openInvoices.map((i) => (
          <option key={i.id} value={i.id}>
            {i.invoiceNumber || i.id.slice(-6)} · {i.client?.name?.slice(0, 20)} · {money(i.outstanding)}
          </option>
        ))}
      </Combo>
      <button className="btn btn-sm" disabled={!picked || waiting('match')} onClick={() => act(txn.id, 'match', { invoiceId: picked })}>Post</button>
      <button className="btn btn-sm" title="Every invoice this could be, and a form to file it by hand" onClick={() => setDialog({ kind: 'catz', txn, tab: 'match' })}>Match…</button>
      <button className="btn btn-sm" title="File it by hand — other income, a hand loan or our own transfer" onClick={() => setDialog({ kind: 'catz', txn, tab: 'cat' })}>Categorise</button>
      <button className="btn btn-sm" disabled={waiting('ignore')} onClick={() => act(txn.id, 'ignore')}>Ignore</button>
    </div>
  );
}

// ===========================================================================
// Cards
// ===========================================================================

// The client, seen from the bank page.
function ClientPanel({ name, invoices, transactions, onClear }) {
  const theirs = invoices.filter((i) => i.client?.name === name);
  const lines = transactions.filter((t) => t.clientName === name || t.read?.client === name);
  const inBank = lines.filter((t) => t.state === 'Reconciled').reduce((s, t) => s + Number(t.amount || 0), 0);
  const pending = theirs.reduce((s, i) => s + Number(i.outstanding || 0), 0);
  return (
    <div className="card section">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>{name}</h3>
        <span className="small-muted">{theirs.length} open invoice(s) · everything this client has done with us</span>
        <span style={{ flex: 1 }} />
        {pending > 0.5
          ? <span className="status priority-high">{money(pending)} still to come</span>
          : <span className="status priority-low">fully settled</span>}
        <button className="btn btn-sm" onClick={onClear}>✕ Clear</button>
      </div>
      <div className="statbar" style={{ marginTop: 10 }}>
        <Stat n={money(pending)} l="Still pending" sub={`${theirs.length} invoice(s) open`} />
        <Stat n={money(inBank)} l="Seen in this account" sub={`${lines.length} statement line(s)`} />
      </div>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr><th>Invoice</th><th>Raised on</th><th className="num">Invoice value</th><th className="num">Received</th><th className="num">Pending</th><th>Where it stands</th></tr>
          </thead>
          <tbody>
            {theirs.map((i) => (
              <tr key={i.id}>
                <td><b>{i.invoiceNumber || i.id.slice(-6)}</b></td>
                <td>{fmtD(i.invoiceDate)}</td>
                <td className="num">{money(i.total)}</td>
                <td className="num" style={{ color: 'var(--teal)' }}>{money(i.receivedAmount)}</td>
                <td className="num"><b style={{ color: 'var(--red)' }}>{money(i.outstanding)}</b></td>
                <td><span className={`status ${i.receivedAmount > 0.5 ? 'priority-medium' : 'priority-high'}`}>{i.receivedAmount > 0.5 ? 'part paid' : 'not paid'}</span></td>
              </tr>
            ))}
            {!theirs.length && <tr><td colSpan="6" className="empty">No invoice on file for this client in the period you are looking at.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Cleared and balance — month by month, plus notes typed by hand.
function BalanceLogCard({ marks, account, call, canManage }) {
  if (!marks) return null;
  const months = marks.months || [];
  const latest = months[0] || null;
  const totIn = months.reduce((s, m) => s + m.in, 0);
  const totOut = months.reduce((s, m) => s + m.out, 0);
  return (
    <div className="card section">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Cleared and balance — month by month</h3>
        <span className="small-muted">Worked out from the statements themselves each time you import; nothing to type</span>
        <span style={{ flex: 1 }} />
        {latest && latest.gap != null && (Math.abs(latest.gap) < 1
          ? <span className="status priority-low">reconciled</span>
          : <span className="status priority-high">off by {money(Math.abs(latest.gap))}</span>)}
      </div>
      <div className="statbar">
        <Stat n={money2(account.openBal)} l="Opening balance" sub={account.openDate ? `as on ${fmtD(account.openDate)}` : 'set on the account'} />
        <Stat n={money2(totIn)} l="Cleared in" sub={`${months.length} month(s) of statement`} />
        <Stat n={money2(totOut)} l="Cleared out" sub="debits on the statement" />
        <Stat n={money2(account.stat.inBooks)} l="Balance now" sub="opening + every line imported" />
        {latest && latest.bank != null && <Stat n={money2(latest.bank)} l="Bank says" sub={`closing balance on ${fmtD(latest.on)}`} />}
        {latest && latest.gap != null && <Stat n={signedMoney(latest.gap)} l="Difference" sub={Math.abs(latest.gap) < 1 ? 'the account agrees' : 'opening balance or a missing statement'} />}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead>
            <tr>
              <th>Month</th><th className="num">Lines</th><th className="num">Cleared in</th><th className="num">Cleared out</th>
              <th className="num">Bank says</th><th className="num">This app says</th><th className="num">Difference</th><th>Credits</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.key}>
                <td><b>{monthLabel(m.key)}</b><div className="small-muted">to {fmtD(m.on)}</div></td>
                <td className="num">{m.lines}</td>
                <td className="num" style={{ color: 'var(--teal)' }}>{m.in ? money2(m.in) : '—'}</td>
                <td className="num" style={{ color: 'var(--red)' }}>{m.out ? money2(m.out) : '—'}</td>
                <td className="num">{m.bank == null ? <span className="small-muted">no balance column</span> : money2(m.bank)}</td>
                <td className="num">{money2(m.books)}</td>
                <td className="num">{m.gap == null ? '—' : <b style={{ color: gapColor(m.gap) }}>{signedMoney(m.gap)}</b>}</td>
                <td>
                  {m.open ? <span className="status priority-high">{m.open} to match</span> : <span className="status priority-low">all matched</span>}
                  {m.posted ? <div className="small-muted">{m.posted} posted</div> : null}
                </td>
              </tr>
            ))}
            {!months.length && (
              <tr><td colSpan="8" className="empty">No statement lines yet. Press <b>Import statement</b> — the cleared amounts and the balance fill in by themselves.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="small-muted" style={{ marginTop: 8 }}>
        <b>Bank says</b> is the closing balance printed on the statement for that month. <b>This app says</b> is the opening
        balance plus every line imported up to that date. When the two agree the month is reconciled.
      </div>
      <details style={{ marginTop: 10 }}>
        <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 13 }}>
          Notes typed by hand{marks.marks.length ? ` · ${marks.marks.length}` : ''}
          <span className="small-muted"> — for a passbook figure or a cheque that is not on any statement</span>
        </summary>
        {marks.marks.length ? (
          <div className="tbl-wrap" style={{ marginTop: 8 }}>
            <table>
              <thead>
                <tr><th>Date</th><th>What</th><th className="num">Bank says</th><th className="num">Cleared</th><th className="num">This app says</th><th className="num">Difference</th><th>Note</th><th /></tr>
              </thead>
              <tbody>
                {marks.marks.map((m) => (
                  <tr key={m.id}>
                    <td>{fmtD(m.date)}<div className="small-muted">{m.recordedBy}</div></td>
                    <td>{m.kind}</td>
                    <td className="num">{m.balance == null ? '—' : money2(m.balance)}</td>
                    <td className="num">{m.cleared == null ? '—' : money2(m.cleared)}</td>
                    <td className="num">{m.books == null ? '—' : money2(m.books)}</td>
                    <td className="num">{m.gap == null ? '—' : <b style={{ color: gapColor(m.gap) }}>{signedMoney(m.gap)}</b>}</td>
                    <td className="small-muted">{m.note}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {!canManage ? <span className="cell-muted">—</span> : (
                        <>
                          {m.balance != null && /opening/i.test(m.kind) && (
                            <button className="btn btn-sm" onClick={() => call('post', `/bank/marks/${m.id}/use-opening`, {}, (d) => `Opening balance set to ${money2(d.openBal)}.`)}>Set opening</button>
                          )}{' '}
                          <button className="btn btn-sm" onClick={() => call('delete', `/bank/marks/${m.id}`, undefined, () => 'Removed.')}>Delete</button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="small-muted" style={{ marginTop: 8 }}>Nothing typed in — the table above already comes from the statements.</div>
        )}
      </details>
    </div>
  );
}

function ImportsCard({ imports, transactions, call, canManage, account, accounts }) {
  const { user } = useAuth();
  const [moving, setMoving] = useState(false);
  const [moved, setMoved] = useState(false);
  if (!transactions.length) return null;
  const files = Object.entries(transactions.filter((t) => t.importFile && (!t.bankAccountId || t.bankAccountId === account?.id))
    .reduce((m, t) => ({ ...m, [t.importFile]: (m[t.importFile] || 0) + 1 }), {}))
    .map(([name, lines]) => ({ name, lines })).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className="card section">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>Statements imported · {imports.length}</h3>
        <span className="small-muted">{transactions.length} line(s) on this account in total</span>
        <span style={{ flex: 1 }} />
        {user?.role === 'SUPER_ADMIN' && (accounts || []).length > 1 && files.length > 0 && (
          <button type="button" className="btn btn-sm" onClick={() => setMoving(true)}>Move to another account</button>
        )}
        {moving && <MoveStatements account={account} accounts={accounts} files={files} onDone={() => setMoved(true)} onClose={() => { setMoving(false); if (moved) window.location.reload(); }} />}
      </div>
      {imports.length ? (
        <div className="tbl-wrap">
          <table>
            <thead>
              <tr><th>Imported on</th><th>File</th><th>Statement period</th><th className="num">Lines</th><th className="num">Money in</th><th className="num">Money out</th><th>Credits</th><th /></tr>
            </thead>
            <tbody>
              {imports.map((i) => (
                <tr key={i.id}>
                  <td>{fmtD(i.date)}<div className="small-muted">{i.recordedBy}</div></td>
                  <td className="small-muted">{i.file || '—'}</td>
                  <td className="small-muted">{i.fromDate ? fmtD(i.fromDate) : '—'}{i.toDate && i.toDate !== i.fromDate ? ` → ${fmtD(i.toDate)}` : ''}</td>
                  <td className="num">{i.onFile}{i.removed ? <div className="small-muted">{i.removed} removed</div> : null}</td>
                  <td className="num">{money(i.credits)}</td>
                  <td className="num">{money(i.debits)}</td>
                  <td>
                    {i.open ? <span className="status priority-high">{i.open} to match</span> : <span className="status priority-low">all matched</span>}
                    {i.posted ? <div className="small-muted">{i.posted} posted</div> : null}
                  </td>
                  <td>
                    {canManage
                      ? <button className="btn btn-sm" onClick={() => call('delete', `/bank/imports/${i.id}`, undefined, (d) => `${d.deleted} line(s) removed.`)}>Remove</button>
                      : <span className="cell-muted">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="small-muted">
          These {transactions.length} line(s) were added before the app started keeping an import history, or entered by hand.
          Everything imported from now on is listed here with its file name and period.
        </div>
      )}
    </div>
  );
}

function DuplicatesCard({ position, accountId, call, canManage }) {
  const groups = position?.duplicates || [];
  if (!groups.length) return null;
  const extra = groups.reduce((s, g) => s + (g.copies - 1), 0);
  const value = groups.reduce((s, g) => s + (g.copies - 1) * (g.type === 'Credit' ? g.amount : -g.amount), 0);
  return (
    <div className="card section">
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginBottom: 10 }}>
        <h3 style={{ margin: 0 }}>The same line imported more than once · {extra}</h3>
        <span className="small-muted">Same day, same amount, same reference — the second copy is counted twice in the books</span>
        <span style={{ flex: 1 }} />
        <span className="status priority-high">{signedMoney(value)} of double counting</span>
        {canManage && (
          <button className="btn btn-primary btn-sm" onClick={() => call('post', '/bank/duplicates/remove', { bankAccountId: accountId }, (d) => `${d.removed} duplicate line(s) removed.`)}>
            Remove the {extra} extra copy(ies)
          </button>
        )}
      </div>
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Date</th><th>Statement details</th><th className="num">Withdrawal</th><th className="num">Deposit</th><th className="num">Copies</th><th>Already filed?</th></tr></thead>
          <tbody>
            {groups.slice(0, 60).map((g) => (
              <tr key={g.ids[0]}>
                <td>{fmtD(g.date)}</td>
                <td className="small-muted">{String(g.description || '—').slice(0, 110)}{g.reference ? ` (Ref# ${g.reference})` : ''}</td>
                <td className="num">{g.type === 'Debit' ? money2(g.amount) : '—'}</td>
                <td className="num">{g.type === 'Credit' ? money2(g.amount) : '—'}</td>
                <td className="num"><b>{g.copies}</b></td>
                <td>{g.postedExtras ? <span className="status priority-medium">an extra copy is already posted</span> : <span className="status priority-low">safe to remove</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="small-muted" style={{ marginTop: 8 }}>
        The <b>first</b> copy of each line is kept, every later copy is removed. A copy that was already filed against a client or a
        bill must be undone first, so nothing is left pointing at a line that no longer exists.
      </div>
    </div>
  );
}

// How a credit finds its client — written down inside the app, with the live
// figures filled in, so it can never drift from the behaviour.
function HowMatchCard({ position }) {
  const e = position?.engine;
  if (!e) return null;
  const Step = ({ n, title, tag, children }) => (
    <div style={{ display: 'flex', gap: 10, marginBottom: 10 }}>
      <span className="status" style={{ minWidth: 26, justifyContent: 'center' }}>{n}</span>
      <div>
        <b>{title}</b> {tag}
        <div className="small-muted">{children}</div>
      </div>
    </div>
  );
  return (
    <details className="card section">
      <summary style={{ cursor: 'pointer', fontWeight: 600, fontSize: 14 }}>
        How a credit finds its client
        <span className="small-muted" style={{ fontWeight: 400 }}> — the exact order the app tries, and what each answer means</span>
      </summary>
      <div className="notice" style={{ marginTop: 12 }}>
        <span>
          Every credit is put through these in order and stops at the first one that fits. Amounts are allowed to differ by
          {' '}<b>{money2(e.tolerance)}</b> — banks and clients round differently. Right now: <b>{e.clients}</b> client(s) on file,
          {' '}<b>{e.openInvoices}</b> open invoice(s), <b>{e.rules}</b> narration rule(s) learnt.
        </span>
      </div>
      <Step n="1" title="Is it already in the books?" tag={<span className="status">already in books</span>}>
        A receipt already recorded with the same reference (five characters or more, found inside the narration), or with the
        same amount on the same day.
      </Step>
      <Step n="2" title="Is a client named in the narration?">
        Each client name is split into its words of four letters or more. A word counts if it appears in the narration — or if
        its first five letters do, because banks cut names short. A word only one or two clients use is worth two points, a
        common word one. Three points names the client. A cheque deposit that prints one word only is matched on that word
        alone when it belongs to exactly one client.
      </Step>
      <div style={{ paddingLeft: 26 }}>
        <Step n="2a" title="Their open invoice matches the amount exactly" tag={<span className="status priority-low">client named</span>}>
          The credit clears that one invoice. This is the strongest answer.
        </Step>
        <Step n="2b" title="It does not match one invoice exactly" tag={<span className="status priority-low">client named</span>}>
          The credit is spread across their open invoices, <b>oldest first</b>. Anything left over stays unposted and shows as a
          tag on the line.
        </Step>
        <Step n="2c" title="They have no invoice outstanding" tag={<span className="status priority-medium">check invoice</span>}>
          The client is named but nothing is owed — so it is left for you. It may be an advance, or a receipt against an invoice
          already settled.
        </Step>
      </div>
      <Step n="3" title="No name — does the amount fit one open invoice?" tag={<span className="status priority-medium">amount only — check</span>}>
        If exactly one open invoice is outstanding for this amount, that invoice is suggested. The narration does not name them,
        so this is a suggestion, never an automatic posting.
      </Step>
      <Step n="4" title="Several invoices are for this exact amount" tag={<span className="status priority-medium">several match</span>}>
        The app will not guess between them. Open the line and pick.
      </Step>
      <Step n="5" title="Nothing fits" tag={<span className="status priority-high">no match</span>}>
        Before giving up the app reads the narration once more: our own company name or one of our own account numbers means
        {' '}<b>our own transfer</b>; a plain person&rsquo;s name — two to four words with no LTD, COLLEGE or PVT in it — means a
        {' '}<b>hand loan</b>. Otherwise it is left for you.
      </Step>
      <div className="notice">
        <span>
          <b>What posts by itself.</b> Only a <b>clear</b> match posts automatically, and only while auto-post is on (change it
          in the Import statement dialog): the narration carries the <b>invoice number</b> (or the candidate billed) and the amount
          fits inside what is pending, or it names the <b>client</b> and exactly one of their open invoices is for that amount, or
          a receipt already recorded carries the same reference (the line is then linked as its proof — nothing is recorded
          twice). The receipt is written exactly as Record Payment writes it, so the invoice moves to Settled or Partially paid.
          {' '}<b>Possible match</b>, a client-named credit spread over several invoices (2b), <b>amount only</b>, <b>several
          match</b> and <b>check invoice</b> always wait for you under <b>Possible matches</b>. Every posting can be undone from its own row.
        </span>
      </div>
      <div className="notice">
        <span>
          <b>What the app never guesses.</b> It does not invent a client, does not part-pay an invoice you did not choose beyond
          the oldest-first rule, and does not touch a line you have excluded. A credit it cannot place stays on the uncategorised
          list rather than landing in the wrong client&rsquo;s account.
        </span>
      </div>
    </details>
  );
}

// ===========================================================================
// Dialogs
// ===========================================================================

function Dialogs({
  dialog, setDialog, setNote, accountId, accounts, call, load, rules, clientNames, onReview,
}) {
  const close = () => setDialog(null);
  if (dialog.kind === 'import') return <AccountsImport kind="bank" bankAccountId={accountId} onClose={close} onDone={load} onReview={onReview} />;
  if (dialog.kind === 'account') return <AccountDialog account={dialog.account} accounts={accounts} onClose={close} call={call} />;
  if (dialog.kind === 'entry') return <EntryDialog accountId={accountId} onClose={close} call={call} />;
  if (dialog.kind === 'mark') return <MarkDialog accountId={accountId} onClose={close} call={call} />;
  if (dialog.kind === 'rules') return <RulesDialog rules={rules} onClose={close} call={call} />;
  if (dialog.kind === 'txn') return <TxnDetail txnId={dialog.id} transactions={dialog.transactions || []} canManage={dialog.canManage} onClose={close} onChanged={load} />;
  if (dialog.kind === 'catz') {
    return (
      <MatchPanel
        txn={dialog.txn}
        startTab={dialog.tab}
        clientNames={clientNames}
        onClose={close}
        onDone={(msg) => { close(); setNote(msg); load(); }}
      />
    );
  }
  return null;
}

function AccountDialog({ account, accounts, onClose, call }) {
  const isNew = !account;
  const [f, setF] = useState({
    bank: account?.bank || '',
    name: account?.name || '',
    accNo: account?.accNo || '',
    ifsc: account?.ifsc || '',
    branch: account?.branch || '',
    openBal: account?.openBal ?? 0,
    openDate: account?.openDate || todayIso(),
  });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal
      title={isNew ? 'Add a bank account' : (account.bank || 'Bank account')}
      note={isNew
        ? 'A second account — each one keeps its own statement, its own balance and its own opening figure'
        : `Balance now ${money2(account.stat.inBooks)} · ${account.stat.lines} statement line(s)`}
      onClose={onClose}
      footer={(
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          {!isNew && accounts.length > 1 && (
            <button className="btn btn-danger" onClick={async () => { const d = await call('delete', `/bank/accounts/${account.id}`, undefined, (r) => `Account removed · ${r.removed} line(s).`); if (d) onClose(); }}>Remove</button>
          )}
          <button
            className="btn btn-primary"
            onClick={async () => {
              const body = { ...f, openBal: Number(f.openBal || 0) };
              const d = isNew ? await call('post', '/bank/accounts', body, () => 'Saved.') : await call('put', `/bank/accounts/${account.id}`, body, () => 'Saved.');
              if (d) onClose();
            }}
          >
            Save
          </button>
        </>
      )}
    >
      <div className="grid-2">
        <div className="field"><label>Bank</label><input value={f.bank} onChange={set('bank')} placeholder="HDFC Bank" /></div>
        <div className="field"><label>Account name</label><input value={f.name} onChange={set('name')} placeholder="Teamlink Consultants (OPC) Pvt Ltd" /></div>
        <div className="field"><label>Account number</label><input value={f.accNo} onChange={set('accNo')} /></div>
        <div className="field"><label>IFSC</label><input value={f.ifsc} onChange={set('ifsc')} /></div>
        <div className="field"><label>Branch</label><input value={f.branch} onChange={set('branch')} /></div>
        <div className="field"><label>Opening balance</label><input value={f.openBal} onChange={set('openBal')} inputMode="decimal" /></div>
        <div className="field"><label>Balance as on</label><input type="date" value={f.openDate} onChange={set('openDate')} /></div>
      </div>
      <div className="notice" style={{ marginTop: 12 }}>
        <span>
          The opening balance is what the account held before the first statement line you import. Get it right and the app&rsquo;s
          running balance will agree with your passbook exactly.
          {isNew && ' Statements, balances and postings are kept per account, so importing into this one will not touch the other.'}
        </span>
      </div>
    </Modal>
  );
}

function EntryDialog({ accountId, onClose, call }) {
  const [f, setF] = useState({ date: todayIso(), credit: '', debit: '', reference: '', description: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal
      title="Add a bank entry"
      note="Type a single credit or debit by hand"
      onClose={onClose}
      footer={(
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const d = await call('post', '/bank/entry', { ...f, bankAccountId: accountId }, () => 'Entry added.');
              if (d) onClose();
            }}
          >
            Add entry
          </button>
        </>
      )}
    >
      <div className="grid-2">
        <div className="field"><label>Date</label><input type="date" value={f.date} onChange={set('date')} /></div>
        <div className="field"><label>Money in (credit)</label><input value={f.credit} onChange={set('credit')} inputMode="decimal" placeholder="0.00" /></div>
        <div className="field"><label>Money out (debit)</label><input value={f.debit} onChange={set('debit')} inputMode="decimal" placeholder="0.00" /></div>
        <div className="field"><label>Reference / UTR</label><input value={f.reference} onChange={set('reference')} /></div>
      </div>
      <div className="field"><label>Narration</label><input value={f.description} onChange={set('description')} placeholder="As it reads on the statement" /></div>
    </Modal>
  );
}

const MARK_KINDS = ['Bank balance on that date', 'Cleared / settled', 'Opening balance', 'Adjustment'];

function MarkDialog({ accountId, onClose, call }) {
  const [f, setF] = useState({ date: todayIso(), kind: MARK_KINDS[0], balance: '', cleared: '', match: '', note: '' });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  return (
    <Modal
      title="Note a balance by hand"
      note="For a passbook figure or a cheque that is not on any statement"
      onClose={onClose}
      footer={(
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button
            className="btn btn-primary"
            onClick={async () => {
              const d = await call('post', '/bank/marks', { ...f, bankAccountId: accountId }, () => `Noted for ${fmtD(f.date)}.`);
              if (d) onClose();
            }}
          >
            Save
          </button>
        </>
      )}
    >
      <div className="grid-2">
        <div className="field"><label>Date</label><input type="date" value={f.date} onChange={set('date')} /></div>
        <div className="field">
          <label>What is this</label>
          <Combo value={f.kind} onChange={set('kind')}>{MARK_KINDS.map((k) => <option key={k}>{k}</option>)}</Combo>
        </div>
        <div className="field"><label>Balance as per bank</label><input value={f.balance} onChange={set('balance')} inputMode="decimal" placeholder="0.00" /></div>
        <div className="field"><label>Amount cleared</label><input value={f.cleared} onChange={set('cleared')} inputMode="decimal" placeholder="0.00" /></div>
      </div>
      <div className="field">
        <label>Name to look for in the statement</label>
        <input value={f.match} onChange={set('match')} placeholder="e.g. VCARE, ARV WORKSPACES, cheque 43122" />
        <div className="small-muted" style={{ marginTop: 4 }}>Any statement line whose narration or reference carries this text is pulled in under the note.</div>
      </div>
      <div className="field"><label>Note</label><input value={f.note} onChange={set('note')} placeholder="e.g. passbook updated at the branch" /></div>
      <div className="notice" style={{ marginTop: 12 }}><span>It appears in the same table, in its own month, with the app&rsquo;s own figure beside it.</span></div>
    </Modal>
  );
}

function RulesDialog({ rules, onClose, call }) {
  return (
    <Modal
      title="Transaction rules"
      note={`${rules.length} rule(s) the app has learnt from you`}
      size="wide"
      onClose={onClose}
      footer={<button className="btn btn-primary" onClick={onClose}>Done</button>}
    >
      <div className="tbl-wrap">
        <table>
          <thead><tr><th>Text on the statement</th><th>Becomes</th><th>Group</th><th className="num">Lines matched</th><th /></tr></thead>
          <tbody>
            {rules.map((r) => (
              <tr key={r.id}>
                <td>{r.match}</td>
                <td><b>{r.category}</b>{r.vendor && <div className="small-muted">{r.vendor}</div>}</td>
                <td className="small-muted">{r.group}</td>
                <td className="num">{r.lines}</td>
                <td><button className="btn btn-sm btn-danger" onClick={() => call('delete', `/bank/rules/${r.id}`, undefined, () => 'Rule deleted.')}>Delete</button></td>
              </tr>
            ))}
            {!rules.length && (
              <tr><td colSpan="5" className="empty">No rules yet. Categorise one line and press <b>Save &amp; remember this narration</b> — the wording is kept and every future statement uses it.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}

function Stat({ n, l, sub }) {
  return (
    <div className="statitem">
      <div className="n">{n}</div>
      <div className="l">{l}</div>
      {sub && <div className="l" style={{ opacity: 0.75 }}>{sub}</div>}
    </div>
  );
}
