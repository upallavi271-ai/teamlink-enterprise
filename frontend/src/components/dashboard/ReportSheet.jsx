import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CandRows, CopyBtn, READY, bdeText, dayWord, dmy, groupBy, medLine, nice, plus, readyOf, subjectOf, teamName, teamText, typedCount, typedLines } from './DayReport.jsx';

// THE REPORTS AS THE TEAMS SEND THEM TO SIR (founder 2026-12-10: "dept wise sir ki pampinche reports ichanu, vaallu regular ga sir ki adhe format lo
// pampistharu, same alage design cheyyi ... clumsy ga, messy ga undakudadu"): one clean sheet a team, the same headings in the same order as their
// WhatsApp message. Pressing a number shows the names behind it. Read only (pages/ats/DailyReports.jsx).
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const IV = [['Completed', null], ['Waiting', 'Waiting for feedback'], ['Selected', 'Selected'], ['Joined', 'Joined'], ['Rejected', 'Rejected'], ['On hold', 'On hold'], ['Did not attend', 'Did not attend'], ['Not yet held', 'Not yet held']];
const CAP = 8;
const n0 = (v) => Number(v || 0).toLocaleString('en-IN');

// "label ......... number" with its lines under it: lines = [[text, count | null]], people = the names behind the number
function Row({ label, n, lines = [], people = null, children = null }) {
  const [open, setOpen] = useState(false);
  const [all, setAll] = useState(false);
  const shown = all ? lines : lines.slice(0, CAP);
  const may = !!people && people.length > 0;
  return (
    <div className={`rp-row${n ? '' : ' rp-none'}`}>
      <div className="rp-top">
        <span>{label}</span>
        {may ? <button type="button" className="rp-n" aria-expanded={open} title="Show the names" onClick={() => setOpen(!open)}>{n0(n)}</button> : <b className="rp-n">{n0(n)}</b>}
      </div>
      {children}
      {shown.length > 0 && (
        <ul className="rp-lines">
          {shown.map(([t, c], i) => <li key={`${t}-${i}`}><span>{t}</span>{c ? <b>{c}</b> : null}</li>)}
        </ul>
      )}
      {lines.length > CAP && <button type="button" className="link-btn" onClick={() => setAll(!all)}>{all ? 'Show less' : `+${lines.length - CAP} more`}</button>}
      {open && may && (
        <ol className="rp-names">
          {people.map((x, i) => (
            <li key={x.id || `${x.to}-${i}`}>
              {x.to ? <Link to={x.to}>{x.name}</Link> : <b>{x.name}</b>}
              <span>{x.sub}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
// the interviews of each college / hospital
function Interviews({ list, client, word, scheduled = false }) {
  if (!list.length) return null;
  const rows = groupBy(list, client).map(([c, l]) => ({ c, all: l.length, n: IV.map(([, k]) => l.filter((x) => (k ? word(x) === k : !['Not yet held', 'Did not attend'].includes(word(x)))).length) }));
  const cols = IV.map((_, i) => i).filter((i) => i < 2 || IV[i][0] === 'Selected' || IV[i][0] === 'Rejected' || rows.some((r) => r.n[i]));
  return (
    <div className="dr-scroll">
      <table className="rp-t">
        <thead><tr><th>Client</th>{scheduled && <th>Scheduled</th>}{cols.map((i) => <th key={i}>{IV[i][0]}</th>)}</tr></thead>
        <tbody>{rows.map((r) => <tr key={r.c}><td>{r.c}</td>{scheduled && <td>{r.all}</td>}{cols.map((i) => <td key={i} className={r.n[i] ? '' : 'dr-zero'}>{r.n[i] || '–'}</td>)}</tr>)}</tbody>
      </table>
    </div>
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
const cand = (x) => ({ id: x.id, name: x.name, to: `/candidates/${x.candidateId}`, sub: [x.client, x.by, x.step].filter(Boolean).join(' · ') });

// ---- a recruiting team: the message its team lead sends ------------------------------------------------------------------------------------------
export function TeamSheet({ d, lead, onOpen }) {
  const { typed } = d;
  const edu = /education/i.test(d.team);
  const t = d.from < d.day ? '' : 'Today ';
  const month = MONTHS[+d.day.slice(5, 7) - 1];
  const of = (k) => d.items[k] || [];
  const n = (k) => of(k).length + typedCount(typed.lines[k]);
  const extra = (k) => typedLines(typed.lines[k]).map((x) => [x, null]);
  const row = (k, label, by) => <Row key={k} label={label} n={n(k)} lines={[...tally(of(k), by), ...extra(k)]} people={of(k).map(cand)} />;
  const byClient = (x) => `${x.client}${x.visiting ? ' (Visiting)' : ''}`;
  const tomorrow = d.next === plus(d.day, 1) ? 'Tomorrow' : nice(d.next);
  return (
    <Sheet title={edu ? teamName(d) : `${d.team} Team Report`} sub={[dayWord(d), lead].filter(Boolean).join(' · ')} copy={() => teamText(d, typed)} onOpen={onOpen}>
      {edu ? (
        <>
          {row('interested', `${t}Total Team Interested`, subjectOf)}
          <Row label={`${t}Total Interviews`} n={n('ivDone')} lines={extra('ivDone')} people={of('ivDone').map((x) => ({ ...cand(x), sub: [x.client, x.by, x.iv].filter(Boolean).join(' · ') }))}>
            <Interviews list={of('ivDone')} client={(x) => x.client} word={(x) => x.iv} />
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
      <Row label={`Till Now ${month} Joinings`} n={d.month.length} lines={tally(d.month, byClient)} people={d.month.map(cand)} />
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
  const sub = (c) => ({ id: c.id, name: c.name, to: `/candidates/${c.candidateId}`, sub: [c.client, c.job, c.step].filter(Boolean).join(' · ') });
  return (
    <div className="rp-page">
      <div className="rp-grid">
        <Sheet title="My report" sub={dayWord(d)} copy={() => myText(d)}>
          {x.counts.map(([l, v, k]) => <Row key={k} label={l} n={v.length} lines={tally(v, (c) => c.client)} people={v.map(sub)} />)}
          <Row label={x.month[0]} n={x.month[1].length} lines={tally(x.month[1], (c) => c.client)} people={x.month[1].map(sub)} />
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
function ByRecruiter({ d, gs }) {
  const g = new Map(((gs && gs.people) || []).map((p) => [p.id, p]));
  const mine = (k) => (s) => (d.items[k] || []).filter((x) => x.rid === s.id).length;
  const w = (k) => (s) => +((d.typed.work[s.id] || {})[k]) || 0;
  const gsOf = (k) => (s) => (g.get(s.id) || {})[k] || 0;
  const GROUPS = [
    ['Profiles', [['Interested', mine('interested')], ['Shared', mine('shared')], ['Interviews', mine('ivDone')], ['Joined', mine('joined')], ['Will join', (s) => s.willJoin.length], ['Processing', (s) => s.processing.length]]],
    ['Green Start', [['Promotions', gsOf('promos')], ['Responses', gsOf('responses')], ['Replies given', gsOf('answered')], ['Waiting', gsOf('waiting')], ['Interested', gsOf('yes')], ['Not interested', gsOf('no')]]],
    ['Calls', [['Total', w('calls')], ['Connected', w('conn')], ['Interested', w('cInt')]]],
  ];
  const cols = GROUPS.flatMap(([, c]) => c.map((x, i) => [...x, i === 0]));
  return (
    <Sheet title="Recruiter wise" sub={gs && gs.reading ? 'Green Start is still being read; its numbers are going up.' : 'Calls are the numbers the team lead types.'}>
      <div className="dr-scroll">
        <table className="rp-t rp-wide">
          <thead>
            <tr><th />{GROUPS.map(([l, c]) => <th key={l} colSpan={c.length} className="rp-group">{l}</th>)}</tr>
            <tr><th>Recruiter</th>{cols.map(([l, , first], i) => <th key={i} className={first ? 'rp-first' : ''}>{l}</th>)}</tr>
          </thead>
          <tbody>
            {d.seats.map((s) => <tr key={s.id}><td className="dr-nw">{s.name}{s.label !== s.name && <span className="dr-soft"> {s.label}</span>}</td>{cols.map(([, f, first], i) => { const v = f(s); return <td key={i} className={`${first ? 'rp-first' : ''}${v ? '' : ' dr-zero'}`}>{v ? n0(v) : '–'}</td>; })}</tr>)}
          </tbody>
          <tfoot><tr><td>Total</td>{cols.map(([, f, first], i) => <td key={i} className={first ? 'rp-first' : ''}>{n0(d.seats.reduce((a, s) => a + f(s), 0))}</td>)}</tr></tfoot>
        </table>
      </div>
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
  return (
    <div className="rp-page">
      <div className={edu ? 'rp-grid' : ''}>
        <TeamSheet d={d} lead={lead} />
        {edu && (
          <Sheet title="Immediate profiles" sub="Will joins and the people who can join at once">
            {READY.map(([k, l]) => <Row key={k} label={l.replace(/^Immediate: /, 'Immediate, ')} n={readyOf(d, d.typed, k)} />)}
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
                <div className="dr dr-plain">
                  <CandRows title="Will joins" list={s.willJoin} />
                  <CandRows title="Processing profiles" list={s.processing} />
                  {more.map((x, i) => <div key={i}>{x}</div>)}
                </div>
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
    const yes = (via) => d.agreements.filter((a) => mine(a) && a.status === 'Interested' && (via === 'Mail' ? a.via === 'Mail' : a.via !== 'Mail') && a.statusOn >= d.from && a.statusOn <= d.to).map((a) => [`${a.name}${a.note ? ` - ${a.note}` : ''}`, null]);
    const proc = d.agreements.filter((a) => mine(a) && ['Interested', 'On process'].includes(a.status)).map((a) => [`${a.name} - ${a.status}, ${a.days} ${a.days === 1 ? 'day' : 'days'}${a.expectedOn ? `, expected ${nice(a.expectedOn)}` : ''}`, null]);
    const [agr, req, iv, join, mail, wa] = [it('agr'), it('req'), it('iv'), it('join'), yes('Mail'), yes('WhatsApp')];
    const ppl = (l) => l.map((x) => ({ name: x.t, to: x.to, sub: [x.c, x.n].filter(Boolean).join(' · ') }));
    return (
      <Sheet key={dept} title={`${dept} Team Report (BDE)`} sub={`${one ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`} · ${ps.map((p) => p.name).join(', ')}`} copy={() => bdeText(d, ps)} onOpen={onOpen}>
        <Row label={`${t}Agreement`} n={agr.length} lines={agr.map((x) => [x.t, null])} />
        <Row label="Agreements on process" n={proc.length} lines={proc} />
        <Row label={`${t}Requirements`} n={req.length} lines={tally(req, (x) => x.c)} people={ppl(req)} />
        <Row label="Total Interview" n={iv.length} people={ppl(iv)}><Interviews list={iv} client={(x) => x.c} word={(x) => x.n} scheduled /></Row>
        <Row label="Shared Details through Mail" n={sum('mail')} />
        <Row label="Interested through Mail" n={mail.length} lines={mail} />
        <Row label="Shared Details through WhatsApp" n={sum('wa')} />
        <Row label="Interested through WhatsApp" n={wa.length} lines={wa} />
        <Row label={`${t}Reference`} n={sum('ref')} />
        <Row label={`${t}Joining`} n={join.length} lines={tally(join, (x) => x.c)} people={ppl(join)} />
        <Row label="Calls Done" n={sum('calls')} />
      </Sheet>
    );
  });
}
