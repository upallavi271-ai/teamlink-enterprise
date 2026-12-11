import { useState } from 'react';
import api from '../../api';
import ListBox, { candDetails, pill } from './ListBox.jsx';
import { CallsSheet, CandRows, CopyBtn, READY, SEATN, URL, bdeNum, bdeText, countOf, dayWord, fail, has, monthOf, seatCount, seatOwn, dmy, groupBy, medLine, nice, plus, readyOf, subjectOf, teamName, teamText, typedCount, typedLines } from './DayReport.jsx';

// THE REPORTS AS THE TEAMS SEND THEM TO SIR (founder 2026-12-10: "dept wise sir ki pampinche reports ichanu, vaallu regular ga sir ki adhe format lo
// pampistharu, same alage design cheyyi ... clumsy ga, messy ga undakudadu"): one clean sheet a team, the same headings in the same order as their
// WhatsApp message. Pressing a number shows the names behind it. Read only (pages/ats/DailyReports.jsx).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IV = [['Completed', null], ['Waiting', 'Waiting for feedback'], ['Selected', 'Selected'], ['Joined', 'Joined'], ['Rejected', 'Rejected'], ['On hold', 'On hold'], ['Did not attend', 'Did not attend'], ['Not yet held', 'Not yet held']];
const CAP = 8;
const n0 = (v) => Number(v || 0).toLocaleString('en-IN');

// EVERY NUMBER OPENS ITS DETAILS on the spot, in the same box as a dashboard number's (ListBox.jsx; founder 2026-12-11)
// "label ......... number" with its lines under it: lines = [[text, count | null]]
// edit = { v, own, on, more, onMore }: its team lead is typing over it - v typed, own TeamLink's own number, more = lines of details
const digits = (v) => v.replace(/\D/g, '').slice(0, 5);
const NumBox = ({ label, v, own, on }) => <input type="text" inputMode="numeric" className="rp-num" value={has(v) ? v : ''} placeholder={String(own)} aria-label={label} title={`TeamLink has ${own}. Leave it empty to keep that.`} onChange={(e) => on(digits(e.target.value))} />;
function Row({ label, n, lines = [], details = null, none, children = null, edit = null }) {
  const [more, setMore] = useState(false);
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, CAP);
  const names = details ? details.rows.length : 0;
  const area = edit && edit.onMore && <textarea className="rp-more-in" rows={2} value={edit.more || ''} placeholder="One per line, end with “- 3” for three" aria-label={`${label}: details`} onChange={(e) => edit.onMore(e.target.value)} />;
  return (
    <div className={`rp-row${n ? '' : ' rp-none'}`}>
      <div className="rp-top">
        <span>{label}</span>
        {/* the number opens its names while it is typed over too (founder 2026-12-11) */}
        <span className="rp-ed">{details ? <button type="button" className="rp-n" aria-expanded={open} title="Show the details" onClick={() => setOpen(!open)}>{n0(n)}</button> : <b className="rp-n">{n0(n)}</b>}{edit && <NumBox label={label} {...edit} />}</span>
      </div>
      {children}
      {edit && edit.onMore && (more || edit.more
        ? area
        : <button type="button" className="link-btn rp-more-btn" onClick={() => setMore(true)}>+ Add details</button>)}
      {shown.length > 0 && (
        <ul className="rp-lines">
          {shown.map(([t, c], i) => <li key={`${t}-${i}`}><span>{t}</span>{c ? <b>{c}</b> : null}</li>)}
        </ul>
      )}
      {lines.length > CAP && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show less' : `+${lines.length - CAP} more`}</button>}
      {open && (
        <ListBox title={label} details={details} lines={lines} none={none || (n ? 'The team lead typed this number. TeamLink has no names for it.' : undefined)} onClose={() => setOpen(false)}>
          {(n > names && names > 0) || area ? (
            <>
              {n > names && names > 0 && <div className="dr-soft">{`The number is ${n0(n)}. TeamLink has the names of ${n0(names)}.`}</div>}
              {area && !names && <div className="dr-soft">TeamLink has no names for this number.</div>}
              {area && <label className="dr-area"><span>Add what is not in TeamLink</span>{area}</label>}
            </>
          ) : null}
        </ListBox>
      )}
    </div>
  );
}
// the interviews of each college / hospital
function Interviews({ list, client, word, detailsOf, scheduled = false }) {
  const [open, setOpen] = useState(null); // { c, i }: the number that is opened (i = -1: all scheduled)
  if (!list.length) return null;
  const inCol = (c, i) => list.filter((x) => client(x) === c && (i < 0 || (IV[i][1] ? word(x) === IV[i][1] : !['Not yet held', 'Did not attend'].includes(word(x)))));
  const cell = (c, i, v) => (v ? <button type="button" className="rp-in" aria-expanded={!!open && open.c === c && open.i === i} title="Show the details" onClick={() => setOpen(open && open.c === c && open.i === i ? null : { c, i })}>{v}</button> : '–');
  const opened = open ? inCol(open.c, open.i) : [];
  const rows = groupBy(list, client).map(([c, l]) => ({ c, all: l.length, n: IV.map(([, k]) => l.filter((x) => (k ? word(x) === k : !['Not yet held', 'Did not attend'].includes(word(x)))).length) }));
  const cols = IV.map((_, i) => i).filter((i) => i < 2 || IV[i][0] === 'Selected' || IV[i][0] === 'Rejected' || rows.some((r) => r.n[i]));
  return (
    <>
    <div className="dr-scroll">
      <table className="rp-t">
        <thead><tr><th>Client</th>{scheduled && <th>Scheduled</th>}{cols.map((i) => <th key={i}>{IV[i][0]}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.c}><td>{r.c}</td>{scheduled && <td>{cell(r.c, -1, r.all)}</td>}{cols.map((i) => <td key={i} className={r.n[i] ? '' : 'dr-zero'}>{cell(r.c, i, r.n[i])}</td>)}</tr>)}</tbody>
      </table>
    </div>
    {open && opened.length > 0 && <ListBox title={`${open.c}: ${open.i < 0 ? 'Scheduled' : IV[open.i][0]}`} details={detailsOf(opened)} onClose={() => setOpen(null)} />}
    </>
  );
}
function Sheet({ title, sub, copy, onOpen, bar = null, children }) {
  return (
    <section className="rp">
      <header className="rp-head">
        <div>
          <h3>{onOpen ? <button type="button" className="rp-title" onClick={onOpen}>{title}</button> : title}</h3>
          {sub && <div className="dr-soft">{sub}</div>}
        </div>
        {(copy || bar) && <span className="dr-bar">{bar}{copy && <CopyBtn label="Copy" make={copy} />}</span>}
      </header>
      {children}
    </section>
  );
}
const tally = (list, f) => groupBy(list, f).map(([k, l]) => [k, l.length]).sort((a, b) => b[1] - a[1]);

// ---- a recruiting team: the message its team lead sends ------------------------------------------------------------------------------------------
// ctl = its team lead is typing (DayReport.jsx useTyped)
const editOf = (ctl, k, own, lines = false) => (ctl ? { v: (ctl.typed.ready || {})[k], own: own({ ...ctl.typed, ready: { ...ctl.typed.ready, [k]: '' } }), on: (v) => ctl.setReady(k, v), ...(lines ? { more: (ctl.typed.lines || {})[k], onMore: (v) => ctl.setLine(k, v) } : {}) } : null);
export function TeamSheet({ d, lead, onOpen, typed = d.typed, ctl = null }) {
  const edu = /education/i.test(d.team);
  const t = d.from < d.day ? '' : 'Today ';
  const month = MONTHS[+d.day.slice(5, 7) - 1];
  const of = (k) => d.items[k] || [];
  const n = (k) => countOf(d, typed, k);
  const extra = (k) => typedLines(typed.lines[k]).map((x) => [x, null]);
  const ed = (k) => editOf(ctl, k, (t2) => countOf(d, t2, k), true);
  const row = (k, label, by) => <Row key={k} label={label} n={n(k)} edit={ed(k)} lines={[...tally(of(k), by), ...extra(k)]} details={candDetails(of(k), { iv: /^iv/.test(k) })} />;
  const byClient = (x) => `${x.client}${x.visiting ? ' (Visiting)' : ''}`;
  const tomorrow = d.next === plus(d.day, 1) ? 'Tomorrow' : nice(d.next);
  return (
    <Sheet title={edu ? teamName(d) : `${d.team} Team Report`} sub={[dayWord(d), lead].filter(Boolean).join(' · ')} copy={() => teamText(d, typed)} onOpen={onOpen}>
      {edu ? (
        <>
          {row('interested', `${t}Total Team Interested`, subjectOf)}
          <Row label={`${t}Total Interviews`} n={n('ivDone')} edit={ed('ivDone')} lines={extra('ivDone')} details={candDetails(of('ivDone'), { iv: true })}>
            <Interviews list={of('ivDone')} client={(x) => x.client} word={(x) => x.iv} detailsOf={(l) => candDetails(l, { iv: true })} />
          </Row>
          {row('ivTom', `${tomorrow} Interviews Scheduled`, (x) => x.client)}
          {row('joined', `${t}Joinings`, byClient)}
        </>
      ) : (
        <>
          {row('white', `${t}Team White Start Interested`, medLine)}
          {row('interested', `${t}Team Interested`, medLine)}
          {row('shared', `${t}Profile Shared`, medLine)}
          {row('ivDone', `${t}Interviews Done`, medLine)}
          {row('ivTom', `${tomorrow} Interview Schedules`, medLine)}
          {row('joined', `${t}Joining`, medLine)}
          {row('onRoll', `${t}On Role`, medLine)}
          {row('visiting', `${t}Visiting`, medLine)}
        </>
      )}
      <Row label={`Till Now ${month} Joinings`} n={monthOf(d, typed)} edit={editOf(ctl, 'done', (t2) => monthOf(d, t2))} lines={tally(d.month, byClient)} details={candDetails(d.month)} />
    </Sheet>
  );
}

// ---- a recruiter's own report (founder 2026-12-11) -------------------------------------------------------------------------------------------------
const MINE = [['interested', 'Interested profiles added'], ['shared', 'Profiles shared'], ['ivDone', 'Interviews done'], ['ivTom', 'Interviews'], ['selected', 'Selected'], ['joined', 'Joined']];
const CONTACT = [['calls', 'Calls'], ['whatsapp', 'WhatsApp messages'], ['mails', 'Mails']];
const myLines = (d) => {
  const month = MONTHS[+d.day.slice(5, 7) - 1];
  const me = d.seats[0];
  return {
    me,
    counts: MINE.map(([k, l]) => [k === 'ivTom' ? `${d.next === plus(d.day, 1) ? 'Tomorrow' : nice(d.next)} interviews` : l, d.items[k] || [], k]),
    month: [`Till now ${month} joinings`, d.month],
    did: CONTACT.map(([k, l]) => [`${l} through TeamLink`, me.did[k]]),
  };
};
export function myText(d) {
  const x = myLines(d);
  return [`${d.lead} - report`, dayWord(d), '', ...x.counts.map(([l, v]) => `${l} - ${v.length}`), `${x.month[0]} - ${x.month[1].length}`, `Will joins - ${x.me.willJoin.length}`, `Processing profiles - ${x.me.processing.length}`, ...x.did.map(([l, n]) => `${l} - ${n}`)].join('\n');
}
export function MySheet({ d }) {
  const x = myLines(d);
  return (
    <div className="rp-page">
      <div className="rp-grid">
        <Sheet title="My report" sub={dayWord(d)} copy={() => myText(d)}>
          {x.counts.map(([l, v, k]) => <Row key={k} label={l} n={v.length} lines={tally(v, (c) => c.client)} details={candDetails(v, { iv: /^iv/.test(k) })} />)}
          <Row label={x.month[0]} n={x.month[1].length} lines={tally(x.month[1], (c) => c.client)} details={candDetails(x.month[1])} />
        </Sheet>
        <Sheet title="My contacts" sub="What went out from TeamLink in these days">
          {x.did.map(([l, n]) => <Row key={l} label={l} n={n} />)}
        </Sheet>
      </div>
      <Sheet title="My will joins and processing profiles">
        <div className="rp-row"><div className="dr dr-plain">
          <CandRows title="Will joins" list={x.me.willJoin} />
          <CandRows title="Processing profiles" list={x.me.processing} />
          {!x.me.willJoin.length && !x.me.processing.length && <div className="dr-soft">Nobody is in process.</div>}
        </div></div>
      </Sheet>
    </div>
  );
}

// each recruiter's own numbers (Green Start has its own tab, the calls their own sheet below; founder 2026-12-11)
function ByRecruiter({ d, typed, ctl = null }) {
  const [open, setOpen] = useState(null); // { id: a recruiter's | '' = all, key: the column }
  const mine = (k) => Object.assign((s) => seatCount(d, typed, k, s), { k });
  // what is behind a number: of the recruiters picked
  const items = (k) => (seats) => candDetails((d.items[k] || []).filter((x) => seats.some((s) => s.id === x.rid)), { iv: k === 'ivDone' });
  const flat = (k) => (seats) => candDetails(seats.flatMap((s) => s[k]), { note: true });
  const GROUPS = [
    ['Profiles', [['Interested', mine('interested'), items('interested')], ['Shared', mine('shared'), items('shared')], ['Interviews', mine('ivDone'), items('ivDone')], ['Joined', mine('joined'), items('joined')], ['Will join', mine('willJoin'), flat('willJoin')], ['Processing', mine('processing'), flat('processing')]]],
  ].map(([l, c]) => [l, c.map(([a, f, of]) => [a, f, { key: `${l}: ${a}`, of }])]);
  const cols = GROUPS.flatMap(([, c]) => c.map((x, i) => [x[0], x[1], i === 0, x[2]]));
  const num = (v, id, col) => <button type="button" className="rp-in" aria-expanded={!!open && open.id === id && open.key === col.key} title="Show the details" onClick={() => setOpen(open && open.id === id && open.key === col.key ? null : { id, key: col.key })}>{n0(v)}</button>;
  const col = open && cols.map((c) => c[3]).find((c) => c.key === open.key);
  const who = open && d.seats.find((x) => x.id === open.id);
  return (
    <Sheet title="Recruiter wise">
      <div className="dr-scroll">
        <table className="rp-t rp-wide">
          <thead>
            <tr><th>Recruiter</th>{cols.map(([l, , first], i) => <th key={i} className={first ? 'rp-first' : ''}>{l}</th>)}</tr>
          </thead>
          <tbody>
            {d.seats.map((s) => <tr key={s.id}><td className="dr-nw">{s.name}{s.label !== s.name && <span className="dr-soft"> {s.label}</span>}</td>{cols.map(([, f, first, c]) => { const v = f(s);
              if (ctl) return <td key={c.key} className={first ? 'rp-first' : ''}><span className="rp-ed">{v ? num(v, s.id, c) : <span className="dr-zero">–</span>}<NumBox label={`${s.name}: ${c.key}`} v={(typed.work[s.id] || {})[SEATN[f.k]]} own={seatOwn(d, f.k, s)} on={(x) => ctl.setWork(s.id, SEATN[f.k], x)} /></span></td>;
              return <td key={c.key} className={`${first ? 'rp-first' : ''}${v ? '' : ' dr-zero'}`}>{v ? num(v, s.id, c) : '–'}</td>; })}</tr>)}
          </tbody>
          <tfoot><tr><td>Total</td>{cols.map(([, f, first, c]) => { const v = d.seats.reduce((a, s) => a + f(s), 0); return <td key={c.key} className={first ? 'rp-first' : ''}>{v ? num(v, '', c) : n0(v)}</td>; })}</tr></tfoot>
        </table>
      </div>
      {col && <ListBox title={`${who ? who.name : 'All recruiters'} · ${col.key}`} details={col.of(who ? [who] : d.seats)} onClose={() => setOpen(null)} />}
    </Sheet>
  );
}
function Work({ d }) {
  const seats = d.seats.filter((s) => { const w = d.typed.work[s.id] || {}; return w.first || w.second || w.next || w.firstCount || w.secondCount; });
  const part = (title, text, count) => (typedLines(text).length || count ? (
    <div><b>{title}</b><ul className="rp-dots">{typedLines(text).map((x, i) => <li key={i}>{x.replace(/^[-•]\s*/, '')}</li>)}</ul>{count ? <div className="dr-soft">Total count: {count}</div> : null}</div>
  ) : null);
  return (
    <Sheet title="Work done today" sub={seats.length ? '' : 'The team lead has not typed it yet.'}>
      {seats.map((s) => {
        const w = d.typed.work[s.id];
        return <div key={s.id} className="rp-row"><div className="rp-top"><span>{s.label} · {s.name}</span></div><div className="dr-3 rp-work">{part('First session', w.first, w.firstCount)}{part('Second session', w.second, w.secondCount)}{part('Tomorrow', w.next)}</div></div>;
      })}
    </Sheet>
  );
}
// everything of one team, on one page
export function TeamFull({ d, lead, ctl = null }) {
  const edu = /education/i.test(d.team);
  const [open, setOpen] = useState('');
  const cards = d.seats.flatMap((x) => [...x.willJoin, ...x.processing]);
  const [ed, setEd] = useState(false); // the team lead's "Edit numbers"
  const typed = ctl ? ctl.typed : d.typed;
  const on = ctl && ed ? ctl : null;
  const done = async () => { if (!ctl.dirty || await ctl.save()) setEd(false); };
  return (
    <form className="rp-page" onSubmit={(e) => { e.preventDefault(); if (on) done(); }}>
      {ctl && (
        <div className={`rp-edit${ed ? ' is-on' : ''}`}>
          {!ed ? <button key="edit" type="button" className="btn btn-primary" onClick={() => setEd(true)}>Edit numbers</button> : (
            <>
              <button key="save" type="submit" className="btn btn-primary">Save</button>
              <button key="cancel" type="button" className="btn" onClick={() => { ctl.reset(); setEd(false); }}>Cancel</button>
            </>
          )}
          <span className="dr-soft">{ed ? 'The grey number is TeamLink’s own. Type over any number that is different, then press Save.' : 'Press Edit numbers to type your team’s numbers.'}</span>
          {ctl.msg && <span className={ctl.msg === 'Saved' ? 'dr-ok' : 'dr-bad'} role="status">{ctl.msg}</span>}
        </div>
      )}
      <div className={edu ? 'rp-grid' : ''}>
        <TeamSheet d={d} lead={lead} typed={typed} ctl={on} />
        {edu && (
          <Sheet title="Joinings and will joins">
            {READY.filter(([, l]) => !/^Immediate/.test(l)).map(([k, l]) => <Row key={k} label={l} n={readyOf(d, typed, k)} edit={editOf(on, k, (t2) => readyOf(d, t2, k))} details={candDetails(k === 'done' ? d.month : cards.filter((x) => ((d.readyIds || {})[k] || []).includes(x.id)), { note: true })} none="No names in TeamLink for this number." />)}
          </Sheet>
        )}
      </div>
      <ByRecruiter d={d} typed={typed} ctl={on} />
      <Sheet title="Calls" sub="The numbers the team lead types"><div className="rp-row"><div className="dr dr-plain"><CallsSheet d={d} typed={typed} setWork={on ? on.setWork : null} /></div></div></Sheet>
      <Sheet title="Will joins and processing profiles" sub="Press a recruiter to see the candidates with their details and notes">
        {d.seats.map((s) => {
          const more = typedLines((d.typed.work[s.id] || {}).cands);
          const any = s.willJoin.length + s.processing.length + more.length;
          return (
            <div key={s.id} className={`rp-row${any ? '' : ' rp-none'}`}>
              <button type="button" className="rp-top rp-fold" aria-expanded={open === s.id} disabled={!any} onClick={() => setOpen(open === s.id ? '' : s.id)}>
                <span>{s.label} · {s.name}</span>
                <span className="rp-two">Will joins <b>{s.willJoin.length}</b> &nbsp; Processing <b>{s.processing.length}</b></span>
              </button>
              {open === s.id && (
                <ListBox title={`${s.name}: will joins and processing profiles`} details={candDetails([...s.willJoin, ...s.processing], { note: true })} onClose={() => setOpen('')}>
                  {more.length > 0 && more.map((x, k) => <div key={k}>{x}</div>)}
                </ListBox>
              )}
            </div>
          );
        })}
      </Sheet>
      {!edu && <Work d={d} />}
    </form>
  );
}

// ---- the BDE team: one sheet a department ---------------------------------------------------------------------------------------------------------
export function BdeSheets({ d, onOpen, onSaved = null, onDirty = () => {} }) {
  return groupBy(d.team.filter((p) => ['Education', 'Medical', 'Manufacturing'].includes(p.dept)), (p) => p.dept)
    .map(([dept, ps]) => <BdeSheet key={dept} d={d} dept={dept} ps={ps} onOpen={onOpen} onSaved={onSaved} onDirty={onDirty} />);
}
// onSaved = it is the BDE team lead's own, of one day: "Edit numbers"
function BdeSheet({ d, dept, ps, onOpen, onSaved, onDirty }) {
  const known = new Set(d.team.map((p) => p.id));
  const one = d.from === d.to;
  const t = one ? 'Today ' : 'Total ';
  const [vals, setVals] = useState(null); // null = not editing | { what is typed now }
  const [msg, setMsg] = useState('');
  const open = () => { setMsg(''); setVals({}); };
  const shut = () => { setVals(null); onDirty(false); };
  const save = async () => {
    try { if (Object.keys(vals).length) await api.put(URL, { what: 'bdenum', day: d.from, dept, nums: vals }); shut(); onSaved(); } catch (e) { setMsg(fail(e, 'It could not be saved.')); }
  };
  const was = (k) => (((d.nums || {})[d.from] || {})[dept] || {})[k];
  const N = (k, l, f) => {
    if (!vals) return { n: bdeNum(d, dept, k, l, f) };
    const v = vals[k] !== undefined ? vals[k] : was(k);
    return { n: has(v) ? +v : l.length, edit: { v, own: l.length, on: (x) => { setVals({ ...vals, [k]: x }); onDirty(true); } } };
  };
  const bar = !onSaved ? null : vals
    ? <><button type="button" className="btn btn-sm btn-primary" onClick={save}>Save</button><button type="button" className="btn btn-sm" onClick={shut}>Cancel</button>{msg && <span className="dr-bad">{msg}</span>}</>
    : <button type="button" className="btn btn-sm btn-primary" onClick={open}>Edit numbers</button>;
    const ids = new Set(ps.map((p) => p.id));
    const mine = (x) => ids.has(x.b) || (!known.has(x.b) && x.dept === dept);
    const it = (m) => d.items.filter((x) => x.m === m && mine(x));
    const sum = (k) => d.typed.filter((x) => ids.has(x.b)).reduce((a, x) => a + x[k], 0);
    const nameOf = (id) => (d.team.find((p) => p.id === id) || {}).name || '';
    const agrDetails = (l) => ({ head: ['Client', 'BDE', 'Status', 'Since', 'Note'], rows: l.map((a) => ({ key: a.id, cells: [{ text: a.name, to: a.clientId ? `/clients/${a.clientId}` : null, small: a.via ? `through ${a.via}` : '' }, nameOf(a.b), pill(a.status), a.statusOn ? dmy(a.statusOn) : '', a.note] })) });
    const yes = (via) => d.agreements.filter((a) => mine(a) && a.status === 'Interested' && (via === 'Mail' ? a.via === 'Mail' : a.via !== 'Mail') && a.statusOn >= d.from && a.statusOn <= d.to);
    const yesLines = (l) => l.map((a) => [`${a.name}${a.note ? ` - ${a.note}` : ''}`, null]);
    const proc = d.agreements.filter((a) => mine(a) && ['Interested', 'On process'].includes(a.status));
    const procLine = (a) => `${a.name} - ${a.status}, ${a.days} ${a.days === 1 ? 'day' : 'days'}${a.expectedOn ? `, expected ${nice(a.expectedOn)}` : ''}`;
    const [agr, req, iv, sel, rej, join, mail, wa] = [it('agr'), it('req'), it('iv'), it('sel'), it('rej'), it('join'), yes('Mail'), yes('WhatsApp')];
    const wait = iv.filter((x) => x.n === 'Waiting for feedback');
    const ivD = (l) => ({ head: ['Candidate', 'Requirement', 'Client', 'BDE', 'Status', 'Date'], rows: l.map((x) => ({ cells: [{ text: x.t, to: x.to }, x.s, x.c, nameOf(x.b), pill(x.n), dmy(x.d)] })) });
    const stepD = (l) => ({ head: ['Candidate', 'Requirement', 'Client', 'BDE', 'Note', 'Date'], rows: l.map((x) => ({ cells: [{ text: x.t, to: x.to }, x.s, x.c, nameOf(x.b), x.n, dmy(x.d)] })) });
    const reqD = (l) => ({ head: ['Requirement', 'Client', 'BDE', 'Status', 'Date'], rows: l.map((x) => ({ cells: [{ text: x.t, to: x.to }, x.c, nameOf(x.b), pill(x.n), dmy(x.d)] })) });
    const signD = (l) => ({ head: ['Client', 'BDE', 'Status', 'Date'], rows: l.map((x) => ({ cells: [{ text: x.t, to: x.to }, nameOf(x.b), pill(x.n), dmy(x.d)] })) });
    // what the team lead types: who, on which day, how many
    const typedD = (k, l) => ({ head: ['BDE', 'Date', l], rows: d.typed.filter((x) => ids.has(x.b) && x[k]).map((x) => ({ key: `${x.b}-${x.d}`, cells: [nameOf(x.b), dmy(x.d), n0(x[k])] })) });
    const untyped = 'Nothing is typed for these days yet (Calls and details shared).';
    return (
      <Sheet bar={bar} title={`${dept} Team Report (BDE)`} sub={`${one ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`} · ${ps.map((p) => p.name).join(', ')}`} copy={() => bdeText(d, ps)} onOpen={onOpen}>
        <Row label={`${t}Agreement`} {...N('agr', agr)} lines={agr.map((x) => [x.t, null])} details={signD(agr)} />
        <Row label="Agreements on process" {...N('proc', proc)} lines={proc.map((a) => [procLine(a), null])} details={agrDetails(proc)} none="No agreement is on process." />
        <Row label={`${t}Requirements`} {...N('req', req)} lines={tally(req, (x) => x.c)} details={reqD(req)} />
        <Row label="Total Interview" {...N('iv', iv)} details={ivD(iv)}><Interviews list={iv} client={(x) => x.c} word={(x) => x.n} detailsOf={ivD} scheduled /></Row>
        <Row label="Waiting for feedback" {...N('wait', wait)} details={ivD(wait)} />
        <Row label="Selected" {...N('sel', sel)} details={stepD(sel)} />
        <Row label="Rejected" {...N('rej', rej)} details={stepD(rej)} />
        <Row label="Shared Details through Mail" n={sum('mail')} details={typedD('mail', 'Mails')} none={untyped} />
        <Row label="Interested through Mail" {...N('mailYes', mail, (a) => a.statusOn)} lines={yesLines(mail)} details={agrDetails(mail)} />
        <Row label="Shared Details through WhatsApp" n={sum('wa')} details={typedD('wa', 'WhatsApp')} none={untyped} />
        <Row label="Interested through WhatsApp" {...N('waYes', wa, (a) => a.statusOn)} lines={yesLines(wa)} details={agrDetails(wa)} />
        <Row label={`${t}Joining`} {...N('join', join)} lines={tally(join, (x) => x.c)} details={stepD(join)} />
        <Row label="Calls Done" n={sum('calls')} details={typedD('calls', 'Calls')} none={untyped} />
      </Sheet>
    );
}
