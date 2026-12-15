import BillingTools from '../components/accounts/BillingTools.jsx'; // payments to approve, client profitability, freelancer report (audit 389 / 394 / 410)
import {
  Fragment, useCallback, useEffect, useMemo, useRef, useState,
} from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../api';
import { useAuth } from '../context/AuthContext.jsx';
import { can } from '../permissions';
import Combo from '../components/Combo.jsx';
import FilterChips from '../components/FilterChips.jsx';
import Pager, { usePaged } from '../components/Pager.jsx';
import { useKeptState, useKeptParams } from '../utils/useKeptState.js';
import { rememberPlace, useKeptScroll } from '../utils/keptPlace.js';
import ClientGroups, { buildClientGroups } from './invoices/ClientGroups.jsx';
// One client = one row: the client-invoice rows + panel, the invoice window, the grouping.
import ClientInvoiceRows, { CI_HEADS, ciHeadClass } from './invoices/ClientInvoiceRows.jsx';
// WhatsApp quick chat (free wa.me links): row ticks + 'Send WhatsApp' for payment reminders, Resume bar (components/wa/)
import WaBulkModal from '../components/wa/WaBulkModal.jsx';
import WaResume from '../components/wa/WaResume.jsx';
import { useWaConfig, waMayUse } from '../components/wa/waKit.js';
import ClientInvoiceView from './invoices/ClientInvoiceView.jsx';
import { groupIndex, buildClientInvoices } from './invoices/clientInvoice';
import { cardsOf, chipsOf, rowsForAge } from './invoices/invSummary';
import '../components/ui/ui.css';
import AccountsImport from '../components/AccountsImport.jsx';
import PaymentModal from './invoices/PaymentModal.jsx';
import NewJoinModal from './invoices/NewJoinModal.jsx';
import NewInvoiceModal from './invoices/NewInvoiceModal.jsx';
import GenerateInvoiceModal from './invoices/GenerateInvoiceModal.jsx';
import AddClientModal from './invoices/AddClientModal.jsx';
import ClientAccountModal from './invoices/ClientAccountModal.jsx';
// B2 — the Credit & debit notes tab.
import CreditNotesPanel from './invoices/CreditNotesPanel.jsx';
import PartnerPayoutsPanel from './invoices/PartnerPayoutsPanel.jsx'; // B7: agency / freelancer payouts
import GstStrip from './invoices/GstStrip.jsx'; // GST for the invoices shown (read only)
import PaymentCheckPanel from './invoices/PaymentCheckPanel.jsx'; // Issue 6: which Paid has proof behind it (read only)
import {
  money, money2, fmtD,
} from './invoices/invFormat';
import { saveBlob } from './office/officeUtil';
import usePnl from './office/usePnl.js';
import { invoiceDocumentHtml, esc } from './invoices/invoiceDoc';
import PendingSummary from './invoices/PendingSummary.jsx';
import CardList from './invoices/CardList.jsx';
import PaidFromNames from './invoices/PaidFromNames.jsx';
import { INVOICE_LOGO } from './invoices/invoiceLogo.js';
import { sendInvoice } from './invoices/invoiceShare.js';
import {
  ALL, changeFilter, reconcile, departmentOptions, sectionOptions, employeeOptions, roleOptions, describeEmployee,
  waitingUnder, sectionByKey, personByKey, deptLabelOf, recruiterOption,
} from './invoices/invHierarchy';
import PeriodPicker, { periodText } from '../components/accounts/PeriodPicker.jsx';
import MultiPick from './invoices/MultiPick.jsx';
import ScrollSync from '../components/accounts/ScrollSync.jsx';
import {
  NONE, APPLY_TO, ALL_PERIOD, periodOn, STATUS_OPTS, statusLabel, GST_OPTS, GST_HISTORY,
  BLANK_FILTERS, normFilters, normPeriod, passes, facetCounts, resolveClients,
  DUE_OPTS, TDS_STATUS_OPTS, GST_TYPE_OPTS, rateLabel,
} from './invoices/invFilters';
import AppOmniPanel from '../components/omni/AppOmniPanel.jsx'; // Omni-Channel: the shared template library + payment follow-up campaigns of Accounts (inside this screen)
import AppCampaignModal from '../components/omni/library/AppCampaignModal.jsx';
import { shared as omniShared } from '../components/omni/omniApi.js';
import useClientLabel from '../components/clients/useClientLabel.js'; // "Name - Location" for same-name clients (2026-10-22)
import './invoices/invoices.css';
import './invoices/invTable.css';
import './invoices/invFilters.css';
import './invoices/invTax.css';
import { isDroppedRow } from './invoices/clientInvoice';

// AccountsDashboard and InvoiceDetail import these from here.
export { money, money2, fmtD };

export function statusClass(status) {
  if (status === 'Overdue') return 'priority-high';
  if (status === 'Paid') return 'priority-low';
  if (status === 'Partially Paid') return 'priority-medium';
  return '';
}

export function Stat({ n, l, s, tone }) {
  return (
    <div className={`statitem${tone ? ` acct-${tone}` : ''}`}>
      <div className="n">{n}</div>
      <div className="l">{l}</div>
      {s && <div className="s">{s}</div>}
    </div>
  );
}

// The printable invoice template lives in invoices/invoiceDoc.js (pure, testable); re-exported for InvoiceDetail.
export { invoiceDocumentHtml };

// Open the printable copy in its own window and send it to the printer.
export async function openInvoicePrint(invoiceId, mode) {
  const { data } = await api.get(`/invoices/${invoiceId}/document`);
  const { style, inner } = invoiceDocumentHtml(data, mode, { logo: INVOICE_LOGO });
  const w = window.open('', '_blank');
  if (!w) throw new Error('Allow pop-ups to print');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(data.invoiceNumber)} — ${esc(data.client.name)}</title><style>${style}</style></head><body>${inner}</body></html>`);
  w.document.close();
  setTimeout(() => { try { w.focus(); w.print(); } catch { /* blocked */ } }, 450);
}

// ---------------------------------------------------------------------------
// THE INVOICE PAGE — the approved "TeamLink Accounts / Invoice" layout on the
// real register (GET /invoices/register): header actions, the filter panel
// with its four totals, the joinings that have no invoice number yet, the six
// headline figures, the aging chips, and the invoice table with its grouping,
// column chooser and rows that open in place.
// ---------------------------------------------------------------------------

// THE INVOICE LIST (2026-10-14, founder spec "one client = one row"): ONE row per
// client invoice with 7 columns (invoices/ClientInvoiceRows.jsx CI_HEADS). Every
// other figure of the old 23 columns lives in the row's detail panel.
const GROUP_BY = [['inv', 'Invoice'], ['client', 'Client'], ['dept', 'Department'], ['rec', 'Recruiter'], ['month', 'Invoice month']];

// The age buckets the register computes (utils/accounts.js ageBucket), with
// the labels the approved design prints.
const BUCKETS = [
  { k: 'All', t: 'All' },
  { k: 'Not due yet', t: 'Not due yet', sev: 0 },
  { k: '0–30 days', t: '0-30 days', sev: 1 },
  { k: '31–60 days', t: '31-60 days', sev: 2 },
  { k: '61–90 days', t: '61-90 days', sev: 3 },
  { k: '90+ days', t: '90+ days', sev: 3 },
  // Nothing left to collect — its amount is what came in, not what is owed.
  { k: 'Settled', t: 'Settled', sev: 'ok' },
];

const VIEWS_KEY = 'tl.invoices.savedViews';
const GROUP_KEY = 'tl.invoices.group';
const readStore = (k) => { try { return localStorage.getItem(k); } catch { return null; } };
const writeStore = (k, v) => { try { localStorage.setItem(k, v); } catch { /* private window */ } };

const loadViews = () => {
  try { return JSON.parse(readStore(VIEWS_KEY) || '[]'); } catch { return []; }
};
const loadGroup = () => {
  const g = readStore(GROUP_KEY);
  // Default: ONE ROW PER CLIENT, its invoices inside it (founder 2026-11-14: the same client name showed twice for two invoice dates). Group by Invoice is one click away.
  return GROUP_BY.some(([v]) => v === g) ? g : 'client';
};

// The Sort dropdown over the invoice table (newest first by default).
const SORTS = [
  ['new', 'Newest first', (a, b) => String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || '')) || String(b.invoiceNumber || '').localeCompare(String(a.invoiceNumber || ''), undefined, { numeric: true })],
  ['old', 'Oldest first', (a, b) => String(a.invoiceDate || '').localeCompare(String(b.invoiceDate || '')) || String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || ''), undefined, { numeric: true })],
  ['no', 'Invoice no', (a, b) => String(a.invoiceNumber || '').localeCompare(String(b.invoiceNumber || ''), undefined, { numeric: true })],
  ['client', 'Client A–Z', (a, b) => String(a.client || '').localeCompare(String(b.client || '')) || String(b.invoiceDate || '').localeCompare(String(a.invoiceDate || ''))],
  ['pending', 'Pending high → low', (a, b) => (Number(b.pending) || 0) - (Number(a.pending) || 0)],
  ['due', 'Due date (soonest)', (a, b) => String(a.dueDate || '9999').localeCompare(String(b.dueDate || '9999'))],
];
// "Show all filters" (S7.5) — ON by default; OFF keeps Client, Period,
// Recruiter, Status and Search.
const SHOWALL_KEY = 'tl.invoices.showAllFilters';
// The three downloads, all over the invoices on screen (S7.6).
const EXPORTS = [
  { k: 'excel', label: 'Excel', path: '/invoices/register/export.xlsx', file: 'invoices.xlsx', title: 'Download exactly the invoices shown below' },
  { k: 'accounts', label: 'Invoice accounts', path: '/invoices/register/accounts.xlsx', file: 'invoice-accounts.xlsx', title: 'Each client’s account (billed, received, pending) and the ledger behind it — for the invoices shown' },
  { k: 'instalments', label: 'Instalments', path: '/invoices/register/instalments.xlsx', file: 'instalments.xlsx', title: 'Every payment received against the invoices shown' },
  // Accounting software (file download only, no keys): Tally Sales vouchers (XML) and the Zoho Books invoice import (CSV). Cancelled left out.
  { k: 'tally', label: 'Tally XML', path: '/invoices/register/tally.xml', file: 'tally-vouchers.xml', title: 'Sales vouchers for Tally: Gateway of Tally → Import Data → Vouchers (the invoices shown; cancelled ones left out)' },
  { k: 'zoho', label: 'Zoho Books CSV', path: '/invoices/register/zoho.csv', file: 'zoho-books-invoices.csv', title: 'Zoho Books: Sales → Invoices → Import (the invoices shown; cancelled ones left out)' },
  // The PAYMENTS of the same invoices (audit 395): Tally Receipt vouchers and the Zoho Books customer-payments import.
  { k: 'tallyPay', label: 'Tally receipts', path: '/invoices/register/tally-receipts.xml', file: 'tally-receipts.xml', title: 'Receipt vouchers for Tally: the payments recorded on the invoices shown' },
  { k: 'zohoPay', label: 'Zoho payments', path: '/invoices/register/zoho-payments.csv', file: 'zoho-books-payments.csv', title: 'Zoho Books: Sales → Payments Received → Import (the payments on the invoices shown)' },
];

const sumOf = (list, f) => Math.round(list.reduce((s, r) => s + (Number(f(r)) || 0), 0) * 100) / 100;

function Icon({ d }) {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}
const UP_BAR = 'M12 20V8M6 14l6-6 6 6M5 4h14';
const DOWN_BAR = 'M12 4v12M6 10l6 6 6-6M5 20h14';

// One filter cell: a small uppercase label with its count badge ("CLIENT · 33").
function Field({
  label, count, children, className, htmlFor, as = 'label',
}) {
  const Tag = as;
  return (
    <Tag className={`invf-field${className ? ` ${className}` : ''}`} {...(as === 'label' && htmlFor ? { htmlFor } : {})}>
      <span className="invf-lbl">{label}{count != null && <b className="invf-badge">{Number(count).toLocaleString('en-IN')}</b>}</span>
      {children}
    </Tag>
  );
}
// What of an invoice's received money has a bank statement line behind it.
const bankedOf = (r) => (r.payments || []).reduce((s, p) => s + (p.bankTxnId ? Number(p.amount) || 0 : 0), 0);
const readShowAll = () => { const v = readStore(SHOWALL_KEY); return v == null ? true : v === '1'; };

// Did the client pay AFTER cutting TDS, or the whole amount WITH it? (founder 2026-12-03) Read from the invoice's own figures;
// a rupee either way is paise rounding.
const howPaid = (r) => {
  const got = Number(r.received) || 0;
  if (!(got > 0)) return '';
  const tds = Number(r.tds) || 0;
  const full = Number(r.invoiceValue) || 0;
  const net = Number(r.receivable) || 0;
  if (got < net - 1) return 'Part payment';
  if (!(tds > 0)) return got >= full - 1 ? 'Paid in full, no TDS cut' : 'Paid';
  return got >= full - 1 ? 'Paid WITH TDS (not cut)' : 'Paid after cutting TDS';
};
const howPaidAll = (list) => {
  const n = new Map();
  list.forEach((r) => { const k = howPaid(r); if (k) n.set(k, (n.get(k) || 0) + 1); });
  return [...n.entries()].map(([k, c]) => `${k}: ${c}`).join(' · ');
};

// PROFIT or LOSS of the period, on the Invoices page too (founder 2026-12-03). The one rule is in office/usePnl.js:
// the same figure as the card on Office & Expenses; no filter on either screen changes it.
function PnlBadge({ period }) {
  const from = periodOn(period) ? period.from : '';
  const to = periodOn(period) ? period.to : '';
  const { p, failed, old, hide, retry } = usePnl(from, to);
  if (hide) return null;
  const loss = p && p.result < 0;
  return (
    <div className="inv-badge inv-badge-wide" data-testid="inv-pnl">
      <span>{p ? (loss ? 'Loss' : 'Profit') : 'Profit / Loss'} · {from ? 'this period' : 'all time'} · whole company</span>
      <strong style={{ color: loss ? '#b42318' : '#067647' }}>{p ? money2(Math.abs(p.result)) : '…'}</strong>
      {p && <em className="inv-tdssplit">Net receivable <b>{money2(p.got)}</b> − spent {money2(p.costs)}</em>}
      {!failed && (!p || old) && <em className="inv-tdssplit">{p ? 'Last figure — working out the new one…' : 'Working it out — can take up to a minute…'}</em>}
      {failed && <em className="inv-tdssplit">{p ? 'Last figure — the new one did not come. ' : 'The server did not answer. '}<button type="button" className="link-btn" onClick={retry}>Try again</button></em>}
    </div>
  );
}

// HOW MANY CLIENTS PAID IN A MONTH, AND HOW MUCH (founder 2026-12-03). Read from the receipt dates: whatever month the
// invoice is from, money counts in the month it came. The other filters apply; the month is the box's own.
// founder 2026-12-15: "ekkadaa no bank line ante antha undhi, aa colleges chepu" - click it to see each receipt that has no bank line
// Bank money that came in the period and is NOT in the Received total (founder 2026-12-16: the bank said 56 L, the card 50.7 L): one press lists it.
// Month and year picked from two plain dropdowns (founder 2026-12-16: "select chesukune laaga kavali"), value 'YYYY-MM'.
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function MonthSelect({ value, onChange }) {
  const [y, m] = String(value || '').split('-');
  const thisYear = new Date().getFullYear();
  const year = Number(y) || thisYear;
  const years = []; for (let k = thisYear + 1; k >= thisYear - 6; k -= 1) years.push(k);
  if (!years.includes(year)) years.push(year);
  const pad = (n) => String(n).padStart(2, '0');
  return (
    <span className="inv-monthsel">
      <select aria-label="Month" value={Number(m) || new Date().getMonth() + 1} onChange={(e) => onChange(`${year}-${pad(e.target.value)}`)}>
        {MONTH_NAMES.map((n, i) => <option key={n} value={i + 1}>{n}</option>)}
      </select>
      {' '}
      <select aria-label="Year" value={year} onChange={(e) => onChange(`${e.target.value}-${pad(Number(m) || new Date().getMonth() + 1)}`)}>
        {years.sort((p, q) => q - p).map((n) => <option key={n} value={n}>{n}</option>)}
      </select>
    </span>
  );
}

// A bank credit on no invoice that is really the SAME money as a receipt typed in by hand (no bank line linked): same amount, within 5 days.
// It would be counted twice, so it is left out of the Received total (founder 2026-12-16: "edhii akkadaa nunchii petav").
function creditsCounted(bankNot, payments) {
  if (!bankNot) return { sum: 0, lines: [] };
  const free = (payments || []).filter((p) => !p.bankTxnId && Number(p.amount) > 0).map((p) => ({ a: Number(p.amount), t: Date.parse(p.date), used: false }));
  const lines = (bankNot.lines || []).filter((l) => l.counted).map((l) => {
    const t = Date.parse(l.date);
    const hit = free.find((f) => !f.used && Math.abs(f.a - l.amount) < 1 && Math.abs(f.t - t) <= 5 * 86400000);
    if (hit) hit.used = true;
    return { ...l, dup: !!hit };
  });
  return { sum: lines.filter((l) => !l.dup).reduce((x, l) => x + l.amount, 0), lines };
}

function BankNotCounted({ data, err, payments }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <em className="inv-tdssplit"><button type="button" className="link-btn" onClick={() => setOpen((o) => !o)} data-testid="inv-bank-not-counted">{open ? 'Hide' : 'Bank credits on no invoice (list)'}</button></em>
      {open && err && <em className="inv-tdssplit inv-paidwarn">{err}</em>}
      {open && !data && !err && <em className="inv-tdssplit">Loading…</em>}
      {open && data && (
        <div className="inv-tdssplit">
          <b>Bank Money in, all credits of the period: {money2(data.moneyIn)}</b><br />
          <b>{money2(data.total)}</b> in {data.count} bank credit{data.count === 1 ? '' : 's'} (all banks, {fmtD(data.from)} to {fmtD(data.to)}) on no invoice; <b>{money2(data.counted)}</b> of it is counted in Received (not filed as a loan / transfer):
          <ul>{Object.entries(data.byWhy).sort((x, y) => y[1] - x[1]).map(([why, amt]) => <li key={why}>{why}: <b>{money2(amt)}</b></li>)}</ul>
          <ul>{(() => { const dups = new Set(creditsCounted(data, payments).lines.filter((x) => x.dup).map((x) => x.id)); return data.lines.map((l0) => { const l = { ...l0, dup: dups.has(l0.id) }; return (<li key={l.id}>{fmtD(l.date)} · <b>{money2(l.amount)}</b> · {l.client ? `${l.client} · ` : ''}{l.description} · <span className="inv-paidwarn">{l.why}{l.dup ? ' · NOT counted: same money as a receipt typed in by hand' : (l.counted ? ' · counted' : '')}</span></li>); }); })()}</ul>
          {data.count > data.lines.length && <em>Showing the biggest {data.lines.length}.</em>}
        </div>
      )}
    </>
  );
}

function NoBankList({ rows, amount }) {
  const [open, setOpen] = useState(false);
  const list = [];
  rows.forEach((r) => (r.payments || []).forEach((p) => { if (!p.bankTxnId && Number(p.amount) > 0) list.push({ client: r.client, cand: r.candidate || r.candidateName, inv: r.invoiceNumber, date: p.date, amount: Number(p.amount), method: p.method || p.mode }); }));
  const by = new Map();
  list.forEach((x) => { const c = by.get(x.client) || { name: x.client, amount: 0, items: [] }; c.amount += x.amount; c.items.push(x); by.set(x.client, c); });
  const groups = [...by.values()].sort((a, b) => b.amount - a.amount);
  return (
    <>
      <button type="button" className="btn btn-ghost" style={{ padding: '0 6px', fontSize: 12 }} onClick={() => setOpen((v) => !v)} data-testid="inv-nobank-btn">{open ? 'Hide' : 'Which clients?'}</button>
      {open && (
        <div data-testid="inv-nobank-list" style={{ fontSize: 12, marginTop: 4, maxHeight: 320, overflow: 'auto', textAlign: 'left' }}>
          <div><b>{groups.length} clients · {list.length} receipts · {money2(amount)}</b> (receipts recorded by hand or imported, no bank statement line behind them)</div>
          {groups.map((g) => (
            <div key={g.name} style={{ marginTop: 4 }}>
              <b>{g.name}</b> — {money2(g.amount)}
              {g.items.map((x, i) => <div key={i} style={{ paddingLeft: 10 }}>{x.date ? String(x.date).slice(0, 10) : 'no date'} · {x.inv}{x.cand ? ' · ' + x.cand : ''} · {money2(x.amount)}{x.method ? ' · ' + x.method : ''}</div>)}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// Money that came from clients in a period and sits on NO payment entry yet: a bank line reconciled to an invoice with no receipt row, and what a line
// carries beyond its invoices (less same-day receipts no line is linked to, so nothing counts twice). founder 2026-12-16: "56 lakhs ravali".
function bankOnlyMoney(rows, from, to) {
  const inRange = (d) => String(d).slice(0, 10) >= String(from) && String(d).slice(0, 10) <= String(to);
  let noEntry = 0; let gap = 0;
  const seenNo = new Set(); const seenGap = new Set();
  rows.forEach((r) => {
    (r.bankNoReceipt || []).forEach((b) => { if (!seenNo.has(b.txnId) && Number(b.amount) > 0 && inRange(b.date)) { seenNo.add(b.txnId); noEntry += Number(b.amount); } });
    (r.bankLines || []).forEach((b) => {
      if (seenGap.has(b.txnId) || !inRange(b.date)) return;
      seenGap.add(b.txnId);
      const day = String(b.date).slice(0, 10);
      const unlinked = rows.filter((x) => x.clientId === r.clientId).reduce((sum, x) => sum + (x.payments || []).filter((p) => !p.bankTxnId && Number(p.amount) > 0 && String(p.date).slice(0, 10) === day).reduce((s2, p) => s2 + Number(p.amount), 0), 0);
      const g = Math.round((Number(b.extra) - unlinked) * 100) / 100;
      if (g > 1) gap += g;
    });
  });
  return { noEntry, gap };
}

// ONE month's money from clients (founder 2026-12-16: "every month shows an amount at the top: add all of those"): the payments recorded in the month, the bank
// money on a client's invoice with no receipt, advances - each bank line once. Used by the month box and by the total of all months.
function monthCalc(rows, advances, month) {
  const byClient = new Map();
  let count = 0;
  rows.forEach((r) => {
    // Only a payment really recorded counts (founder 2026-12-09: "no marked ani teseyu, aa amount kuda teseyu"): an invoice only
    // marked paid, with no payment entry behind it, is neither listed nor added to the client's amount.
    const list = (r.payments || []).filter((p) => Number(p.amount) > 0 && p.date);
    list.filter((p) => String(p.date).slice(0, 7) === month).forEach((p) => {
      const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
      c.amount += Number(p.amount); c.n += 1; count += 1;
      c.lines.push({ ...p, invoice: r });
      byClient.set(r.clientId, c);
    });
  });
  // Bank money on no invoice yet IS added (founder 2026-12-16: Vcare 22 Oct, 27,216 on the line beyond its 5 invoices, "add avaledu"), but never
  // twice: receipts of the same client on the day of the line that no line is linked to come off it first (Lords 97,200 showed 1,65,660).
  const sameDayUnlinked = (clientId, day) => rows.filter((r) => r.clientId === clientId)
    .reduce((sum, r) => sum + (r.payments || []).filter((p) => !p.bankTxnId && Number(p.amount) > 0 && String(p.date).slice(0, 10) === day)
      .reduce((s2, p) => s2 + Number(p.amount), 0), 0);
  const seenGap = new Set();
  rows.forEach((r) => (r.bankLines || []).forEach((b) => {
    if (seenGap.has(b.txnId) || String(b.date).slice(0, 7) !== month) return;
    seenGap.add(b.txnId);
    const gap = Math.round((Number(b.extra) - sameDayUnlinked(r.clientId, String(b.date).slice(0, 10))) * 100) / 100;
    if (!(gap > 1)) return;
    // counted (the money did come), and listed as not matched: what the client's receipts of that day already carry was taken off above
    const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
    c.amount += gap; c.gap = (c.gap || 0) + gap;
    c.lines.push({ date: b.date, amount: gap, kind: 'extra' });
    byClient.set(r.clientId, c);
  }));
  // A bank line reconciled to an invoice with no payment entry behind it: the money really came that day, so it counts (founder 2026-12-16:
  // Gudlavalleru 17 Jul 33,300 was missing). Said so on its row; the fix is to post it from the Bank page.
  rows.forEach((r) => (r.bankNoReceipt || []).filter((b) => Number(b.amount) > 0 && String(b.date).slice(0, 7) === month).forEach((b) => {
    const c = byClient.get(r.clientId) || { id: r.clientId, name: r.client, amount: 0, n: 0, lines: [] };
    c.amount += Number(b.amount); c.n += 1; count += 1;
    c.lines.push({ date: b.date, amount: Number(b.amount), invoice: r, noEntry: true });
    byClient.set(r.clientId, c);
  }));
  // The same money twice (founder 2026-12-16, Bhaskar: one bank line of 32,400 showed 64,800): a client's receipts on the day of its
  // bank line(s) cannot add up to more than the line(s). What is over is a hand / imported receipt of that same money that no line is
  // linked to: it is left out, and said so.
  const lineMoney = new Map(); // client|day -> what its bank lines carried (each line once: its linked receipts + what is left on it)
  const seenTxn = new Set();
  rows.forEach((r) => (r.bankLines || []).forEach((b) => {
    if (String(b.date).slice(0, 7) !== month) return;
    const k = `${r.clientId}|${String(b.date).slice(0, 10)}`;
    const got = lineMoney.get(k) || { applied: new Map(), extra: new Map() };
    got.applied.set(b.txnId, (got.applied.get(b.txnId) || 0) + Number(b.applied || 0));
    got.extra.set(b.txnId, Number(b.extra || 0));
    lineMoney.set(k, got);
    seenTxn.add(b.txnId);
  }));
  byClient.forEach((c) => {
    const days = new Map();
    c.lines.forEach((l) => { const d = String(l.date).slice(0, 10); (days.get(d) || days.set(d, []).get(d)).push(l); });
    days.forEach((ls, day) => {
      const lm = lineMoney.get(`${c.id}|${day}`);
      if (!lm) return;
      const bank = [...lm.applied.values()].reduce((x, y) => x + y, 0) + [...lm.extra.values()].reduce((x, y) => x + y, 0);
      let over = Math.round((ls.reduce((x, l) => x + Number(l.amount), 0) - bank) * 100) / 100;
      ls.filter((l) => !l.bankTxnId).sort((x, y) => Number(y.amount) - Number(x.amount)).forEach((l) => {
        if (over > 1 && Number(l.amount) <= over + 1) {
          over -= Number(l.amount);
          c.lines.splice(c.lines.indexOf(l), 1);
          c.amount -= Number(l.amount); c.n -= 1; count -= 1;
          c.twice = (c.twice || 0) + Number(l.amount);
        }
      });
    });
  });
  // Money on a bank line beyond the receipts linked to it is NOT counted here (founder 2026-12-16: Lords 97,200 showed 1,65,660,
  // Bhaskar 32,400 showed 64,800): only payments really recorded on invoices, and advances, are listed and added up.
  advances.filter((a) => String(a.date).slice(0, 7) === month && Number(a.amount) > 0).forEach((a) => {
    const id = a.clientId || a.client;
    const c = byClient.get(id) || { id, name: a.client, amount: 0, n: 0, lines: [] };
    c.amount += Number(a.amount); c.n += 1; count += 1;
    c.lines.push({ date: a.date, amount: Number(a.amount), kind: 'advance' });
    c.advance = (c.advance || 0) + Number(a.amount);
    byClient.set(id, c);
  });
  const clients = [...byClient.values()].sort((a, b) => b.amount - a.amount);
  const total = sumOf(clients, (c) => c.amount);
  return { clients, total, count };
}

function PaidInMonth({ rows, period }) {
  const fromPeriod = periodOn(period) && String(period.from).slice(0, 7) === String(period.to).slice(0, 7) ? String(period.from).slice(0, 7) : '';
  const [picked, setPicked] = useState('');
  const [open, setOpen] = useState(false);
  useEffect(() => { setPicked(''); }, [fromPeriod]);
  // money a client sent that is on no invoice yet (filed as advance on the bank screen) counts too
  const [advances, setAdvances] = useState([]);
  useEffect(() => { api.get('/bank/client-payment/advances').then((r) => setAdvances(r.data.lines || [])).catch(() => setAdvances([])); }, []);
  const month = picked || fromPeriod || new Date(Date.now() + 330 * 60000).toISOString().slice(0, 7);
  const { clients, total, count } = monthCalc(rows, advances, month);
  // founder 2026-12-16: "clients nunchi vachina anta total chesi Received from clients ani": the month's whole money from clients, the same figure as
  // the Accounts Dashboard (payment entries + bank money on no invoice yet). Falls back to the list's own total when the server will not give it.
  const [monthRec, setMonthRec] = useState(null);
  useEffect(() => {
    let live = true;
    setMonthRec(null);
    const y = Number(month.slice(0, 4)); const m = Number(month.slice(5, 7));
    if (!y || !m) return undefined;
    const last = new Date(y, m, 0).getDate();
    api.get('/dashboard/accounts/received-by-month', { params: { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` } })
      .then((r) => { if (live) setMonthRec(r.data); }).catch(() => { if (live) setMonthRec(null); });
    return () => { live = false; };
  }, [month]);
  const receivedAll = total; // the month's own total, the figure the founder reads at the top (not the server's)
  // founder 2026-12-16: "month select chesinappudu ee amount vastundi; aa months anni calculate chesi pettu": every month of the period (or this financial
  // year, April to today, when no dates are set), each month's amount and their total - the same figure per month as above.
  const today = new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
  const fyStart = `${Number(today.slice(5, 7)) >= 4 ? today.slice(0, 4) : Number(today.slice(0, 4)) - 1}-04-01`;
  const spanFrom = periodOn(period) ? String(period.from).slice(0, 10) : fyStart;
  const spanTo = periodOn(period) ? String(period.to).slice(0, 10) : today;
  const [showMonths, setShowMonths] = useState(false);
  const allMonths = (() => {
    const out = [];
    let y = Number(spanFrom.slice(0, 4)); let m = Number(spanFrom.slice(5, 7));
    const endKey = spanTo.slice(0, 7);
    while (y && m && `${y}-${String(m).padStart(2, '0')}` <= endKey && out.length < 60) {
      const key = `${y}-${String(m).padStart(2, '0')}`;
      out.push({ month: key, received: monthCalc(rows, advances, key).total });
      m += 1; if (m > 12) { m = 1; y += 1; }
    }
    return { rows: out, total: Math.round(out.reduce((x, r) => x + r.received, 0) * 100) / 100 };
  })();
  return (
    <div className="inv-badge inv-badge-wide" data-testid="inv-paidmonth">
      <span>Received from clients (all clients; the filters do not apply) in <MonthSelect value={month} onChange={setPicked} /></span>
      <strong data-testid="inv-received-from-clients">Received from clients · {money2(receivedAll)}</strong>
      <em className="inv-tdssplit">{clients.length} client{clients.length === 1 ? '' : 's'} paid on invoices {money2(total)}{monthRec && monthRec.total - total > 0.5 ? <> · <b className="inv-paidwarn">{money2(monthRec.total - total)} more is bank money from clients with no payment entry on an invoice yet</b></> : null}</em>
      <em className="inv-tdssplit">{count} payment{count === 1 ? '' : 's'} received in the month{clients.length > 0 && <> · <button type="button" className="link-btn" onClick={() => setOpen((o) => !o)}>{open ? 'Hide the list' : 'Who paid how much'}</button></>}</em>
      {allMonths && allMonths.rows && (
        <div className="inv-paidclient" data-testid="inv-all-months">
          <em className="inv-tdssplit"><b>All months, {fmtD(spanFrom)} – {fmtD(spanTo)}: {money2(allMonths.total)}</b> · <button type="button" className="link-btn" onClick={() => setShowMonths((o) => !o)}>{showMonths ? 'Hide the months' : 'Month by month'}</button></em>
          {showMonths && <ul>{allMonths.rows.map((r) => <li key={r.month} className="inv-tdssplit">{r.month} · <b>{money2(r.received)}</b></li>)}</ul>}
        </div>
      )}
      {open && clients.map((c) => (
        <div key={c.id} className="inv-paidclient">
          <em className="inv-tdssplit">{c.name} — <b>{money2(c.amount)}</b>{c.n > 1 ? ` (${c.n} payments)` : ''}{c.advance ? <span> · {money2(c.advance)} is advance, on no invoice yet</span> : null}{c.gap ? <span className="inv-paidwarn"> · {money2(c.gap)} of it is bank money on no invoice yet: post it on the Bank screen</span> : null}{c.twice ? <span> · {money2(c.twice)} left out: the same money is recorded twice (a receipt no bank line is linked to, beside the bank line's own)</span> : null}</em>
          {/* each receipt and the invoice it is recorded on (founder 2026-12-04) — read only */}
          <ul>
            {c.lines.sort((a, b) => String(a.date).localeCompare(String(b.date))).map((p, i) => (
              <li key={p.id || i} className="inv-tdssplit">
                {fmtD(p.date)} · <b>{money2(p.amount)}</b>{' '}
                {/* eslint-disable-next-line no-nested-ternary */}
                {p.invoice ? <>→ Invoice <b>{p.invoice.invoiceNumber}</b> dated {fmtD(p.invoice.invoiceDate)} · amount {money2(p.invoice.invoiceValue)}{p.invoice.candidateName ? ` · ${p.invoice.candidateName}` : ''} · <span className="inv-paidok">matched</span>{p.noEntry && <span className="inv-paidwarn"> · bank line matched, no payment entry on the invoice yet</span>}</>
                  : <span className="inv-paidwarn">→ Not matched to any invoice ({p.kind === 'advance' ? 'advance' : 'extra on the bank line beyond its invoices'})</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

export default function Invoices() {
  const { user } = useAuth();
  const clientLabel = useClientLabel();
  const canCreate = can(user, 'accounts', 'accounts', 'Invoices', 'create');
  const canPay = can(user, 'accounts', 'accounts', 'Payments', 'create');
  const canExport = can(user, 'accounts', 'accounts', 'Invoices', 'export');
  const canBankView = can(user, 'accounts', 'accounts', 'Bank & Reconciliation', 'view');
  // Who may add a missing date of joining from the panel: the joining editors and Accounts.
  const canJoin = can(user, 'ats', 'interviews', 'Joining', 'edit') || can(user, 'accounts', 'accounts', 'Invoices', 'edit');

  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [flash, setFlash] = useState('');
  const [payCampaign, setPayCampaign] = useState(null); // { ids } = the clients behind the ticked invoices, for a payment follow-up campaign
  const [payErr, setPayErr] = useState('');
  const [waSel, setWaSel] = useState(() => new Set()); // client invoices ticked for WhatsApp (the lead invoice id of each)
  const [waBulk, setWaBulk] = useState(null);
  const [waTick, setWaTick] = useState(0);
  const waOn = waMayUse(useWaConfig(), 'invoice');
  // The search, filters, age chip, sort, page and tab are KEPT when you leave
  // this screen and come back (utils/useKeptState.js) — until you press Clear.
  // A link that says what to show (?period / ?status / ?client / ?age, below)
  // starts from a clean slate instead, so it shows exactly what it says.
  const [linked] = useState(() => {
    const q = new URLSearchParams(window.location.search);
    return ['period', 'status', 'clientId', 'client', 'age'].some((k) => q.get(k));
  });
  useKeptParams('invoices.tab', ['tab'], linked);
  // { from, to, preset, applyTo } — the shared Accounts calendar (S7.3).
  const [period, setPeriod] = useKeptState('invoices.period', ALL_PERIOD, linked);
  // Bank credits of the period on no invoice (founder 2026-12-16: "received loo antha undali"): the client-type ones are counted in Received.
  const [bankNot, setBankNot] = useState(null);
  const [bankNotErr, setBankNotErr] = useState('');
  const bankNotOn = periodOn(period) && canBankView;
  useEffect(() => {
    if (!bankNotOn) { setBankNot(null); return undefined; }
    let live = true;
    setBankNotErr('');
    api.get('/invoices/bank-not-counted', { params: { from: period.from, to: period.to } }).then((r) => { if (live) setBankNot(r.data); }).catch((e) => { if (live) { setBankNot(null); setBankNotErr(e.response?.data?.error || 'Could not load'); } });
    return () => { live = false; };
  }, [bankNotOn, period.from, period.to]);
  const [filters, setFilters] = useKeptState('invoices.filters', BLANK_FILTERS, linked);
  const [age, setAge] = useKeptState('invoices.age', 'All', linked);
  const [group, setGroup] = useState(loadGroup);
  const [hot, setHot] = useState(null); // the row just paid / picked, briefly highlighted
  const [views, setViews] = useState(loadViews);
  const [importing, setImporting] = useState(false);
  const [payFor, setPayFor] = useState(null); // null | { id }
  const [accountFor, setAccountFor] = useState(null); // null | { clientId, client }
  const [joinFor, setJoinFor] = useState(null); // null | '' | applicationId
  const [showOldJoins, setShowOldJoins] = useState(false); // the ATS joinings of 2022 to 2025 that were loaded as history
  const [newInvoice, setNewInvoice] = useState(false); // manual invoice (client picked from the central list)
  const [addClient, setAddClient] = useState(false); // "+ Add client" (a draft client in the central list)
  const [menu, setMenu] = useState(null); // null | 'bell'
  const [exporting, setExporting] = useState(''); // '' | an EXPORTS key
  const [showTools, setShowTools] = useState(false);
  const [sort, setSort] = useKeptState('invoices.sort', 'new');
  const [showAll, setShowAllState] = useState(readShowAll);
  const setShowAll = (next) => { setShowAllState(next); writeStore(SHOWALL_KEY, next ? '1' : '0'); };
  // Which client invoices have their detail panel open (several at once). ONE toggle serves the row, the Invoice No and the arrow.
  // Kept too (2026-10-29): back from an invoice or the bank, the same rows are still open.
  const [openList, setOpenList] = useKeptState('invoices.openInv', []);
  const openInv = useMemo(() => new Set(openList), [openList]);
  const toggleInv = useCallback((k) => setOpenList((o) => (o.includes(k) ? o.filter((x) => x !== k) : [...o, k].slice(-50))), [setOpenList]);
  const [cardOpen, setCardOpen] = useState(''); // which headline card's list is open
  // makes a card a button: click, Enter or Space opens what is behind it
  const openCard = (key) => ({
    role: 'button', tabIndex: 0, style: { cursor: 'pointer' }, 'data-card': key,
    onClick: () => setCardOpen(key), onKeyDown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setCardOpen(key); } },
  });
  const [generate, setGenerate] = useState(false); // pick client + month, candidates come in by themselves
  const [viewFor, setViewFor] = useState(null); // null | a client invoice (the invoice window)
  const bellRef = useRef(null);
  const noticeRef = useRef(null);
  const tableRef = useRef(null);

  // LINKS INTO THIS PAGE (the Accounts desk / Management dashboards):
  //   ?period=M:2026-09 | Q2:2026 | FY:2026   ?status=Overdue   ?clientId=<client id>  (or ?client=<name>, turned into the id(s) once the register is in)
  //   ?age=0-30 | 31-60 | 61-90 | 90+ | 60+   ?join=new | <applicationId>
  //   ?pay=1 | <invoiceId>   — read once on arrival.
  const [urlQ, setUrlQ] = useSearchParams();
  const TABS = ['notes', 'payouts', 'check'];
  const tab = TABS.includes(urlQ.get('tab')) ? urlQ.get('tab') : 'invoices';
  const setTab = (t) => { const n = new URLSearchParams(urlQ); if (TABS.includes(t)) n.set('tab', t); else n.delete('tab'); n.delete('raise'); setUrlQ(n, { replace: true }); };
  // this screen's own address (with its tab) for the invoice page's Back link, and the spot on the page (utils/keptPlace.js)
  useEffect(() => { const q = urlQ.toString(); rememberPlace('invoices', `/invoices${q ? `?${q}` : ''}`); }, [urlQ]);
  useKeptScroll('invoices', !!data);
  useEffect(() => {
    // The desk's period words (M:2026-09, Q2:2026, FY:2026) become the same
    // dates on the calendar, applied to the invoice date.
    const p = urlQ.get('period');
    if (p) setPeriod(normPeriod(p));
    const status = urlQ.get('status');
    const client = urlQ.get('clientId') || urlQ.get('client');
    if (status || client) setFilters((f) => normFilters({ ...f, ...(status ? { status } : {}), ...(client ? { clients: [client] } : {}) }));
    const AGE = { '0-30': '0–30 days', '31-60': '31–60 days', '61-90': '61–90 days', '90+': '90+ days', '60+': '60+' };
    if (AGE[urlQ.get('age')]) setAge(AGE[urlQ.get('age')]);
    const join = urlQ.get('join');
    if (join && canCreate) setJoinFor(join === 'new' ? '' : join);
    const pay = urlQ.get('pay');
    if (pay && canPay) setPayFor({ id: pay === '1' ? null : pay });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The whole register once; the Period and every other filter then work in
  // the browser over the same rows (invoices/invFilters.js), instantly.
  // Two loads can overlap (a payment, then a quick second change): only the LATEST answer is shown, an older
  // one that arrives late is ignored (and its request is aborted), so the cards never show stale money.
  const loadSeq = useRef(0);
  const loadCtl = useRef(null);
  const load = useCallback(() => {
    loadSeq.current += 1;
    const mine = loadSeq.current;
    if (loadCtl.current) loadCtl.current.abort();
    const ctl = new AbortController();
    loadCtl.current = ctl;
    api.get('/invoices/register', { params: { period: 'all' }, signal: ctl.signal })
      .then((res) => { if (mine === loadSeq.current) setData(res.data); })
      .catch((e) => { if (mine === loadSeq.current && !(e && (e.code === 'ERR_CANCELED' || e.name === 'CanceledError'))) setError(e.response?.data?.error || 'That did not work.'); });
  }, []);
  useEffect(() => () => { loadSeq.current += 1; if (loadCtl.current) loadCtl.current.abort(); }, []);
  useEffect(load, [load]);

  // Candidates the ATS shows as dropped whose invoices are still live in Accounts (removed with the button below).
  const [dropRows, setDropRows] = useState([]);
  const [dropBusy, setDropBusy] = useState(false);
  const loadDrops = useCallback(() => { api.get('/invoices/dropped-cleanup').then((r) => setDropRows(r.data.rows || [])).catch(() => setDropRows([])); }, []);
  useEffect(() => { loadDrops(); }, [loadDrops]);
  const removeDrops = async () => {
    const ok = dropRows.filter((r) => r.eligible);
    const money = ok.filter((r) => r.received > 0);
    if (!window.confirm(`Remove ${ok.length} invoice(s) of candidates the ATS shows as dropped?\n${money.length ? `${money.length} of them have money received: it moves to the same client's other open invoices (oldest first), with its bank line as proof; whatever they cannot take stays on the bank line.\n` : ''}The invoices are cancelled, not erased.`)) return;
    setDropBusy(true);
    try {
      const { data: d } = await api.post('/invoices/dropped-cleanup', { ids: ok.map((r) => r.id) });
      const moved = d.done.reduce((s, x) => s + (Number(x.hadMoney) || 0), 0);
      window.alert(`Removed ${d.done.length} invoice(s).${moved ? ` ${money2(moved)} of received money was moved.` : ''}${d.failed.length ? ` ${d.failed.length} failed: ${d.failed.map((f) => `${f.invoiceNumber} (${f.error})`).join('; ')}` : ''}`);
      load(); loadDrops();
    } catch (e) { window.alert(e.response?.data?.error || 'That could not be done.'); }
    setDropBusy(false);
  };

  useEffect(() => { writeStore(GROUP_KEY, group); }, [group]);
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(''), 4500);
    return () => clearTimeout(t);
  }, [flash]);

  // A menu closes on a click anywhere outside it, and on Escape.
  useEffect(() => {
    if (!menu) return undefined;
    const ref = bellRef;
    const onDown = (e) => { if (ref.current && !ref.current.contains(e.target)) setMenu(null); };
    const onKey = (e) => { if (e.key === 'Escape') setMenu(null); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [menu]);

  // S7.7a — the table header never hides under the app's sticky top bar:
  // the shared ScrollSync box (below) lifts it to sit just under the bar.

  async function run(fn) {
    setError('');
    try { await fn(); load(); } catch (e) { setError(e.response?.data?.error || e.message || 'That did not work.'); }
  }

  const stance = data?.gstStance || {};
  const hier = data?.hierarchy;
  // Departments an invoice can be filtered to: the hierarchy's, then any other.
  const deptOpts = useMemo(() => departmentOptions(hier, (data?.rows || []).map((r) => r.department)), [hier, data]);
  const validDepts = useMemo(() => deptOpts.map((o) => o.value), [deptOpts]);
  // Client -> Department -> Section -> Employee: one change, and every filter
  // below it that no longer fits goes back to All (invoices/invHierarchy.js).
  const setF = (field, value) => setFilters((f) => changeFilter(f, field, value, hier, validDepts));
  const setOne = (field, value) => setFilters((f) => ({ ...f, [field]: value }));
  // CASCADING (filter rule): every list is counted over the rows the OTHER
  // filters leave; options with nothing behind them are hidden.
  const fc = useMemo(() => facetCounts(data?.rows || [], filters, period, stance), [data, filters, period, stance]);
  const keep = (n, picked) => n > 0 || picked;
  // The Client list is made of client IDS (two clients may share a name: told apart by their Location on screen).
  const clientList = useMemo(() => {
    if (data?.clientList) return data.clientList;
    const m = new Map();
    (data?.rows || []).forEach((r) => { if (r.clientId && !m.has(r.clientId)) m.set(r.clientId, { id: r.clientId, name: r.client }); });
    return [...m.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  }, [data]);
  const clientName = useMemo(() => {
    // Same-name clients are two LOCATIONS: "Name - Location" (components/clients/useClientLabel.js). Only if two still read the same, a short id is added.
    const labels = clientList.map((c) => [c.id, clientLabel(c)]);
    const dup = new Set(labels.map(([, l]) => l).filter((n, i, a) => a.indexOf(n) !== i));
    return new Map(labels.map(([id, l]) => [id, dup.has(l) ? `${l} (id …${String(id).slice(-5)})` : l]));
  }, [clientList, clientLabel]);
  const clientOpts = useMemo(() => clientList.map((c) => ({ value: c.id, label: clientName.get(c.id) || c.name, count: fc.clients.get(c.id) || 0 })), [clientList, clientName, fc]);
  // State of the client (with how many clients are in it) and how the money came in (founder 2026-12-10).
  const stateOpts = useMemo(() => [...new Set([...fc.states.keys(), ...filters.states])].sort((a, b) => a.localeCompare(b))
    .map((s) => ({ value: s, label: s, sub: `${(fc.stateClients.get(s) || new Set()).size} client(s)`, count: fc.states.get(s) || 0 })), [fc, filters.states]);
  const modeOpts = useMemo(() => [...new Set([...fc.modes.keys(), ...filters.modes])].sort((a, b) => a.localeCompare(b))
    .map((m) => ({ value: m, label: m, count: fc.modes.get(m) || 0 })), [fc, filters.modes]);
  // A client name from an old link / saved view becomes the client id(s) as soon as the list is known.
  useEffect(() => {
    if (!clientList.length) return;
    setFilters((f) => {
      if (!f.clients.length || f.clients.every((v) => clientList.some((c) => c.id === v))) return f;
      return { ...f, clients: resolveClients(f.clients, clientList) };
    });
  }, [clientList]);
  const recOpts = useMemo(() => {
    const list = [...fc.recs.keys(), ...filters.recs.filter((k) => !fc.recs.has(k))]
      .filter((k) => k !== NONE)
      .map((k) => ({ value: k, ...recruiterOption(hier, k, fc.recLabel.get(k) || (personByKey(hier, k) || {}).name || k), count: fc.recs.get(k) || 0 }))
      .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }));
    return [{ value: NONE, label: 'Unassigned (no recruiter)', count: fc.recs.get(NONE) || 0, special: true }, ...list];
  }, [fc, filters.recs, hier]);
  const deptList = deptOpts.map((o) => ({ ...o, count: fc.dept.get(o.value) || 0 })).filter((o) => keep(o.count, filters.dept === o.value));
  const secOpts = useMemo(() => sectionOptions(hier, filters.dept), [hier, filters.dept]);
  // Section / Role / Employee are the team structure itself (2026-10-30): every section, position (EDU-1 ... EDU-10) and person
  // of the department / section in view is listed, with its invoice count (0 too) - not only the ones with invoices.
  const secList = secOpts.map((o) => ({ ...o, count: fc.section.get(o.value) || 0 }));
  // Role = the department's seats (EDU-1…, TL) and Employee = whoever held the chosen seat, current or former.
  const empOpts = useMemo(() => employeeOptions(hier, filters.dept, filters.section, filters.role), [hier, filters.dept, filters.section, filters.role]);
  // Current holders always show; former holders only when they have invoices in view.
  const empList = empOpts.map((o) => ({ ...o, count: fc.rec.get(o.value) || 0 }));
  const roleOpts = useMemo(() => roleOptions(hier, filters.dept, filters.section), [hier, filters.dept, filters.section]);
  const roleList = roleOpts.map((o) => ({ ...o, count: fc.role.get(o.value) || 0 }));
  const empInfo = filters.rec !== ALL ? describeEmployee(hier, filters.rec, filters.dept, filters.section, filters.role) : null;
  // P4 — GST / TDS lists, counted over what the OTHER filters leave; a value
  // with nothing behind it is hidden unless it is the one picked.
  const rateList = (m, picked) => [...m.keys()].sort((a, b) => Number(a) - Number(b))
    .map((k) => ({ value: k, count: m.get(k) || 0 })).filter((o) => keep(o.count, picked === o.value));
  const gstRateList = rateList(fc.gstRate, filters.gstRate);
  const tdsRateList = rateList(fc.tdsRate, filters.tdsRate);
  const gstTypeList = GST_TYPE_OPTS.map((o) => ({ ...o, count: fc.gstType.get(o.value) || 0 })).filter((o) => keep(o.count, filters.gstType === o.value));
  const tdsStatusList = TDS_STATUS_OPTS.map((v) => ({ value: v, count: fc.tdsStatus.get(v) || 0 })).filter((o) => keep(o.count, filters.tdsStatus === o.value));
  const dueList = DUE_OPTS.map((o) => ({ ...o, count: fc.due.get(o.value) || 0 })).filter((o) => keep(o.count, filters.due === o.value));

  // Every filter except the age chips — the chips count what these leave.
  // Department / Section / Employee match on the invoice's attributed seat
  // and employee keys (utils/invoiceHierarchy.js), never on a name string.
  const base = useMemo(() => {
    if (!data) return [];
    return data.rows.filter((r) => passes(r, filters, period, stance));
  }, [data, filters, period, stance]);
  // every filter except the period: the month box picks money by the day it came
  const paidRows = useMemo(() => (data ? data.rows.filter((r) => r.status !== 'Cancelled' && passes(r, filters, { from: null, to: null, preset: 'all', applyTo: 'joining' }, stance)) : []), [data, filters, stance]);
  // the month box lists EVERY client who paid, whatever the page filters say (founder 2026-12-04)
  const allLive = useMemo(() => (data ? data.rows.filter((r) => r.status !== 'Cancelled') : []), [data]);
  // ONE CLIENT in view: money on that client's bank lines that no invoice has taken (shown with a minus). Only for one
  // client - across all clients, old imports marked paid without receipts would make the figure wrong.
  const extraLines = useMemo(() => {
    if (new Set(paidRows.map((r) => r.clientId)).size !== 1) return [];
    return [...new Map(paidRows.flatMap((r) => r.bankLines || []).filter((b) => b.extra > 0.5).map((b) => [b.txnId, b])).values()];
  }, [paidRows]);
  // ONE CLIENT = ONE ROW. The register's candidate rows are grouped (invoices/clientInvoice.js)
  // AFTER the filters, so every card, chip, the TOTAL and the downloads still add up the same rows.
  const index = useMemo(() => groupIndex(data?.rows || []), [data]);
  // The client invoices of everything the other filters leave: the age chips count THESE, and a chip keeps
  // each client invoice whole ('60+' = the Accounts desk's link: 61–90 and 90+ together).
  const baseGroups = useMemo(() => buildClientInvoices(base, index), [base, index]);
  const rows = useMemo(() => {
    const list = rowsForAge(base, baseGroups, age);
    const cmp = (SORTS.find(([k]) => k === sort) || SORTS[0])[2];
    return [...list].sort(cmp);
  }, [base, baseGroups, age, sort]);
  const allGroups = useMemo(() => buildClientInvoices(data?.rows || [], index), [data, index]);
  const cmpOf = (SORTS.find(([k]) => k === sort) || SORTS[0])[2];
  const invGroups = useMemo(() => buildClientInvoices(rows, index).sort(cmpOf), [rows, index, cmpOf]);
  // any candidate invoice id -> the id its row answers to
  const leadOf = useMemo(() => {
    const m = new Map();
    allGroups.forEach((g) => g.ids.forEach((id) => m.set(id, g.id)));
    return m;
  }, [allGroups]);

  // The other groupings: heading rows, each holding its client invoices.
  const grouped = useMemo(() => {
    if (group === 'inv' || group === 'client') return null; // the plain list / the client table (ClientGroups)
    const keyOf = (r) => (group === 'dept' ? (r.department || '—')
      : group === 'rec' ? (r.recruiter || 'not assigned')
        : (r.invoiceMonth || '—'));
    const map = new Map();
    rows.forEach((r) => {
      const k = String(keyOf(r) || '—');
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    });
    const keys = [...map.keys()];
    if (group === 'month') keys.sort().reverse(); else keys.sort((a, b) => a.localeCompare(b));
    return keys.map((k) => ({
      key: k,
      label: group === 'month' ? (map.get(k)[0].invoiceMonthLabel || k) : k,
      rows: map.get(k),
      list: buildClientInvoices(map.get(k), index).sort(cmpOf),
    }));
  }, [rows, group, index, cmpOf]);
  // The downloads follow the screen's order (a client invoice's candidates stay together).
  const displayRows = useMemo(() => {
    if (grouped) return grouped.flatMap((g) => g.list.flatMap((x) => x.members));
    if (group === 'client') return buildClientGroups(rows, sort, index).flatMap((g) => g.inv.flatMap((x) => x.members));
    return invGroups.flatMap((x) => x.members);
  }, [grouped, rows, group, sort, index, invGroups]);
  // Paged 25 / 50 / 100 when the list is flat; grouped, every group shows whole so its subtotals always match the rows under it.
  // Kept: coming back (or a reload after a payment) stays on the same page; a new search / filter starts at page one.
  const listSig = JSON.stringify([filters, period, age, sort, group]);
  const page = usePaged(invGroups, 25, 'invoices.list', listSig);
  // The client table pages over CLIENTS (a client's invoices are never split across pages).
  const clientGroups = useMemo(() => buildClientGroups(rows, sort, index), [rows, sort, index]);
  const cpage = usePaged(clientGroups, 25, 'invoices.clients', listSig);

  // "Needs attention" — the bell.
  const notes = useMemo(() => {
    if (!data) return { list: [], count: 0 };
    const live = data.rows.filter((r) => r.status !== 'Cancelled');
    const list = [];
    const overdue = live.filter((r) => r.pending > 0.5 && r.daysOverdue > 0).sort((a, b) => b.daysOverdue - a.daysOverdue);
    overdue.forEach((r) => list.push({
      tone: 'bad', id: r.id, no: r.invoiceNumber, text: <><b>{r.invoiceNumber}</b> is {r.daysOverdue} days overdue</>, sub: `${r.client} · ${money(r.pending)} pending`,
    }));
    const certs = live.filter((r) => r.received > 0 && r.tds > 0.5 && r.tdsCert !== 'in hand');
    certs.forEach((r) => list.push({
      tone: 'warn', id: r.id, no: r.invoiceNumber, text: <>TDS certificate missing for <b>{r.invoiceNumber}</b></>, sub: `${r.client} withheld ${money(r.tds)} — ask for Form 16A`,
    }));
    const unsent = live.filter((r) => !r.sentVia);
    unsent.slice(0, 6).forEach((r) => list.push({
      tone: 'info', id: r.id, no: r.invoiceNumber, text: <><b>{r.invoiceNumber}</b> has not been sent to the client</>, sub: r.client,
    }));
    if (unsent.length > 6) {
      list.push({
        tone: 'info', table: true, text: <>{unsent.length - 6} more invoice(s) not sent to the client</>, sub: 'The Sent column shows every one — open an invoice to mark it sent',
      });
    }
    const waiting = data.noInvoice?.waiting || 0;
    if (waiting) {
      list.push({
        tone: 'warn', join: true, text: <>{waiting} joining(s) waiting for an invoice number</>, sub: 'Raise them from the notice card',
      });
    }
    return { list, count: list.length };
  }, [data]);

  if (!data) {
    return error ? <div className="notice red"><span>{error}</span></div> : <div className="small-muted">Loading…</div>;
  }
  // The waiting joinings under the same Client / Department / Section /
  // Employee filters as the table.
  const ni = waitingUnder(data.noInvoice || {
    waiting: 0, groups: [], notBillable: [], recent: [],
  }, filters);
  // ATS joinings with no invoice: since 1 January 2026 by default (the ATS also holds years of loaded history), and the candidates the ATS has selected but not yet joined
  const JOIN_FROM = '2026-01-01';
  const joinAll = ni.allRows || [];
  const joinShown = joinAll.filter((r) => showOldJoins || !r.joiningDate || String(r.joiningDate).slice(0, 10) >= JOIN_FROM);
  const joinOlder = joinAll.length - joinAll.filter((r) => !r.joiningDate || String(r.joiningDate).slice(0, 10) >= JOIN_FROM).length;
  // (its own name: the module-level sumOf(list, f) below must not be shadowed - that was the "is not a function" crash)
  const joinSum = (f) => joinShown.reduce((t, r) => t + (Number(f(r)) || 0), 0);
  const joinFee = joinSum((r) => r.billing);
  const joinValue = joinSum((r) => (r.billing != null ? r.billing + Math.round(r.billing * (Number(r.gstPercent) || 0)) / 100 : 0));
  const selectedRows = (data.noInvoice && data.noInvoice.selected) || [];

  // ONE reading of the money for the six cards and the age chips (invoices/invSummary.js).
  const st = cardsOf(rows, invGroups);
  // THE TOTALS ROW — over every invoice the current filters and search leave
  // (`rows` is the whole filtered register the server sent, never a page of
  // it), so it is always the sum of the rows the table shows. It is worked
  // out from the same data on every load, so a payment moves it at once.
  const totals = {
    count: rows.length,
    before: sumOf(rows, (r) => r.billing),
    gst: sumOf(rows, (r) => r.gst),
    after: sumOf(rows, (r) => r.invoiceValue),
    tds: sumOf(rows, (r) => r.tds),
    receivable: sumOf(rows, (r) => r.receivable),
    received: sumOf(rows, (r) => r.received),
    pending: sumOf(rows, (r) => r.pending),
    pays: sumOf(rows, (r) => r.paymentCount),
    // TDS by where it stands (P4 point 11).
    tdsPending: sumOf(rows.filter((r) => r.tdsStatus === 'Pending'), (r) => r.tds),
    tdsDeducted: sumOf(rows.filter((r) => r.tdsStatus === 'Deducted'), (r) => r.tds),
    tdsCertified: sumOf(rows.filter((r) => r.tdsStatus === 'Certificate Received'), (r) => r.tds),
  };
  // Aging chips over everything the other filters leave: every client invoice that still owes sits in ONE bucket.
  const chipData = chipsOf(baseGroups).map((c) => ({ ...c, ...(BUCKETS.find((b) => b.k === c.k) || {}) }));
  const maxAmt = Math.max(1, ...chipData.filter((c) => c.k !== 'All' && c.k !== 'Settled').map((c) => c.amt));
  // The TDS pill reads the same rows as the cards and the table.
  const certDue = rows.filter((r) => r.status !== 'Cancelled' && r.received > 0 && r.tds > 0.5 && r.tdsCert !== 'in hand');
  const openTds = sumOf(rows.filter((r) => r.status !== 'Cancelled' && r.pending > 0.5), (r) => r.tds);
  // Header counts (S7.6): candidates on the invoices shown, and how many of
  // those placements the ATS marks as dropped.
  const shownCands = new Set(rows.filter((r) => !isDroppedRow(r)).map((r) => r.candidateId).filter(Boolean)).size;
  const dropped = rows.filter(isDroppedRow).length;

  // A saved view keeps EVERYTHING on screen: period (with its "Apply to"),
  // every filter incl. Recruiter, the age chip, grouping, sort and the
  // Show-all toggle.
  const saveView = () => {
    const name = window.prompt('Name this view');
    if (!name) return;
    const next = [...views.filter((v) => v.name !== name), {
      name, v: 2, period, filters, age, group, sort, showAll,
    }];
    setViews(next);
    writeStore(VIEWS_KEY, JSON.stringify(next));
    setFlash(`Saved the view “${name}”.`);
  };
  const applyView = (v) => {
    // Older views held a period word ('M:2026-09') and a single client name.
    setPeriod(normPeriod(v.period));
    // Anything that is not a valid department / section / employee now goes back to All.
    setFilters(reconcile({ ...normFilters(v.filters), clients: resolveClients(normFilters(v.filters).clients, clientList) }, hier, validDepts));
    setAge(v.age || 'All');
    if (GROUP_BY.some(([g]) => g === v.group)) setGroup(v.group);
    if (SORTS.some(([s]) => s === v.sort)) setSort(v.sort);
    if (typeof v.showAll === 'boolean') setShowAll(v.showAll);
    setFlash(`Showing the view “${v.name}”.`);
  };
  const deleteView = (name) => {
    const next = views.filter((v) => v.name !== name);
    setViews(next);
    writeStore(VIEWS_KEY, JSON.stringify(next));
  };

  // What is switched on, in the words the user picked, so a filter that finds
  // nothing can say why and be turned off one at a time.
  const many = (list, labelOf) => (list.length === 1 ? labelOf(list[0]) : `${labelOf(list[0])} +${list.length - 1}`);
  const recName = (k) => (k === NONE ? 'Unassigned' : (recOpts.find((o) => o.value === k) || {}).label || (personByKey(hier, k) || {}).name || k);
  const gstWord = (v) => ([...GST_OPTS, ...GST_HISTORY].find((o) => o.value === v) || {}).label || v;
  const activeBits = [
    periodOn(period) && { t: 'Period', v: `${periodText(period)} · by ${(APPLY_TO.find((o) => o.value === period.applyTo) || APPLY_TO[0]).label.toLowerCase()}`, fix: () => setPeriod(ALL_PERIOD) },
    filters.q.trim() && { t: 'Search', v: `"${filters.q.trim()}"`, fix: () => setOne('q', '') },
    filters.clients.length > 0 && { t: 'Client', v: many(filters.clients, (c) => clientName.get(c) || c), fix: () => setOne('clients', []) },
    filters.dept !== ALL && { t: 'Department', v: deptLabelOf(hier, filters.dept), fix: () => setF('dept', ALL) },
    filters.section !== ALL && { t: 'Section', v: (sectionByKey(hier, filters.section) || {}).label || filters.section, fix: () => setF('section', ALL) },
    filters.role !== ALL && { t: 'Role', v: filters.role, fix: () => setOne('role', ALL) },
    filters.recs.length > 0 && { t: 'Recruiter', v: many(filters.recs, recName), fix: () => setOne('recs', []) },
    filters.states.length > 0 && { t: 'State', v: many(filters.states, (s) => s), fix: () => setOne('states', []) },
    filters.modes.length > 0 && { t: 'Payment mode', v: many(filters.modes, (m) => m), fix: () => setOne('modes', []) },
    filters.rec !== ALL && { t: 'Employee', v: (personByKey(hier, filters.rec) || {}).name || filters.rec, fix: () => setF('rec', ALL) },
    filters.gstin !== ALL && { t: 'GST applicable', v: gstWord(filters.gstin), fix: () => setOne('gstin', ALL) },
    filters.gstType !== ALL && { t: 'GST type', v: (GST_TYPE_OPTS.find((o) => o.value === filters.gstType) || {}).label || filters.gstType, fix: () => setOne('gstType', ALL) },
    filters.gstRate !== ALL && { t: 'GST rate', v: rateLabel(filters.gstRate, 'No GST'), fix: () => setOne('gstRate', ALL) },
    filters.tds !== ALL && { t: 'TDS applicable', v: filters.tds, fix: () => setOne('tds', ALL) },
    filters.tdsRate !== ALL && { t: 'TDS rate', v: rateLabel(filters.tdsRate, 'No TDS'), fix: () => setOne('tdsRate', ALL) },
    filters.tdsStatus !== ALL && { t: 'TDS status', v: filters.tdsStatus, fix: () => setOne('tdsStatus', ALL) },
    filters.due !== ALL && { t: 'Due date', v: (DUE_OPTS.find((o) => o.value === filters.due) || {}).label || filters.due, fix: () => setOne('due', ALL) },
    filters.status !== ALL && { t: 'Status', v: statusLabel(filters.status), fix: () => setOne('status', ALL) },
    age !== 'All' && { t: 'Age', v: age, fix: () => setAge('All') },
  ].filter(Boolean);
  const resetAll = () => { setFilters(BLANK_FILTERS); setAge('All'); setPeriod(ALL_PERIOD); };
  const chipList = activeBits.map((b) => ({ key: b.t, label: b.t, value: String(b.v), onRemove: b.fix }));
  const stanceCount = (kind) => Object.values(stance).filter((v) => v === kind).length;
  // Filters hidden while "Show all filters" is OFF but still switched on.
  const hiddenOn = showAll ? 0 : ['dept', 'section', 'role', 'rec', 'gstin', 'gstType', 'gstRate', 'tds', 'tdsRate', 'tdsStatus', 'due'].filter((k) => filters[k] !== ALL).length;

  // The three downloads — exactly the invoices on screen, in screen order.
  const doExport = async (x) => {
    setExporting(x.k); setError('');
    try {
      const res = await api.post(x.path, {
        period: 'all',
        ids: displayRows.map((r) => r.id),
        filters: activeBits.map((b) => `${b.t}: ${b.v}`).join(' · '),
      }, { responseType: 'blob' });
      saveBlob(res, x.file);
      setFlash(`Downloaded “${x.label}” for ${displayRows.length} invoice(s).`);
    } catch {
      setError(`The “${x.label}” file could not be made. Please try again.`);
    }
    setExporting('');
  };

  // Bring one row into view inside the table's own scroll box and light it
  // up for a moment — after a payment, or from the bell.
  const focusRow = (id) => {
    const lead = leadOf.get(id) || id;
    setHot(lead);
    if (!grouped && group !== 'client') {
      const ix = invGroups.findIndex((g) => g.id === lead);
      if (ix >= 0) page.setPage(Math.floor(ix / page.size) + 1);
    }
    setTimeout(() => {
      const el = document.querySelector(`tr[data-inv="${lead}"]`);
      if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus({ preventScroll: true }); }
    }, 150);
    setTimeout(() => setHot((h) => (h === lead ? null : h)), 4000);
  };
  const pickNote = (n) => {
    setMenu(null);
    if (n.join) { noticeRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (n.table) { tableRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }); return; }
    setFilters({ ...BLANK_FILTERS, q: n.no });
    setAge('All');
    focusRow(n.id);
  };

  // The four money figures beside the filters — totals of what is filtered.
  const badge = (key, label, value) => (
    <div key={key} className="inv-badge" title={`${label} across the ${rows.length} invoice(s) the filters leave`}>
      <span>{label}</span>
      <strong>{money2(value)}</strong>
    </div>
  );


  // What every client-invoice row and panel can do (ONE set of handlers for both groupings).
  const handlers = {
    canPay,
    canJoin,
    onPay: (g) => setPayFor({ id: g.id }),
    onAccount: (g) => setAccountFor({ clientId: g.clientId, client: g.client }),
    // View opens the invoice in its OWN browser tab (founder 2026-11-28); if the browser blocks the tab, the window on this page is used.
    onView: (g) => {
      const w = window.open('', '_blank');
      if (!w) { setViewFor(g); return; }
      w.document.title = `Invoice ${g.invoiceNumber}`;
      w.document.body.textContent = 'Opening the invoice…';
      api.get('/invoices/group/document', { params: { ids: g.ids.join(','), ...(g.combined ? { combined: 1 } : {}) } })
        .then((r) => {
          const draw = (mode) => {
            const { style, inner } = invoiceDocumentHtml(r.data, mode, { logo: INVOICE_LOGO });
            w.document.head.innerHTML = `<meta charset="utf-8"><style>${style}
.tab-bar{display:flex;gap:8px;padding:10px;position:sticky;top:0;background:#fff;border-bottom:1px solid #ddd}.tab-bar button{padding:6px 14px;cursor:pointer}@media print{.tab-bar{display:none}}</style>`;
            w.document.title = `Invoice ${r.data.invoiceNumber}`;
            w.document.body.innerHTML = `<div class="tab-bar"><button data-m="client">Client copy (total)</button><button data-m="tds">Client copy with TDS</button><button data-m="internal">Internal copy</button><button data-print="1">Print / Save as PDF</button><button data-send="Email">✉ Email</button><button data-send="WhatsApp">WhatsApp</button><button data-send="Share">Share</button><button data-edit="1">✎ Edit amount / GST / TDS</button></div>${inner}`;
            w.document.querySelector('.tab-bar button[data-edit]').onclick = () => { w.location.href = `${window.location.origin}/invoices/${g.ids[0]}`; };
            w.document.querySelectorAll('.tab-bar button[data-m]').forEach((b) => { b.onclick = () => draw(b.getAttribute('data-m')); b.style.fontWeight = b.getAttribute('data-m') === mode ? '700' : '400'; });
            w.document.querySelector('.tab-bar button[data-print]').onclick = () => w.print();
            // What is sent is always the client's copy of the facts (number, date, total, bank) - never the internal view.
            w.document.querySelectorAll('.tab-bar button[data-send]').forEach((b) => { b.onclick = () => sendInvoice(w, b.getAttribute('data-send'), r.data, g.ids, load, mode === 'tds' ? 'tds' : 'client'); });
          };
          draw(g.mode === 'tds' ? 'tds' : 'client');
        })
        .catch((e) => { w.document.body.textContent = e.response?.data?.error || 'The invoice could not be opened.'; });
    },
    onChanged: load,
    wa: waOn ? { sel: waSel, toggle: (id) => setWaSel((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; }) } : null,
  };
  const rowsOf = (list) => <ClientInvoiceRows groups={list} open={openInv} toggle={toggleInv} hot={hot} handlers={handlers} />;

  let body;
  if (!grouped) {
    body = rowsOf(page.slice);
  } else {
    body = grouped.map((g) => (
      <Fragment key={`g-${g.key}`}>
        <tr className="inv-grp">
          <td colSpan={CI_HEADS.length}>
            {/* Pinned to the left edge so the heading stays in view while the table scrolls sideways. */}
            <div className="inv-grp-in">
              <div>
                <strong>{g.label}</strong>
                <span className="small-muted" style={{ marginLeft: 8 }}>{g.list.length} invoice(s)</span>
              </div>
              <div className="inv-grp-sums">
                <span>Before GST<b>{money2(sumOf(g.rows, (r) => r.billing))}</b></span>
                <span>After GST<b>{money2(sumOf(g.rows, (r) => r.invoiceValue))}</b></span>
                <span>Received<b>{money2(sumOf(g.rows, (r) => r.received))}</b></span>
                <span>Pending<b>{money2(sumOf(g.rows, (r) => r.pending))}</b></span>
              </div>
            </div>
          </td>
        </tr>
        {rowsOf(g.list)}
      </Fragment>
    ));
  }

  // B2 — Invoices | Credit & debit notes (tabs inside this module, no new sidebar entry).
  const tabBar = (
    <div className="cn-tabs" role="tablist" aria-label="Invoices">
      <button type="button" role="tab" aria-selected={tab === 'invoices'} className={`cn-tab${tab === 'invoices' ? ' is-on' : ''}`} onClick={() => setTab('invoices')}>Invoices</button>
      <button type="button" role="tab" aria-selected={tab === 'notes'} className={`cn-tab${tab === 'notes' ? ' is-on' : ''}`} onClick={() => setTab('notes')}>
        Credit &amp; debit notes{data?.kpis?.withNotes ? <em>{data.kpis.withNotes}</em> : null}
      </button>
      {/* B7 — what we owe agencies / freelancers for their joinings. */}
      <button type="button" role="tab" aria-selected={tab === 'payouts'} className={`cn-tab${tab === 'payouts' ? ' is-on' : ''}`} onClick={() => setTab('payouts')}>Partner payouts</button>
      {/* Issue 6 — which Paid has proof behind it: read only. */}
      <button type="button" role="tab" aria-selected={tab === 'check'} className={`cn-tab${tab === 'check' ? ' is-on' : ''}`} onClick={() => setTab('check')}>Payment check</button>
    </div>
  );
  if (tab === 'check') {
    return (
      <div className="inv-page">
        <header className="inv-head">
          <div className="inv-head-main">
            <nav className="inv-crumbs" aria-label="Breadcrumb">
              <span>TeamLink Accounts</span><span aria-hidden="true">/</span><span>Invoice</span><span aria-hidden="true">/</span><span aria-current="page">Payment check</span>
            </nav>
            <h1>Payment check</h1>
            <p className="inv-lede">Which paid invoices have proof behind them: matched to a bank statement, typed in by hand, or marked paid with nothing behind it. And the bank money that no invoice explains yet.</p>
          </div>
        </header>
        {tabBar}
        {error && <div className="notice red"><span>{error}</span></div>}
        {!data && !error ? <div className="small-muted">Loading invoices…</div> : <PaymentCheckPanel rows={data?.rows || []} canBankView={canBankView} />}
      </div>
    );
  }
  if (tab === 'payouts') {
    return (
      <div className="inv-page">
        <header className="inv-head">
          <div className="inv-head-main">
            <nav className="inv-crumbs" aria-label="Breadcrumb">
              <span>TeamLink Accounts</span><span aria-hidden="true">/</span><span>Invoice</span><span aria-hidden="true">/</span><span aria-current="page">Partner payouts</span>
            </nav>
            <h1>Partner payouts</h1>
            <p className="inv-lede">What we owe an agency or freelancer when a candidate they sent joins: fee + GST − TDS = net. On hold until the guarantee ends, approved by a second person, then paid. Approved payouts are booked as an office cost “Partner payout”.</p>
          </div>
        </header>
        {tabBar}
        <PartnerPayoutsPanel canExport={canExport} />
      </div>
    );
  }
  if (tab === 'notes') {
    return (
      <div className="inv-page">
        <header className="inv-head">
          <div className="inv-head-main">
            <nav className="inv-crumbs" aria-label="Breadcrumb">
              <span>TeamLink Accounts</span><span aria-hidden="true">/</span><span>Invoice</span><span aria-hidden="true">/</span><span aria-current="page">Credit &amp; debit notes</span>
            </nav>
            <h1>Credit &amp; debit notes</h1>
            <p className="inv-lede">Money taken off an invoice (a candidate left inside the guarantee, a refund, a wrong amount) or added to it (a fee that was missed). A note changes nothing until another Accounts approver issues it.</p>
          </div>
        </header>
        {tabBar}
        <CreditNotesPanel
          invoiceRows={data?.rows || []}
          raiseFor={urlQ.get('raise') || ''}
          onRaiseUsed={() => { const n = new URLSearchParams(urlQ); n.delete('raise'); setUrlQ(n, { replace: true }); }}
          canCreate={canCreate}
          canExport={canExport}
          onChanged={load}
        />
      </div>
    );
  }

  return (
    <div className="inv-page">
      <header className="inv-head">
        <div className="inv-head-main">
          <nav className="inv-crumbs" aria-label="Breadcrumb">
            <span>TeamLink Accounts</span><span aria-hidden="true">/</span><span aria-current="page">Invoice</span>
          </nav>
          <h1>Invoice</h1>
          <p className="inv-lede">Bills raised to clients for the candidates we placed — what was billed, what came in, and what is still owed after TDS.</p>
        </div>
        <div className="inv-head-actions">
          <AppOmniPanel app="Accounts" className="btn inv-hbtn" />
          <div className="inv-bellwrap" ref={bellRef}>
            <button
              type="button"
              className="btn inv-hbtn inv-bell"
              aria-haspopup="true"
              aria-expanded={menu === 'bell'}
              aria-label={`Notifications (${notes.count})`}
              onClick={() => setMenu(menu === 'bell' ? null : 'bell')}
            >
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
              {notes.count > 0 && <span className="inv-dot">{notes.count > 99 ? '99+' : notes.count}</span>}
            </button>
            {menu === 'bell' && (
              <div className="inv-menu" role="menu">
                <h4>Needs attention</h4>
                {notes.list.length === 0 && <p className="small-muted" style={{ padding: '8px 10px', margin: 0 }}>All clear.</p>}
                {notes.list.map((n, i) => (
                  // eslint-disable-next-line react/no-array-index-key
                  <button type="button" key={i} className={`inv-note ${n.tone}`} role="menuitem" onClick={() => pickNote(n)}>
                    <i />
                    <span><span>{n.text}</span><div className="small-muted">{n.sub}</div></span>
                  </button>
                ))}
              </div>
            )}
          </div>
          {canCreate && <button type="button" className="btn btn-gold" onClick={() => setJoinFor('')}>+ New join</button>}
          {canCreate && <button type="button" className="btn btn-gold inv-hbtn" onClick={() => setGenerate(true)} title="Pick a client and a month: the joined candidates come in, you check them and generate">Generate invoices</button>}
          {canCreate && <button type="button" className="btn inv-hbtn" onClick={() => setNewInvoice(true)} title="Raise an invoice for any client in your list">+ New invoice</button>}
          {canCreate && <button type="button" className="btn inv-hbtn" onClick={() => setAddClient(true)} title="Add a client to the client list">+ Add client</button>}
          {canPay && <button type="button" className="btn inv-hbtn" onClick={() => setPayFor({ id: null })}>+ Payment</button>}
          {canCreate && (
            <button type="button" className="btn inv-hbtn" onClick={() => setImporting(true)}>
              <Icon d={UP_BAR} /> Import Excel
            </button>
          )}
          {canExport && EXPORTS.map((x) => (
            <button key={x.k} type="button" className="btn inv-hbtn" disabled={!!exporting || rows.length === 0} onClick={() => doExport(x)} title={rows.length ? x.title : 'No invoices match these filters'}>
              <Icon d={DOWN_BAR} /> {exporting === x.k ? 'Preparing…' : x.label}
            </button>
          ))}
        </div>
      </header>

      {tabBar}
      {canExport && <div style={{ margin: '4px 0' }}><button type="button" className="btn btn-sm" aria-pressed={showTools} onClick={() => setShowTools((v) => !v)}>{showTools ? 'Hide billing tools' : 'Billing tools: approvals, profitability, freelancers'}</button></div>}
      {showTools && <BillingTools onClose={() => setShowTools(false)} />}
      {importing && <AccountsImport kind="invoices" onClose={() => setImporting(false)} onDone={load} />}
      {error && <div className="notice red" style={{ margin: 0 }}><span>{error} <button type="button" className="link-btn" onClick={() => setError('')}>Dismiss</button></span></div>}
      {flash && <div className="notice" style={{ margin: 0 }} role="status"><span>{flash}</span></div>}

      <section className={`inv-panel invf${showAll ? '' : ' compact'}`} aria-label="Filters">
        <div className="invf-top">
          <h2 className="invf-title">Filters</h2>
          <label className="invf-switch" title="OFF keeps only Client, Period, Recruiter, Status and Search">
            <input type="checkbox" role="switch" aria-label="Show all filters" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} aria-checked={showAll} />
            <span className="invf-switch-ui" aria-hidden="true" />
            Show all filters
          </label>
          <span className="invf-count" aria-live="polite">
            {activeBits.length
              ? `${activeBits.length} filter${activeBits.length > 1 ? 's' : ''} applied · ${invGroups.length} of ${allGroups.length} invoices`
              : `No filters applied · all ${allGroups.length} invoices`}
            {hiddenOn > 0 && ` · ${hiddenOn} of them hidden — turn on “Show all filters” to see`}
          </span>
          <button type="button" className="btn btn-sm invf-clear" disabled={!activeBits.length} onClick={resetAll}>Clear all</button>
        </div>
        <div className="invf-body">
          <div className="invf-grid">
            <Field label="Client" count={clientOpts.filter((o) => o.count > 0).length} as="div">
              <MultiPick id="invf-client" value={filters.clients} onChange={(v) => setOne('clients', v)} options={clientOpts} allLabel="All clients" noun="client" />
            </Field>
            <Field label="State (client)" count={stateOpts.filter((o) => o.count > 0).length} as="div">
              <MultiPick id="invf-state" value={filters.states} onChange={(v) => setOne('states', v)} options={stateOpts} allLabel="All states" noun="state" />
            </Field>
            <Field label="Payment mode" count={modeOpts.filter((o) => o.count > 0).length} as="div">
              <MultiPick id="invf-mode" value={filters.modes} onChange={(v) => setOne('modes', v)} options={modeOpts} allLabel="All payment modes" noun="payment mode" searchHint="Cash, UPI, NEFT…" />
            </Field>
            <PeriodPicker
              className="invf-period"
              value={period}
              onChange={(v) => setPeriod(normPeriod(v))}
              applyTo={APPLY_TO}
            />
            {showAll && (
              <Field label="Department" count={deptList.length} htmlFor="invf-dept">
                <Combo id="invf-dept" value={filters.dept} onChange={(e) => setF('dept', e.target.value)}>
                  <option value="All">All departments</option>
                  {deptList.map((d) => <option key={d.value} value={d.value}>{`${d.label} (${d.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="Section" count={secList.length} htmlFor="invf-sec">
                <Combo id="invf-sec" title="Only the chosen department's sections" value={filters.section} onChange={(e) => setF('section', e.target.value)}>
                  <option value="All">All sections</option>
                  {secList.map((s) => <option key={s.value} value={s.value}>{`${s.label} (${s.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="Role" count={roleList.length} htmlFor="invf-role">
                <Combo id="invf-role" title="The chosen department's seats — pick one to narrow the Employee list" value={filters.role} onChange={(e) => setF('role', e.target.value)}>
                  <option value="All">All roles</option>
                  {roleList.map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            <Field label="Recruiter name" count={recOpts.filter((o) => o.value !== NONE && o.count > 0).length} as="div">
              <MultiPick id="invf-recs" value={filters.recs} onChange={(v) => setOne('recs', v)} options={recOpts} allLabel="All recruiters" noun="recruiter" searchHint="Code or name — MED-3, Renuka…" />
              {filters.recs.length > 0 && (
                <span className="invf-note" title="How the money tiles count a recruiter's invoices">
                  {(data.rows || []).some((r) => r.candidates > 1)
                    ? 'Totals count the whole invoice when any of its candidates matches.'
                    : 'Each invoice bills one candidate, so a matching invoice counts in full.'}
                </span>
              )}
            </Field>
            {showAll && (
              <Field label="Employee name" count={empList.length} htmlFor="invf-emp">
                <Combo
                  id="invf-emp"
                  title={empInfo ? empInfo.text : 'The TL and recruiters of the chosen section — current and former'}
                  value={filters.rec}
                  onChange={(e) => setF('rec', e.target.value)}
                >
                  <option value="All">Everyone</option>
                  {empList.map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
                  {empList.length === 0 && <option value="__none" disabled>No employees found for these choices.</option>}
                </Combo>
                {empInfo && <span className="invf-note" title={empInfo.text}>{empInfo.text}</span>}
              </Field>
            )}
            {showAll && (
              <Field label="GST applicable" htmlFor="invf-gst">
                <Combo
                  id="invf-gst"
                  title="Yes / No read the invoice in front of you. Never, Always and Both ways read the client's whole history."
                  value={filters.gstin}
                  onChange={(e) => setOne('gstin', e.target.value || ALL)}
                >
                  {GST_OPTS.map((o) => <option key={o.value} value={o.value}>{o.value === ALL ? 'All' : `${o.label} (${fc.gstin.get(o.value) || 0})`}</option>)}
                  <optgroup label="By the client's whole history">
                    {GST_HISTORY.map((o) => <option key={o.value} value={o.value}>{`${o.label} · ${stanceCount(o.kind)} client(s)`}</option>)}
                  </optgroup>
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="GST type" count={gstTypeList.length} htmlFor="invf-gsttype">
                <Combo id="invf-gsttype" value={filters.gstType} onChange={(e) => setOne('gstType', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {gstTypeList.map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="GST rate" count={gstRateList.length} htmlFor="invf-gstrate">
                <Combo id="invf-gstrate" value={filters.gstRate} onChange={(e) => setOne('gstRate', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {gstRateList.map((o) => <option key={o.value} value={o.value}>{`${rateLabel(o.value, 'No GST')} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="TDS applicable" htmlFor="invf-tds">
                <Combo id="invf-tds" value={filters.tds} onChange={(e) => setOne('tds', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {['Yes', 'No'].filter((v) => keep(fc.tds.get(v) || 0, filters.tds === v)).map((v) => <option key={v} value={v}>{`${v === 'Yes' ? 'Yes — TDS cut' : 'No — no TDS'} (${fc.tds.get(v) || 0})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="TDS rate" count={tdsRateList.length} htmlFor="invf-tdsrate">
                <Combo id="invf-tdsrate" value={filters.tdsRate} onChange={(e) => setOne('tdsRate', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {tdsRateList.map((o) => <option key={o.value} value={o.value}>{`${rateLabel(o.value, 'No TDS')} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="TDS status" count={tdsStatusList.length} htmlFor="invf-tdsst">
                <Combo id="invf-tdsst" value={filters.tdsStatus} onChange={(e) => setOne('tdsStatus', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {tdsStatusList.map((o) => <option key={o.value} value={o.value}>{`${o.value} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            {showAll && (
              <Field label="Due date" count={dueList.length} htmlFor="invf-due">
                <Combo id="invf-due" value={filters.due} onChange={(e) => setOne('due', e.target.value || ALL)}>
                  <option value="All">All</option>
                  {dueList.map((o) => <option key={o.value} value={o.value}>{`${o.label} (${o.count})`}</option>)}
                </Combo>
              </Field>
            )}
            <Field label="Status" htmlFor="invf-status">
              <Combo id="invf-status" title="Settled = paid in full and the TDS certificate is in hand (or there is no TDS)" value={filters.status} onChange={(e) => setOne('status', e.target.value || ALL)}>
                {STATUS_OPTS.map((o) => <option key={o.value} value={o.value}>{o.value === ALL ? 'All' : `${o.label} (${fc.status.get(o.value) || 0})`}</option>)}
              </Combo>
            </Field>
            <Field label="Search anything" className="invf-search" htmlFor="invf-q">
              <input
                id="invf-q"
                type="search"
                className="invf-ctl"
                value={filters.q}
                placeholder="Candidate, client, phone, invoice no, position, recruiter code…"
                autoComplete="off"
                onChange={(e) => setOne('q', e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Escape' && filters.q) { e.preventDefault(); setOne('q', ''); } }}
              />
            </Field>
          </div>
          <div className="inv-fside">
            {/* P4 — the totals of the invoices shown, in the order an invoice
                adds up: Before GST → GST → After GST → TDS → Net → Received → Balance. */}
            <div className="inv-badges" aria-live="polite">
              <PaidInMonth rows={allLive} period={period} />
              <PnlBadge period={period} />
              {badge('before', 'Before GST', totals.before)}
              {badge('gst', 'GST charged', totals.gst)}
              {badge('after', 'After GST', totals.after)}
              {/* founder 2026-12-03: say that the TDS is already taken off */}
              <div className="inv-badge" title="After GST less the TDS the clients cut">
                <span>Net receivable (after reducing TDS)</span>
                <strong>{money2(totals.receivable)}</strong>
                <em className="inv-tdssplit">TDS reduced {money2(totals.tds)}</em>
              </div>
              {/* founder 2026-12-03: what actually came, and the TDS the client cut on it */}
              <div className="inv-badge" title="Money that actually came in, and the TDS cut on those invoices">
                <span>Received (actual)</span>
                {/* founder 2026-12-15: "54 ravali" - the figure is ALL the money marked received on these invoices (bank line or not); the split is under it */}
                {(() => {
                  const extra = sumOf(extraLines.filter((b) => !periodOn(period) || (String(b.date) >= String(period.from) && String(b.date) <= String(period.to))), (b) => b.extra);
                  // founder 2026-12-16: "received loo anni clients nunchi ochina payments ravali" - with a period picked the card is ALL the money that came
                  // from every client in it, by the day it came (older invoices too), not only the invoices dated in the period
                  // founder 2026-12-16 (later): "received anii undhi kada, naku aa month ki match ayindi kavali" - the headline is only the money matched to the
                  // invoices of the month (the by-day-it-came figure stays in the line below, with the bank credits)
                  const inPeriod = false && periodOn(period)
                    ? paidRows.flatMap((r) => r.payments || []).filter((p) => Number(p.amount) > 0 && String(p.date) >= String(period.from) && String(p.date) <= String(period.to))
                    : null;
                  const banked = inPeriod ? sumOf(inPeriod.filter((p) => p.bankTxnId), (p) => p.amount) : sumOf(rows, bankedOf);
                  const unbanked = inPeriod ? sumOf(inPeriod.filter((p) => !p.bankTxnId), (p) => p.amount) : totals.received - banked;
                  const bankOnly = inPeriod ? bankOnlyMoney(paidRows, period.from, period.to) : { noEntry: 0, gap: 0 };
                  const onNoInvoice = inPeriod && bankNot ? creditsCounted(bankNot, paidRows.flatMap((r) => r.payments || [])).sum : 0;
                  const bankOnlyTotal = bankOnly.noEntry + bankOnly.gap + onNoInvoice;
                  const headline = inPeriod ? sumOf(inPeriod, (p) => p.amount) + bankOnlyTotal : totals.received;
                  return (
                    <>
                      <strong data-testid="inv-banked">{money2(headline)}</strong>
                      {bankOnlyTotal > 0.5 && <em className="inv-tdssplit" data-testid="inv-bankonly">Payment entries {money2(headline - bankOnlyTotal)}{bankOnlyTotal - onNoInvoice > 0.5 && <> · <b className="inv-paidwarn">bank money with no payment entry on an invoice yet {money2(bankOnlyTotal - onNoInvoice)}</b></>}{onNoInvoice > 0.5 && <> · <b className="inv-paidwarn">bank credits on no invoice at all {money2(onNoInvoice)}</b></>}</em>}
                      {false && extra > 0.5 && <em className="inv-tdssplit" data-testid="inv-extra">On these invoices {money2(banked)} · <b className="inv-paidwarn">Extra received, on no invoice: − {money2(extra)}</b></em>}
                      {unbanked > 0.5 && <em className="inv-tdssplit" data-testid="inv-unbanked">With a bank line <b>{money2(banked)}</b> · <b className="inv-paidwarn">no bank line {money2(unbanked)}</b> <NoBankList rows={rows} amount={unbanked} /></em>}
                    </>
                  );
                })()}
                {bankNot && <em className="inv-tdssplit" data-testid="inv-moneyin">Bank Money in (every credit, all banks): <b>{money2(bankNot.moneyIn)}</b></em>}
                {periodOn(period) && canBankView && <BankNotCounted data={bankNot} err={bankNotErr} payments={paidRows.flatMap((r) => r.payments || [])} />}
                {/* founder 2026-12-04: the card above counts by INVOICE date; this counts by the day the money came, whatever the invoice's date */}
                {periodOn(period) && (() => {
                  const came = sumOf(paidRows.flatMap((r) => r.payments || []).filter((p) => String(p.date) >= String(period.from) && String(p.date) <= String(period.to)), (p) => p.amount);
                  return <em className="inv-tdssplit" data-testid="inv-came">Money that came in between these dates (older invoices too): <b>{money2(came + (bankNot ? creditsCounted(bankNot, paidRows.flatMap((r) => r.payments || [])).sum : 0) + bankOnlyMoney(paidRows, period.from, period.to).noEntry + bankOnlyMoney(paidRows, period.from, period.to).gap + sumOf(extraLines.filter((b) => String(b.date) >= String(period.from) && String(b.date) <= String(period.to)), (b) => b.extra))}</b></em>;
                })()}
                <em className="inv-tdssplit"><b>Including GST</b> · the amount that came in, after the client cut TDS. TDS is not cut from it again.</em>
                <em className="inv-tdssplit">TDS cut {money2(sumOf(rows.filter((x) => x.received > 0), (x) => x.tds))}</em>
                <em className="inv-tdssplit">{howPaidAll(rows)}</em>
                {/* founder 2026-12-03: for those who cut TDS - the TDS in total, and what they sent after cutting it */}
                {(() => {
                  const cut = rows.filter((x) => howPaid(x) === 'Paid after cutting TDS');
                  return cut.length ? <em className="inv-tdssplit" data-testid="inv-aftertds">{cut.length} paid after cutting TDS: total TDS <b>{money2(sumOf(cut, (x) => x.tds))}</b> · amount they sent <b>{money2(sumOf(cut, (x) => x.received))}</b></em> : null;
                })()}
                <em className="inv-tdssplit">Including TDS: <b>{money2(totals.received + sumOf(rows.filter((x) => x.received > 0), (x) => x.tds))}</b></em>
              </div>
              {badge('pending', 'Pending invoice amount', totals.pending)}
              {/* founder 2026-11-28: "Final amount" is what is ours - GST and TDS both taken out (Before GST - TDS). */}
              <div className="inv-badge" data-testid="inv-final-amount" title={`Before GST less TDS, across the ${rows.length} invoice(s) the filters leave`}>
                <span>Final amount (without GST and TDS)</span>
                <strong>{money2(totals.before - totals.tds)}</strong>
              </div>
              <div className="inv-badge inv-badge-wide" title={`TDS on the ${rows.length} invoice(s) the filters leave`}>
                <span>TDS deducted</span>
                <strong>{money2(totals.tds)}</strong>
                <em className="inv-tdssplit">
                  Pending {money2(totals.tdsPending)} · Deducted {money2(totals.tdsDeducted)} · Certificate in hand {money2(totals.tdsCertified)}
                </em>
                {/* founder 2026-12-03: out of the total TDS - who cut it, who paid without cutting, who has not paid, and the totals */}
                {(() => {
                  const groups = [
                    ['TDS cut and paid', (x) => howPaid(x) === 'Paid after cutting TDS'],
                    ['Paid without cutting TDS', (x) => ['Paid WITH TDS (not cut)', 'Paid in full, no TDS cut', 'Paid'].includes(howPaid(x))],
                    ['Part payment', (x) => howPaid(x) === 'Part payment'],
                    ['Not paid yet', (x) => !(Number(x.received) > 0)],
                  ].map(([label, is]) => [label, rows.filter(is)]);
                  const cell = { textAlign: 'right', padding: '2px 0 2px 12px', whiteSpace: 'nowrap' };
                  const line = (label, list, bold) => (
                    <tr key={label} data-testid="inv-tdsgroup" style={bold ? { fontWeight: 700, borderTop: '1px solid #c7d2e5' } : undefined}>
                      <td style={{ textAlign: 'left', padding: '2px 0' }}>{label}</td>
                      <td style={cell}>{list.length}</td>
                      <td style={cell}>{money2(sumOf(list, (x) => x.tds))}</td>
                      <td style={cell}>{money2(sumOf(list, (x) => x.received))}</td>
                    </tr>
                  );
                  return (
                    <table style={{ width: '100%', fontSize: 13, marginTop: 6 }}>
                      <thead><tr><th style={{ textAlign: 'left' }}>Group</th><th style={cell}>Invoices</th><th style={cell}>TDS</th><th style={cell}>Amount received</th></tr></thead>
                      <tbody>{groups.map(([label, list]) => line(label, list))}{line('Total', rows, true)}</tbody>
                    </table>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
        <FilterChips filters={chipList} onClearAll={activeBits.length ? resetAll : undefined} />
      </section>

      <PendingSummary rows={data.rows} filters={filters} period={period} stance={stance} onClient={(id) => setOne('clients', [id])} />

      {/* Joinings that are on the register and in every total, but carry no
          invoice number yet — so they cannot appear in the table below. */}
      {/* ATS candidates in Accounts, read only (founder 2026-11-14): joined with no invoice yet, and selected / offered but not joined. Nothing is raised from here. */}
      {dropRows.length > 0 && (
        <section className="inv-notice" aria-live="polite">
          <div className="inv-notice-head">
            <div>
              <strong>{dropRows.length} invoice(s) belong to candidates the ATS shows as dropped</strong>
              <p>They did not join, or left after joining. Remove them from Accounts: money already received moves to the client&apos;s other open invoices, with its bank line as proof. Invoices with a credit note, or with money that has no bank line, are left for you.</p>
            </div>
            {dropRows.some((r) => r.eligible) && (
              <button type="button" className="btn btn-gold" disabled={dropBusy} onClick={removeDrops}>{dropBusy ? 'Removing…' : `Remove ${dropRows.filter((r) => r.eligible).length} from Accounts`}</button>
            )}
          </div>
          <details>
            <summary>See the list ({dropRows.length})</summary>
            <div className="tbl-wrap">
              <table>
                <thead><tr><th>Invoice</th><th>Candidate</th><th>Client</th><th className="num">Received</th><th>Can it be removed?</th></tr></thead>
                <tbody>
                  {dropRows.map((r) => (
                    <tr key={r.id}>
                      <td className="inv-mono"><Link to={`/invoices/${r.id}`}>{r.invoiceNumber || '—'}</Link></td>
                      <td>{r.candidate || '—'}</td>
                      <td>{r.client || '—'}</td>
                      <td className="num">{r.received > 0 ? money2(r.received) : '—'}{r.received > 0 && r.tds > 0 && <div className="small-muted">TDS cut {money2(r.tds)}</div>}{r.received > 0 && <div className="small-muted"><b>{howPaid(r)}</b></div>}</td>
                      <td>{r.eligible ? 'Yes' : <span className="small-muted">No — {r.why}</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}
      {joinShown.length > 0 && (
        <section className="inv-notice" ref={noticeRef} aria-live="polite">
          <div className="inv-notice-head">
            <div>
              <strong>
                <span className="inv-notice-icon">!</span>
                {joinShown.length} candidate(s) joined in the ATS{showOldJoins ? '' : ' since 1 January 2026'} and have no invoice in Accounts yet
              </strong>
              <p>
                This is what the ATS holds for each of them. An invoice that already exists (for example in the accounts sheet) is brought in with Import, and
                a candidate who joins from now on gets the invoice and its number by itself.
                {joinOlder > 0 && !showOldJoins ? ` ${joinOlder} older joinings (2022 to 2025, history that was loaded into the ATS) are hidden.` : ''}
              </p>
            </div>
            {joinOlder > 0 && (
              <button type="button" className="btn btn-sm" onClick={() => setShowOldJoins(!showOldJoins)}>
                {showOldJoins ? 'Hide the older joinings' : `Show the ${joinOlder} older joinings`}
              </button>
            )}
          </div>
          <div className="inv-minis">
            <div className="inv-mini"><span>Joined, not in Accounts</span><strong>{joinShown.length}</strong></div>
            <div className="inv-mini"><span>Fee (before GST)</span><strong>{money(joinFee)}</strong></div>
            <div className="inv-mini"><span>Invoice value (after GST)</span><strong>{money(joinValue)}</strong></div>
          </div>
          <details open className="inv-joinhist">
            <summary>Joined in the ATS, no invoice yet ({joinShown.length})</summary>
            <div className="tbl-wrap" style={{ maxHeight: 440, overflow: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Candidate</th><th>Phone</th><th>Client</th><th>Position</th><th>Req ID</th><th>Recruiter</th><th>Team lead</th><th>Department</th>
                    <th>Joining status</th><th>Roll</th><th>Joined on</th><th className="num">CTC</th><th className="num">Fee</th><th className="num">Fee amount</th><th className="num">GST</th><th className="num">With GST</th>
                  </tr>
                </thead>
                <tbody>
                  {joinShown.map((r) => {
                    const gstAmt = r.billing != null ? Math.round(r.billing * (Number(r.gstPercent) || 0)) / 100 : null;
                    return (
                      <tr key={r.applicationId}>
                        <td><b>{r.name}</b></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.phone || '—'}</td>
                        <td>{r.client || '—'}</td>
                        <td>{r.role || r.requirement || '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.reqCode || '—'}</td>
                        <td>{r.recruiter || '—'}</td>
                        <td>{r.tl || '—'}</td>
                        <td>{r.department || '—'}</td>
                        <td><span className={`status ${r.joiningStatus === 'Dropped' || r.leftAfterJoining ? 'priority-high' : 'priority-low'}`}>{r.leftAfterJoining ? 'Dropped' : (r.joiningStatus || 'Joined')}</span></td>
                        <td>{r.rollStatus || '—'}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>{r.joiningDate ? fmtD(r.joiningDate) : 'date not recorded'}</td>
                        <td className="num">{r.offeredCtc != null ? money(r.offeredCtc) : '—'}</td>
                        <td className="num">{r.feePercent != null ? `${r.feePercent}%` : '—'}</td>
                        <td className="num">{r.billing != null ? money(r.billing) : <span className="small-muted">CTC / fee needed</span>}</td>
                        <td className="num">{gstAmt != null ? money(gstAmt) : '—'}</td>
                        <td className="num">{r.billing != null ? money(r.billing + gstAmt) : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}
      {selectedRows.length > 0 && (
        <section className="inv-notice calm">
          <div className="inv-notice-head">
            <div>
              <strong>{selectedRows.length} candidate(s) selected in the ATS and not joined yet</strong>
              <p>
                Accounts sees every candidate from the moment the ATS marks them Selected. They are not billed until they join; the expected fee is shown from the
                client agreement and the CTC. The invoice and its number are made by themselves on the day the ATS marks them Joined.
              </p>
            </div>
          </div>
          <details className="inv-joinhist">
            <summary>Selected, offer and offer accepted ({selectedRows.length})</summary>
            <div className="tbl-wrap" style={{ maxHeight: 440, overflow: 'auto' }}>
              <table>
                <thead>
                  <tr>
                    <th>Candidate</th><th>Phone</th><th>Client</th><th>Position</th><th>Req ID</th><th>Recruiter</th><th>Department</th>
                    <th>ATS step</th><th>Expected joining</th><th className="num">CTC</th><th className="num">Fee</th><th className="num">Expected fee</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedRows.map((r) => (
                    <tr key={r.applicationId}>
                      <td><b>{r.name}</b></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.phone || '—'}</td>
                      <td>{r.client || '—'}</td>
                      <td>{r.role || '—'}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.reqCode || '—'}</td>
                      <td>{r.recruiter || '—'}</td>
                      <td>{r.department || '—'}</td>
                      <td><span className="status priority-medium">{r.stageLabel}</span></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{r.joiningDate ? fmtD(r.joiningDate) : 'not fixed yet'}</td>
                      <td className="num">{r.offeredCtc != null ? money(r.offeredCtc) : '—'}</td>
                      <td className="num">{r.feePercent != null ? `${r.feePercent}%` : '—'}</td>
                      <td className="num">{r.billing != null ? money(r.billing) : <span className="small-muted">CTC needed</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </details>
        </section>
      )}

      {/* A filter that finds nothing leaves a screenful of ₹0 cards and no
          reason. This says what is switched on, and clears it in one press. */}
      {rows.length === 0 && (
        <div className="card section invf-empty" role="status">
          <h3>No invoices match these filters</h3>
          <div className="qa-row" style={{ margin: '0 0 10px' }}>
            <button type="button" className="btn btn-gold" onClick={resetAll}>Clear all filters</button>
          </div>
          <div className="small-muted" style={{ marginBottom: 10 }}>
            {data.rows.length} invoice(s) are in the register — none of them get past these{filters.rec !== ALL ? ' (no invoice is attributed to this employee)' : ''}
          </div>
          {activeBits.length > 0
            ? (
              <>
                <div className="qa-row">
                  {activeBits.map((b) => (
                    <button type="button" key={b.t} className="btn btn-sm" title="Turn this one off" onClick={b.fix}>{b.t}: {String(b.v).slice(0, 40)} ✕</button>
                  ))}
                </div>
                <div className="small-muted" style={{ marginTop: 8 }}>Press any one to turn just that off.</div>
              </>
            )
            : <div className="small-muted">No filter is on — the invoices simply are not there.</div>}
        </div>
      )}

      <section className="inv-stats" aria-label="Headline figures">
        <div {...openCard('candidates')} className="inv-stat" title="Each person counted once, however many invoices name them"><div className="inv-stat-l">Total candidates</div><div className="inv-stat-v">{st.candidates}</div><div className="small-muted">placed on {st.invoices} invoice{st.invoices === 1 ? '' : 's'}</div></div>
        <div {...openCard('clients')} className="inv-stat" title="Clients that have an invoice here (each client counted once, by its own id)"><div className="inv-stat-l">Total clients</div><div className="inv-stat-v">{st.clients}</div><div className="small-muted">each client counted once</div></div>
        <div {...openCard('total')} className="inv-stat"><div className="inv-stat-l">Total amount</div><div className="inv-stat-v">{money(st.total)}</div><div className="small-muted">after GST</div></div>
        <div {...openCard('received')} className="inv-stat good"><div className="inv-stat-l">Amount received</div><div className="inv-stat-v">{money(st.received)}</div><div className="small-muted">{st.receivable ? Math.round((st.received / st.receivable) * 100) : 0}% of what&apos;s receivable</div></div>
        <div {...openCard('pending')} className="inv-stat" title="What is receivable (after TDS, credit notes and adjustments) minus what has been received"><div className="inv-stat-l">Pending amount</div><div className="inv-stat-v">{money(st.pending)}</div><div className="small-muted">{st.overpaidCount ? `after TDS · ${money(Math.abs(st.overpaid))} received in excess on ${st.overpaidCount} invoice${st.overpaidCount === 1 ? '' : 's'} is set off` : 'after TDS is withheld'}</div></div>
        <div {...openCard('overdue')} className={`inv-stat${st.overdueCount ? ' bad' : ''}`} title="Invoices that still owe money and whose due date is before today"><div className="inv-stat-l">Overdue invoices</div><div className="inv-stat-v">{st.overdueCount}</div><div className="small-muted">{st.overdueCount ? `${money(st.overdueAmount)} past due` : 'nothing past due'}</div></div>
      </section>

      {canBankView && (filters.clients || []).length > 0 && new Set(paidRows.map((r) => r.clientId)).size === 1 && (
        <PaidFromNames clientId={paidRows[0].clientId} client={paidRows[0].client} canEdit={can(user, 'accounts', 'accounts', 'Bank & Reconciliation', 'edit')} />
      )}
      <GstStrip rows={rows} period={period} periodOn={periodOn(period)} clientsOn={(filters.clients || []).length > 0} openCard={openCard} />
      {cardOpen && <CardList card={cardOpen} rows={rows} period={periodOn(period) ? period : null} onClose={() => setCardOpen('')} />}

      <section className="inv-panel" aria-label="Aging">
        <div className="inv-aging-head">
          <h3>Aging of what&apos;s still owed</h3>
          <p className={`inv-tdsline invf-tdspill${certDue.length ? ' due' : ''}`} title="Over the same invoices as the cards and the table">
            <span className="invf-tdspill-k">TDS to collect</span>
            <b className="inv-mono">{money(sumOf(certDue, (r) => r.tds))}</b>
            <span>{certDue.length ? `Form 16A not received on ${certDue.length} invoice${certDue.length === 1 ? '' : 's'}` : 'no Form 16A outstanding'}</span>
            <span aria-hidden="true">·</span>
            <span><b className="inv-mono">{money(openTds)}</b> more will be withheld on open invoices</span>
          </p>
        </div>
        <div className="inv-chips" role="group" aria-label="Filter by age">
          {chipData.map((c) => (
            <button
              type="button"
              key={c.k}
              className={`inv-chip sev-${c.sev || 0}`}
              aria-pressed={age === c.k}
              onClick={() => setAge(age === c.k && c.k !== 'All' ? 'All' : c.k)}
            >
              <span className="c-t"><span>{c.t}</span><span className="c-n">{c.count}</span></span>
              <span className="c-a">{money(c.amt)}{c.note && <small className="c-note"> {c.note}</small>}</span>
              <span className="inv-chip-bar" aria-hidden="true"><i style={{ width: `${c.k === 'All' || c.k === 'Settled' ? 100 : Math.round((c.amt / maxAmt) * 100)}%` }} /></span>
            </button>
          ))}
        </div>
      </section>

      <div className="filter-row" style={{ margin: 0 }}>
        <span className="section-label" style={{ margin: '0 4px 0 0' }}>Saved views</span>
        {views.length === 0 && <span className="small-muted">None yet — set your filters, then save the combination so you never set them again.</span>}
        {views.map((v) => (
          <span className="chip" key={v.name}>
            <button type="button" className="link-btn" onClick={() => applyView(v)}>{v.name}</button>
            <button type="button" title="Remove" onClick={() => deleteView(v.name)}>×</button>
          </span>
        ))}
        <button type="button" className="btn btn-sm" onClick={saveView}>＋ Save this view</button>
      </div>

      <section className="inv-panel inv-tpanel" aria-label="Invoices">
        <div className="inv-tbar">
          <h3>
            Invoices · {invGroups.length.toLocaleString('en-IN')}
            <span className="count">
              {invGroups.length !== allGroups.length ? `of ${allGroups.length} · ` : ''}
              {shownCands} candidate{shownCands === 1 ? '' : 's'} · {dropped ? `${dropped} dropped (not counted)` : 'none dropped'}
            </span>
          </h3>
          <div className="inv-tbar-r">
            <label className="inv-inline">Sort
              <Combo value={sort} onChange={(e) => setSort(e.target.value)}>
                {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Combo>
            </label>
            <label className="inv-inline">Group by
              <Combo value={group} onChange={(e) => setGroup(e.target.value)}>
                {GROUP_BY.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </Combo>
            </label>
          </div>
        </div>
        {/* The shared ScrollSync box: synced top + bottom scrollbars, the
            header row kept under the app top bar and the TOTAL row above the
            bottom bar; Invoice No (+ Client on wide screens) pinned left,
            Actions pinned right (invoices/invTable.css). */}
        {payCampaign && <AppCampaignModal app="Accounts" audience="clients" ids={payCampaign.ids} onClose={() => setPayCampaign(null)} />}
        {waOn && <WaResume entityType="invoice" refreshKey={waTick} />}
        {waOn && waSel.size > 0 && (
          <div className="wa-banner" role="region" aria-label="Selected invoices">
            <b>{waSel.size} selected</b>
            <button type="button" className="btn btn-sm wa-go" onClick={() => setWaBulk({ ids: [...waSel] })}>🟢 Send WhatsApp</button>
            <button type="button" className="btn btn-sm" title="A payment follow-up campaign to the billing contacts of the clients behind these invoices" onClick={async () => { setPayErr(''); try { const r = await omniShared.post('/sources/invoice-clients', { invoiceIds: [...waSel] }); setPayCampaign({ ids: r.ids }); } catch (e) { setPayErr((e.response && e.response.data && e.response.data.error) || 'Could not prepare the list.'); } }}>Payment follow-up campaign</button>
            {payErr && <span className="small-muted" role="alert">{payErr}</span>}
            <button type="button" className="btn btn-sm" onClick={() => setWaSel(new Set())}>Cancel</button>
          </div>
        )}
        {group === 'client' ? (
          <div className="inv-tablebox" aria-label="Invoices by client">
            <ClientGroups
              groups={cpage.slice}
              allRows={rows}
              rowProps={{
                open: openInv, toggle: toggleInv, hot, handlers, shown: invGroups,
              }}
            />
          </div>
        ) : (
          <div ref={tableRef} className="inv-tablebox" aria-label="Invoice list — one row per client invoice">
            <ScrollSync fit className="inv-grid-wrap" deps={[invGroups.length, page.page, page.size, group, openInv.size]}>
              <table className="inv-grid ci-grid">
                <thead>
                  <tr className="inv-heads">
                    {CI_HEADS.map(([key, label]) => (
                      <th key={key} scope="col" className={ciHeadClass(key)}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {body}
                  {rows.length === 0 && (
                    <tr>
                      <td colSpan={CI_HEADS.length} className="small-muted" style={{ textAlign: 'center', padding: 28 }}>
                        <div className="inv-grp-in" style={{ justifyContent: 'center' }}>
                          No invoices match these filters
                          {' '}<button type="button" className="link-btn" onClick={resetAll}>Clear all filters</button>
                        </div>
                      </td>
                    </tr>
                  )}
                </tbody>
                {rows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td className="stk-l1"><span className="tf-k">TOTAL</span> <span className="tf-n">{invGroups.length} invoice{invGroups.length === 1 ? '' : 's'}</span></td>
                      {CI_HEADS.slice(1, -1).map(([key]) => {
                        const v = { before: totals.before, gst: totals.after - totals.before, after: totals.after, tds: totals.tds, receivable: totals.receivable, received: totals.received, pending: totals.pending }[key];
                        return v === undefined
                          ? <td key={key} className="tf-blank" aria-hidden="true" />
                          : <td key={key} className="num">{money2(v)}</td>;
                      })}
                      <td className="tf-blank stk-r" aria-hidden="true" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </ScrollSync>
          </div>
        )}
        {group === 'client' && clientGroups.length > 10 && <Pager page={cpage} noun="clients" />}
        {group !== 'client' && !grouped && invGroups.length > 25 && <Pager page={page} noun="invoices" />}
        <p className="inv-foot">
          Fee is the client&apos;s agreed percentage of the candidate&apos;s annual CTC (or a flat fee per hire). GST is charged at the
          client&apos;s rate on the fee — CGST + SGST within our state, IGST when the client is in another state. Clients withhold
          TDS under section 194J on the fee before GST, so “pending” is what will actually reach the bank. Aging counts days past
          each invoice&apos;s payment due date.
        </p>
      </section>

      {accountFor && (
        <ClientAccountModal
          clientId={accountFor.clientId}
          clientName={accountFor.client}
          pending={joinAll.filter((r) => r.clientId === accountFor.clientId)}
          onClose={() => setAccountFor(null)}
        />
      )}
      {waBulk && <WaBulkModal entityType="invoice" ids={waBulk.ids} onClose={() => { setWaBulk(null); setWaTick((n) => n + 1); }} onDone={() => { setWaSel(new Set()); setWaTick((n) => n + 1); }} />}
      {viewFor && <ClientInvoiceView g={viewFor} docHtml={invoiceDocumentHtml} onChanged={load} onClose={() => setViewFor(null)} />}
      {payFor && (
        <PaymentModal
          rows={allGroups}
          initialId={payFor.id ? (leadOf.get(payFor.id) || payFor.id) : null}
          onClose={() => setPayFor(null)}
          onSaved={(id, msg) => { setPayFor(null); setFlash(msg); load(); focusRow(id); }}
        />
      )}
      {newInvoice && (
        <NewInvoiceModal
          onClose={() => setNewInvoice(false)}
          onSaved={(id, msg) => { setNewInvoice(false); setFlash(msg); load(); focusRow(id); }}
        />
      )}
      {generate && <GenerateInvoiceModal rows={data?.rows || []} onClose={() => setGenerate(false)} onDone={load} onView={handlers.onView} />}
      {addClient && (
        <AddClientModal
          onClose={() => setAddClient(false)}
          onSaved={(c, msg) => { setAddClient(false); setFlash(msg); }}
        />
      )}
      {joinFor !== null && (
        <NewJoinModal
          initialId={joinFor}
          onClose={() => setJoinFor(null)}
          onSaved={(id, msg) => { setJoinFor(null); setFlash(msg); load(); focusRow(id); }}
        />
      )}
    </div>
  );
}
