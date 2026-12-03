import { Fragment, useEffect, useState } from 'react';
import api from '../../api';
import './profitLoss.css';
import PeriodPicker, { ALL_TIME, isAllTime } from '../../components/accounts/PeriodPicker.jsx';

// ---------------------------------------------------------------------------
// PROFIT & LOSS (Accounts Dashboard > "Profit & Loss" button). Founder 2026-11-26: "konchem clumsy vundhi, simplify cheyyu" and
// "evari valla entha profit, evari valla entha loss, dheyni valla profit, dheyni valla loss... clear ga vundali".
// One answer at the top, then one view at a time: People (who earned, who cost), Clients (where income came from), Expenses (where the
// money went), Months, Forecast, To check. GET /api/reports/accounts/pnl[?month=YYYY-MM] (utils/profitLoss.js) - read-only.
// ---------------------------------------------------------------------------
const rs = (n) => `${n < 0 ? '−' : ''}₹${Math.abs(Math.round(Number(n) || 0)).toLocaleString('en-IN')}`;
const lakh = (n) => `${n < 0 ? '−' : ''}₹${(Math.abs(Number(n) || 0) / 100000).toFixed(1)} L`;
const big = (n) => (Math.abs(n) >= 10000000 ? `${n < 0 ? '−' : ''}₹${(Math.abs(n) / 10000000).toFixed(2)} Cr` : lakh(n));
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (k) => (k ? `${MON[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : '');
const tone = (n) => (n < 0 ? 'pl-neg' : 'pl-pos');
const roleOf = (r) => String(r || '').replace(/^Employee\s*·\s*/i, '').replace(/^Employee$/i, '');

const exact = (n) => `${n < 0 ? '−' : ''}₹${Math.abs(Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Money that actually came from the invoices, with the statement line each receipt is matched to (founder 2026-12-03).
function Money({ d, s }) {
  const r = d.receipts || { items: [], total: 0, matched: 0, unmatched: 0 };
  return (
    <div>
      <p>
        Money received from invoices: <b>{exact(r.total)}</b> · matched to a bank statement line <b>{exact(r.matched)}</b>
        {' '}· not in a statement <b>{exact(r.unmatched)}</b>
      </p>
      <p>{s.result < 0 ? 'Loss' : 'Profit'} for the period: <b className={tone(s.result)}>{exact(s.result)}</b> (final amount {exact(s.final)} − spent {exact(s.costs)})</p>
      <div style={{ overflowX: 'auto' }}>
        <table className="table">
          <thead><tr><th>Received on</th><th>Client</th><th>Invoice</th><th>Candidate</th><th className="num">Amount</th><th>Matched to statement</th></tr></thead>
          <tbody>
            {r.items.map((x, i) => (
              <tr key={i}>
                <td>{x.date}</td><td>{x.client}</td><td>{x.invoice}</td><td>{x.candidate}</td><td className="num">{exact(x.amount)}</td>
                <td>{x.statement ? `${x.statement.date} · ${exact(x.statement.amount)} · ${x.statement.text || ''}` : `Not in a statement (${x.method})`}</td>
              </tr>
            ))}
            {!r.items.length && <tr><td colSpan="6">No money received in this period.</td></tr>}
          </tbody>
          <tfoot><tr><td colSpan="4"><b>TOTAL ({r.items.length})</b></td><td className="num"><b>{exact(r.total)}</b></td><td /></tr></tfoot>
        </table>
      </div>
    </div>
  );
}

function Share({ pct, kind }) {
  return <span className="pl-share" aria-hidden="true"><i className={kind} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} /></span>;
}

// A row's name opens what is behind its figure (founder 2026-11-30: a click here must work).
function Open({ name, open, onClick }) {
  return (
    <button type="button" className="link-btn" aria-expanded={open} onClick={onClick} style={{ textAlign: 'left', fontWeight: 600 }}>
      {open ? '▾' : '▸'} {name}
    </button>
  );
}
const Invoices = ({ items }) => (
  <table className="pl-table">
    <thead><tr><th>Invoice</th><th>Candidate</th><th>Client</th><th>Date</th><th>Fee before GST</th></tr></thead>
    <tbody>{items.map((x) => (
      <tr key={x.id}><td><a href={`/invoices/${x.id}`} target="_blank" rel="noreferrer">{x.number || 'Open'}</a></td><td>{x.candidate || '—'}</td><td>{x.client || '—'}</td><td>{x.date || '—'}</td><td>{rs(x.amount)}</td></tr>
    ))}</tbody>
  </table>
);
const Behind = ({ span, children }) => <tr><td colSpan={span} style={{ background: 'var(--paper, #f7f8fa)', padding: 8 }}><div className="pl-scroll" style={{ maxHeight: 320 }}>{children}</div></td></tr>;

function People({ d }) {
  const [open, setOpen] = useState('');
  const earners = d.people.filter((p) => p.income > 0 && p.key !== 'none');
  const staff = d.people.filter((p) => p.income <= 0 && p.pay > 0);
  const none = d.people.find((p) => p.key === 'none');
  const staffPay = staff.reduce((t, p) => t + p.pay, 0);
  return (
    <div className="pl-view">
      <p className="pl-lead">Each recruiter: the fees from the joinings they made, against their salary for the same months.</p>
      <div className="pl-scroll"><table className="pl-table">
        <thead><tr><th>Recruiter</th><th>Joinings billed</th><th>Fees brought in</th><th>Salary</th><th>Profit / loss</th></tr></thead>
        <tbody>
          {earners.map((p) => (
            <Fragment key={p.key}>
              <tr>
                <td><Open name={p.name} open={open === p.key} onClick={() => setOpen(open === p.key ? '' : p.key)} />{roleOf(p.role) && <div className="small-muted">{roleOf(p.role)}</div>}</td>
                <td>{p.invoices}</td><td>{rs(p.income)}</td><td>{p.pay ? rs(p.pay) : <span className="small-muted">not on payroll</span>}</td>
                <td className={tone(p.result)}>{rs(p.result)}</td>
              </tr>
              {open === p.key && <Behind span={5}><Invoices items={p.items || []} /></Behind>}
            </Fragment>
          ))}
          {none && none.income > 0 && (
            <>
              <tr className="pl-dim"><td><Open name="Not linked to a recruiter" open={open === 'none'} onClick={() => setOpen(open === 'none' ? '' : 'none')} /></td><td>{none.invoices}</td><td>{rs(none.income)}</td><td>—</td><td className="pl-pos">{rs(none.income)}</td></tr>
              {open === 'none' && <Behind span={5}><Invoices items={none.items || []} /></Behind>}
            </>
          )}
        </tbody>
      </table></div>
      {staff.length > 0 && (
        <>
          <h4 className="pl-sub">Staff who bring no fees <span className="small-muted">({staff.length} people, {lakh(staffPay)} salary)</span></h4>
          <p className="pl-lead">TLs, HR, admin, founders and recruiters with no joining billed in this period. Their salary is a cost.</p>
          <div className="pl-scroll"><table className="pl-table pl-narrow">
            <thead><tr><th>Name</th><th>Role</th><th>Salary (cost)</th></tr></thead>
            <tbody>{staff.sort((a, b) => b.pay - a.pay).map((p) => (
              <tr key={p.key}><td>{p.name}</td><td className="small-muted">{roleOf(p.role) || '—'}</td><td className="pl-neg">{rs(-p.pay)}</td></tr>
            ))}</tbody>
          </table></div>
        </>
      )}
    </div>
  );
}

function Clients({ d }) {
  const [open, setOpen] = useState('');
  return (
    <div className="pl-view">
      <p className="pl-lead">Where the income came from: fees invoiced to each client, before GST.</p>
      <div className="pl-scroll"><table className="pl-table pl-narrow">
        <thead><tr><th>Client</th><th>Invoices</th><th>Income</th><th>Share</th></tr></thead>
        <tbody>{d.clients.map((c) => (
          <Fragment key={c.name}>
            <tr><td><Open name={c.name} open={open === c.name} onClick={() => setOpen(open === c.name ? '' : c.name)} /></td><td>{c.invoices}</td><td className="pl-pos">{rs(c.income)}</td><td className="pl-share-cell"><Share pct={c.share} kind="inc" /> {c.share}%</td></tr>
            {open === c.name && <Behind span={4}><Invoices items={c.items || []} /></Behind>}
          </Fragment>
        ))}</tbody>
      </table></div>
    </div>
  );
}

function Expenses({ d }) {
  const [open, setOpen] = useState('');
  return (
    <div className="pl-view">
      <p className="pl-lead">Where the money went, biggest first. Office bills are before GST.</p>
      <div className="pl-scroll"><table className="pl-table pl-narrow">
        <thead><tr><th>Expense</th><th>Amount</th><th>Share</th></tr></thead>
        <tbody>{d.costLines.map((c) => (
          <Fragment key={c.name}>
            <tr><td><Open name={c.name} open={open === c.name} onClick={() => setOpen(open === c.name ? '' : c.name)} /></td><td className="pl-neg">{rs(-c.amount)}</td><td className="pl-share-cell"><Share pct={c.share} kind="cost" /> {c.share}%</td></tr>
            {open === c.name && (
              <Behind span={3}>
                {!(c.items || []).length && <p className="small-muted" style={{ margin: 0 }}>No line-by-line detail is saved for this figure.</p>}
                <table className="pl-table">
                  <thead><tr><th>Date</th><th>Expense</th><th>Paid to</th><th>Details</th><th>Amount</th></tr></thead>
                  {/* eslint-disable-next-line react/no-array-index-key */}
                  <tbody>{(c.items || []).map((x, i) => <tr key={i}><td>{x.date}</td><td>{x.code || '—'}</td><td>{x.who || '—'}</td><td className="pl-note">{x.note || '—'}</td><td>{rs(x.amount)}</td></tr>)}</tbody>
                </table>
              </Behind>
            )}
          </Fragment>
        ))}</tbody>
      </table></div>
    </div>
  );
}

function Months({ d, onPick }) {
  return (
    <div className="pl-view">
      <div className="pl-scroll"><table className="pl-table pl-narrow">
        <thead><tr><th>Month</th><th>Joinings</th><th>Earned</th><th title="Before GST less TDS: the same as Final amount on the Invoices page">Final amount</th><th>Spent</th><th>Profit / loss</th><th>Money received</th></tr></thead>
        <tbody>{d.rows.map((r) => (
          <tr key={r.month} className={r.result === null ? 'pl-dim' : ''}>
            <td>{r.result === null ? `${monthName(r.month)}${r.open ? ' (running)' : ''}` : <button type="button" className="link-btn" style={{ fontWeight: 600 }} onClick={() => onPick(r.month)}>▸ {monthName(r.month)}</button>}</td><td>{r.joinings}</td><td>{rs(r.income)}</td><td>{rs(r.final)}</td>
            <td>{r.noBills ? 'bills not entered' : rs(r.costs)}</td>
            <td className={r.result === null ? '' : tone(r.result)}>{r.result === null ? '—' : rs(r.result)}</td><td>{rs(r.received)}</td>
          </tr>
        ))}</tbody>
      </table></div>
    </div>
  );
}

function Forecast({ d }) {
  const def = d.forecast.defaults;
  const [f, setF] = useState({ joinings: def.joinings || 20, fee: def.fee || 30000, cost: def.payroll + def.office + def.statutory });
  const inc = f.joinings * f.fee;
  const pl = inc - f.cost;
  const fy = d.forecast.actualSoFar + pl * d.forecast.remainingMonths;
  const be = f.fee > 0 ? Math.ceil(f.cost / f.fee) : 0;
  const row = (id, label, k, min, max, step, show) => (
    <div className="pl-ctl">
      <label htmlFor={id}><span>{label}</span><output>{show(f[k])}</output></label>
      <input id={id} type="range" min={min} max={max} step={step} value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: Number(e.target.value) }))} />
    </div>
  );
  return (
    <div className="pl-view pl-what">
      <div className="pl-ctls">
        {row('pl-j', 'Joinings a month', 'joinings', 0, 80, 1, (v) => v)}
        {row('pl-f', 'Fee per joining', 'fee', 10000, 80000, 1000, rs)}
        {row('pl-c', 'Total costs a month', 'cost', 300000, 3000000, 10000, lakh)}
        <small className="small-muted">Starts from the last 3 months: {def.joinings} joinings at {rs(def.fee)}; costs {lakh(def.payroll + def.office + def.statutory)} a month.</small>
      </div>
      <div className="pl-result" aria-live="polite">
        <div><span>Each month from now</span><b className={tone(pl)}>{lakh(pl)}</b></div>
        <div><span>Full year {d.fy} (to March)</span><b className={tone(fy)}>{big(fy)}</b></div>
        <div><span>Joinings needed to break even</span><b>{be} a month</b></div>
      </div>
    </div>
  );
}

function Checks({ d }) {
  const [open, setOpen] = useState('');
  return (
    <div className="pl-view">
      <p className="pl-lead">Entries that make the books harder to read. Nothing is changed here; correct them in Office / Business.</p>
      <ul className="pl-checks">
        {d.checks.map((g) => (
          <li key={g.kind}>
            <button type="button" className="pl-check-head" aria-expanded={open === g.kind} onClick={() => setOpen(open === g.kind ? '' : g.kind)}>
              <b>{g.title}</b> <span className="small-muted">({g.count}{g.amount ? `, ${rs(g.amount)}` : ''})</span>
            </button>
            <div className="small-muted">{g.effect}</div>
            {open === g.kind && (
              <div className="pl-scroll"><table className="pl-table pl-narrow">
                <thead><tr><th>Date</th><th>Category</th><th>Amount</th><th>Note</th></tr></thead>
                {/* eslint-disable-next-line react/no-array-index-key */}
                <tbody>{g.items.map((x, i) => <tr key={i}><td>{x.date}</td><td>{x.category || '—'}</td><td>{x.amount ? rs(x.amount) : '—'}</td><td className="pl-note">{x.note || '—'}</td></tr>)}</tbody>
              </table></div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

const VIEWS = [['money', 'Money received'], ['people', 'People'], ['clients', 'Clients'], ['expenses', 'Expenses'], ['months', 'Month by month'], ['forecast', 'Forecast'], ['checks', 'To check']];

export default function ProfitLoss() {
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [period, setPeriod] = useState(ALL_TIME); // All time = every closed month
  const [view, setView] = useState('people');
  const [yearly, setYearly] = useState(''); // '' = split 1/12 a month, 'exclude' = left out (founder 2026-12-03)
  useEffect(() => {
    setErr('');
    api.get('/reports/accounts/pnl', { params: { ...(isAllTime(period) ? {} : { from: period.from, to: period.to }), ...(yearly ? { yearly } : {}) } })
      .then((r) => setD(r.data))
      .catch((e) => setErr(e.response?.data?.error || 'The profit and loss could not be loaded.'));
  }, [period, yearly]);
  if (err) return <div className="notice red"><span>{err}</span></div>;
  if (!d) return <div className="small-muted">Working out the profit and loss…</div>;

  const s = d.summary;
  const closed = d.rows.filter((r) => r.result !== null);
  const periodText = d.period.months.length === 1 ? monthName(d.period.months[0])
    : d.period.months.length ? `${monthName(d.period.months[0])} to ${monthName(d.period.months[d.period.months.length - 1])}` : '';
  const topEarner = d.people.find((p) => p.key !== 'none' && p.income > 0);
  const topClient = d.clients[0];
  const topCost = d.costLines[0];
  const checks = d.checks.reduce((t, g) => t + g.count, 0);

  return (
    <div className="pl" data-testid="profit-loss">
      <div className="pl-top">
        <div>
          <h2>Profit &amp; Loss</h2>
          <div className="small-muted">Financial year {d.fy} · {d.period.months.includes(d.now) ? 'includes the running month: figures so far, bills may still be missing' : (isAllTime(period) ? '"All time" shows the closed months, not the running one' : 'worked out in whole months')}</div>
        </div>
        <div className="pl-period">
          <label className="small-muted">Yearly payments{' '}
            <select value={yearly} onChange={(e) => setYearly(e.target.value)}>
              <option value="">Included (split monthly)</option>
              <option value="exclude">Leave out (this month&rsquo;s only)</option>
            </select>
          </label>
          <PeriodPicker value={period} onChange={(v) => setPeriod(v || ALL_TIME)} presets={['thisMonth', 'lastMonth', 'cfy', 'pfy', 'quarter', 'half', 'custom', 'all']} align="right" />
        </div>
      </div>

      <div className={`pl-answer ${s.result < 0 ? 'is-loss' : 'is-profit'}`}>
        <div className="pl-answer-text">
          {periodText || 'No month with bills in this period'}: earned <b>{lakh(s.income)}</b>, final amount after TDS <b>{lakh(s.final)}</b>, less spent (salary, PF / ESI / PT, office and expenses) <b>{lakh(s.costs)}</b>, so a <b>{s.result < 0 ? 'loss' : 'profit'} of {lakh(Math.abs(s.result))}</b>.
        </div>
        <div className="pl-answer-facts">
          {topEarner && <span>Top recruiter: <b>{topEarner.name}</b> ({lakh(topEarner.result)} after salary)</span>}
          {topClient && <span>Top client: <b>{topClient.name}</b> ({topClient.share}% of income)</span>}
          {topCost && <span>Biggest cost: <b>{topCost.name}</b> ({topCost.share}%)</span>}
          <span>Clients still owe: <b>{lakh(d.owed.amount)}</b> on {d.owed.invoices} invoices</span>
        </div>
      </div>

      <div className="pl-tabs" role="tablist" aria-label="Profit and loss views">
        {VIEWS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={view === id} className={`pl-tab${view === id ? ' is-on' : ''}`} onClick={() => setView(id)}>
            {label}{id === 'checks' && checks ? <em>{checks}</em> : null}
          </button>
        ))}
      </div>

      {view === 'money' && <Money d={d} s={s} />}
      {view === 'people' && <People d={d} />}
      {view === 'clients' && <Clients d={d} />}
      {view === 'expenses' && <Expenses d={d} />}
      {view === 'months' && <Months d={d} onPick={(m) => { setPeriod({ from: `${m}-01`, to: `${m}-${String(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate()).padStart(2, '0')}`, preset: 'custom' }); setView('clients'); }} />}
      {view === 'forecast' && <Forecast d={d} />}
      {view === 'checks' && <Checks d={d} />}

      <p className="small-muted pl-rules">{d.rules}</p>
    </div>
  );
}
