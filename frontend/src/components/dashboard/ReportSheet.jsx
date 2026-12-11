import { useState } from 'react';
import ListBox, { candDetails, pill } from './ListBox.jsx';
import { CandRows, CopyBtn, READY, bdeText, dayWord, dmy, groupBy, medLine, nice, plus, readyOf, subjectOf, teamName, teamText, typedCount, typedLines } from './DayReport.jsx';

// THE REPORTS AS THE TEAMS SEND THEM TO SIR (founder 2026-12-10: "dept wise sir ki pampinche reports ichanu, vaallu regular ga sir ki adhe format lo
// pampistharu, same alage design cheyyi ... clumsy ga, messy ga undakudadu"): one clean sheet a team, the same headings in the same order as their
// WhatsApp message. Pressing a number shows the names behind it. Read only (pages/ats/DailyReports.jsx).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IV = [['Completed', null], ['Waiting', 'Waiting for feedback'], ['Selected', 'Selected'], ['Joined', 'Joined'], ['Rejected', 'Rejected'], ['On hold', 'On hold'], ['Did not attend', 'Did not attend'], ['Not yet held', 'Not yet held']];
const CAP = 8;
const n0 = (v) => Number(v || 0).toLocaleString('en-IN');

// EVERY NUMBER OPENS ITS DETAILS on the spot, in the same box as a dashboard number's (ListBox.jsx; founder 2026-12-11)
// "label ......... number" with its lines under it: lines = [[text, count | null]]
function Row({ label, n, lines = [], details = null, none, children = null }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, CAP);
  return (
    <div className={`rp-row${n ? '' : ' rp-none'}`}>
      <div className="rp-top">
        <span>{label}</span>
        {details ? <button type="button" className="rp-n" aria-expanded={open} title="Show the details" onClick={() => setOpen(!open)}>{n0(n)}</button> : <b className="rp-n">{n0(n)}</b>}
      </div>
      {children}
      {shown.length > 0 && (
        <ul className="rp-lines">
          {shown.map(([t, c], i) => <li key={`${t}-${i}`}><span>{t}</span>{c ? <b>{c}</b> : null}</li>)}
        </ul>
      )}
      {lines.length > CAP && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show less' : `+${lines.length - CAP} more`}</button>}
      {open && <ListBox title={label} details={details} lines={lines} none={none} onClose={() => setOpen(false)} />}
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
function Sheet({ title, sub, copy, onOpen, children }) {
  return (
    <section className="rp">
      <header className="rp-head">
        <div>
          <h3>{onOpen ? <button type="button" className="rp-title" onClick={onOpen}>{title}</button> : title}</h3>
          {sub && <div className="dr-soft">{sub}</div>}
        </div>
        {copy && <CopyBtn label="Copy" make={copy} />}
      </header>
      {children}
    </section>
  );
}
const tally = (list, f) => groupBy(list, f).map(([k, l]) => [k, l.length]).sort((a, b) => b[1] - a[1]);

// ---- a recruiting team: the message its team lead sends ------------------------------------------------------------------------------------------
export function TeamSheet({ d, lead, onOpen }) {
  const { typed } = d;
  const edu = /education/i.test(d.team);
  const t = d.from < d.day ? '' : 'Today ';
  const month = MONTHS[+d.day.slice(5, 7) - 1];
  const of = (k) => d.items[k] || [];
  const n = (k) => of(k).length + typedCount(typed.lines[k]);
  const extra = (k) => typedLines(typed.lines[k]).map((x) => [x, null]);
  const row = (k, label, by) => <Row key={k} label={label} n={n(k)} lines={[...tally(of(k), by), ...extra(k)]} details={candDetails(of(k), { iv: /^iv/.test(k) })} />;
  const byClient = (x) => `${x.client}${x.visiting ? ' (Visiting)' : ''}`;
  const tomorrow = d.next === plus(d.day, 1) ? 'Tomorrow' : nice(d.next);
  return (
    <Sheet title={edu ? teamName(d) : `${d.team} Team Report`} sub={[dayWord(d), lead].filter(Boolean).join(' · ')} copy={() => teamText(d, typed)} onOpen={onOpen}>
      {edu ? (
        <>
          {row('interested', `${t}Total Team Interested`, subjectOf)}
          <Row label={`${t}Total Interviews`} n={n('ivDone')} lines={extra('ivDone')} details={candDetails(of('ivDone'), { iv: true })}>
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
      <Row label={`Till Now ${month} Joinings`} n={d.month.length} lines={tally(d.month, byClient)} details={candDetails(d.month)} />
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

// each recruiter's own numbers: the profiles, Green Start (gs = its report's people) and the calls the team lead typed
const SAID = { yes: 'Interested', no: 'Not interested', other: 'Wrote back' };
const timeOf = (ms) => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
function ByRecruiter({ d, gs }) {
  const [open, setOpen] = useState(null); // { id: a recruiter's | '' = all, key: the column }
  const g = new Map(((gs && gs.people) || []).map((p) => [p.id, p]));
  const lists = (gs && gs.lists) || { people: [], promos: [] };
  const mine = (k) => (s) => (d.items[k] || []).filter((x) => x.rid === s.id).length;
  const w = (k) => (s) => +((d.typed.work[s.id] || {})[k]) || 0;
  const gsOf = (k) => (s) => (g.get(s.id) || {})[k] || 0;
  // what is behind a number: of the recruiters picked
  const items = (k) => (seats) => candDetails((d.items[k] || []).filter((x) => seats.some((s) => s.id === x.rid)), { iv: k === 'ivDone' });
  const people = (f) => (seats) => ({
    head: ['Name', 'Mobile', 'Recruiter', 'What they wrote', 'Status', 'Wrote on', 'Our reply'],
    rows: lists.people.filter((x) => seats.some((s) => s.id === x.b) && f(x)).map((x) => ({ key: x.id, cells: [x.name, x.phone, x.by, x.words, pill(SAID[x.said] || ''), timeOf(x.at), x.answeredAt ? timeOf(x.answeredAt) : pill('Waiting')] })),
  });
  const promos = (seats) => {
    const names = new Set(seats.map((s) => (g.get(s.id) || {}).name).filter(Boolean));
    return { head: ['Promotion', 'Recruiter', 'Date', 'Data', 'Sent', 'Delivered', 'Read'], rows: lists.promos.filter((x) => names.has(x.by)).map((x) => ({ key: x.id, cells: [{ text: x.name, small: x.why }, x.by, nice(x.d), ...['data', 'sent', 'delivered', 'read'].map((k) => n0(x[k]))] })) };
  };
  const calls = (seats) => ({
    head: ['Recruiter', 'Total', 'Connected', 'Not connected', 'Interested', 'Not interested'],
    rows: seats.filter((s) => w('calls')(s) || w('conn')(s) || w('cInt')(s)).map((s) => ({ key: s.id, cells: [s.name, ...['calls', 'conn', 'noconn', 'cInt', 'cNot'].map((k) => n0(w(k)(s)))] })),
  });
  const flat = (k) => (seats) => candDetails(seats.flatMap((s) => s[k]), { note: true });
  const GROUPS = [
    ['Profiles', [['Interested', mine('interested'), items('interested')], ['Shared', mine('shared'), items('shared')], ['Interviews', mine('ivDone'), items('ivDone')], ['Joined', mine('joined'), items('joined')], ['Will join', (s) => s.willJoin.length, flat('willJoin')], ['Processing', (s) => s.processing.length, flat('processing')]]],
    ['Green Start', [['Promotions', gsOf('promos'), promos], ['Responses', gsOf('responses'), people(() => true)], ['Replies given', gsOf('answered'), people((x) => x.answeredAt)], ['Waiting', gsOf('waiting'), people((x) => !x.answeredAt)], ['Interested', gsOf('yes'), people((x) => x.said === 'yes')], ['Not interested', gsOf('no'), people((x) => x.said === 'no')]]],
    ['Calls', [['Total', w('calls'), calls], ['Connected', w('conn'), calls], ['Interested', w('cInt'), calls]]],
  ].map(([l, c]) => [l, c.map(([a, f, of]) => [a, f, { key: `${l}: ${a}`, of }])]);
  const cols = GROUPS.flatMap(([, c]) => c.map((x, i) => [x[0], x[1], i === 0, x[2]]));
  const num = (v, id, col) => <button type="button" className="rp-in" aria-expanded={!!open && open.id === id && open.key === col.key} title="Show the details" onClick={() => setOpen(open && open.id === id && open.key === col.key ? null : { id, key: col.key })}>{n0(v)}</button>;
  const col = open && cols.map((c) => c[3]).find((c) => c.key === open.key);
  const who = open && d.seats.find((x) => x.id === open.id);
  return (
    <Sheet title="Recruiter wise" sub={gs && gs.reading ? 'Green Start is still being read; its numbers are going up.' : 'Calls are the numbers the team lead types.'}>
      <div className="dr-scroll">
        <table className="rp-t rp-wide">
          <thead>
            <tr><th />{GROUPS.map(([l, c]) => <th key={l} colSpan={c.length} className="rp-group">{l}</th>)}</tr>
            <tr><th>Recruiter</th>{cols.map(([l, , first], i) => <th key={i} className={first ? 'rp-first' : ''}>{l}</th>)}</tr>
          </thead>
          <tbody>
            {d.seats.map((s) => <tr key={s.id}><td className="dr-nw">{s.name}{s.label !== s.name && <span className="dr-soft"> {s.label}</span>}</td>{cols.map(([, f, first, c]) => { const v = f(s); return <td key={c.key} className={`${first ? 'rp-first' : ''}${v ? '' : ' dr-zero'}`}>{v ? num(v, s.id, c) : '–'}</td>; })}</tr>)}
          </tbody>
          <tfoot><tr><td>Total</td>{cols.map(([, f, first, c]) => { const v = d.seats.reduce((a, s) => a + f(s), 0); return <td key={c.key} className={first ? 'rp-first' : ''}>{v ? num(v, '', c) : 0}</td>; })}</tr></tfoot>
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
export function TeamFull({ d, lead, gs }) {
  const edu = /education/i.test(d.team);
  const [open, setOpen] = useState('');
  const cards = d.seats.flatMap((x) => [...x.willJoin, ...x.processing]);
  return (
    <div className="rp-page">
      <div className={edu ? 'rp-grid' : ''}>
        <TeamSheet d={d} lead={lead} />
        {edu && (
          <Sheet title="Immediate profiles" sub="Will joins and the people who can join at once">
            {READY.map(([k, l]) => <Row key={k} label={l.replace(/^Immediate: /, 'Immediate, ')} n={readyOf(d, d.typed, k)} details={candDetails(k === 'done' ? d.month : cards.filter((x) => ((d.readyIds || {})[k] || []).includes(x.id)), { note: true })} none="No names in TeamLink for this number." />)}
          </Sheet>
        )}
      </div>
      <ByRecruiter d={d} gs={gs} />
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
    </div>
  );
}

// ---- the BDE team: one sheet a department ---------------------------------------------------------------------------------------------------------
export function BdeSheets({ d, onOpen }) {
  const known = new Set(d.team.map((p) => p.id));
  const one = d.from === d.to;
  const t = one ? 'Today ' : 'Total ';
  return groupBy(d.team.filter((p) => ['Education', 'Medical', 'Manufacturing'].includes(p.dept)), (p) => p.dept).map(([dept, ps]) => {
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
      <Sheet key={dept} title={`${dept} Team Report (BDE)`} sub={`${one ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`} · ${ps.map((p) => p.name).join(', ')}`} copy={() => bdeText(d, ps)} onOpen={onOpen}>
        <Row label={`${t}Agreement`} n={agr.length} lines={agr.map((x) => [x.t, null])} details={signD(agr)} />
        <Row label="Agreements on process" n={proc.length} lines={proc.map((a) => [procLine(a), null])} details={agrDetails(proc)} none="No agreement is on process." />
        <Row label={`${t}Requirements`} n={req.length} lines={tally(req, (x) => x.c)} details={reqD(req)} />
        <Row label="Total Interview" n={iv.length} details={ivD(iv)}><Interviews list={iv} client={(x) => x.c} word={(x) => x.n} detailsOf={ivD} scheduled /></Row>
        <Row label="Waiting for feedback" n={wait.length} details={ivD(wait)} />
        <Row label="Selected" n={sel.length} details={stepD(sel)} />
        <Row label="Rejected" n={rej.length} details={stepD(rej)} />
        <Row label="Shared Details through Mail" n={sum('mail')} details={typedD('mail', 'Mails')} none={untyped} />
        <Row label="Interested through Mail" n={mail.length} lines={yesLines(mail)} details={agrDetails(mail)} />
        <Row label="Shared Details through WhatsApp" n={sum('wa')} details={typedD('wa', 'WhatsApp')} none={untyped} />
        <Row label="Interested through WhatsApp" n={wa.length} lines={yesLines(wa)} details={agrDetails(wa)} />
        <Row label={`${t}Joining`} n={join.length} lines={tally(join, (x) => x.c)} details={stepD(join)} />
        <Row label="Calls Done" n={sum('calls')} details={typedD('calls', 'Calls')} none={untyped} />
      </Sheet>
    );
  });
}
