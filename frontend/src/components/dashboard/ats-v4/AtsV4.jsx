import { useEffect, useState } from 'react';
import { useNav } from '../inPlace.jsx';
import { Link } from 'react-router-dom';
import api from '../../../api';
import {
  KpiRow, KpiTile, Panel, AttentionList, QuickActions, Avatar, Icon, Pill, fmtNum,
} from '../../atskit/AtsKit.jsx';
import { LineChart, DonutChart } from '../../charts';
import { can, canRaiseRequirement, canStartJob } from '../../../permissions';
import './atsV4.css';
import { TeamJoinTile } from './TeamJoinTile.jsx'; // one joinings card per team (2026-11-20)
import { RW_COLS, SourcesPanel, AgeingPanel, FillPanel, IvMonthsPanel, FunnelPanel, IvOpsPanel, OfferJoinPanel, RecWorkPanel, RenewalsPanel } from './AnalyticsPanels.jsx'; // source effectiveness, ageing, fill rate (ATS gap report 2026-12-02)
import { PictureGroup } from './PicturePanels.jsx'; // the complete ATS picture (founder 2026-12-09)
import RecruiterMain from '../RecruiterHome.jsx'; // a recruiter's simple dashboard (founder 2026-12-11)
import TlMain from '../TlHome.jsx'; // a team lead's simple dashboard (founder 2026-12-11)
import { DashTabs, placeOf, tabOf } from './DashTabs.jsx'; // the whole company on one neat page: one topic at a time (founder 2026-12-11)
import ProfilesPanel from './ProfilesPanel.jsx'; // unique and repeat profiles, recruiter by recruiter (founder 2026-12-10)
import HistoryFeed from './HistoryFeed.jsx'; // the complete history box (founder 2026-12-10)
import { useInsightCards } from './InsightCards.jsx'; // time to fill, closest to fill, forecast, plan my day, leaderboard, ask for a chart, my charts (2026-11-21)
import {
  arrange, moveOnto, moveBy, cardKey, LayoutBox, LayoutBar,
} from './CardLayout.jsx'; // my dashboard layout (2026-11-17)

// ---------------------------------------------------------------------------
// ATS DASHBOARD v4 (redesign 2026-10-08, reference ref-ats-dashboard.png).
// PRESENTATION ONLY over the data AtsHome already loads:
//   GET /api/dashboard/ats/home          (the role's widgets, tiles, greeting)
//   GET /api/dashboard/ats/home/list     (?set=__tls team leads, ?set=__jobs open jobs)
// Layout, top → bottom:
//   KPI row (6 tiles) ·
//   Needs attention | Top requirements needing attention | Quick actions ·
//   Department performance | Team snapshot ·
//   Joinings — last 6 months | Money | Hiring progress | Recent activity ·
//   everything else the role's dashboard has (Open jobs, Team leads, …),
//   each in its own collapsed section.
// MY LAYOUT (2026-11-17): "Customise" lets each login drag the sections and
// the cards inside a row into its own order and hide / show cards; saved per
// login (CardLayout.jsx, PUT/DELETE /api/dashboard/ats/home/layout).
// Every widget is optional: a role that has no data for a slot gets the
// slot filled by its own next widget, or the slot is left out. Nothing here
// invents a number — a missing value is "—" or the widget's own empty text.
// ---------------------------------------------------------------------------
const LIST_URL = '/dashboard/ats/home/list';
const IN = new Intl.NumberFormat('en-IN');
const fmt = (n) => IN.format(Number(n) || 0);
const rupees = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`;
const cap = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : s);
const errText = (e) => (e && e.response && e.response.data && e.response.data.error) || 'This part could not be loaded. Press Refresh to try again.';
const arr = (v) => (Array.isArray(v) ? v : []);

// Tile id → icon + tone (the reference's round tinted badges).
const LOOK = {
  'open-jobs': ['briefcase', 'blue'],
  people: ['users', 'green'],
  'prof-unique': ['user', 'green'],
  'prof-repeat': ['users', 'amber'],
  interviews: ['calendar', 'amber'],
  'client-feedback': ['chat', 'violet'],
  selected: ['user', 'teal'],
  'will-join': ['calendar', 'blue'],
  joined: ['check', 'green'],
  overdue: ['alert', 'red'],
  rejected: ['x', 'red'],
  'my-review': ['clock', 'amber'],
  clients: ['building', 'blue'],
  submitted: ['send', 'violet'],
  'agreement-pending': ['file', 'amber'],
  positions: ['briefcase', 'blue'],
  'to-review': ['clock', 'amber'],
  'iv-internal': ['calendar', 'amber'],
  offers: ['handshake', 'violet'],
  joining: ['check', 'green'],
  'my-action': ['list', 'blue'],
  'tasks-today': ['clock', 'amber'],
  'iv-today': ['calendar', 'violet'],
  feedback: ['chat', 'violet'],
  'my-jobs': ['briefcase', 'blue'],
  'my-joins': ['check', 'green'],
};
export const LEAD_LAYOUTS = ['superadmin', 'admin', 'manager', 'asstmanager', 'stl'];

// ---- the 6 KPI tiles ------------------------------------------------------------------
// The role's own tiles from the server; when it sends fewer than six, the sixth
// is another number the same response already carries (never a made-up one).
export function buildTiles(data, ws) {
  const kpi = ws.find((w) => w.type === 'kpis');
  const L = data.layout;
  const g = data.greeting;
  // The greeting is built from a fixed list and only drops zeros, so a
  // missing item means 0. Without an items list the value is unknown.
  const gItem = (id) => (g && Array.isArray(g.items) ? ((g.items.find((i) => i.id === id) || {}).value || 0) : null);
  let tiles = kpi ? arr(kpi.tiles).slice() : [];
  const has = (id) => tiles.some((t) => t.id === id);
  if (kpi && tiles.length < 6) {
    if (LEAD_LAYOUTS.includes(L) && !has('client-feedback')) {
      const v = gItem('client-feedback');
      if (v !== null) {
        const at = Math.max(0, tiles.findIndex((t) => t.id === 'interviews') + 1) || tiles.length;
        tiles.splice(at, 0, {
          id: 'client-feedback', label: 'Client has not replied', value: v, drill: 'client-feedback',
          zero: 'Every client has replied', help: 'People sent to the client with no reply yet (the client has not answered).',
        });
      }
    } else if (L === 'tl' && !has('overdue')) {
      const v = gItem('late');
      if (v !== null) tiles.push({ id: 'overdue', label: 'Late', value: v, drill: 'overdue', zero: 'Nothing is late', help: 'Work that is past its due date.', goodWhen: 'down', tone: 'red' });
    } else if (L === 'bde' && !has('agreement-pending')) {
      const u = ws.find((w) => w.id === 'unsigned' && w.type === 'clients');
      if (u) tiles.push({ id: 'agreement-pending', label: 'Unsigned agreements', value: u.total, drill: u.drill, zero: 'All agreements are signed', help: 'Clients with open requirements and no signed agreement.' });
    }
  }
  if (!kpi && L === 'recruiter') {
    // The recruiter's page has no number row; its widgets carry the counts.
    const by = (id) => ws.find((w) => w.id === id);
    const t = by('tasks'); const iv = by('iv-today'); const fb = by('feedback'); const jobs = by('jobs'); const tg = by('target');
    tiles = [
      t && { id: 'my-action', label: 'My tasks', value: Number(t.more) || 0, drill: t.drill, zero: 'No open tasks', help: 'Everything waiting for you to act.' },
      t && { id: 'tasks-today', label: 'Due today', value: t.total, zero: 'Nothing due today', help: 'Steps and calls due today (late ones included).' },
      iv && { id: 'iv-today', label: 'Interviews today', value: iv.total, drill: iv.drill, zero: iv.zero },
      fb && { id: 'feedback', label: 'Interview done, no feedback', help: 'Interviews that have happened but nobody has recorded the feedback yet.', value: fb.total, drill: fb.drill, zero: fb.zero },
      jobs && { id: 'my-jobs', label: 'My open requirements', value: jobs.total, drill: jobs.drill, zero: jobs.zero },
      tg && { id: 'my-joins', label: 'Joinings this month', value: tg.value, drill: tg.drill, zero: tg.zero, sub: tg.target ? `of ${fmt(tg.target)} target` : null },
    ].filter(Boolean);
  }
  return tiles;
}

function Tile({ t, onDrill, prevWord }) {
  const [icon, tone] = LOOK[t.id] || ['chart', 'blue'];
  const d = t.delta || null;
  const quiet = !t.value && (!d || d.dir === 'same');
  const pct = !quiet && d && typeof d.pct === 'number' && Number.isFinite(d.pct) ? d.pct : undefined;
  const sub = t.value ? (t.sub || (!quiet && d ? d.text : null)) : t.zero;
  const title = [t.help, t.value ? t.sub : null, d && !quiet ? d.text : null].filter(Boolean).join(' · ') || undefined;
  const tile = (
    <KpiTile
      icon={icon}
      tone={t.tone === 'red' && t.value ? 'red' : tone}
      label={t.label}
      value={t.value}
      sub={sub || undefined}
      delta={pct}
      deltaLabel={pct !== undefined && prevWord ? `vs ${prevWord}` : undefined}
      upIsGood={t.goodWhen !== 'down'}
      title={title}
      onClick={t.drill && t.value ? () => onDrill(t.drill) : undefined}
    />
  );
  // a line under the card that opens its own list (Rejected: "5 of them rejected more than once →", founder 2026-12-09)
  if (!(t.more && t.more.drill && (t.value || t.more.always))) return tile;
  return (
    <div className="v4-tilewrap">
      {tile}
      <button type="button" className={`v4-tilemore${t.more.tone === 'blue' ? ' is-blue' : ''}`} onClick={() => onDrill(t.more.drill)}>{t.more.text}</button>
    </div>
  );
}

// ---- Needs attention -------------------------------------------------------------------
function attentionOf(data, ws, onDrill) {
  const L = data.layout;
  const it = (key, count, label, sub, tone, button, drill, to) => ({
    key, count, label, sub, tone,
    action: to ? { label: button, to } : drill ? { label: button, onClick: () => onDrill(drill) } : undefined,
  });
  const lines = ws.find((w) => w.type === 'lines');
  let items = [];
  if (lines) {
    items = arr(lines.lines).map((l) => it(l.id, l.count, l.label, l.sub, l.tone === 'red' ? 'red' : 'amber', l.button || 'Open', l.drill, l.to));
  } else if (L === 'tl' && data.greeting && Array.isArray(data.greeting.items)) {
    items = data.greeting.items.map((i) => it(i.id, i.value, cap(i.label), null, i.tone === 'red' ? 'red' : 'amber', i.id === 'my-review' ? 'Check' : 'Open', i.drill));
  } else if (L === 'recruiter') {
    const by = (id) => ws.find((w) => w.id === id);
    const t = by('tasks'); const fb = by('feedback'); const iv = by('iv-today');
    if (t && t.total) items.push(it('tasks', t.total, 'Tasks due today', 'Late steps and calls due today', 'red', 'Do it', t.drill));
    if (fb && fb.total) items.push(it('feedback', fb.total, fb.title, 'Waiting for the client\'s reply', 'amber', 'Chase', fb.drill));
    if (iv && iv.total) items.push(it('iv-today', iv.total, iv.title, null, 'blue', 'Open', iv.drill));
  } else if (L === 'bde') {
    const fb = ws.find((w) => w.id === 'client-fb'); const un = ws.find((w) => w.id === 'unsigned');
    if (fb && fb.total) items.push(it('client-fb', fb.total, fb.title, 'Sent to the client, no reply yet', 'amber', 'Chase', fb.drill));
    if (un && un.total) items.push(it('unsigned', un.total, 'Clients with unsigned agreement', 'Open requirements, agreement not signed', 'red', 'Review', un.drill));
  }
  // CARRIED OVER FROM YESTERDAY (Audit 203): follow-ups not done and profiles still to review since the last working day.
  if (data.carryOver && data.carryOver.count > 0) items.unshift(it('carry-over', data.carryOver.count, 'Carried over from yesterday', `${data.carryOver.followUps.length} follow-ups and ${data.carryOver.toReview.length} profiles to review`, 'amber', 'Open', null, '/ats/follow-ups'));
  // The follow-ups line ("N candidates not followed up yet") is a problem to act on.
  const notes = [];
  arr(data.extras).filter((x) => x && !x.button).forEach((x) => {
    if (x.value > 0 && x.drill) items.push(it(x.id, x.value, cap(x.label), null, x.tone === 'red' ? 'red' : 'blue', 'Open', x.drill));
    else if (!x.value && x.label) notes.push(x.label);
  });
  return { items, more: lines ? Number(lines.more) || 0 : 0, empty: (lines && lines.empty) || 'Nothing needs attention. All caught up.', notes };
}

// ---- Top requirements needing attention (the open jobs, most late first) ----------------
function LateJobs({ params, reload, total, drill, onDrill, mayOpen }) {
  const navigate = useNav(); // opens over the dashboard (inPlace.jsx)
  const [st, setSt] = useState({ loading: true });
  const key = JSON.stringify(params);
  useEffect(() => {
    let live = true;
    setSt((s) => ({ ...s, loading: true }));
    api.get(LIST_URL, { params: { ...params, set: '__jobs', d_sort: 'late', d_size: 25 } })
      .then((r) => { if (live) setSt({ data: r.data }); })
      .catch((e) => { if (live) setSt({ error: errText(e) }); });
    return () => { live = false; };
  }, [key, reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = st.data ? arr(st.data.rows).filter((r) => r.late > 0 || !arr(r.recruiters).length).slice(0, 5) : [];
  return (
    <Panel
      title="Top requirements needing attention"
      icon="calendar"
      iconTone="blue"
      className="av4-reqs"
      flush
      action={total && drill ? { label: `View all ${fmt(total)}`, onClick: () => onDrill(drill) } : null}
    >
      {st.error && <div className="notice red av4-pad">{st.error}</div>}
      {!st.data && !st.error && <div className="ak-empty">Loading the open requirements…</div>}
      {st.data && !rows.length && <div className="ak-empty">No open requirement has late work or is missing a recruiter.</div>}
      {rows.length > 0 && (
        <table className="ak-table av4-tbl">
          <colgroup><col className="av4-c1" /><col className="av4-c2" /><col className="av4-c3" /><col className="av4-c4" /></colgroup>
          <thead><tr><th>Req. ID</th><th>Role / Position</th><th>Department</th><th className="num">Late</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={r.id}
                className={mayOpen ? 'ak-row-click' : ''}
                onClick={mayOpen ? () => navigate(`/requirements/${r.id}`) : undefined}
                title={[r.title, r.client, r.tl ? `Team lead: ${r.tl}` : null, arr(r.recruiters).length ? `Recruiter: ${r.recruiters.join(', ')}` : 'No recruiter yet'].filter(Boolean).join(' · ')}
              >
                <td className="av4-code">{r.reqCode || '—'}</td>
                <td className="av4-ellip"><span className="av4-strong">{r.title}</span>{r.client && <span className="av4-sub">{r.client}</span>}</td>
                <td className="av4-ellip">{r.department || '—'}</td>
                <td className="num">{r.late ? <span className="ak-bad">{fmt(r.late)}</span> : <Pill tone="amber">No recruiter</Pill>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

// The recruiter's "My jobs by priority" / the BDE's "Open jobs per client" in the same slot.
function JobsTable({ w, onDrill }) {
  const tone = { Urgent: 'red', High: 'amber', Medium: 'blue', Low: 'slate' };
  const isClients = w.type === 'clients';
  const rows = arr(w.rows);
  const withNote = isClients && rows.some((r) => r.sub);
  return (
    <Panel
      title={w.title}
      icon={isClients ? 'building' : 'briefcase'}
      className="av4-reqs av4-mid"
      flush
      action={w.drill && w.total > rows.length ? { label: `View all ${fmt(w.total)}`, onClick: () => onDrill(w.drill) } : null}
    >
      {!rows.length ? <div className="ak-empty">{w.zero || 'No data available'}</div> : (
        <table className="ak-table av4-tbl">
          <thead>
            {isClients
              ? <tr><th>Client</th>{withNote && <th>Note</th>}<th className="num">Open requirements</th></tr>
              : <tr><th>Requirement</th><th>Priority</th><th className="num">In process</th></tr>}
          </thead>
          <tbody>
            {rows.map((r) => (isClients ? (
              <tr key={r.id}>
                <td className="av4-ellip">{r.to ? <Link className="av4-strong av4-link" to={r.to}>{r.name}</Link> : <span className="av4-strong">{r.name}</span>}</td>
                {withNote && <td className="av4-ellip av4-muted">{r.sub || '—'}</td>}
                <td className="num">{r.count ? <button type="button" className="av4-n" onClick={() => onDrill(r.drill)}>{fmt(r.count)}</button> : '—'}</td>
              </tr>
            ) : (
              <tr key={r.id}>
                <td className="av4-ellip"><span className="av4-strong">{r.title}</span>{r.client && <span className="av4-sub">{r.client}</span>}</td>
                <td><Pill tone={tone[r.priority] || 'blue'}>{r.priority || '—'}</Pill></td>
                <td className="num">{r.inProcess ? <button type="button" className="av4-n" onClick={() => onDrill(r.drill)}>{fmt(r.inProcess)}</button> : <span className="av4-muted">Nobody yet</span>}</td>
              </tr>
            )))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

// ---- Department performance -----------------------------------------------------------
// Every column says what it counts, in the second line of its header (the server sends
// w.columns with a plain "basis"): as of today / the dates picked / in total. A real zero is
// a quiet grey 0 (never a dash: a dash would look like "no data loaded"); a dash only
// means "does not apply" (the No department row has no team leads).
const DEPT_COLS = [['openJobs', 'Open requirements', 'Requirements open now'], ['active', 'In process', 'People on a requirement now'], ['interviews', 'Interviews', 'Interviews in the dates you picked'], ['selected', 'Selected', 'Selected or offered, not joined yet'], ['joined', 'Joined', 'Joined in the dates you picked'], ['late', 'Late', 'Work past its due date']];
const DOTS = ['blue', 'green', 'amber', 'violet', 'teal', 'pink', 'red', 'slate'];
const BASIS_TIP = { now: 'as of today', period: 'in the dates you picked', total: 'in total, whatever the date' };
function Zero({ what }) {
  return <span className="av4-zero" title={what ? `None: ${what}` : 'None'}>0</span>;
}
// Candidates by department and step (founder 2026-11-28): one row per department, one column per step, every number opens the list.
// The page's department / client filters and its dates apply (utils/atsHome.js deptStagesWidget says how the dates are read).
const DS_TONE = { joined: ' is-green', dropped: ' is-red', rejected: ' is-red' };
function DeptStages({ w, onDrill }) {
  const steps = arr(w.steps);
  const n = (r, key, drills, label) => {
    const v = r[key];
    return v
      ? <button type="button" className={`av4-n${DS_TONE[key] || ''}`} title={`${label}: open the list`} onClick={() => onDrill(drills[key])}>{fmt(v)}</button>
      : <Zero what={label} />;
  };
  return (
    <Panel title="Candidates by department and step" sub={`Each number is applications ${w.basis} - a person on two requirements counts twice. Click a number to see who.`} icon="chart" className="av4-dstages" flush>
      <div className="av4-scroll">
        <table className="ak-table av4-tbl av4-dstbl">
          <thead>
            <tr>
              <th className="av4-ds-dept">Department</th>
              {steps.map((s) => <th key={s.key} className="num"><span className="av4-th-l">{s.label}</span></th>)}
              <th className="num av4-ds-total"><span className="av4-th-l">Total</span></th>
            </tr>
          </thead>
          <tbody>
            {arr(w.rows).map((r) => (
              <tr key={r.department || 'none'}>
                <td className="av4-ds-dept">{r.department || <Pill tone="red">No department</Pill>}</td>
                {steps.map((s) => <td key={s.key} className="num">{n(r, s.key, r.drills || {}, `${r.department || 'No department'} · ${s.label}`)}</td>)}
                <td className="num av4-ds-total">{n(r, 'total', r.drills || {}, `${r.department || 'No department'} · every step`)}</td>
              </tr>
            ))}
          </tbody>
          {w.totals && (
            <tfoot>
              <tr className="av4-total">
                <td className="av4-ds-dept">All departments</td>
                {steps.map((s) => <td key={s.key} className="num">{n(w.totals, s.key, w.totalDrills || {}, `All departments · ${s.label}`)}</td>)}
                <td className="num av4-ds-total">{n(w.totals, 'total', w.totalDrills || {}, 'All departments · every step')}</td>
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </Panel>
  );
}

function DeptPerf({ w, onDrill, onPickDept, tls }) {
  const tlRows = tls && tls.data ? arr(tls.data.rows) : null;
  const tlCount = (d) => {
    const g = tls && tls.data && arr(tls.data.groups).find((x) => x.department === (d || 'No department'));
    return g ? arr(g.rows).length : 0;
  };
  const cols = arr(w.columns).length ? w.columns : DEPT_COLS.map(([key, label, hint]) => ({ key, label, hint, basis: '', kind: 'now' }));
  const jn = w.joinNote;
  const cell = (r, c, drills) => {
    const v = r[c.key];
    const tone = c.key === 'late' ? ' is-red' : c.key === 'joined' || c.key === 'joinedTotal' ? ' is-green' : '';
    return v
      ? <button type="button" className={`av4-n${tone}`} title={`${c.label} ${c.basis} — open the list`} onClick={(e) => { e.stopPropagation(); onDrill(drills[c.key]); }}>{fmt(v)}</button>
      : <Zero what={`${c.label} ${c.basis}`} />;
  };
  const joinWord = (cols.find((c) => c.key === 'joined') || {}).basis;
  return (
    <Panel title="Department performance" sub="Click a department to see only it" icon="chart" className="av4-dept" flush>
      {!arr(w.rows).length ? <div className="ak-empty">No department in your area yet.</div> : (
        <>
          <div className="av4-scroll">
            <table className="ak-table av4-tbl av4-dtbl">
              <thead>
                <tr>
                  <th>Department</th>
                  {cols.map((c) => (
                    <th key={c.key} className={`num av4-th is-${c.kind}`} title={`${c.hint || c.label} (${BASIS_TIP[c.kind] || c.basis})`}>
                      <span className="av4-th-l">{c.label}</span><small className="av4-th-b">{c.basis}</small>
                    </th>
                  ))}
                  <th className="num av4-th is-now" title="Team leads in this department"><span className="av4-th-l">Team leads</span><small className="av4-th-b">&nbsp;</small></th>
                </tr>
              </thead>
              <tbody>
                {w.rows.map((r, i) => (
                  <tr key={r.department || 'none'} className={`ak-row-click${r.picked ? ' av4-picked' : ''}`} onClick={() => r.active && onDrill(r.drills.active)}>
                    <td>
                      {r.fixNeeded
                        ? <Pill tone="red">No department</Pill>
                        : (
                          <button type="button" className="av4-dept-pick" title={`Show only ${r.department}`} onClick={(e) => { e.stopPropagation(); onPickDept(r.department); }}>
                            <span className={`av4-dot ak-f-${DOTS[i % DOTS.length]}`} aria-hidden="true" />{r.department}
                          </button>
                        )}
                    </td>
                    {cols.map((c) => <td key={c.key} className={`num av4-c-${c.kind}`}>{cell(r, c, r.drills)}</td>)}
                    <td className="num">
                      {r.fixNeeded
                        ? <span className="av4-dash" title="Does not apply: these requirements have no department">–</span>
                        : tlCount(r.department)
                          ? <button type="button" className="av4-n" title={`Show ${r.department || 'this department'} and its team leads`} onClick={(e) => { e.stopPropagation(); if (r.department) onPickDept(r.department); }}>{fmt(tlCount(r.department))}</button>
                          : <Zero what="team leads" />}
                    </td>
                  </tr>
                ))}
              </tbody>
              {w.totals && (
                <tfoot>
                  <tr className="av4-total">
                    <td>All departments</td>
                    {cols.map((c) => <td key={c.key} className={`num av4-c-${c.kind}`}>{cell(w.totals, c, w.totalDrills || {})}</td>)}
                    <td className="num">{tlRows ? (tlRows.length ? fmt(tlRows.length) : <Zero what="team leads" />) : <span className="av4-dash" title="Loading">…</span>}</td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
          <div className="av4-dnotes">
            <div className="av4-note">
              {'Open requirements, In process, Selected and Late are as of today. '}
              {w.periodAll ? 'Everything else counts from the start. ' : `Interviews and Joined (${joinWord || 'in the dates picked'}) follow the dates you picked. `}
              {'Joined in total is everyone marked Joined, whatever the date.'}
            </div>
            {jn && jn.noDate > 0 && (
              <div className="av4-note is-warn">
                <b>{fmt(jn.noDate)}</b> {jn.noDate === 1 ? 'person is' : 'people are'} marked Joined but {jn.noDate === 1 ? 'has' : 'have'} no joining date, so {jn.noDate === 1 ? 'is' : 'are'} in the total but in no month.{' '}
                <button type="button" className="link-btn" onClick={() => onDrill(jn.drills.noDate)}>See who</button>
              </div>
            )}
            {jn && jn.wrong > 0 && (
              <div className="av4-note is-bad">
                <b>{fmt(jn.wrong)}</b> {jn.wrong === 1 ? 'joining date looks' : 'joining dates look'} wrong (like 2203 or 1954){jn.noMonth - jn.noDate >= jn.wrong ? `, so ${jn.wrong === 1 ? 'that person is' : 'those people are'} also in no month` : ''}.{' '}
                <button type="button" className="link-btn" onClick={() => onDrill(jn.drills.wrong)}>See who</button>
              </div>
            )}
            {jn && jn.moved > 0 && (
              <div className="av4-note">
                {fmt(jn.moved)} more {jn.moved === 1 ? 'has' : 'have'} no joining date typed and {jn.moved === 1 ? 'is' : 'are'} counted in the month they were moved to Joined.{' '}
                <button type="button" className="link-btn" onClick={() => onDrill(jn.drills.moved)}>See who</button>
              </div>
            )}
          </div>
        </>
      )}
    </Panel>
  );
}

// ---- Team snapshot: team leads (or a TL's recruiters) · recruiters' waiting work --------
// [key, label, basis]: the second header line says what the column counts.
const TL_COLS = [['openJobs', 'Open requirements', 'today'], ['inProcess', 'In process', 'today'], ['interviews', 'Interviews', 'dates'], ['selected', 'Selected', 'today'], ['joined', 'Joined', 'dates'], ['joinedTotal', 'Joined', 'in total'], ['late', 'Late', 'today']];
function TeamSnapshot({ tlsW, tls, peopleW, onDrill, onShowAll }) {
  const periodAll = !!(tls && tls.data && tls.data.periodAll);
  const word = (tls && tls.data && tls.data.word) || 'in the dates picked';
  const tlCols = TL_COLS.filter(([k]) => !(periodAll && k === 'joined'));
  const basisOf = (b) => (b === 'today' ? 'as of today' : b === 'dates' ? word : b);
  const tabs = [tlsW && 'tls', peopleW && 'people'].filter(Boolean);
  const [tab, setTab] = useState(tabs[0]);
  const cur = tabs.includes(tab) ? tab : tabs[0];
  const tlRows = tls && tls.data ? arr(tls.data.rows) : [];
  const single = tlRows.length === 1 && arr(tlRows[0].recruiters).length > 0;
  const tlLabel = single ? 'Recruiters' : 'Team leads';
  const shown = single
    ? tlRows[0].recruiters.slice().sort((x, y) => y.late - x.late || y.inProcess - x.inProcess).slice(0, 5)
    : tlRows.slice().sort((x, y) => y.late - x.late || y.inProcess - x.inProcess || y.openJobs - x.openJobs).slice(0, 5);
  const N = (r, k) => (r[k]
    ? <button type="button" className={`av4-n${k === 'late' ? ' is-red' : k === 'joined' || k === 'joinedTotal' ? ' is-green' : ''}`} onClick={() => onDrill(r.drills[k])}>{fmt(r[k])}</button>
    : <span className="av4-zero" title="None">0</span>);
  let action = null;
  if (cur === 'tls' && tlRows.length > 0) action = { label: single ? 'View team' : `View all ${fmt(tlRows.length)}`, onClick: onShowAll };
  if (cur === 'people' && peopleW && peopleW.to && peopleW.total > arr(peopleW.rows).length) action = { label: `View all ${fmt(peopleW.total)}`, to: peopleW.to };
  const extra = tabs.length > 1 ? (
    <span className="av4-tabs" role="tablist" aria-label="Team snapshot view">
      {tabs.map((t) => (
        <button key={t} type="button" role="tab" aria-selected={cur === t} className={cur === t ? 'on' : ''} onClick={() => setTab(t)}>
          {t === 'tls' ? tlLabel : 'Waiting work'}
        </button>
      ))}
    </span>
  ) : null;
  return (
    <Panel title="Team snapshot" icon="team" iconTone="blue" className="av4-team" flush extra={extra} action={action}>
      {cur === 'tls' && (
        !tls || tls.loading ? <div className="ak-empty">Loading the team...</div>
          : tls.error ? <div className="notice red av4-pad">{tls.error}{tls.retry && <> <button type="button" className="btn btn-sm" onClick={tls.retry}>Try again</button></>}</div>
            : !shown.length ? <div className="ak-empty">No team lead here yet. Team leads show once requirements or recruiters are given to them.</div> : (
              <div className="av4-scroll">
                <table className="ak-table av4-tbl">
                  <thead><tr><th>{single ? 'Recruiter' : 'Team lead'}</th>{tlCols.map(([k, l, bs]) => <th key={k} className="num av4-th"><span className="av4-th-l">{l}</span><small className="av4-th-b">{basisOf(bs)}</small></th>)}</tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.id}>
                        <td><span className="ak-person"><Avatar name={r.name} size={24} /><span title={r.department ? `${r.name} · ${r.department}` : r.name}>{r.name}</span></span></td>
                        {tlCols.every(([k]) => !r[k])
                          ? <td colSpan={tlCols.length} className="small-muted">No requirements yet</td>
                          : tlCols.map(([k]) => <td key={k} className="num">{N(r, k)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
      )}
      {cur === 'people' && peopleW && (
        !arr(peopleW.rows).length ? <div className="ak-empty">Nobody has work waiting. All caught up.</div> : (
          <div className="av4-scroll">
            <table className="ak-table av4-tbl">
              <thead><tr><th>{peopleW.who || 'Person'}</th><th className="num">Waiting</th><th className="num">Due today</th><th className="num">Late</th></tr></thead>
              <tbody>
                {peopleW.rows.map((r) => (
                  <tr key={r.key}>
                    <td><span className="ak-person"><Avatar name={r.name} size={24} /><span>{r.name}</span></span></td>
                    <td className="num">{N(r, 'pending')}</td>
                    <td className="num">{N(r, 'dueToday')}</td>
                    <td className="num">{r.overdue ? <button type="button" className="av4-n is-red" onClick={() => onDrill(r.drills.overdue)}>{fmt(r.overdue)}</button> : <span className="av4-zero" title="None">0</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}
    </Panel>
  );
}

// ---- Row 4: Joinings · Money · Hiring progress · Recent activity ----------------------
function Joinings({ w, onDrill }) {
  const points = arr(w.points).map((p) => ({ label: p.label, value: p.value, onClick: p.value ? () => onDrill(p.drill) : undefined }));
  return (
    <Panel title={w.title} sub={w.sub} icon="chart" className="av4-chart">
      <LineChart points={points} height={178} empty={w.zero || 'No joinings in the last 6 months'} title={w.title} />
      {w.note && (
        <div className="av4-note">
          {w.note}{' '}
          {w.noMonthDrill && <button type="button" className="link-btn" onClick={() => onDrill(w.noMonthDrill)}>See who</button>}
        </div>
      )}
    </Panel>
  );
}

const MONEY_LOOK = { invoiced: ['file', 'green'], received: ['rupee', 'blue'], pending: ['clock', 'amber'] };
function Money({ w, onDrill }) {
  return (
    <Panel title={w.title} icon="rupee" iconTone="green" className="av4-money">
      <ul className="av4-money-list">
        {arr(w.rows).map((r) => {
          const [icon, tone] = MONEY_LOOK[r.id] || ['rupee', 'blue'];
          const d = r.delta && r.delta.dir !== 'same' ? r.delta : null;
          return (
            <li key={r.id} className={r.tone === 'red' ? 'is-red' : ''}>
              <span className={`av4-mic ak-t-${r.tone === 'red' ? 'red' : tone}`}><Icon name={icon} size={16} /></span>
              <span className="av4-mtxt">
                <span className="av4-mlabel">{r.label}</span>
                {r.value
                  ? <button type="button" className="av4-mval" onClick={() => onDrill(r.drill)} title="Open the list">{rupees(r.value)}</button>
                  : <span className="av4-mval is-none">{r.zero || '—'}</span>}
                {r.value > 0 && r.sub && <span className="av4-msub">{r.sub}</span>}
                {d && <span className={`av4-mdelta ${d.dir === 'up' ? (r.id === 'pending' ? 'down' : 'up') : (r.id === 'pending' ? 'up' : 'down')}`}>{d.text}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Hiring({ w, onDrill }) {
  const rows = arr(w.rows);
  const at = (label, i) => rows.find((r) => r.label === label) || rows[i] || null;
  const added = at('Added', 0); const sent = at('Sent to client', 1); const iv = at('Interview', 2);
  const sel = at('Selected', 3); const joined = at('Joined', 4);
  const selN = sel ? Number(sel.value) || 0 : 0;
  const joinN = joined ? Number(joined.value) || 0 : 0;
  const data = sel ? [
    { label: 'Joined', value: joinN, tone: 'green', onClick: joinN ? () => onDrill(joined.drill) : undefined },
    { label: 'Not joined yet', value: Math.max(0, selN - joinN), tone: 'blue' },
  ] : [];
  const step = (r) => r && (
    <li key={r.label} title={r.def}>
      <span>{r.label === 'Added' ? 'Added in the dates picked' : r.label}</span>
      {r.value ? <button type="button" className="av4-n" onClick={() => onDrill(r.drill)}>{fmt(r.value)}</button> : <span className="av4-dash">0</span>}
      {r.conv !== undefined && r.conv !== null ? <span className="av4-conv" title="Of the people at the step before: reached this step / dropped off">{`${r.conv}% · drop ${r.drop}%`}</span> : null}
    </li>
  );
  return (
    <Panel title={w.title} sub={`People added ${w.period || ''}`.trim()} icon="trend" className="av4-hiring">
      <DonutChart data={data} centerValue={fmt(selN)} centerLabel="Selected" size={120} empty={`Nobody selected ${w.period || ''}`.trim()} title={w.title} />
      <ul className="av4-steps">{[added, sent, iv, sel, joined].map(step)}</ul>
    </Panel>
  );
}

const TODAY_LOOK = { added: ['user', 'blue'], sent: ['send', 'violet'], interviews: ['calendar', 'amber'], offers: ['star', 'teal'], joined: ['check', 'green'] };
function Activity({ today, banner, onDrill }) {
  return (
    <Panel title="Recent activity" sub={today ? today.title : null} icon="clock" className="av4-activity">
      <ul className="av4-feed">
        {today && arr(today.items).map((i) => {
          const [icon, tone] = TODAY_LOOK[i.id] || ['list', 'blue'];
          return (
            <li key={i.id} title={i.hint}>
              <span className={`av4-fic ak-t-${tone}`}><Icon name={icon} size={14} /></span>
              <span className="av4-ftxt">{i.label}</span>
              {i.value ? <button type="button" className="av4-n" onClick={() => onDrill(i.drill)}>{fmt(i.value)}</button> : <span className="av4-dash">–</span>}
            </li>
          );
        })}
      </ul>
      {banner && (
        <div className="av4-banner">
          <Pill tone="amber">Activity not logged</Pill>
          <span>{banner.text}</span>
          {banner.to && <Link className="ak-panel-link" to={banner.to}>{banner.toLabel}</Link>}
        </div>
      )}
    </Panel>
  );
}

// ---- Collapsed sections below the reference layout ------------------------------------
const FOLD_KEY = 'atsd_v4_open';
function readOpen() {
  try { const v = JSON.parse(localStorage.getItem(FOLD_KEY) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function Fold({ id, title, count, open, onToggle, children }) {
  return (
    <section className={`av4-fold${open ? ' is-open' : ''}`} id={`av4-fold-${id}`}>
      <button type="button" className="av4-fold-h" aria-expanded={open} onClick={onToggle}>
        <span className="av4-fold-c" aria-hidden="true">{open ? '▾' : '▸'}</span>
        <span className="av4-fold-t">{title}</span>
        {count !== undefined && count !== null && <span className="av4-fold-n">{fmtNum(count)}</span>}
        <span className="av4-fold-x">{open ? 'Hide' : 'Show'}</span>
      </button>
      {open && <div className="av4-fold-b">{children}</div>}
    </section>
  );
}
const FOLD_NAMES = { banner: 'Activity not logged', cleanup: 'Data cleanup', tls: 'Team leads', openjobs: 'Open requirements', today: 'Today' };
const foldCount = (w) => (w.type === 'openjobs' || w.type === 'rejections' ? w.total : w.type === 'people' || w.type === 'list' || w.type === 'jobs' || w.type === 'clients' || w.type === 'review' ? w.total : undefined);

// what a recruiter's / a team lead's "Today" already shows in its own simple way (RecruiterHome.jsx, TlHome.jsx)
const SIMPLE_CARDS = ['missed', 'attention', 'w:tasks'].map(cardKey);
const LEAD_CARDS = ['attention', 'w:review'].map(cardKey);
// the topics in a login's own words (DashTabs.jsx)
const OWN_TOPICS = {
  recruiter: { today: ['Today', 'Your work for today'], reqs: ['Requirements', 'The requirements you work on'], cands: ['Candidates', 'Where your candidates are'], iv: ['Interviews', 'Your interviews and their results'], join: ['Joinings & drops', 'Your joinings, and who left'], rej: ['Rejected', 'Your candidates who were rejected, and why'], history: ['History', 'Everything you did, newest first'] },
  tl: { today: ['Today', 'The work of your team now'], team: ['Team', 'Your recruiters'], cands: ['Candidates', 'Where your team\'s candidates are'] },
  bde: { today: ['Today', 'The work with your clients now'], reqs: ['Requirements', 'The requirements of your clients'], cands: ['Candidates', 'Where the candidates of your clients are'], team: ['Team', 'Results of the team'] },
};

// ---- The page ----------------------------------------------------------------------------
export default function AtsV4({
  data, params, reload, tls, user, onDrill, onPickDept, draw, cleanupLink, prevWord, onCand, mid, moreTop,
}) {
  const lead = data.layout === 'tl';
  // ONE LOOK FOR EVERY LOGIN (founder 2026-12-11: "andhari logins, valla related info ... vallaki kuda inthey simple ga kanipincheylaaga design
  // cheyyu"): the numbers on top, one topic at a time, each login's own data under it. First made for the company's dashboard:
  // THE COMPANY'S DASHBOARD (founder 2026-12-11: "chaala clumsy ga, confusion ga undi ... mottham 360 degrees cover avvali, pin to pin chinna info
  // ayina dhorakali, but simple ga, neat ga, clear ga"): nothing is taken away - the numbers stay on top, every box is under its own topic, one
  // topic at a time, and "Find" opens any number by its name (DashTabs.jsx)
  const boss = LEAD_LAYOUTS.includes(data.layout);
  const [topic, setTopic0] = useState(() => { try { return sessionStorage.getItem('atsd_topic') || 'today'; } catch { return 'today'; } });
  const setTopic = (t) => { setTopic0(t); try { sessionStorage.setItem('atsd_topic', t); } catch { /* this visit only */ } };
  const simple = lead || data.layout === 'recruiter'; // their Today is one work list (RecruiterHome.jsx, TlHome.jsx)
  const ws = arr(data.widgets);
  const used = new Set();
  const take = (pred) => {
    const w = ws.find((x) => !used.has(x.id) && pred(x));
    if (w) used.add(w.id);
    return w || null;
  };
  const workspace = take((w) => w.type === 'workspace'); // BDE: My Business Workspace (2026-10-10), first on the page
  const missed = take((w) => w.type === 'missed'); // a recruiter's "My missed items" (2026-10-12), above the rest
  take((w) => w.type === 'kpis');
  const allTiles = buildTiles(data, ws);
  const tiles = allTiles.filter((t) => !t.teamJoin);
  const teamTiles = allTiles.filter((t) => t.teamJoin); // "Team A joinings", "Team B joinings": their own cards under the numbers
  const lines = take((w) => w.type === 'lines');
  // Drops & replacements (utils/atsHome.js dropsWidget, 2026-11-10): its own row under Needs attention, never folded away
  const drops = take((w) => w.id === 'drops');
  const dropMonths = take((w) => w.id === 'drops-months'); // the month-by-month table under it (2026-11-10)
  void lines;
  const att = attentionOf(data, ws, onDrill);
  const openjobs = ws.find((w) => w.type === 'openjobs') || null;
  const tlsW = ws.find((w) => w.type === 'tls') || null;
  const middle = openjobs ? null : take((w) => w.type === 'jobs') || take((w) => w.type === 'clients' && w.id === 'per-client');
  const depts = take((w) => w.type === 'depts');
  const deptStages = take((w) => w.type === 'deptStages'); // Candidates by department and step (2026-11-28)
  const left3 = depts ? null : take((w) => w.type === 'review') || take((w) => w.type === 'tasks') || take((w) => w.type === 'list');
  const peopleW = take((w) => w.type === 'people');
  const right3 = tlsW || peopleW ? null : take((w) => w.type === 'list') || take((w) => w.type === 'clients');
  const line = take((w) => w.type === 'line');
  const money = take((w) => w.type === 'money');
  const funnel = take((w) => w.type === 'funnel');
  const sourcesW = take((w) => w.type === 'sources');
  const ageingW = take((w) => w.type === 'ageing');
  const fillW = take((w) => w.type === 'fill');
  const ivMonthsW = take((w) => w.type === 'ivmonths');
  const profilesW = take((w) => w.type === 'profiles'); // unique and repeat profiles
  const recWorkW = take((w) => w.type === 'recwork'); // recruiters: requirements and results (2026-12-04)
  const renewalsW = take((w) => w.type === 'renewals'); // agreements ending / renewing (2026-12-04)
  const hfunnelW = take((w) => w.type === 'hfunnel'); // the three operations widgets (2026-12-03)
  const ivOpsW = take((w) => w.type === 'ivops');
  const offerJoinW = take((w) => w.type === 'offerjoin');
  const today = take((w) => w.type === 'today');
  const banner = take((w) => w.type === 'banner');
  const picture = take((w) => w.type === 'picture'); // the complete ATS picture (utils/atsHome.js pictureWidget, 2026-12-09)
  const fill = [];
  const FILL = ['list', 'target', 'clients', 'jobs', 'cleanup'];
  while ([line, money, funnel].filter(Boolean).length + fill.length < 3) {
    const w = take((x) => FILL.includes(x.type));
    if (!w) break;
    fill.push(w);
  }
  const below = ws.filter((w) => !used.has(w.id) && w.type !== 'kpis');

  // Quick actions — only what this login may do (the same can() checks the screens use).
  const qa = [
    // creating a job is the BDE team's and above (2026-10-13): Admin / HR add it, a BDE / Manager asks for it; a TL / Recruiter see no such action
    canStartJob(user) && { key: 'post', icon: 'plus', label: canRaiseRequirement(user) ? 'Post a requirement' : 'Request a requirement', to: '/requirements?new=1' },
    can(user, 'ats', 'candidates', 'Add Candidate', 'create') && { key: 'add-cand', icon: 'user', label: 'Add candidate', to: '/candidates?add=1' },
    can(user, 'ats', 'requirements', 'Requirement List', 'view') && { key: 'jobs', icon: 'briefcase', label: 'View all requirements', to: '/requirements' },
    can(user, 'ats', 'candidates', 'Candidate List', 'view') && { key: 'cands', icon: 'users', label: 'View candidates', to: '/candidates' },
    can(user, 'ats', 'clients', 'Client List', 'view') && { key: 'clients', icon: 'building', label: 'View clients', to: '/clients' },
    can(user, 'ats', 'interviews', 'Calendar View', 'view') && { key: 'cal', icon: 'calendar', label: 'Interview calendar', to: '/ats/calendar' },
    can(user, null, 'reports', 'ATS Reports', 'view') && { key: 'reports', icon: 'chart', label: 'Reports', to: '/reports/ats' },
    ...arr(data.extras).filter((x) => x && x.button && x.to).map((x) => ({ key: x.id, icon: 'file', label: x.label, to: x.to })),
    cleanupLink && data.cleanup && { key: 'cleanup', icon: 'refresh', label: 'Open Data cleanup', to: data.cleanup.to },
  ].filter(Boolean);

  const [open, setOpen] = useState(readOpen);
  const toggle = (id, force) => {
    setOpen((cur) => {
      const on = force !== undefined ? force : !cur.includes(id);
      const next = on ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
      try { localStorage.setItem(FOLD_KEY, JSON.stringify(next)); } catch { /* per-viewer convenience only */ }
      return next;
    });
  };
  const showTls = () => {
    setTopic('team'); toggle('shut:tls', false);
    setTimeout(() => { const el = document.getElementById('av4-fold-tls'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 60);
  };
  const mayOpenJob = can(user, 'ats', 'requirements', 'Requirement List', 'view');
  const mainAction = data.main
    ? (data.main.to ? { label: data.main.label, to: data.main.to } : { label: data.main.label, onClick: () => onDrill(data.main.drill) })
    : null;
  // ---- MY DASHBOARD LAYOUT (2026-11-17): every block below is a card the person can move or hide (CardLayout.jsx).
  const readOnly = !!(params && params.asUser); // "Dashboard of": their layout, shown read-only
  const [layout, setLayout] = useState(data.cardLayout || null);
  const layoutStamp = data.cardLayout ? data.cardLayout.updatedAt : '';
  useEffect(() => { setLayout(data.cardLayout || null); }, [layoutStamp, readOnly]); // eslint-disable-line react-hooks/exhaustive-deps
  const [editing, setEditing] = useState(false);
  const [drag, setDrag] = useState(null);
  const [layMsg, setLayMsg] = useState('');
  const [layBusy, setLayBusy] = useState(false);
  const order = (layout && layout.order) || [];
  const hidden = new Set((layout && layout.hidden) || []);

  const card = (id, label, node, flex) => (node ? { id: cardKey(id), label, node, flex } : null);
  // the insight cards (InsightCards.jsx): not while reading someone else's dashboard, and only for a login with ATS Reports
  const insightSections = useInsightCards({ enabled: (!simple || topic !== 'today') && !readOnly && !!user && (can(user, null, 'reports', 'ATS Reports', 'view') || can(user, null, 'reports', 'My Results', 'view')), card, params });
  const wLabel = (w, fallback) => (w && (w.title || FOLD_NAMES[w.type])) || fallback;
  const sections = [
    { id: 'workspace', label: 'My business workspace', cards: [card('workspace', 'My business workspace', workspace && draw(workspace))] },
    { id: 'missed', label: 'My missed items', cards: [card('missed', wLabel(missed, 'My missed items'), missed && draw(missed))] },
    {
      id: 'team-joins',
      label: 'Team joinings',
      row: 'av4-row av4-row-tj',
      cards: teamTiles.map((t) => card(`teamjoin:${t.id}`, t.label, <TeamJoinTile t={t} onDrill={onDrill} prevWord={prevWord} />)),
    },
    {
      id: 'row2',
      label: 'Needs attention row',
      row: 'av4-row av4-row2',
      cards: [
        card('attention', 'Needs attention', (
          <Panel title="Needs attention" icon="alert" iconTone="red" className="av4-att" action={mainAction}>
            <AttentionList items={att.items} empty={att.empty} />
            {att.more > 0 && <div className="av4-note">+ {fmt(att.more)} smaller {att.more === 1 ? 'item' : 'items'}</div>}
            {att.notes.map((n) => <div key={n} className="av4-note is-ok">{n}</div>)}
          </Panel>
        ), 'att'),
        card('requirements', openjobs ? 'Requirements needing attention' : wLabel(middle, 'Requirements'), openjobs
          ? <LateJobs params={params} reload={reload} total={openjobs.total} drill={openjobs.drill} onDrill={onDrill} mayOpen={mayOpenJob} />
          : middle ? <JobsTable w={middle} onDrill={onDrill} /> : null, 'reqs'),
        card('quick', 'Quick actions', qa.length > 0 ? (
          <Panel title="Quick actions" icon="bolt" iconTone="blue" className="av4-quick">
            <QuickActions items={qa} />
          </Panel>
        ) : null, 'quick'),
      ],
    },
    {
      id: 'profiles',
      label: 'Profiles: unique and repeated',
      cards: [card('profiles', 'Profiles: unique and repeated', profilesW && <ProfilesPanel w={profilesW} onDrill={onDrill} />)],
    },
    { id: 'history', label: 'Complete history', cards: [card('history', 'Complete history', <HistoryFeed params={params} reload={reload} onCand={onCand} />)] },
    { id: 'dept-stages', label: 'Candidates by department and step', cards: [card('dept-stages', 'Candidates by department and step', deptStages && <DeptStages w={deptStages} onDrill={onDrill} />, 'dept')] },
    { id: 'drops', label: wLabel(drops, 'Drops and replacements'), cards: [card('drops', wLabel(drops, 'Drops and replacements'), drops && <div className="av4-drops">{draw(drops)}</div>)] },
    { id: 'drop-months', label: wLabel(dropMonths, 'Drops by month'), cards: [card('drop-months', wLabel(dropMonths, 'Drops by month'), dropMonths && <div className="av4-drops">{draw(dropMonths)}</div>)] },
    {
      id: 'row3',
      label: 'Team row',
      row: 'av4-row av4-row3',
      cards: [
        card('departments', 'Department performance', depts && <DeptPerf w={depts} onDrill={onDrill} onPickDept={onPickDept} tls={tls} />, 'dept'),
        left3 && card(`w:${left3.id}`, wLabel(left3, 'List'), <div className="av4-slot">{draw(left3)}</div>),
        card('team', 'Team snapshot', (tlsW || peopleW) && <TeamSnapshot tlsW={tlsW} tls={tls} peopleW={peopleW} onDrill={onDrill} onShowAll={showTls} />, 'team'),
        right3 && card(`w:${right3.id}`, wLabel(right3, 'List'), <div className="av4-slot">{draw(right3)}</div>),
      ],
    },
    {
      id: 'row4',
      label: 'Charts row',
      row: 'av4-row av4-row4',
      cards: [
        card('joinings', wLabel(line, 'Joinings'), line && <Joinings w={line} onDrill={onDrill} />, 'chart'),
        card('money', wLabel(money, 'Money'), money && <Money w={money} onDrill={onDrill} />),
        card('hiring', wLabel(funnel, 'Hiring progress'), funnel && <Hiring w={funnel} onDrill={onDrill} />),
        ...fill.map((w) => card(`w:${w.id}`, wLabel(w, 'More'), <div className="av4-slot av4-fill">{draw(w)}</div>)),
        card('activity', 'Recent activity', (today || banner) && <Activity today={today} banner={banner} onDrill={onDrill} />, 'activity'),
      ],
    },
    {
      id: 'ops',
      label: 'Pipeline, interviews and offers',
      row: 'av4-row av4-row3',
      cards: [
        card('hfunnel', 'Hiring funnel', hfunnelW && <FunnelPanel w={hfunnelW} onDrill={onDrill} />, 'chart'),
        card('ivops', 'Interviews & feedback', ivOpsW && <IvOpsPanel w={ivOpsW} onDrill={onDrill} />),
        card('offerjoin', 'Offer to joining', offerJoinW && <OfferJoinPanel w={offerJoinW} onDrill={onDrill} />),
      ],
    },
    {
      id: 'analytics',
      label: 'Recruitment analytics',
      row: 'av4-row av4-row3',
      cards: [
        card('sources', 'Source effectiveness', sourcesW && <SourcesPanel w={sourcesW} onDrill={onDrill} />, 'chart'),
        card('ageing', 'Ageing', ageingW && <AgeingPanel w={ageingW} onDrill={onDrill} />, 'chart'),
        card('fill', 'Positions and vacancies', fillW && <FillPanel w={fillW} onDrill={onDrill} />, 'chart'),
      ],
    },
    {
      id: 'interviews-month',
      label: 'Team & department results by month',
      row: 'av4-row',
      cards: [
        card('ivmonths', 'Team & department results', ivMonthsW && <IvMonthsPanel w={ivMonthsW} onDrill={onDrill} params={params} />, 'chart'),
      ],
    },
    {
      id: 'recruiter-work',
      label: 'Recruiters: requirements and results',
      row: 'av4-row',
      cards: [
        card('recwork', 'Recruiters — requirements and results', recWorkW && <RecWorkPanel w={recWorkW} onDrill={onDrill} />, 'chart'),
      ],
    },
    {
      id: 'renewals',
      label: 'Agreements ending and renewing',
      row: 'av4-row',
      cards: [
        card('renewals', 'Agreements — ending and renewing', renewalsW && <RenewalsPanel w={renewalsW} />, 'chart'),
      ],
    },
    ...insightSections,
    {
      id: 'picture',
      label: wLabel(picture, 'Complete ATS picture'),
      row: 'av4-row av4-pic-row',
      title: picture ? `${picture.title}${picture.period ? ` · ${picture.period}` : ''}` : '',
      cards: picture ? picture.groups.map((g) => card(`pic:${g.id}`, g.title, <PictureGroup g={g} onDrill={onDrill} />, g.cards ? 'pic-wide' : null)) : [],
    },
    {
      id: 'below',
      label: 'More on your dashboard',
      below: true,
      cards: below.map((w) => {
        const fid = w.type === 'tls' ? 'tls' : w.id;
        const title = w.title || FOLD_NAMES[w.type] || 'More';
        return card(`fold:${fid}`, title, (
          <Fold id={fid} title={title} count={foldCount(w)} open={!open.includes(`shut:${fid}`)} onToggle={() => toggle(`shut:${fid}`)}>
            {draw(w)}
          </Fold>
        ));
      }),
    },
  ].map((s) => ({ ...s, cards: s.cards.filter((c) => c && !(simple && (lead ? LEAD_CARDS : SIMPLE_CARDS).includes(c.id))) })).filter((s) => s.cards.length > 0 && !(lead && s.id === 'team-joins'));
  // the numbers on top: up to six in one row, else two even rows; a team lead's team joinings stand with them
  // a recruiter picked in the filter: their unique and repeated profiles beside "Added" (founder 2026-12-11: "recruiter filter pettina unique
  // profiles & repeated profiles clear ga kanipinchali"), the Profiles box's own numbers
  const pt = params && params.recruiterId && profilesW && profilesW.total;
  const recTiles = pt && pt.unique && pt.repeat ? [
    { id: 'prof-unique', label: `Unique profiles ${profilesW.word}`, value: pt.unique.v, drill: pt.unique.drill, sub: 'with one client only', zero: 'None', help: 'People this recruiter put forward, who are with one client only' },
    ...(pt.again && pt.again.v ? [{ id: 'prof-again', label: `Same client again ${profilesW.word}`, value: pt.again.v, drill: pt.again.drill, sub: 'sent again to the same client', help: 'People this recruiter sent again to the same client' }] : []),
    { id: 'prof-repeat', label: `Multiple clients ${profilesW.word}`, value: pt.repeat.v, drill: pt.repeat.drill, sub: 'with more than one client', zero: 'None', help: 'People this recruiter put forward, who are with two or more clients' },
  ] : [];
  const after = tiles.findIndex((t) => t.id === 'people' || t.id === 'added-range') + 1;
  const topTiles = [...tiles.slice(0, after), ...recTiles, ...tiles.slice(after), ...(lead ? teamTiles : [])];
  const topRow = topTiles.length > 6 ? Math.ceil(topTiles.length / 2) : topTiles.length;

  const allCards = sections.flatMap((s) => s.cards);
  const hiddenCards = allCards.filter((c) => hidden.has(c.id));
  // The sections and their cards in this person's order (hidden cards left out).
  const current = () => arrange(sections, order).map((s) => ({ ...s, cards: arrange(s.cards, order) }));
  const everySection = current()
    .map((s) => ({ ...s, shown: s.cards.filter((c) => !hidden.has(c.id)) }))
    .filter((s) => s.shown.length > 0);
  // the topics that have something, and the boxes of the one that is open
  const topics = new Set(everySection.flatMap((s) => s.shown.map((c) => tabOf(c.id)))).add('today');
  const now = !topics.has(topic) ? 'today' : topic;
  const visibleSections = everySection
    .map((s) => ({ ...s, shown: s.shown.filter((c) => tabOf(c.id) === now) }))
    .filter((s) => s.shown.length > 0)
    .sort((a, b) => (order.length ? 0 : Math.min(...a.shown.map((c) => placeOf(c.id))) - Math.min(...b.shown.map((c) => placeOf(c.id)))));

  // Save: the relative order of everything on the page now (+ ids the page does not have today).
  async function persist(nextSections, nextHidden, note) {
    const ids = [...nextSections.map((s) => s.id), ...nextSections.flatMap((s) => s.cards.map((c) => c.id))];
    const keep = order.filter((id) => !ids.includes(id));
    const next = { order: [...new Set([...ids, ...keep])], hidden: [...nextHidden] };
    setLayout({ ...next, updatedAt: layout && layout.updatedAt });
    setLayBusy(true); setLayMsg('Saving…');
    try {
      const r = await api.put('/dashboard/ats/home/layout', next);
      setLayout(r.data.layout);
      setLayMsg(note || 'Saved.');
    } catch (e) { setLayMsg(errText(e)); } finally { setLayBusy(false); }
  }
  const moveSection = (fn) => {
    const cur = current();
    const ids = fn(visibleSections.map((s) => s.id));
    const rest = cur.filter((s) => !ids.includes(s.id));
    persist([...ids.map((x) => cur.find((s) => s.id === x)), ...rest], hidden);
  };
  const moveCard = (secId, fn) => {
    persist(current().map((s) => {
      if (s.id !== secId) return s;
      const shownIds = fn(s.cards.filter((c) => !hidden.has(c.id) && tabOf(c.id) === now).map((c) => c.id));
      return { ...s, cards: [...shownIds.map((x) => s.cards.find((c) => c.id === x)), ...s.cards.filter((c) => !shownIds.includes(c.id))] };
    }), hidden);
  };
  const hideCard = (id) => { const h = new Set(hidden); h.add(id); persist(current(), h, 'Hidden. Press its name under Hidden to show it again.'); };
  const showCard = (id) => { const h = new Set(hidden); h.delete(id); persist(current(), h, 'Shown again.'); };
  async function resetLayout() {
    setLayBusy(true); setLayMsg('');
    try {
      await api.delete('/dashboard/ats/home/layout');
      setLayout(null);
      setLayMsg('Layout reset. Every card is back in its usual place.');
    } catch (e) { setLayMsg(errText(e)); } finally { setLayBusy(false); }
  }

  const arranging = editing && !readOnly;
  const drawSection = (s, si) => {
    const single = !s.row && !s.below;
    const boxProps = (c, i, list) => ({
      kind: 'card',
      id: c.id,
      group: s.id,
      label: c.label,
      editing: arranging,
      drag,
      setDrag,
      onDropOnto: (from, onto) => moveCard(s.id, (ids) => moveOnto(ids, from, onto)),
      onMove: (dir) => moveCard(s.id, (ids) => moveBy(ids, c.id, dir)),
      onHide: () => hideCard(c.id),
      prevLabel: i > 0 ? list[i - 1].label : '',
      nextLabel: i < list.length - 1 ? list[i + 1].label : '',
    });
    let inner;
    if (single) inner = s.shown[0].node;
    else if (s.row) {
      const rowEl = (
        <div className={s.row}>
          {s.shown.map((c, i, list) => (
            <LayoutBox key={c.id} {...boxProps(c, i, list)} className={`av4-card${c.flex ? ` is-${c.flex}` : ''}`}>{c.node}</LayoutBox>
          ))}
        </div>
      );
      inner = rowEl;
    } else {
      inner = (
        <div className="av4-below">
          {s.shown.map((c, i, list) => <LayoutBox key={c.id} {...boxProps(c, i, list)} className="av4-card-fold">{c.node}</LayoutBox>)}
        </div>
      );
    }
    return (
      <LayoutBox
        key={s.id}
        kind="section"
        id={s.id}
        group="sections"
        label={single ? s.shown[0].label : s.label}
        editing={arranging}
        drag={drag}
        setDrag={setDrag}
        onDropOnto={(from, onto) => moveSection((ids) => moveOnto(ids, from, onto))}
        onMove={(dir) => moveSection((ids) => moveBy(ids, s.id, dir))}
        onHide={single ? () => hideCard(s.shown[0].id) : null}
        prevLabel={si > 0 ? visibleSections[si - 1].label : ''}
        nextLabel={si < visibleSections.length - 1 ? visibleSections[si + 1].label : ''}
        className="av4-sec"
      >
        {inner}
      </LayoutBox>
    );
  };

  const bar = (
      <LayoutBar
        editing={arranging}
        setEditing={(on) => { setEditing(on); setDrag(null); if (!on) setLayMsg(''); }}
        hiddenCards={hiddenCards}
        onShow={showCard}
        onReset={resetLayout}
        readOnly={readOnly}
        msg={layMsg}
        busy={layBusy}
        customised={!!layout}
      />
  );
  // every number on the page with its name, for "Find a number" (made only when it is used)
  const findAll = () => {
    const out = allCards.filter((c) => c.id !== cardKey('kpis') && !hidden.has(c.id)).map((c) => ({ label: c.label, topic: tabOf(c.id), card: c.id }));
    tiles.concat(teamTiles).forEach((t) => out.push({ label: t.label, value: t.value, drill: t.drill, where: 'Main numbers' }));
    ((depts && depts.rows) || []).forEach((r) => DEPT_COLS.forEach(([k, l]) => out.push({ label: `${r.department || 'No department'}: ${l}`, value: r[k], drill: (r.drills || {})[k], where: 'Departments' })));
    if (deptStages) [...arr(deptStages.rows), { ...deptStages.totals, department: 'All departments', drills: deptStages.totalDrills }].forEach((r) => arr(deptStages.steps).forEach((x) => out.push({ label: `${r.department || 'No department'}: ${x.label}`, value: r[x.key], drill: (r.drills || {})[x.key], where: 'Candidates by step' })));
    arr(picture && picture.groups).forEach((g) => arr(g.cards || g.bars).forEach((x) => out.push({ label: x.label, value: x.value, drill: x.drill, where: g.title })));
    arr(tls && tls.data && tls.data.rows).forEach((r) => TL_COLS.forEach(([k, l]) => out.push({ label: `${r.name}: ${l}`, value: r[k], drill: (r.drills || {})[k], where: 'Team leads' })));
    arr(recWorkW && recWorkW.rows).forEach((r) => RW_COLS.forEach(([k, l]) => out.push({ label: `${r.name}${r.seat ? ` (${r.seat})` : ''}: ${k.startsWith('req') ? `requirements ${l.toLowerCase()}` : l}`, value: r[k] && r[k].v, drill: r[k] && r[k].drill, where: 'Recruiters' })));
    return out;
  };
  const goTo = (x) => {
    if (x.drill && x.value) { onDrill(x.drill); return; }
    if (!x.topic) return;
    setTopic(x.topic);
    setTimeout(() => { const el = document.querySelector(`[data-card="${x.card}"]`); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80);
  };
  return (
    <div className={`av4${arranging ? ' is-arranging' : ''}`}>
      {[topTiles.slice(0, topRow), topTiles.slice(topRow)].filter((l) => l.length).map((l, i) => (
        <KpiRow key={i} className={`av4-kpis av4-kpis-${topRow}`}>{l.map((t) => (t.teamJoin ? <TeamJoinTile key={t.id} t={t} onDrill={onDrill} prevWord={prevWord} /> : <Tile key={t.id} t={t} onDrill={onDrill} prevWord={prevWord} />))}</KpiRow>
      ))}
      <DashTabs on={now} has={topics} onPick={setTopic} find={findAll} onGo={goTo} own={{ ...(money ? {} : { clients: ['Clients', 'Clients and their agreements'] }), ...OWN_TOPICS[data.layout] }} />
      {now === 'today' && simple && (
        <>
          {lead && <TlMain widgets={ws} items={att.items} tls={tls} onDrill={onDrill} onCand={onCand} profiles={profilesW} />}
          {!lead && <RecruiterMain
            widgets={ws}
            notes={att.items.filter((x) => !['carry-over', 'tasks', 'feedback', 'iv-today'].includes(x.key))}
            params={params}
            reload={reload}
            onDrill={onDrill}
            onCand={onCand}
            jobs={middle}
            profiles={profilesW}
          />}
        </>
      )}
      {now === 'today' && boss && <>{moreTop}{mid}</>}
      {now === 'today' && simple && <>{mid}{moreTop}</>}
      {visibleSections.map(drawSection)}
      {now === 'today' && !boss && !simple && <>{moreTop}{mid}</>}
      {bar}

      <footer className="av4-foot">
        <span>TeamLink · ATS Dashboard{data.scopeChip ? ` · Your area: ${data.scopeChip}` : ''}</span>
        {data.asOf && <span>Last updated: {new Date(data.asOf).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>}
      </footer>
    </div>
  );
}
