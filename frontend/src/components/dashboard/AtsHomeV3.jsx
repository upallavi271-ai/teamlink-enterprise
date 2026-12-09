import { useState } from 'react';
import { Link } from 'react-router-dom';
import { FunnelChart, BarChart, DonutChart, MiniBar, ProgressBar } from '../charts';
import StatCard, { StatRow } from '../ui/StatCard.jsx';
import StatusChip from '../ui/StatusChip.jsx';
import './atsHomeV3.css';

// ---------------------------------------------------------------------------
// ATS LAYOUT v3 — the dashboard widgets (scratchpad ats-layout-spec-v3.md §1).
// Super Admin / Admin / Manager / Asst Manager get the whole v3 page; the
// role views (Recruiter / TL / BDE …) use StatCards only. Every number, card
// and chart point opens its rows in place (HomeDrill) via onDrill(setId).
// The numbers come from backend/src/utils/atsHome.js, counted by the same
// code that returns the list, so a number always equals its rows.
// Colours: green good · yellow pending · red late / rejected · blue in
// process · grey closed (the shared kit's tones).
// ---------------------------------------------------------------------------
const IN = new Intl.NumberFormat('en-IN');
const fmt = (n) => IN.format(Number(n) || 0);
const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const timeOf = (v) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
};
function ago(v) {
  const t = new Date(v).getTime();
  if (Number.isNaN(t)) return '';
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? 'yesterday' : `${d} days ago`;
}

function Box({ title, right, note, children, className = '' }) {
  return (
    <section className={`panel ahv3-box ${className}`}>
      {(title || right) && <div className="ahv3-head"><h3>{title}</h3>{right}</div>}
      {note && <div className="ahv3-note">{note}</div>}
      {children}
    </section>
  );
}
const SeeAll = ({ total, shown, drill, onDrill }) => (total > shown && drill
  ? <button type="button" className="link-btn" onClick={() => onDrill(drill)}>See all {fmt(total)} →</button>
  : null);

// A delta from the server ({ dir, text, pct }) → StatCard's props. When the
// period before had none (no % possible) the plain "▲ 3 vs last month" is the hint.
export function deltaProps(d, prevWord) {
  if (!d) return {};
  if (d.pct === null || d.pct === undefined) return { extraHint: d.text };
  return { delta: d.pct, deltaLabel: prevWord ? `vs ${prevWord}` : undefined };
}

// THE NUMBER CARDS (every role): up to 6, each opens its list.
export function Cards({ w, onDrill, prevWord }) {
  return (
    <StatRow className="ahv3-cards">
      {w.tiles.map((t) => {
        // "0 → 0" says nothing: no arrow on an empty card that did not change.
        const dp = !t.value && (!t.delta || t.delta.dir === 'same') ? {} : deltaProps(t.delta, prevWord);
        // a Joined card says how many are still working and how many left after joining (those are under Dropped, not in this number)
        const hint = [t.value > 0 ? t.sub : null, t.left ? `Still working: ${fmt(t.stillWorking != null ? t.stillWorking : t.value)}` : null, dp.extraHint].filter(Boolean).join(' · ') || undefined;
        const card = (
          <StatCard
            key={t.left ? undefined : t.id}
            label={t.label}
            value={t.value}
            tone={t.value ? t.tone || 'blue' : 'grey'}
            zeroText={t.zero}
            delta={dp.delta}
            deltaLabel={dp.deltaLabel}
            upIsGood={t.goodWhen !== 'down'}
            hint={hint}
            help={t.help}
            onClick={t.drill && t.value ? () => onDrill(t.drill) : undefined}
          />
        );
        // a line under the card that opens its own list: t.left (Joined: left after joining), t.more (Rejected: rejected more than once)
        const link = t.left || t.more;
        if (!link) return card;
        return (
          <div key={t.id} className="ahv3-cardwrap">
            {card}
            <button type="button" className="link-btn small-muted" style={{ fontSize: 12, marginTop: 2 }} onClick={() => onDrill(link.drill)}>{link.text}</button>
          </div>
        );
      })}
    </StatRow>
  );
}

// NEEDS ATTENTION: Late, Feedback late, Unsigned agreement, Client feedback
// pending — red / yellow cards (green once there is nothing).
function Alerts({ w, onDrill }) {
  return (
    <Box title={w.title} className="ahv3-alerts">
      <div className="ahv3-alert-row">
        {w.cards.map((c) => (
          <StatCard
            key={c.id}
            label={c.label}
            value={c.value}
            tone={c.value ? c.tone : 'green'}
            zeroText={c.zero}
            hint={c.hint}
            onClick={c.value ? () => onDrill(c.drill) : undefined}
            title={c.value ? `${c.button || 'Open'} — opens the list` : undefined}
          />
        ))}
      </div>
    </Box>
  );
}

function Funnel({ w, onDrill }) {
  const steps = w.rows.map((r) => ({ label: r.label, value: r.value, onClick: r.value ? () => onDrill(r.drill) : undefined }));
  return (
    <Box title={w.title} note={w.note}>
      <FunnelChart steps={steps} empty={w.zero} title={w.title} />
      <details className="ahv3-defs">
        <summary>What each step means</summary>
        <ul>{w.rows.map((r) => <li key={r.label}><b>{r.label}</b> — {r.def}</li>)}</ul>
      </details>
    </Box>
  );
}

function Joinings({ w, onDrill }) {
  const data = w.points.map((p) => ({ label: p.label, value: p.value, tone: 'green', onClick: p.value ? () => onDrill(p.drill) : undefined }));
  return (
    <Box title={w.title} note={w.sub ? `${w.sub}${w.note ? `. ${w.note}` : ''}` : null}>
      <BarChart data={data} height={200} empty="No joinings in the last 6 months" title={w.title} />
    </Box>
  );
}

function Rejections({ w, onDrill }) {
  const data = w.slices.map((s) => ({ label: s.label, value: s.value, tone: s.tone || undefined, onClick: () => onDrill(s.drill) }));
  return (
    <Box title={w.title} note={w.total ? `People rejected ${w.period}` : null}>
      <DonutChart data={data} centerLabel="Rejected" centerValue={fmt(w.total)} empty={w.zero} title={w.title} size={150} />
    </Box>
  );
}

// DEPARTMENT OVERVIEW: the name narrows the whole page to that department;
// every number opens its list; a mini bar shows its size against the others.
// Each column says what it counts (as of today / the dates picked / in total);
// a real zero is a quiet grey 0 (never a dash); the last row adds the departments up.
function Departments({ w, onDrill, onPickDept }) {
  const jn = w.joinNote;
  const joined = (w.columns || []).find((c) => c.key === 'joined');
  const n = (r, c, drills) => (r[c.key]
    ? (
      <>
        <button type="button" className={`ahv3-n t-${c.tone}`} onClick={() => onDrill(drills[c.key])} title={`${c.hint} (${c.basis}) — open the list`}>{fmt(r[c.key])}</button>
        {r !== w.totals && <MiniBar value={r[c.key]} max={w.max[c.key] || 1} tone={c.tone} title={`${fmt(r[c.key])} of ${fmt(w.max[c.key])} (largest)`} />}
      </>
    )
    : <span className="cell-muted ahv3-zero" title={`None: ${c.hint} (${c.basis})`}>0</span>);
  return (
    <Box
      title={w.title}
      note={`Open, Selected and Late are as of today. ${w.periodAll ? 'The rest count from the start.' : `Sent to client, Interviews and Joined (${(joined && joined.basis) || w.word}) follow the dates you picked.`} Joined in total is everyone marked Joined. Click a department to see only it.`}
    >
      {!w.rows.length ? <div className="ahv3-empty">No department in your area yet.</div> : (
        <div className="tbl-wrap ahv3-scroll">
          <table className="ahv3-tbl">
            <thead>
              <tr>
                <th>Department</th>
                {w.columns.map((c) => (
                  <th key={c.key} className={`num ahv3-th is-${c.kind}`} title={`${c.hint} (${c.basis})`}>
                    <span className="ahv3-th-l">{c.label}</span><small className="ahv3-th-b">{c.basis}</small>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.department || 'none'} className={r.picked ? 'is-picked' : ''}>
                  <td>
                    {r.fixNeeded
                      ? <StatusChip tone="grey">No department</StatusChip>
                      : <button type="button" className="ahv3-dept" onClick={() => onPickDept(r.department)} title={`Show only ${r.department}`}>{r.department}</button>}
                  </td>
                  {w.columns.map((c) => <td key={c.key} className="num ahv3-mcell">{n(r, c, r.drills)}</td>)}
                </tr>
              ))}
            </tbody>
            {w.totals && (
              <tfoot>
                <tr className="ahv3-total">
                  <td>All departments</td>
                  {w.columns.map((c) => <td key={c.key} className="num ahv3-mcell">{n(w.totals, c, w.totalDrills || {})}</td>)}
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      )}
      {jn && (jn.noDate > 0 || jn.wrong > 0) && (
        <div className="ahv3-note ahv3-joinnote">
          {jn.noDate > 0 && (
            <div>
              <b>{fmt(jn.noDate)}</b> {jn.noDate === 1 ? 'person is' : 'people are'} marked Joined but {jn.noDate === 1 ? 'has' : 'have'} no joining date, so {jn.noDate === 1 ? 'is' : 'are'} in the total but in no month.{' '}
              <button type="button" className="link-btn" onClick={() => onDrill(jn.drills.noDate)}>See who</button>
            </div>
          )}
          {jn.wrong > 0 && (
            <div>
              <b>{fmt(jn.wrong)}</b> {jn.wrong === 1 ? 'joining date looks' : 'joining dates look'} wrong (like 2203 or 1954){jn.noMonth - jn.noDate >= jn.wrong ? `, so ${jn.wrong === 1 ? 'that person is' : 'those people are'} also in no month` : ''}.{' '}
              <button type="button" className="link-btn" onClick={() => onDrill(jn.drills.wrong)}>See who</button>
            </div>
          )}
        </div>
      )}
    </Box>
  );
}

function Interviews({ w, onDrill }) {
  return (
    <Box title={w.title} right={<SeeAll total={w.total} shown={w.rows.length} drill={w.drill} onDrill={onDrill} />}>
      {!w.rows.length ? <div className="ahv3-empty">{w.zero}</div> : (
        <ul className="ahv3-list">
          {w.rows.map((r) => (
            <li key={r.id}>
              <span className="ahv3-time">{timeOf(r.at)}</span>
              <span className="ahv3-main">
                <b>{r.candidate}</b>
                <span className="small-muted">{[r.client, r.job].filter(Boolean).join(' · ')}</span>
              </span>
              <StatusChip tone={r.done ? 'green' : 'blue'}>{`Round ${r.round}${r.mode ? ` · ${r.mode}` : ''}`}</StatusChip>
              <Link className="btn btn-sm" to={`/candidates/${r.candidateId}`}>Open</Link>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

// TEAM SNAPSHOT: recruiters and client managers (BDE) — Waiting, Due today,
// Late and an "on time" bar (green 80%+, yellow 50%+, red below).
function Team({ w, onDrill }) {
  const cell = (r, k, red) => (r[k]
    ? <button type="button" className={`ahv3-n${red ? ' t-red' : ''}`} onClick={() => onDrill(r.drills[k])}>{fmt(r[k])}</button>
    : <span className="cell-muted">{r.showZero ? '0' : '–'}</span>);
  const tone = (p) => (p >= 80 ? 'green' : p >= 50 ? 'yellow' : 'red');
  return (
    <Box title={w.title} right={w.to ? <Link className="link-btn" to={w.to}>{w.toLabel}</Link> : null}>
      {!w.groups.length ? <div className="ahv3-empty">{w.zero}</div> : w.groups.map((g) => (
        <div key={g.id} className="ahv3-group">
          <div className="ahv3-gtitle">{g.title}{g.total > g.rows.length ? <span className="small-muted"> · top {g.rows.length} of {fmt(g.total)}</span> : null}</div>
          <div className="tbl-wrap ahv3-scroll">
            <table className="ahv3-tbl">
              <thead><tr><th>Name</th>{g.rows.some((r) => r.clients !== undefined) && <><th className="num" title="Clients they own">Clients</th><th className="num" title="Their requirements that are open">Open requirements</th><th className="num" title="Requirement requests they raised that wait for approval">Awaiting approval</th></>}<th className="num">Waiting</th><th className="num">Due today</th><th className="num">Late</th><th className="ahv3-pcol">On time</th></tr></thead>
              <tbody>
                {g.rows.map((r) => (
                  <tr key={r.key}>
                    <td className="ahv3-ellip">{r.name}</td>
                    {r.clients !== undefined && <><td className="num">{r.clients}</td><td className="num">{r.jobs}</td><td className="num">{r.approvals}</td></>}
                    <td className="num">{cell(r, 'pending')}</td>
                    <td className="num">{cell(r, 'dueToday')}</td>
                    <td className="num">{cell(r, 'overdue', true)}</td>
                    <td className="ahv3-pcol"><ProgressBar value={r.onTime} max={100} tone={tone(r.onTime)} valueFormat={(n) => `${n}%`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ))}
    </Box>
  );
}

// MONEY (Admin / Accounts only — the server sends it only to a login with
// the right to see invoices): Invoiced, Received, Pending.
function Money({ w, onDrill, prevWord }) {
  return (
    <Box title={w.title}>
      <StatRow className="ahv3-money">
        {w.rows.map((r) => {
          const dp = deltaProps(r.delta, prevWord);
          const hint = [r.value > 0 ? r.sub : null, dp.extraHint].filter(Boolean).join(' · ') || undefined;
          return (
            <StatCard
              key={r.id}
              label={r.label}
              value={r.value}
              format={rupees}
              tone={r.id === 'received' ? 'green' : r.id === 'pending' ? (r.tone === 'red' ? 'red' : 'yellow') : 'blue'}
              zeroText={r.zero}
              delta={dp.delta}
              deltaLabel={dp.deltaLabel}
              hint={hint}
              onClick={r.value ? () => onDrill(r.drill) : undefined}
            />
          );
        })}
      </StatRow>
    </Box>
  );
}

function Activity({ w, onDrill }) {
  return (
    <Box title={w.title} right={<SeeAll total={w.total} shown={w.rows.length} drill={w.drill} onDrill={onDrill} />}>
      {!w.rows.length ? <div className="ahv3-empty">{w.zero}</div> : (
        <ol className="ahv3-feed">
          {w.rows.map((r) => (
            <li key={r.id} className={`t-${r.tone || 'blue'}`}>
              <span className="ahv3-dot" aria-hidden="true" />
              <Link to={`/candidates/${r.candidateId}`} className="ahv3-feed-t">{r.text}</Link>
              <span className="small-muted ahv3-ago" title={new Date(r.at).toLocaleString('en-GB')}>{ago(r.at)}</span>
            </li>
          ))}
        </ol>
      )}
    </Box>
  );
}

// JOININGS, DROPS & REPLACEMENTS MONTH BY MONTH (utils/atsHome.js monthsWidget, 2026-11-10): a department TL sees their department,
// the BDE TL and the admins every department. Every number opens its list.
const MONTH_COLS = [['selected', 'Selected'], ['joined', 'Joined'], ['left', 'Left after joining'], ['nojoin', 'Did not join'], ['asked', 'Replacement asked'], ['replaced', 'Replaced']];
const MONTHS_FIRST = 6; // the first six months show; the rest sit behind "More months"
function Months({ w, onDrill }) {
  const [all, setAll] = useState(false);
  const rows = all ? w.rows : w.rows.slice(0, MONTHS_FIRST);
  const more = Math.max(0, w.rows.length - MONTHS_FIRST);
  return (
    <Box title={w.title} className="ahv3-months">
      <div className="tbl-wrap" style={{ border: 0 }}>
        <table>
          <thead><tr><th>Month</th>{MONTH_COLS.map(([k, l]) => <th key={k} className="num">{l}</th>)}</tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.month}>
              <td>{r.label}</td>
              {MONTH_COLS.map(([k]) => (
                <td key={k} className="num">
                  {r[k].n ? <button type="button" className="link-btn" onClick={() => onDrill(r[k].drill)} title="Open the list">{fmt(r[k].n)}</button> : <span className="cell-muted">0</span>}
                </td>
              ))}
            </tr>
          ))}</tbody>
        </table>
      </div>
      {more > 0 && (
        <div style={{ padding: '8px 12px' }}>
          <button type="button" className="btn btn-sm" onClick={() => setAll((v) => !v)}>{all ? 'Show fewer months' : `More months (${more})`}</button>
        </div>
      )}
    </Box>
  );
}

// widget type → how it is drawn (AtsHome.jsx merges this into its registry).
export const V3_WIDGETS = {
  alerts: Alerts, months: Months, funnel3: Funnel, bars: Joinings, donut: Rejections, depts3: Departments,
  interviews: Interviews, team: Team, money3: Money, activity: Activity,
};
