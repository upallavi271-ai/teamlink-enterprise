import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import api from '../../api';
import './clientPosts.css';
import './clientPlan.css';
import ClientLoading from './ClientLoading.jsx'; // grey loading cards (2026-12-08)
import { isPlayApp } from '../../pwa/pwa.js'; // inside the Google Play app nothing is sold here (pwa.js isPlayApp, 2026-12-08)
import useReloadOnReturn from './useReloadOnReturn.js'; // read again when the app comes back after a while (2026-12-09)

// "MY PLAN" FOR THE "SOCIAL POSTS" CLIENT LOGIN (the phone app, 2026-12-08). The client chooses Basic, Growth or Premium and how many months (with the document's offers), sees the price
// with GST, starts its ONE free week (no card, nothing charged by itself), or pays once through Razorpay and comes back here (?check=1), where the server asks Razorpay whether it is paid.
// Server: routes/portalPlan.js -> marketing/clientSelfPlan.js (prices from marketing/clientServices.js). PlanBanner (below) is the free-week line on the client's dashboard.
const errOf = (e, d) => (e && e.response && e.response.data && e.response.data.error) || d;
const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const day = (d) => { try { return d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : ''; } catch { return d; } };
const nextDay = (d) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
const SHORT = { posts: 'posts', reels: 'Reels', stories: 'stories', gbpPosts: 'Google posts', blogs: 'SEO blogs' };
const quotaList = (q) => Object.keys(SHORT).filter((k) => q && q[k] > 0).map((k) => `${q[k]} ${SHORT[k]}`);
const monthsWord = (m) => `${m} month${m === 1 ? '' : 's'}`;
const offerNote = (o) => (o.freeMonths ? `${o.freeMonths} free` : o.offPercent ? `${o.offPercent}% off` : 'monthly');

// the services of a plan, each with a tick: on My plan's cards and on the dashboard's "Your plan" card (ClientHome.jsx)
export function ServicesList({ items }) {
  if (!items || !items.length) return null;
  return <><div className="cpl-lbl">Services included</div><ul className="cpl-incl">{items.map((t) => <li key={t}><span className="cpl-tick" aria-hidden="true">✓</span><ServiceLine text={t} /></li>)}</ul></>;
}
// a service line is "Heading: what is in it": the heading in bold on its own line
function ServiceLine({ text }) {
  const at = text.indexOf(': ');
  if (at < 0) return <span>{text}</span>;
  const rest = text.slice(at + 2);
  return <span><b className="cpl-h">{text.slice(0, at)}</b>{rest.charAt(0).toUpperCase() + rest.slice(1)}</span>;
}
// the three plans side by side and what is charged separately, both folded (the document's sections 4 and 9)
function Compare({ d }) {
  if (!d.comparison || !d.comparison.length) return null;
  return (
    <details className="cpx-det"><summary>Compare the three plans</summary>
      <table className="cpl-cmp">
        <thead><tr><th scope="col">Every month</th>{d.plans.map((p) => <th key={p.key} scope="col">{p.label}</th>)}</tr></thead>
        <tbody>{d.comparison.map(([name, ...cells]) => <tr key={name}><th scope="row">{name}</th>{cells.map((c, i) => <td key={i}>{c === '-' ? '—' : c.replace('Recommendations', 'Recom\u00ADmenda\u00ADtions')}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}
function NotIncluded({ d }) {
  if (!d.notIncluded || !d.notIncluded.length) return null;
  return <details className="cpx-det"><summary>Not included in the plans</summary><ul>{d.notIncluded.map((t) => <li key={t}>{t}</li>)}</ul></details>;
}

// WHAT A PLAN GIVES (2026-12-09): the monthly numbers as small tags, then every service of the plan with a tick. Shown open on each plan card and, in the Play app, under the running plan.
function PlanServices({ p }) {
  const q = quotaList(p.quotas); const inc = p.includes || [];
  return (
    <>
      {q.length ? <><div className="cpl-lbl">Every month</div><ul className="cpl-quotas">{q.map((t) => <li key={t}>{t}</li>)}</ul></> : null}
      <ServicesList items={inc} />
      {p.receives ? <p className="cpl-get"><b>You get:</b> {p.receives}</p> : null}
    </>
  );
}

function StatusCard({ d, play }) {
  if (d.current) {
    const c = d.current;
    return (
      <div className="cpx-card"><div className="cpx-body">
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <b className="cpx-title" style={{ margin: 0 }}>{c.label} plan</b>
          <span className={`cpx-chip ${c.upcoming ? 'blue' : 'green'}`}>{c.upcoming ? `Starts ${day(c.startDate)}` : 'Running'}</span>
        </div>
        <div className="cpx-meta" style={{ marginTop: 4 }}>{day(c.startDate)} to {day(c.endDate)} · {monthsWord(c.months)}{!c.upcoming ? ` · ${c.daysLeft} day${c.daysLeft === 1 ? '' : 's'} left` : ''}</div>
        {d.trial && d.trial.active ? <div className="cpx-meta" style={{ marginTop: 4 }}>Your free week runs until {day(d.trial.endDate)}.</div> : null}
      </div></div>
    );
  }
  if (d.trial && d.trial.active) {
    return (
      <div className="cpl-trial" role="status">
        <b>Free week of {d.trial.label}: {d.trial.daysLeft} day{d.trial.daysLeft === 1 ? '' : 's'} left</b>
        <div>Ends on {day(d.trial.endDate)}.{play ? '' : ' Nothing is charged by itself: choose a plan below to go on.'}</div>
      </div>
    );
  }
  if (d.trial) return <div className="cpx-msg info" role="status">Your free week ended on {day(d.trial.endDate)}.{play ? '' : ' Choose a plan below whenever you are ready. Nothing was charged.'}</div>;
  if (play) return <div className="cpx-msg info" role="status">No plan yet.</div>;
  return <div className="cpl-trial" role="status"><b>Try any plan free for {d.trialDays} days.</b><div>No card needed. Nothing is charged by itself.</div></div>;
}

// the line on the client's dashboard: the free week's days left, or an invitation to try / choose a plan. Says nothing when a plan is running or the server cannot be reached.
export function PlanBanner() {
  const [d, setD] = useState(null);
  useEffect(() => { let alive = true; api.get('/portal/client/plan').then((r) => { if (alive) setD(r.data); }).catch(() => {}); return () => { alive = false; }; }, []);
  if (!d || d.current) return null;
  if (isPlayApp()) { // the Google Play app: only the free week's days left, and no "Choose plan" / "Start free"
    if (!(d.trial && d.trial.active)) return null;
    return <div className="cpl-banner" role="status"><span><b>Free week: {d.trial.daysLeft} day{d.trial.daysLeft === 1 ? '' : 's'} left</b> (ends {day(d.trial.endDate)})</span><Link className="cpl-banner-go" to="/client-plan">My plan</Link></div>;
  }
  let words;
  if (d.trial && d.trial.active) words = <><b>Free week: {d.trial.daysLeft} day{d.trial.daysLeft === 1 ? '' : 's'} left</b> (ends {day(d.trial.endDate)})</>;
  else if (d.trial) words = <b>Your free week is over</b>;
  else words = <><b>Try TeamLink free for {d.trialDays} days.</b> No card needed.</>;
  return (
    <div className="cpl-banner" role="status">
      <span>{words}</span>
      <Link className="cpl-banner-go" to="/client-plan">{d.trial && d.trial.active ? 'Choose plan' : d.trial ? 'Choose plan' : 'Start free'}</Link>
    </div>
  );
}

function Payments({ list }) {
  return (
    <div style={{ marginTop: 20 }}>
      <h2 className="cpx-h">Payments</h2>
      <div className="cpx-list">
        {list.map((x) => (
          <div key={x.id} className="cpx-card"><div className="cpx-body">
            <div className="cpl-plan-top"><b>{x.label}, {monthsWord(x.months)}</b><b>{inr(x.total)}</b></div>
            <div className="cpx-meta">Paid {x.paidAt ? new Date(x.paidAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : ''} · {day(x.startDate)} to {day(x.endDate)} · includes GST {inr(x.gst)}</div>
          </div></div>
        ))}
      </div>
    </div>
  );
}

export default function ClientPlan() {
  const [sp, setSp] = useSearchParams();
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const [plan, setPlan] = useState('growth');
  const [months, setMonths] = useState(1);
  const [gstOpen, setGstOpen] = useState(false);
  const [gstin, setGstin] = useState('');
  const picked = useRef(false);
  const take = useCallback((data) => {
    setD(data); setErr('');
    if (!picked.current) {
      picked.current = true; const k = (data.current && data.current.key) || (data.trial && data.trial.plan); if (k && data.prices[k]) setPlan(k);
      // a running plan: renewing starts at the same length (2026-12-08; a 6-month client saw the 1-month price first)
      const m = data.current && Number(data.current.months);
      if (m && (data.offers || []).some((o) => o.months === m) && k && data.prices[k] && data.prices[k][m]) setMonths(m);
    }
  }, []);
  const load = useCallback(() => api.get('/portal/client/plan').then((r) => take(r.data)).catch((e) => setErr(errOf(e, 'Your plan could not be opened just now. Please try again.'))), [take]);
  const checkNow = useCallback(async (fromRazorpay) => {
    setBusy('check'); setErr(''); setMsg('');
    try {
      const r = await api.post('/portal/client/plan/check');
      take(r.data);
      if (r.data.checked && r.data.checked.paid) setMsg('Thank you! Your payment is received and your plan is saved. A GST invoice will follow from TeamLink.');
      else if (r.data.pending) setMsg(fromRazorpay ? 'We cannot see the payment yet. If you paid, wait a minute and press "I have paid: check again".' : 'Razorpay does not show this payment as paid yet.');
    } catch (e) { setErr(errOf(e, 'The payment could not be checked just now. Please try again in a minute.')); } finally { setBusy(''); }
  }, [take]);
  useEffect(() => {
    if (sp.get('check')) { checkNow(true); setSp({}, { replace: true }); } else load();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useReloadOnReturn(() => { if (!busy) load(); }); // not while a payment check or a start is running

  const startTrial = async () => {
    setBusy('trial'); setErr(''); setMsg('');
    try { const r = await api.post('/portal/client/plan/trial', { plan }); take(r.data); setMsg('Your free week has started. Our team will begin your posts and send them here for you to approve.'); }
    catch (e) { setErr(errOf(e, 'Your free week could not be started just now. Please try again.')); } finally { setBusy(''); }
  };
  const payNow = async () => {
    setBusy('pay'); setErr(''); setMsg('');
    try { const r = await api.post('/portal/client/plan/pay', { plan, months, gstin: gstOpen ? gstin.trim() : '' }); window.location.assign(r.data.url); }
    catch (e) { setErr(errOf(e, 'The payment could not be started just now. Please try again.')); setBusy(''); }
  };

  if (err && !d) return <div className="cpx"><div className="cpx-msg err">{err} <button type="button" className="cpx-link" onClick={load}>Try again</button></div></div>;
  if (!d) return busy === 'check' ? <div className="cpx"><div className="cpx-meta">Checking your payment…</div></div> : <ClientLoading label="Loading your plan…" />;
  const mineKey = d.current ? d.current.key : d.trial && d.trial.active ? d.trial.plan : '';
  const mine = mineKey ? (d.plans || []).find((x) => x.key === mineKey) : null;
  if (isPlayApp()) { // the Google Play app: the plan and past payments only, nothing to buy (Google Play's billing rule; the website keeps all of it)
    return (
      <div className="cpx cpl">
        <h1>My plan</h1>
        <div className="cpx-sub">{d.company}</div>
        {msg ? <div className="cpx-msg ok" role="status">{msg}</div> : null}
        {err ? <div className="cpx-msg err" role="alert">{err}</div> : null}
        <div style={{ marginTop: 12 }}><StatusCard d={d} play /></div>
        {mine ? <div className="cpx-card" style={{ marginTop: 12 }}><div className="cpx-body"><b className="cpx-title">What {mine.label} includes</b><PlanServices p={mine} /></div></div> : null}
        {mine ? <NotIncluded d={d} /> : null}
        <div className="cpx-note" style={{ marginTop: 12 }}>To start or change a plan, talk to your TeamLink team.</div>
        {d.payments.length ? <Payments list={d.payments} /> : null}
      </div>
    );
  }
  const P = d.plans.find((x) => x.key === plan) || d.plans[0];
  const price = d.prices[P.key][months];
  const startsOn = d.current && d.current.endDate ? day(d.current.endDate) : d.trial && d.trial.active ? day(nextDay(d.trial.endDate)) : '';
  return (
    <div className="cpx cpl">
      <h1>My plan</h1>
      <div className="cpx-sub">{d.company}</div>
      {msg ? <div className="cpx-msg ok" role="status">{msg}</div> : null}
      {err ? <div className="cpx-msg err" role="alert">{err}</div> : null}
      <div style={{ marginTop: 12 }}><StatusCard d={d} /></div>

      {d.pending ? (
        <div className="cpx-box">
          <b>A payment of {inr(d.pending.total)} is open</b> ({d.pending.label}, {monthsWord(d.pending.months)}).
          <div className="cpl-two">
            <a className="cpx-btn" href={d.pending.url}>Continue paying</a>
            <button type="button" className="cpx-btn plain" disabled={!!busy} onClick={() => checkNow(false)}>{busy === 'check' ? 'Checking…' : 'I have paid: check again'}</button>
          </div>
        </div>
      ) : null}

      <h2 className="cpx-h" style={{ marginTop: 18 }}>{d.current ? 'Renew or change your plan' : 'Choose your plan'}</h2>
      <div className="cpl-plans" role="radiogroup" aria-label="Plan">
        {d.plans.map((x) => {
          const yours = mineKey === x.key;
          return (
            <div key={x.key} className={`cpl-plan${x.key === P.key ? ' on' : ''}`} onClick={() => setPlan(x.key)}>
              <button type="button" role="radio" aria-checked={x.key === P.key} className="cpl-plan-head">
                <span className="cpl-dot" aria-hidden="true" />
                <span className="cpl-plan-name">{x.label}{yours ? <span className={`cpx-chip ${d.current ? 'green' : 'blue'}`}>{d.current ? (d.current.upcoming ? 'Next plan' : 'Your plan') : 'Free week'}</span> : null}</span>
                <span className="cpl-plan-price">{inr(x.price)}<small> /month</small></span>
              </button>
              {x.suited ? <p className="cpl-suited">{x.suited}</p> : null}
              <PlanServices p={x} />
            </div>
          );
        })}
      </div>

      <Compare d={d} />
      <NotIncluded d={d} />
      {d.planNote ? <div className="cpx-meta" style={{ marginTop: 6 }}>{d.planNote}</div> : null}

      <div className="cpx-label">How long</div>
      <div className="cpl-months" role="radiogroup" aria-label="How long">
        {d.offers.map((o) => (
          <button key={o.months} type="button" role="radio" aria-checked={o.months === months} className={`cpl-month${o.months === months ? ' on' : ''}`} onClick={() => setMonths(o.months)}>
            <b>{o.months} mo</b><span>{offerNote(o)}</span>
          </button>
        ))}
      </div>

      <div className="cpl-sum" aria-live="polite">
        <div><span>{P.label} × {monthsWord(months)}</span><span>{inr(price.gross)}</span></div>
        <div><span>Offer</span><span className="cpl-save">{price.saved > 0 ? `−${inr(price.saved)}` : 'None'}</span></div>
        <div><span>GST {d.gstRate}%</span><span>{inr(price.gst)}</span></div>
        <div className="cpl-total"><span>Total</span><span>{inr(price.grand)}</span></div>
      </div>

      {d.canStartTrial ? <button type="button" className="cpx-btn" disabled={!!busy} onClick={startTrial}>{busy === 'trial' ? 'Starting…' : `Start my free week of ${P.label}`}</button> : null}
      {d.payOn ? (
        <div>
          {gstOpen ? (
            <div>
              <label className="cpx-label" htmlFor="cpl-gstin">GSTIN for the invoice</label>
              <input id="cpl-gstin" className="cpl-input" value={gstin} maxLength={15} autoCapitalize="characters" onChange={(e) => setGstin(e.target.value.toUpperCase())} />
            </div>
          ) : <button type="button" className="cpx-link" onClick={() => setGstOpen(true)}>Add GSTIN for a GST invoice</button>}
          <button type="button" className={`cpx-btn${d.canStartTrial ? ' plain' : ''}`} disabled={!!busy} onClick={payNow}>{busy === 'pay' ? 'Opening Razorpay…' : `Pay ${inr(price.grand)}`}</button>
          <div className="cpx-meta" style={{ marginTop: 6 }}>Paid securely through Razorpay: UPI, card or net banking. One payment, no auto-debit.{startsOn ? ` Your new plan starts on ${startsOn}.` : ''}</div>
        </div>
      ) : <div className="cpx-note">Paying in the app is not switched on yet. Your TeamLink contact will tell you how to pay.</div>}

      {d.payments.length ? <Payments list={d.payments} /> : null}
      <details className="cpx-det"><summary>Terms</summary><ul>{d.terms.map((t) => <li key={t}>{t}</li>)}</ul></details>
    </div>
  );
}
