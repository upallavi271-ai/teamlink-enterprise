import { useEffect, useState } from 'react';
import api from '../../api';
import useAtsLive from '../../utils/useAtsLive.js';

// EVERYTHING THAT HAPPENED, the newest first, in one plain list (founder 2026-12-11, the one-page record). The events are the ones the History
// pages already show (utils/atsHistory.js, the joining desk's client history), cut to what the login may see; nothing new is worked out here.
const FROM = { candidate: (id) => `/ats/history/candidate/${id}`, requirement: (id) => `/ats/history/requirement/${id}`, client: (id) => `/join-drop/client-history/${id}` };
const day = (v) => {
  const d = new Date(`${String(v || '').slice(0, 10)}T00:00:00`);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
};
const plain = (t) => String(t || '').replace(/interview reminder_noshow/g, 'asked if they attended the interview').replace(/ \(Asked the recruiter: did the candidate attend\?\)/g, '').replace(/([a-z])_([a-z])/g, '$1 $2');
const FEW = 12;

export default function Timeline({ kind, id, refresh = 0 }) {
  const [list, setList] = useState(null);
  const [n, setN] = useState(FEW);
  const live = useAtsLive();
  useEffect(() => { setList(null); setN(FEW); }, [kind, id]);
  useEffect(() => {
    let on = true;
    api.get(FROM[kind](id)).then((r) => {
      if (!on) return;
      const ev = (r.data.timeline || r.data.events || []).map((e, i) => ({ i, day: String(e.day || e.at || '').slice(0, 10), at: e.at || '', text: plain(e.text || e.title), more: plain(e.detail || ''), who: e.who || '', est: !!e.est }));
      ev.sort((a, b) => b.day.localeCompare(a.day) || String(b.at).localeCompare(String(a.at)) || a.i - b.i);
      setList(ev);
    }).catch(() => { if (on) setList((x) => x || []); });
    return () => { on = false; };
  }, [kind, id, refresh, live]);
  if (!list) return <div className="small-muted">Loading the history…</div>;
  if (!list.length) return <div className="small-muted">Nothing recorded yet.</div>;
  return (
    <div className="tl">
      <ul className="tl-list">
        {list.slice(0, n).map((e) => (
          <li key={e.i}>
            <span className="tl-day">{day(e.day) || '—'}{e.est ? ' (about)' : ''}</span>
            <span><b>{e.text}</b>{e.more && <span className="st-sub">{` ${e.more}`}</span>}{e.who && <span className="st-sub">{` · ${e.who}`}</span>}</span>
          </li>
        ))}
      </ul>
      {list.length > n && <button type="button" className="btn btn-sm" onClick={() => setN(list.length)}>{`Show all ${list.length}`}</button>}
      {n > FEW && list.length > FEW && n >= list.length && <button type="button" className="btn btn-sm" onClick={() => setN(FEW)}>Show fewer</button>}
    </div>
  );
}
