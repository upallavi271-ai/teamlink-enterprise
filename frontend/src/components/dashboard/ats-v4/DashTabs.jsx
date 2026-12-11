import { useMemo, useState } from 'react';
import { Icon, fmtNum } from '../../atskit/AtsKit.jsx';
import './dashTabs.css';

// THE DASHBOARD'S TOPICS, one look for every login (founder 2026-12-11: "mottham 360 degrees cover avvali, chinna info ayina dashboard lo dhorakali, but simple ga, neat ga,
// clear ga"): every box of the dashboard is under one of these, one topic on the screen at a time. A box nobody named here falls under Today.
export const TOPICS = [
  ['today', 'Today', 'clock', 'What needs your attention now'],
  ['reqs', 'Requirements', 'briefcase', 'What is open, what is late, what is filled'],
  ['cands', 'Candidates', 'users', 'Where everybody is, department by department'],
  ['prof', 'Profile details', 'file', 'Qualification, experience, location and the rest, of the candidates added'],
  ['rej', 'Rejected', 'x', 'Who was rejected, why, and by whom'],
  ['iv', 'Interviews', 'calendar', 'Interviews, feedback and results month by month'],
  ['join', 'Joinings & drops', 'check', 'Who joined, who will join and who left'],
  ['team', 'Team', 'team', 'Every department, team lead and recruiter'],
  ['clients', 'Clients & money', 'building', 'Clients, agreements and money'],
  ['history', 'History', 'list', 'Everything that was done, newest first'],
];
const CARDS = {
  reqs: ['requirements', 'fold:new-reqs', 'fold:openjobs', 'fold:jobs', 'w:jobs', 'fill', 'ageing', 'ins:closest', 'ins:ttf', 'pic:positions', 'pic:req-status'],
  cands: ['dept-stages', 'hfunnel', 'sources', 'hiring', 'profiles'],
  rej: ['fold:rejections', 'pic:rej-reason', 'pic:rej-side'],
  iv: ['w:iv-today', 'fold:iv-today', 'w:week', 'fold:week', 'w:feedback', 'fold:feedback', 'ivops', 'ivmonths'],
  join: ['w:target', 'fold:target', 'joinings', 'offerjoin', 'drops', 'drop-months', 'ins:forecast'],
  team: ['departments', 'team', 'fold:tls', 'fold:chain', 'fold:bd-performance', 'recwork', 'ins:leaders'],
  clients: ['w:per-client', 'fold:per-client', 'w:unsigned', 'fold:unsigned', 'w:leads', 'fold:leads', 'money', 'renewals', 'pic:clients'],
  history: ['history'],
};
const OF = new Map(Object.entries(CARDS).flatMap(([t, l]) => l.map((id) => [id, t])));
export const tabOf = (id) => OF.get(id) || (/^teamjoin/.test(id) ? 'join' : /reject|^pic:rej/.test(id) ? 'rej' : /^pic:/.test(id) ? 'prof' : 'today');
// where a box stands in its topic
export const placeOf = (id) => { const i = (CARDS[tabOf(id)] || []).indexOf(id); return i < 0 ? 99 : i; };
const NAME = new Map(TOPICS.map(([k, l]) => [k, l]));

// own: the login's own words for a topic ({ team: ['Team', 'Your recruiters'] }), every login has the same topics over its own data
export function DashTabs({ on, has, onPick, find, onGo, own = {} }) {
  const [q, setQ] = useState('');
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const all = useMemo(() => (words.length ? find() : []), [words.length > 0, find]); // eslint-disable-line react-hooks/exhaustive-deps
  const hits = words.length ? all.filter((x) => { const t = `${x.label} ${x.where || ''}`.toLowerCase(); return words.every((w) => t.includes(w)); }) : [];
  // what has a number first, biggest names first as they stand on the page
  const shown = [...hits.filter((x) => x.card || x.value), ...hits.filter((x) => !x.card && !x.value)].slice(0, 12);
  const pick = (x) => { setQ(''); onGo(x); };
  const sub = (own[on] || [])[1] || (TOPICS.find(([k]) => k === on) || [])[3];
  return (
    <div className="dtb">
      <div className="dtb-bar">
        <div className="dtb-tabs" role="tablist" aria-label="Dashboard topics">
          {TOPICS.filter(([k]) => has.has(k)).map(([k, l, icon]) => (
            <button key={k} type="button" role="tab" aria-selected={on === k} className={`dtb-t${on === k ? ' is-on' : ''}`} onClick={() => onPick(k)}><Icon name={icon} size={16} /> {(own[k] || [])[0] || l}</button>
          ))}
        </div>
      </div>
      <div className="dtb-row">
        {sub && <p className="dtb-sub">{sub}</p>}
        <div className="dtb-find">
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find any number: education joined…" aria-label="Find any number on this dashboard"
            onKeyDown={(e) => { if (e.key === 'Escape') setQ(''); if (e.key === 'Enter' && shown[0]) { e.preventDefault(); pick(shown[0]); } }} />
          {words.length > 0 && (
            <ul className="dtb-hits">
              {shown.map((x, i) => (
                <li key={i}><button type="button" disabled={!x.card && !(x.drill && x.value)} onClick={() => pick(x)}><span>{x.label}<small>{x.card ? NAME.get(x.topic) : x.where}</small></span>{x.card ? <i>Open</i> : <b>{fmtNum(x.value || 0)}</b>}</button></li>
              ))}
              {!shown.length && <li className="dtb-none">Nothing by that name on this dashboard.</li>}
              {hits.length > shown.length && <li className="dtb-none">{`${fmtNum(hits.length - shown.length)} more. Type one more word.`}</li>}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
