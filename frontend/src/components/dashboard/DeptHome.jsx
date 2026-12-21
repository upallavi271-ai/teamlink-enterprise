import { Fragment, useEffect, useState } from 'react';
import api from '../../api';
import HomeDrill from './HomeDrill.jsx';
import StatusChip from '../ui/StatusChip.jsx';
import { HLink } from '../search/historyOpen.jsx'; // a name opens its whole record over the page
import './deptHome.css';

// THE DASHBOARD BY DEPARTMENT (founder 2026-12-11: "cards badulu departments pettu ... oka department click chesthe, aa department lo ey month, entha
// mandhi clients, reqs, candidates, selected, joined, dropped, rejected, will join, repeated, unique, TL, recruiters, locations, agreements mottham
// akkade; in detail ga kavalante maathrame migatha modules"): one card per department on top; under it everything of the one picked, headings only.
// A number opens its own list right under it, a name opens its whole record, a month narrows the page to that month.
// The numbers: backend utils/deptHome.js (the tables add up to the numbers on top).
const PARTS_URL = '/dashboard/ats/home/department';
const n0 = (v) => Number(v || 0).toLocaleString('en-IN');
const dateText = (v) => { const d = new Date(`${String(v).slice(0, 10)}T00:00:00`); return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); };
const COLS = { cand: 'Candidates', proc: 'In process', sent: 'Sent', iv: 'Interviews', sel: 'Selected', will: 'Will join', join: 'Joined', drop: 'Dropped', rej: 'Rejected' };

export default function DeptHome({ data, params, listUrl, reload, loading, onPick, onMonth, range, onSaved, layout }) {
  const flow = data.flow || [];
  const cards = data.depts || [];
  const on = cards.find((c) => c.on);
  const title = on ? on.label : cards.length ? (data.department || (cards.some((x) => !x.value) ? 'All departments' : 'Your area')) : '';
  const [parts, setParts] = useState(null);
  const [err, setErr] = useState('');
  const [tick, setTick] = useState(0);
  const key = JSON.stringify(params);
  useEffect(() => {
    let live = true;
    setErr('');
    api.get(PARTS_URL, { params }).then((r) => { if (live) setParts(r.data); }).catch((e) => { if (live) setErr(e.response?.data?.error || 'This part did not load.'); });
    return () => { live = false; };
  }, [key, reload, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  // the list that is open: { at: which part of the page, set, people }
  const [open, setOpen] = useState(null);
  useEffect(() => { setOpen(null); }, [key]);
  const show = (at, set, people = '') => setOpen((o) => (o && o.at === at && o.set === set && o.people === people ? null : { at, set, people }));
  // the list opens under its table, which can be long: bring it into sight (founder 2026-12-12: "click chesthey em open avvatledhu")
  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => { const el = document.querySelector('.dph-list'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
    return () => clearTimeout(t);
  }, [open]);
  const isOpen = (set, people = '') => !!open && open.set === set && open.people === people;
  const list = (at) => (open && open.at === at ? (
    <div className="dph-list">
      <button type="button" className="btn btn-sm dph-close" onClick={() => setOpen(null)}>Close this list</button>
      <HomeDrill key={`${open.set}|${open.people}`} inline startPeople={open.people} listUrl={listUrl} params={params} setId={open.set} reload={reload} onClose={() => setOpen(null)} onSaved={onSaved} />
    </div>
  ) : null);

  // the line of numbers, with unique / repeated after the candidates
  const line = flow.flatMap((x) => (x.key === 'cand' && parts && parts.rep ? [
    x,
    { key: 'u', label: 'Unique', value: parts.rep.unique, drill: x.drill, people: 'unique' },
    { key: 's', label: 'Same client again', value: parts.rep.same, drill: x.drill, people: 'same' },
    { key: 'm', label: 'Multiple clients', value: parts.rep.repeat, drill: x.drill, people: 'repeat' },
  ] : [x]));
  const kinds = (parts && parts.kinds) || [];
  const num = (at, group, id, kind, v) => (v ? <button type="button" className={`dph-n${isOpen(`dp~${group}~${id}~${kind}`) ? ' is-on' : ''}`} onClick={() => show(at, `dp~${group}~${id}~${kind}`)}>{n0(v)}</button> : <span className="dph-0">0</span>);
  const cells = (at, group, row, cols) => cols.map((c) => <td key={c} className="num">{row.n ? num(at, group, row.key || row.id, c, row.n[c]) : ''}</td>);
  const heads = (cols) => cols.map((c) => <th key={c} className="num">{COLS[c]}</th>);

  return (
    <div className={`dph${loading ? ' is-loading' : ''}`}>
      {cards.length > 0 && (
        <div className="dph-cards" role="group" aria-label="Departments">
          {cards.map((c) => (
            <button key={c.value || 'all'} type="button" className={c.on ? 'is-on' : ''} aria-pressed={c.on} onClick={() => onPick(c.value)}>
              <b>{c.label}</b>
              <span>{c.n.map(([l, v, mv], i) => {
                const s = c.split && c.split[i] && c.split[i][1];
                // each part is pressable: its list opens under the cards (12 only Team A -> those 12 clients)
                const parts = s ? [['a', 'only Team A'], ['b', 'only Team B'], ['both', 'both teams'], ['none', 'no team yet']].filter(([p]) => s[p]) : [];
                const press = (e, set) => { e.stopPropagation(); e.preventDefault(); if (set) show('cards', set); };
                return (
                  <i key={l}><em>{n0(v)}</em> {l}{parts.length > 0 && (
                    <small className="dph-split">{parts.map(([p, w], j) => (
                      <span key={p}>{j > 0 && ' · '}<span role="button" tabIndex={0} className={`dph-splitn${isOpen(s.ids && s.ids[p]) ? ' is-on' : ''}`} onClick={(e) => press(e, s.ids && s.ids[p])} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') press(e, s.ids && s.ids[p]); }}>{`${n0(s[p])} ${w}`}</span></span>
                    ))}</small>
                  )}
                  {mv && (
                    // Open requirements is as of today; with dates picked, this line says how many were added and closed in them
                    <small className="dph-split" title="Open requirements is counted as of today. Added and closed count the dates you picked.">{`+${n0(mv.added)} added · −${n0(mv.closed)} closed ${mv.word}`}</small>
                  )}</i>
                );
              })}</span>
            </button>
          ))}
        </div>
      )}
      {list('cards')}
      <div className="dph-top">
        {title && <h2>{title}</h2>}
        <span className="dph-when">{data.period && data.period.key !== 'all' ? (range && range.label) || data.period.word : 'All dates'}</span>
        {range && range.label && <button type="button" className="btn btn-sm" onClick={() => onMonth(null)}>Show all dates</button>}
        {loading && <span className="small-muted">Loading…</span>}
      </div>
      <div className="dph-line" aria-label="Numbers">
        {line.map((x) => (
          <button key={x.key} type="button" aria-expanded={isOpen(x.drill, x.people)} className={isOpen(x.drill, x.people) && open.at === 'line' ? 'is-on' : ''} onClick={() => show('line', x.drill, x.people || '')}>
            <b>{n0(x.value)}</b><span>{data.period && data.period.word && x.label.endsWith(` ${data.period.word}`) ? x.label.slice(0, -data.period.word.length - 1) : x.label}</span>
            {(x.split || []).length > 0 && (
              // Team A + Team B (+ no team) = this number; each part opens its own list
              <small className="dph-split">{x.split.map((p, j) => (
                <span key={p.team}>{j > 0 && ' · '}<span role="button" tabIndex={0} className={`dph-splitn${isOpen(p.drill) ? ' is-on' : ''}`} onClick={(e) => { e.stopPropagation(); show('line', p.drill); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); show('line', p.drill); } }}>{`${n0(p.n)} ${p.word}`}</span></span>
              ))}</small>
            )}
            {x.also && (
              // beside Interviews: booked and did not come (not in the number), its own list
              <small className="dph-split"><span role="button" tabIndex={0} className={`dph-splitn${isOpen(x.also.drill) ? ' is-on' : ''}`} onClick={(e) => { e.stopPropagation(); show('line', x.also.drill); }} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.stopPropagation(); e.preventDefault(); show('line', x.also.drill); } }}>{`+${n0(x.also.n)} ${x.also.word}`}</span></small>
            )}
          </button>
        ))}
      </div>
      {list('line')}
      {err && <div className="notice red">{err} <button type="button" className="btn btn-sm" onClick={() => setTick((t) => t + 1)}>Try again</button></div>}
      {!parts && !err && <div className="small-muted">Loading the months, people, clients and requirements…</div>}
      {parts && (
        <>
          <Months parts={parts} range={range} onMonth={onMonth} num={num} list={list} />
          {layout !== 'recruiter' && !parts.noPeople && parts.people.leads.length > 0 && <People parts={parts} kinds={kinds} num={num} cells={cells} heads={heads} list={list} />}
          {parts.people.bdes.length > 0 && <Bdes rows={parts.people.bdes} kinds={kinds} cells={cells} heads={heads} list={list} />}
          <Clients parts={parts} kinds={kinds} num={num} cells={cells} heads={heads} list={list} />
          <Reqs parts={parts} kinds={kinds} cells={cells} heads={heads} list={list} />
          <Places rows={parts.places} kinds={kinds} num={num} cells={cells} heads={heads} list={list} />
        </>
      )}
    </div>
  );
}

// the first rows, then all of them
function More({ all, few, setAll, n, word }) {
  if (n <= few && !all) return null;
  return <button type="button" className="btn btn-sm dph-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${n0(n)} ${word}`}</button>;
}
const find = (rows, q, text) => { const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean); return words.length ? rows.filter((r) => { const t = text(r).toLowerCase(); return words.every((w) => t.includes(w)); }) : rows; };

function Months({ parts, range, onMonth, num, list }) {
  const [all, setAll] = useState(false);
  const rows = parts.months.rows;
  if (!rows.length) return null;
  const at = range && range.key ? rows.findIndex((m) => m.key === range.key) : -1;
  const few = Math.max(6, at + 1);
  return (
    <section>
      <h3>Month by month</h3>
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Month</th>{parts.months.kinds.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
        <tbody>{(all ? rows : rows.slice(0, few)).map((m) => (
          <tr key={m.key} className={range && range.key === m.key ? 'is-on' : ''}>
            <td><button type="button" className="dph-name" title={range && range.key === m.key ? 'Show all dates' : `Show only ${m.label}`} onClick={() => onMonth(range && range.key === m.key ? null : m)}>{m.label}</button></td>
            {parts.months.kinds.map(([k]) => <td key={k} className="num">{num('mon', 'mon', m.key, k, m.n[k])}</td>)}
          </tr>
        ))}</tbody>
      </table></div>
      <More all={all} few={few} setAll={setAll} n={rows.length} word="months" />
      {list('mon')}
    </section>
  );
}

function People({ parts, kinds, num, cells, heads, list }) {
  const [all, setAll] = useState(false);
  const leads = all ? parts.people.leads : parts.people.leads.filter((l) => l.now);
  const recsOf = (l) => (all ? l.recs : l.recs.filter((r) => r.now));
  const hidden = parts.people.leads.reduce((s, l) => s + (l.now ? 0 : 1) + l.recs.filter((r) => !r.now).length, 0);
  return (
    <section>
      <h3>Team leads and recruiters</h3>
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Name</th><th>Position</th><th className="num">Open requirements</th>{heads(kinds)}</tr></thead>
        <tbody>{leads.map((l) => (
          <Fragment key={l.key || 'none'}>
            <tr className="dph-lead">
              <td>{l.id ? <HLink className="dph-name" to={`/ats/history/tl/${l.id}`}>{l.name}</HLink> : l.name}</td>
              <td>{l.key ? 'Team lead' : ''}</td><td className="num" />
              {cells('ppl', 'tl', l, kinds)}
            </tr>
            {recsOf(l).map((r) => (
              <tr key={r.key}>
                <td className="dph-in">{r.id ? <HLink className="dph-name" to={`/ats/history/recruiter/${r.id}`}>{r.name}</HLink> : r.name}</td>
                <td>{r.seat || ''}</td>
                <td className="num">{num('ppl', 'rec', r.key, 'req', r.req)}</td>
                {cells('ppl', 'rec', r, kinds)}
              </tr>
            ))}
          </Fragment>
        ))}</tbody>
      </table></div>
      {(hidden > 0 || all) && <button type="button" className="btn btn-sm dph-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show ${n0(hidden)} more who worked here before`}</button>}
      {list('ppl')}
    </section>
  );
}

function Bdes({ rows, kinds, cells, heads, list }) {
  return (
    <section>
      <h3>Client managers (BDE)</h3>
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Name</th>{heads(kinds)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.key}><td>{r.id ? <HLink className="dph-name" to={`/ats/history/bde/${r.id}`}>{r.name}</HLink> : r.name}</td>{cells('bde', 'bde', r, kinds)}</tr>)}</tbody>
      </table></div>
      {list('bde')}
    </section>
  );
}

// Renews / Commission / GST % / TDS %: the Clients page's own words (founder 2026-12-12, "agrmeent renewlas kuda kanipincheylaaga pettu... &
// gst, tds, comission avi kuda paina filters laaga pettu")
const monthWords = (ym) => new Date(`${ym}-01T00:00:00`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
const todayYmd = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const TERMS = [
  { key: 'renew', label: 'Renews / ends', any: 'Any month', get: (r) => (r.renews ? r.renews.slice(0, 7) : null), word: (v) => (v < todayYmd().slice(0, 7) ? `Ended ${monthWords(v)}` : `Renews ${monthWords(v)}`), sort: (a, b) => a.localeCompare(b) },
  { key: 'fee', label: 'Commission', any: 'Any commission', get: (r) => r.fee || null, word: (v) => v },
  { key: 'gst', label: 'GST %', any: 'Any GST %', get: (r) => r.gst || null, word: (v) => (v === 'Not set' ? 'GST not set' : `${v}% GST`) },
  { key: 'tds', label: 'TDS %', any: 'Any TDS %', get: (r) => r.tds || null, word: (v) => (v === 'Not set' ? 'TDS not set' : `${v}% TDS`) },
];
const agreementTone = (a) => (/^(signed|active)$/i.test(a || '') ? 'green' : /^(expired|rejected)$/i.test(a || '') ? 'red' : 'amber');
function Clients({ parts, kinds, num, cells, heads, list }) {
  const FEW = 10;
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const [ag, setAg] = useState('');
  const [wk, setWk] = useState('');
  const [tm, setTm] = useState({});
  const rows = parts.clients;
  if (!rows.length) return null;
  const counts = new Map();
  if (parts.agreements) rows.forEach((r) => { const a = r.agreement || 'Not recorded'; counts.set(a, (counts.get(a) || 0) + 1); });
  // Running / On hold / Stopped / No requirement / Status not set, in that order (founder 2026-12-12)
  const WORK = ['Running', 'On hold', 'Stopped', 'No requirement', 'Status not set'];
  const works = WORK.map((w) => [w, rows.filter((r) => r.work === w).length]).filter(([, n]) => n > 0);
  const terms = parts.agreements ? TERMS.map((t) => { const m = new Map(); rows.forEach((r) => { const v = t.get(r); if (v) m.set(v, (m.get(v) || 0) + 1); }); return { ...t, opts: [...m].sort((a, b) => (t.sort ? t.sort(a[0], b[0]) : b[1] - a[1])) }; }).filter((t) => t.opts.length) : [];
  const picked = rows.filter((r) => (!ag || (r.agreement || 'Not recorded') === ag) && (!wk || r.work === wk) && TERMS.every((t) => !tm[t.key] || t.get(r) === tm[t.key]));
  const anyTerm = TERMS.some((t) => tm[t.key]);
  const found = find(picked, q, (r) => `${r.name} ${r.place} ${r.owner || ''} ${r.agreement || ''} ${r.work || ''}`);
  const bde = rows.some((r) => r.owner);
  return (
    <section>
      <h3>{parts.agreements ? 'Clients and agreements' : 'Clients'}</h3>
      <div className="dph-find">
        {rows.length > FEW && <input type="search" value={q} placeholder="Find a client or a place" aria-label="Find a client or a place" onChange={(e) => setQ(e.target.value)} />}
        {[...counts].sort((x, y) => y[1] - x[1]).map(([a, n]) => <button key={a} type="button" className={`btn btn-sm${ag === a ? ' btn-primary' : ''}`} aria-pressed={ag === a} onClick={() => setAg(ag === a ? '' : a)}>{`Agreement ${a}: ${n0(n)}`}</button>)}
      </div>
      {works.length > 0 && (
        <div className="dph-find">
          {works.map(([w, n]) => <button key={w} type="button" className={`btn btn-sm${wk === w ? ' btn-primary' : ''}`} aria-pressed={wk === w} onClick={() => setWk(wk === w ? '' : w)}>{`${w}: ${n0(n)}`}</button>)}
          {(ag || wk) && !terms.length && <span className="small-muted">{`${n0(picked.length)} shown`}</span>}
        </div>
      )}
      {terms.length > 0 && (
        <div className="dph-find dph-terms">
          {terms.map((t) => (
            <label key={t.key}><span>{t.label}</span>
              <select value={tm[t.key] || ''} onChange={(e) => setTm({ ...tm, [t.key]: e.target.value })}>
                <option value="">{t.any}</option>
                {t.opts.map(([v, n]) => <option key={v} value={v}>{`${t.word(v)} (${n0(n)})`}</option>)}
              </select>
            </label>
          ))}
          {anyTerm && <button type="button" className="btn btn-sm" onClick={() => setTm({})}>Clear</button>}
          {(ag || wk || anyTerm) && <span className="small-muted">{`${n0(picked.length)} shown`}</span>}
        </div>
      )}
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Client</th><th>Location</th>{parts.agreements && <th>Agreement</th>}{bde && <th>BDE</th>}<th className="num">Open requirements</th>{heads(kinds)}</tr></thead>
        <tbody>{(all || q ? found : found.slice(0, FEW)).map((r) => (
          <tr key={r.id}>
            <td>{parts.mayClient ? <HLink className="dph-name" to={`/clients/${r.id}?tab=history`}>{r.name}</HLink> : <b>{r.name}</b>}{r.work && <div className="dph-sub">{r.work}</div>}</td>
            <td>{r.place}</td>
            {parts.agreements && <td style={{ minWidth: 150 }}><StatusChip tone={agreementTone(r.agreement)}>{r.agreement || 'Not recorded'}</StatusChip>{r.renews ? <div className="dph-sub" style={{ whiteSpace: 'nowrap', ...(r.renews < todayYmd() ? { color: '#b42318' } : {}) }}>{`${r.renews < todayYmd() ? 'Ended' : 'Renews'} ${dateText(r.renews)}`}</div> : r.agreementEnd && <div className="dph-sub">{`Ends ${dateText(r.agreementEnd)}`}</div>}{r.fee && r.fee !== 'Not set' && <div className="dph-sub" style={{ whiteSpace: 'nowrap' }}>{`Fee ${r.fee.replace(' of annual CTC', '')}`}</div>}{(r.gst || r.tds) && <div className="dph-sub" style={{ whiteSpace: 'nowrap' }}>{[r.gst && r.gst !== 'Not set' ? `GST ${r.gst}%` : null, r.tds && r.tds !== 'Not set' ? `TDS ${r.tds}%` : null].filter(Boolean).join(' · ')}</div>}</td>}
            {bde && <td>{r.owner || ''}</td>}
            <td className="num">{num('cl', 'cl', r.id, 'req', r.req)}</td>
            {cells('cl', 'cl', r, kinds)}
          </tr>
        ))}</tbody>
      </table></div>
      {found.length === 0 && <div className="small-muted">No client matches.</div>}
      {!q && <More all={all} few={FEW} setAll={setAll} n={found.length} word="clients" />}
      {list('cl')}
    </section>
  );
}

function Reqs({ parts, kinds, cells, heads, list }) {
  const FEW = 10;
  const [all, setAll] = useState(false);
  const [q, setQ] = useState('');
  const [which, setWhich] = useState('open');
  const open = parts.reqs.filter((r) => r.open);
  const closed = parts.reqs.length - open.length;
  if (!parts.reqs.length) return null;
  const found = find(which === 'open' ? open : which === 'closed' ? parts.reqs.filter((r) => !r.open) : parts.reqs, q, (r) => `${r.title} ${r.code || ''} ${r.client || ''} ${r.place} ${r.recs.join(' ')}`);
  const shown = all ? found.slice(0, 300) : found.slice(0, q ? 50 : FEW);
  const names = parts.reqs.some((r) => r.recs.length);
  return (
    <section>
      <h3>Requirements</h3>
      <div className="dph-find">
        <input type="search" value={q} placeholder="Find a requirement, client, place or recruiter" aria-label="Find a requirement, client, place or recruiter" onChange={(e) => setQ(e.target.value)} />
        {[['open', `Open: ${n0(open.length)}`], ['closed', `Closed or on hold: ${n0(closed)}`]].map(([k, l]) => <button key={k} type="button" className={`btn btn-sm${which === k ? ' btn-primary' : ''}`} aria-pressed={which === k} onClick={() => { setWhich(k); setAll(false); }}>{l}</button>)}
      </div>
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Requirement</th><th>Client</th><th>Location</th><th>Status</th><th className="num">Positions</th>{names && <th>Recruiters</th>}{heads(kinds)}</tr></thead>
        <tbody>{shown.map((r) => (
          <tr key={r.id}>
            <td><HLink className="dph-name" to={`/requirements/${r.id}?tab=history`}>{r.title}</HLink>{r.code && <div className="dph-sub">{r.code}</div>}</td>
            <td>{r.client && (parts.mayClient && r.clientId ? <HLink className="dph-name is-thin" to={`/clients/${r.clientId}?tab=history`}>{r.client}</HLink> : r.client)}</td>
            <td>{r.place}</td>
            <td><StatusChip status={r.status} /></td>
            <td className="num">{n0(r.openings)}</td>
            {names && <td><Names list={r.recs} /></td>}
            {cells('rq', 'rq', r, kinds)}
          </tr>
        ))}</tbody>
      </table></div>
      {found.length === 0 && <div className="small-muted">No requirement matches.</div>}
      {found.length > shown.length || all ? <button type="button" className="btn btn-sm dph-more" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${n0(found.length)} requirements`}</button> : null}
      {all && found.length > 300 && <span className="small-muted"> The first 300 are shown. Use the box above to find one.</span>}
      {list('rq')}
    </section>
  );
}

function Places({ rows, kinds, num, cells, heads, list }) {
  const FEW = 8;
  const [all, setAll] = useState(false);
  if (rows.length < 2) return null;
  return (
    <section>
      <h3>Locations</h3>
      <div className="dph-scroll"><table className="dph-tbl">
        <thead><tr><th>Location</th><th className="num">Clients</th><th className="num">Open requirements</th>{heads(kinds)}</tr></thead>
        <tbody>{(all ? rows : rows.slice(0, FEW)).map((r) => (
          <tr key={r.key}><td><b>{r.name}</b></td><td className="num">{num('pl', 'pl', r.key, 'cli', r.clients)}</td><td className="num">{num('pl', 'pl', r.key, 'req', r.req)}</td>{cells('pl', 'pl', r, kinds)}</tr>
        ))}</tbody>
      </table></div>
      <More all={all} few={FEW} setAll={setAll} n={rows.length} word="locations" />
      {list('pl')}
    </section>
  );
}

// the recruiters of a requirement: two names, and "+3" opens the rest in place
function Names({ list }) {
  const [all, setAll] = useState(false);
  if (list.length <= 2 || all) return <>{list.join(', ')}{list.length > 2 && <> <button type="button" className="dph-plus" onClick={() => setAll(false)}>less</button></>}</>;
  return <>{list.slice(0, 2).join(', ')} <button type="button" className="dph-plus" title={list.join(', ')} onClick={() => setAll(true)}>+{list.length - 2}</button></>;
}
