import { fmtDay } from './HistoryParts.jsx';
import './openCloseList.css';

// A REQUIREMENT'S OPEN / CLOSE HISTORY (founder 2026-12-09): opened, every close (why, by whom), every reopen, and how many days each
// open spell lasted. events: [{ kind: opened | closed | reopened, day: 'YYYY-MM-DD', by, why, estimated }] (backend utils/reqOpenClose.js)
const DAY_MS = 86400000;
const daysBetween = (a, b) => Math.max(0, Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / DAY_MS));
const todayIst = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);
const WORD = { opened: 'Opened', closed: 'Closed', reopened: 'Reopened' };

export default function OpenCloseList({ events = [] }) {
  const list = events.filter((e) => e && WORD[e.kind]);
  if (!list.length) return null;
  return (
    <ol className="ocl">
      {list.map((e, i) => {
        const startsSpell = e.kind === 'opened' || e.kind === 'reopened';
        const next = list.slice(i + 1).find((x) => x.kind === 'closed');
        const spell = startsSpell && !(next && next.dayUnknown) ? daysBetween(e.day, next ? next.day : todayIst()) : null;
        return (
          <li key={`${e.kind}-${e.day}-${i}`} className={`ocl-${e.kind}`}>
            <b>{WORD[e.kind]}</b> · {e.dayUnknown ? 'the day was not recorded' : <>{fmtDay(e.day)}{e.estimated ? ' (about: the exact day was not recorded)' : ''}</>}
            {e.why ? <span> · {e.why}</span> : null}
            {e.by ? <span className="small-muted"> · by {e.by}</span> : null}
            {startsSpell && next && next.dayUnknown && <span className="ocl-spell">open: how long was not recorded</span>}
            {spell !== null && <span className="ocl-spell">{next ? `open ${spell} day${spell === 1 ? '' : 's'}` : `open now · ${spell} day${spell === 1 ? '' : 's'} so far`}</span>}
          </li>
        );
      })}
    </ol>
  );
}
