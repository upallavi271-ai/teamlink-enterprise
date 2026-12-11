import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import api from '../../api';
import ListBox, { ExportButtons, pill } from '../../components/dashboard/ListBox.jsx';
import { CopyBtn, URL as REPORT_URL, dmy, fail, istToday, nice, plus } from '../../components/dashboard/DayReport.jsx';

// GREEN START RESPONSES (founder 2026-12-10: "green start responses ani oka tab undali reports lo"): for each recruiter and BDE the promotions they
// sent, the people who wrote back, the replies given, who is interested - and a BDE's agreements on process. All of it is read from Green Start
// (backend utils/greenStartReport.js); only an agreement is added here, by the BDE. Who sees what is the server's decision.
const COLS = [['promos', 'Promotions'], ['sent', 'Messages sent'], ['responses', 'Responses'], ['answered', 'Replies given'], ['waiting', 'Waiting for reply'], ['yes', 'Interested'], ['no', 'Not interested']];
const PROCESS = ['process', 'Agreements on process'];
// which list a number opens
const LIST = { promos: 'promos', sent: 'promos', responses: '', answered: 'answered', waiting: 'waiting', yes: 'yes', no: 'no', process: 'process' };
const SAID = { yes: 'Interested', no: 'Not interested', other: 'Wrote back' };
const n0 = (v) => Number(v || 0).toLocaleString('en-IN');
const when = (ms) => new Date(ms).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const presets = (t) => {
  const mon = plus(t, -((new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7));
  return [['Today', t, t], ['Yesterday', plus(t, -1), plus(t, -1)], ['This week', mon, t], ['This month', `${t.slice(0, 7)}-01`, t]];
};
const sumOf = (list, k) => list.reduce((s, p) => s + p[k], 0);

function copyText(d, rows, colsOf) {
  const day = d.from === d.to ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`;
  return [...new Set(rows.map((p) => p.dept))].map((dept) => {
    const mine = rows.filter((p) => p.dept === dept && (p.promos || p.responses || p.process));
    return [`*${dept} Team Green Start Promotion and Response (${day})*`, ...mine.flatMap((p) => ['', `*${p.name}*`, ...colsOf(dept).filter(([k]) => p[k]).map(([k, l]) => `${l} - ${n0(p[k])}`)])].join('\n');
  }).join('\n\n');
}

// the agreement a BDE adds: the company, and on process
function AgreementForm({ start, people, onDone, onClose }) {
  const [v, setV] = useState({ name: '', status: 'On process', expectedOn: '', note: '', bdeId: '', ...start });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value });
  const put = async (body) => {
    setErr(''); setBusy(true);
    try { await api.put(REPORT_URL, { what: 'agreement', ...body }); onDone(); } catch (e) { setErr(fail(e, 'It could not be saved.')); setBusy(false); }
  };
  const save = (e) => {
    e.preventDefault();
    put({ id: v.id || undefined, clientId: v.clientId || undefined, name: v.name, bdeId: v.bdeId || undefined, status: v.status, via: v.via || 'WhatsApp', expectedOn: v.expectedOn || '', note: v.note, ...(v.gs ? { gs: v.gs } : {}) });
  };
  return (
    <form className="dr-form gs-form" onSubmit={save}>
      <label>Client name<input value={v.name} onChange={set('name')} readOnly={!!v.clientId} required autoFocus /></label>
      {people.length > 1 && <label>BDE<select value={v.bdeId} onChange={set('bdeId')} required><option value="">Pick</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
      <label>Status<select value={v.status} onChange={set('status')}>{['On process', 'Interested', 'Not interested', 'Signed'].map((s) => <option key={s}>{s}</option>)}</select></label>
      <label>Expected to confirm on<input type="date" value={v.expectedOn || ''} onChange={set('expectedOn')} /></label>
      <label className="dr-wide">Note<input value={v.note || ''} onChange={set('note')} placeholder="What they said about the terms" /></label>
      <span className="dr-bar">
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>Save</button>
        <button type="button" className="btn btn-sm" onClick={onClose}>Cancel</button>
        {v.id && <button type="button" className="btn btn-sm" disabled={busy} onClick={() => { if (window.confirm(`Remove ${v.name} from this list?`)) put({ id: v.id, remove: true }); }}>Remove</button>}
      </span>
      {err && <span className="dr-bad dr-wide">{err}</span>}
    </form>
  );
}

export default function GreenStartResponses() {
  const [range, setRange] = useState(() => ({ from: istToday(), to: istToday() }));
  const [dept, setDept] = useState('');
  const [person, setPerson] = useState('');
  const [list, setList] = useState(''); // which list is shown: '' = every response
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [n, setN] = useState(0);
  const [form, setForm] = useState(null); // null | { key, start }: the agreement being added
  const [find, setFind] = useState('');
  const [box, setBox] = useState(null); // null | { k: which number, id: whose }
  useEffect(() => {
    let alive = true;
    api.get('/dashboard/ats/home/green-start', { params: { ...range, ...(dept ? { dept } : {}), ...(person ? { person } : {}) } })
      .then((r) => { if (alive) { setD(r.data); setError(''); } })
      .catch((e) => { if (alive) setError(fail(e, 'The responses could not be loaded.')); });
    return () => { alive = false; };
  }, [range, dept, person, n]);
  // while Green Start is still being read, look again every minute
  useEffect(() => {
    if (!d || !d.reading) return undefined;
    const t = setTimeout(() => setN((x) => x + 1), 60000);
    return () => clearTimeout(t);
  }, [d]);

  if (error && !d) return <div className="notice red">{error} <button type="button" className="link-btn" onClick={() => setN(n + 1)}>Try again</button></div>;
  if (!d) return <div className="small-muted">Loading the responses…</div>;
  if (!d.kind) return <div className="notice">Green Start responses are for the recruiting and BDE teams.</div>;

  const people = d.people.filter((p) => (!dept || p.dept === dept) && !(p.left && !p.responses));
  const shown = person ? people.filter((p) => p.id === person) : people;
  const bde = shown.some((p) => p.dept === 'BDE');
  const colsOf = (x) => (x === 'BDE' ? [...COLS, PROCESS] : COLS);
  const cols = bde ? [...COLS, PROCESS] : COLS;
  const depts = [...new Set(shown.map((p) => p.dept))];
  const who = person ? (people.find((p) => p.id === person) || {}).name : d.own ? '' : dept || (d.depts.length === 1 ? d.depts[0] : 'All departments');
  // a number opens its list in a box, on the spot (founder 2026-12-11)
  const open = (k, id = '') => { setList(LIST[k]); setForm(null); setBox({ k, id }); };
  const { lists } = d;
  const agreed = new Map(lists.process.filter((a) => a.gs).map((a) => [a.gs, a]));
  const bdes = d.people.filter((p) => p.dept === 'BDE' && !p.left);
  const word = find.trim().toLowerCase();
  const hit = (...t) => !word || t.some((x) => String(x || '').toLowerCase().includes(word));
  const replies = lists.people.filter((x) => (list === 'answered' ? x.answeredAt : list === 'waiting' ? !x.answeredAt : list === 'yes' || list === 'no' ? x.said === list : true) && hit(x.name, x.phone, x.words, x.by));
  const saved = () => { setForm(null); setN((x) => x + 1); };
  const tabs = [['', 'All responses', sumOf(shown, 'responses')], ['waiting', 'Waiting for reply', sumOf(shown, 'waiting')], ['answered', 'Replies given', sumOf(shown, 'answered')], ['yes', 'Interested', sumOf(shown, 'yes')], ['no', 'Not interested', sumOf(shown, 'no')],
    ['promos', 'Promotions', sumOf(shown, 'promos')], ...(bde ? [['process', 'Agreements on process', sumOf(shown, 'process')]] : [])];
  const manyPeople = !person && !d.own;
  // a list as a table: of kind (what LIST holds), p = one person only
  const tableOf = (kind, p, keep = () => true) => {
    const of = (l) => l.filter((x) => (!p || (x.b ? x.b === p.id : x.by === p.name)) && keep(x));
    if (kind === 'promos') return { head: ['Promotion', 'Recruiter', 'Date', 'Data', 'Success', 'Delivered', 'Read', 'Fail'], rows: of(lists.promos).map((x) => ({ key: x.id, cells: [{ text: x.name, small: x.why }, x.by, nice(x.d), ...['data', 'sent', 'delivered', 'read', 'failed'].map((k) => n0(x[k]))] })) };
    if (kind === 'process') return { head: ['Client', 'BDE', 'Status', 'Days so far', 'Expected to confirm', 'Note'], rows: of(lists.process).map((a) => ({ key: a.id || a.clientId, cells: [{ text: a.name, to: a.clientId ? `/clients/${a.clientId}` : null }, a.by, pill(a.status), a.days === 1 ? '1 day' : `${a.days} days`, a.expectedOn ? nice(a.expectedOn) : '', a.note] })) };
    const f = (x) => (kind === 'answered' ? x.answeredAt : kind === 'waiting' ? !x.answeredAt : kind ? x.said === kind : true);
    return { head: ['Name', 'Mobile', 'What they wrote', bde && depts.length === 1 ? 'BDE' : 'Recruiter', 'Status', 'Wrote on', 'Our reply'], rows: of(lists.people).filter(f).map((x) => ({ key: x.id, cells: [x.name ? { text: x.name } : '', x.phone, x.words, x.by, pill(SAID[x.said]), when(x.at), x.answeredAt ? when(x.answeredAt) : pill('Waiting')] })) };
  };
  const boxOf = () => {
    const p = box.id ? d.people.find((x) => x.id === box.id) : null;
    const name = [...COLS, PROCESS].find(([k]) => k === box.k)[1];
    return { title: p || who ? `${p ? p.name : who}: ${name}` : name, details: tableOf(LIST[box.k], p) };
  };
  // the list on the page as it is shown (the tab and the search), for Excel / CSV - every row, not only the 400 drawn
  const sheet = tableOf(list, null, (x) => (list === 'process' ? true : list === 'promos' ? hit(x.name, x.by) : hit(x.name, x.phone, x.words, x.by)));
  const sheetName = `Green Start ${(tabs.find(([k]) => k === list) || tabs[0])[1]}${who ? ` - ${who}` : ''} ${d.from === d.to ? dmy(d.from) : `${dmy(d.from)} to ${dmy(d.to)}`}`;
  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Green Start responses</h1>
        </div>
        <div className="dr-bar">
          {presets(d.today).map(([l, f, t]) => <button key={l} type="button" className={`btn btn-sm${range.from === f && range.to === t ? ' btn-primary' : ''}`} aria-pressed={range.from === f && range.to === t} onClick={() => setRange({ from: f, to: t })}>{l}</button>)}
          <label className="dr-soft">From <input type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} /></label>
          <label className="dr-soft">To <input type="date" value={range.to} min={range.from} max={d.today} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} /></label>
        </div>
      </div>
      {error && <div className="notice red">{error}</div>}
      {!d.own && (
        <div className="dr-bar dr-teams">
          {d.depts.length > 1 && [['', 'All departments'], ...d.depts.map((x) => [x, x])].map(([k, l]) => (
            <button key={k} type="button" className={`btn btn-sm${dept === k ? ' btn-primary' : ''}`} aria-pressed={dept === k} onClick={() => { setDept(k); setPerson(''); setForm(null); if (list === 'process') setList(''); }}>{l}</button>
          ))}
          <select className="gs-who" value={person} onChange={(e) => { setPerson(e.target.value); setForm(null); }} aria-label="Recruiter or BDE">
            <option value="">{d.depts.length === 1 && d.depts[0] === 'BDE' ? 'All BDEs' : 'All recruiters'}</option>
            {[...new Set(people.map((p) => p.dept))].map((x) => <optgroup key={x} label={x}>{people.filter((p) => p.dept === x).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>)}
          </select>
        </div>
      )}
      <section className="dr">
        <div className="dr-head">
          <h3>{who || 'Your responses'}</h3>
          <div className="dr-bar">
            <CopyBtn label="Copy for WhatsApp" make={() => copyText(d, shown, colsOf)} />
            <button type="button" className="link-btn" onClick={() => setN(n + 1)}>Refresh</button>
          </div>
        </div>
        <div className="dr-tiles">
          {cols.map(([k, l]) => (
            <button key={k} type="button" className={`dr-tile${list === LIST[k] && k !== 'sent' ? ' on' : ''}`} onClick={() => open(k)}><b>{n0(sumOf(shown, k))}</b><span>{l}</span></button>
          ))}
        </div>
        {d.error && <div className="dr-bad">{d.error}</div>}
        {d.reading > 0 && <div className="dr-soft">Reading {n0(d.reading)} more chats from Green Start. The numbers are still going up.</div>}
        {!d.reading && d.since && d.since > d.from && <div className="dr-soft">Responses are counted from {nice(d.since)}.</div>}
        {manyPeople && (
          <div className="dr-scroll">
            <table className="dr-t">
              <thead><tr><th>{dept === 'BDE' || (d.depts.length === 1 && d.depts[0] === 'BDE') ? 'BDE' : 'Recruiter'}</th>{cols.map(([k, l]) => <th key={k} className="dr-num">{l}</th>)}</tr></thead>
              {depts.map((x) => {
                const mine = shown.filter((p) => p.dept === x);
                return (
                  <tbody key={x}>
                    {depts.length > 1 && <tr className="gs-dept"><td>{x}</td>{cols.map(([k]) => <td key={k} className="dr-num">{k === 'process' && x !== 'BDE' ? '' : n0(sumOf(mine, k))}</td>)}</tr>}
                    {mine.map((p) => (
                      <tr key={p.id}>
                        <td className="dr-nw"><button type="button" className="dr-cell dr-left" onClick={() => setPerson(p.id)}>{p.name}</button>{p.left ? <span className="dr-soft"> left</span> : p.tl ? <span className="dr-soft"> team lead</span> : null}</td>
                        {cols.map(([k]) => (p[k] ? <td key={k} className="dr-num"><button type="button" className="dr-cell" onClick={() => open(k, p.id)}>{n0(p[k])}</button></td> : <td key={k} className="dr-num dr-zero">{k === 'process' && x !== 'BDE' ? '' : '–'}</td>))}
                      </tr>
                    ))}
                  </tbody>
                );
              })}
              <tfoot><tr><td>Total</td>{cols.map(([k]) => <td key={k} className="dr-num">{n0(sumOf(shown, k))}</td>)}</tr></tfoot>
            </table>
          </div>
        )}
      </section>

      <section className="dr">
        <div className="dr-head">
          <div className="dr-bar">
            {tabs.map(([k, l, c]) => <button key={k || 'all'} type="button" className={`btn btn-sm${list === k ? ' btn-primary' : ''}`} aria-pressed={list === k} onClick={() => { setList(k); setForm(null); }}>{l} ({n0(c)})</button>)}
          </div>
          <div className="dr-bar">
            {list !== 'process' && <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search name, number or words" aria-label="Search" />}
            <ExportButtons title={sheetName} head={sheet.head} rows={sheet.rows} />
          </div>
        </div>
        {list === 'promos' && (
          <div className="dr-scroll dr-tall">
            <table className="dr-t">
              <thead><tr><th>Date</th>{!d.own && <th>Sent by</th>}<th>Promotion</th><th className="dr-num">Data</th><th className="dr-num">Success</th><th className="dr-num">Delivered</th><th className="dr-num">Read</th><th className="dr-num">Fail</th></tr></thead>
              <tbody>
                {lists.promos.filter((x) => hit(x.name, x.by)).map((x) => (
                  <tr key={x.id}><td className="dr-nw">{nice(x.d)}</td>{!d.own && <td className="dr-nw">{x.by}</td>}<td>{x.name}{x.why ? <div className="dr-bad">{x.why}</div> : null}</td>{['data', 'sent', 'delivered', 'read', 'failed'].map((k) => <td key={k} className="dr-num">{n0(x[k])}</td>)}</tr>
                ))}
                {!lists.promos.length && <tr><td colSpan={8} className="dr-soft">No promotion was sent in these days.</td></tr>}
              </tbody>
            </table>
          </div>
        )}
        {list === 'process' && (
          <>
            {d.mayAgree && (form && form.key === 'new'
              ? <AgreementForm start={form.start} people={d.own ? [] : bdes} onDone={saved} onClose={() => setForm(null)} />
              : <div className="dr-bar"><button type="button" className="btn btn-sm btn-primary" onClick={() => setForm({ key: 'new', start: { bdeId: person } })}>+ Add client</button></div>)}
            <div className="dr-scroll">
              <table className="dr-t">
                <thead><tr><th>Client</th>{!d.own && <th>BDE</th>}<th>Status</th><th>Days so far</th><th>Expected to confirm</th><th>Note</th>{d.mayAgree && <th />}</tr></thead>
                <tbody>
                  {lists.process.map((a) => (
                    <tr key={a.id || a.clientId}>
                      <td>{a.clientId ? <Link to={`/clients/${a.clientId}`}>{a.name}</Link> : a.name}</td>
                      {!d.own && <td className="dr-nw">{a.by}</td>}
                      <td className="dr-nw">{a.status}</td>
                      <td className="dr-nw">{a.days === 1 ? '1 day' : `${a.days} days`}<div className="dr-soft">since {nice(a.since)}</div></td>
                      <td className="dr-nw">{a.expectedOn ? nice(a.expectedOn) : <span className="dr-soft">not entered</span>}</td>
                      <td className="dr-note">{a.note}</td>
                      {d.mayAgree && <td><button type="button" className="btn btn-sm" onClick={() => setForm({ key: 'new', start: { ...a, bdeId: a.b } })}>Change</button></td>}
                    </tr>
                  ))}
                  {!lists.process.length && <tr><td colSpan={7} className="dr-soft">No agreement is on process. A client comes here when the BDE adds its name.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
        {!['promos', 'process'].includes(list) && (
          <div className="dr-scroll gs-list">
            <table className="dr-t">
              <thead><tr><th>Person</th><th>What they wrote</th><th>When</th><th>Interest</th><th>Our reply</th>{!d.own && <th>{bde && depts.length === 1 ? 'BDE' : 'Recruiter'}</th>}{bde && <th>Agreement</th>}</tr></thead>
              <tbody>
                {replies.slice(0, 400).map((x) => {
                  const a = agreed.get(x.id);
                  const mayAdd = d.mayAgree && x.dept === 'BDE' && x.said !== 'no';
                  return [
                    <tr key={x.id}>
                      <td className="dr-nw">{x.name || x.phone}{x.name && x.phone && x.name !== x.phone ? <div className="dr-soft">{x.phone}</div> : null}</td>
                      <td className="dr-note">{x.words}</td>
                      <td className="dr-nw">{when(x.at)}</td>
                      <td className="dr-nw">{x.said === 'other' ? <span className="dr-soft">{SAID.other}</span> : <span className={x.said === 'yes' ? 'gs-yes' : 'gs-no'}>{SAID[x.said]}</span>}</td>
                      <td className="dr-nw">{x.answeredAt ? <span className="dr-ok">Replied {when(x.answeredAt)}</span> : <span className="dr-bad">Waiting</span>}</td>
                      {!d.own && <td className="dr-nw">{x.by}</td>}
                      {bde && <td className="dr-nw">{a ? <>{a.status}<div className="dr-soft">{a.name}</div></> : mayAdd ? <button type="button" className="btn btn-sm" onClick={() => setForm({ key: x.id, start: { gs: x.id, bdeId: x.b, note: '' } })}>Put on process</button> : null}</td>}
                    </tr>,
                    form && form.key === x.id ? <tr key={`${x.id}-f`}><td colSpan={7}><AgreementForm start={form.start} people={[]} onDone={saved} onClose={() => setForm(null)} /></td></tr> : null,
                  ];
                })}
                {!replies.length && <tr><td colSpan={7} className="dr-soft">{word ? 'Nobody matches the search.' : 'Nobody here in these days.'}</td></tr>}
              </tbody>
            </table>
            {replies.length > 400 && <div className="dr-soft">Showing the latest 400 of {n0(replies.length)}. Pick fewer days or one person to see the rest.</div>}
          </div>
        )}
      </section>
      {box && <ListBox {...boxOf()} onClose={() => setBox(null)} />}
    </div>
  );
}
