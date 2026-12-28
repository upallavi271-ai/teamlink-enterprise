// ---------------------------------------------------------------------------
// EMPLOYEE MONITORING - THE HOURLY WORK REPORT (founder 2026-12-10: "from switching the laptop on in the morning to shutting it down in the
// evening, a report of what work each person did must be created by itself, every 1 hour").
//
// Nothing new is recorded: the report is written from what monitoring already keeps - the activity records of the work day (app, window title,
// active / idle / break), the overtime pieces just outside it (app name only), and the saves the person made in TeamLink (the audit history).
// Each clock hour becomes one entry, in plain words; an hour is complete the moment it ends, the running hour says so.
// The same privacy rules as the rest (utils/monitoring.js): chats and mails by name only, never what was typed.
//   hourReport(day, access, { employeeId, full })  -> { day, live, hours: [...], rows: [one per person] }
// ---------------------------------------------------------------------------
const prisma = require('../db');
const M = require('./monitoring');
const P = require('./monitoringPlus');

const IST = 330 * 60000;
const HOUR = 3600000;
const PERSONAL_MS = 15 * 60000; // the first 15 minutes of idle are the personal break, as everywhere else
const hourOf = (ms) => Math.floor((ms + IST) / HOUR) * HOUR - IST;
const ap = (n) => `${n % 12 || 12} ${n < 12 ? 'am' : 'pm'}`;
const istHour = (ms) => Number(new Date(ms + IST).toISOString().slice(11, 13));
const labelOf = (ms) => { const a = istHour(ms); return `${ap(a)} – ${ap((a + 1) % 24)}`; };
const mins = (ms) => Math.round(ms / 60000);
const minWord = (ms) => { const m = mins(ms); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const CHAT = /whatsapp|telegram|signal|messenger|discord|wechat|viber|skype|snapchat|instagram/i;
const CHAT_WORD = { whatsapp: 'WhatsApp', telegram: 'Telegram', signal: 'Signal', messenger: 'Messenger', discord: 'Discord', wechat: 'WeChat', viber: 'Viber', skype: 'Skype', snapchat: 'Snapchat', instagram: 'Instagram' };
const MAIL_APP = /^(outlook|olk|hxoutlook|hxmail|thunderbird|mailbird|foxmail|mailclient)$/i;
// not work by themselves, or the same save said a second time
const NOT_WORK = /^(signed (in|out)|failed sign-in|opened |team update|monitoring: looked|message send finished|fill from file read)/i;
const overlap = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

// One piece of active time as { area, action }: "Google Sheets" / "Worked on the spreadsheet “MFG data”"; "TeamLink" / "Interview Calendar · ATS".
function wording(catOf) {
  const memo = new Map();
  return (app, title, dept) => {
    const k = `${app}|${title || ''}|${dept}`;
    if (memo.has(k)) return memo.get(k);
    const shown = M.cleanTitle(app, title);
    let c = catOf(app, title, dept);
    if (c.kind !== 'site') { const w = M.deriveSite(app, shown); if (w) c = { label: w, kind: 'site', category: c.category }; }
    if (M.isVici(app, title) || M.isVici(app, shown)) c = { label: 'ViciDial', kind: 'site', category: c.category };
    const browser = M.BROWSERS.includes(String(app).toLowerCase());
    const item = String(M.itemOf(shown, c.label)).replace(/^\(\d+\)\s*/, '');
    const label = String(c.label || app).replace(/^\(\d+\)\s*/, '');
    const d = M.doneOf(app, label, c.kind, item);
    let out = { area: d.area, action: /^Used it \(/.test(d.action) ? '' : d.action };
    const chat = CHAT.exec(`${app} ${out.area === 'Chat' ? d.action : ''}`);
    if (chat) out = { area: CHAT_WORD[chat[0].toLowerCase()] || 'Chat', action: '' };
    else if (out.area === 'Mail' || /roundcube|webmail/i.test(`${item} ${label}`) || MAIL_APP.test(app)) out = { area: 'Mail', action: '' };
    // TeamLink itself: the page's name is the work
    else if (browser && /teamlink/i.test(`${shown || ''} ${label}`)) {
      const page = String(item === M.NO_TITLE ? '' : item).replace(/\s*[·|-]?\s*TeamLink(\.Enterprise| Consultants)?\s*$/i, '').trim();
      out = { area: 'TeamLink', action: /^[\w-]+(\.[\w-]+)+$/.test(page) ? '' : page };
    } else if (/^(new tab|welcome screen|untitled|profile \d+)$/i.test(out.area) || (browser && !out.action && out.area.toLowerCase() === String(app).toLowerCase())) out = { area: 'Browser', action: '' };
    // "Campaigns · Green Start": the last part is the website, the first is the page in it
    else if (browser && / · /.test(item) && !M.serviceOf(app, shown)) { const seg = item.split(' · ').map((x) => x.trim()).filter(Boolean); out = { area: seg[seg.length - 1], action: seg.slice(0, -1).join(' · ') }; }
    // a page whose title does not say which website it is on: the page is the work, under "Other web pages"
    else if (browser && c.kind === 'site' && !out.action && out.area === item && !/^[\w-]+(\.[\w-]+)+$/.test(item)) out = { area: /\.pdf$/i.test(item) ? 'PDF files' : 'Other web pages', action: item };
    else if (/^applicationframehost$/i.test(app)) out = { area: item === M.NO_TITLE ? 'Windows app' : item, action: '' };
    else if (/^winword$/i.test(out.area)) out = { area: 'Word documents', action: '' };
    else if (/^excel$/i.test(out.area)) out = { area: 'Excel files', action: '' };
    if (!/[a-zऀ-෿]/i.test(out.area)) out = { area: browser ? 'Other web pages' : app, action: item === M.NO_TITLE ? '' : item }; // a time or a number is not a place
    memo.set(k, out);
    return out;
  };
}

// What each person saved in TeamLink that day: user id -> [{ at, area, action, what, change }]
const ENTITY_WORD = { Application: 'Candidate pipeline', Candidate: 'Candidates', Requirement: 'Requirements', Client: 'Clients', Task: 'Tasks', FollowUp: 'Follow-ups', Interview: 'Interviews', Employee: 'Employees', LeaveRequest: 'Leave', User: 'Sign-in', AttendancePunch: 'Attendance' };
async function savesOf(userIds, from, to) {
  const by = new Map();
  if (!userIds.length) return by;
  const rows = await prisma.auditLog.findMany({
    where: { userId: { in: userIds }, createdAt: { gte: new Date(from), lt: new Date(to) } },
    orderBy: { createdAt: 'asc' }, take: 20000, select: { userId: true, entity: true, entityId: true, action: true, createdAt: true, fromValue: true, toValue: true },
  });
  const ids = (ent) => [...new Set(rows.filter((r) => r.entity === ent && r.entityId).map((r) => r.entityId))];
  const find = async (model, list, select) => {
    const out = [];
    for (let i = 0; i < list.length; i += 400) out.push(...await prisma[model].findMany({ where: { id: { in: list.slice(i, i + 400) } }, select }).catch(() => [])); // eslint-disable-line no-await-in-loop
    return out;
  };
  const [tasks, apps, cands, reqs, clients, emps] = await Promise.all([
    find('task', ids('Task'), { id: true, name: true }),
    find('application', ids('Application'), { id: true, candidate: { select: { name: true } }, requirement: { select: { title: true } } }),
    find('candidate', ids('Candidate'), { id: true, name: true }),
    find('requirement', ids('Requirement'), { id: true, title: true }),
    find('client', ids('Client'), { id: true, name: true }),
    find('employee', ids('Employee'), { id: true, name: true }),
  ]);
  const NAME = new Map([
    ...tasks.map((x) => [`Task|${x.id}`, x.name]),
    ...apps.map((x) => [`Application|${x.id}`, [x.candidate && x.candidate.name, x.requirement && x.requirement.title].filter(Boolean).join(' · ')]),
    ...cands.map((x) => [`Candidate|${x.id}`, x.name]), ...reqs.map((x) => [`Requirement|${x.id}`, x.title]),
    ...clients.map((x) => [`Client|${x.id}`, x.name]), ...emps.map((x) => [`Employee|${x.id}`, x.name]),
  ]);
  const STAGE = require('./atsVocab').STAGE_LABELS || {}; // eslint-disable-line global-require
  const word = (v) => { const t = String(v == null ? '' : v).trim(); return STAGE[t] || t; };
  rows.forEach((r) => {
    if (!by.has(r.userId)) by.set(r.userId, []);
    const action = String(r.action || '').replace(/\s*\(.*$/, '').trim().slice(0, 120) || 'Saved';
    if (NOT_WORK.test(action)) return;
    const a = word(r.fromValue); const b = word(r.toValue);
    const short = (x) => x.length <= 60;
    by.get(r.userId).push({
      at: new Date(r.createdAt).getTime(), area: ENTITY_WORD[r.entity] || String(r.entity || 'Other').replace(/([a-z])([A-Z])/g, '$1 $2'), action,
      what: (NAME.get(`${r.entity}|${r.entityId}`) || '').slice(0, 120), change: a && b && short(a) && short(b) ? `${a} → ${b}` : '',
    });
  });
  return by;
}
// the same kind of save in one hour is one line: "Application stage changed × 4", with the names
function saveLines(list, names) {
  const map = new Map();
  list.forEach((x) => {
    const k = `${x.area}|${x.action}`;
    const y = map.get(k) || { area: x.area, action: x.action, count: 0, items: [] };
    y.count += 1;
    const t = [x.what, x.change].filter(Boolean).join(': ');
    if (t && y.items.length < names && !y.items.includes(t)) y.items.push(t);
    map.set(k, y);
  });
  return [...map.values()].sort((p, q) => q.count - p.count);
}
// the pieces of work of one stretch: [{ area, ms, acts: [{ text, ms }] }], the longest first
function workLines(pieces, areas, acts) {
  const map = new Map();
  pieces.forEach((x) => {
    const y = map.get(x.area) || { area: x.area, ms: 0, acts: new Map() };
    y.ms += x.ms;
    if (x.action) y.acts.set(x.action, (y.acts.get(x.action) || 0) + x.ms);
    map.set(x.area, y);
  });
  const all = [...map.values()].sort((p, q) => q.ms - p.ms).filter((y, i) => i === 0 || y.ms >= 30000);
  return all.slice(0, areas).map((y) => ({
    area: y.area, minutes: Math.max(1, mins(y.ms)),
    acts: [...y.acts.entries()].sort((p, q) => q[1] - p[1]).filter(([, ms], i) => i === 0 || ms >= 30000).slice(0, acts).map(([text, ms]) => ({ text: text.slice(0, 160), minutes: Math.max(1, mins(ms)) })),
  }));
}
const lineText = (l) => `${l.area} ${l.minutes} min${l.acts.length ? ` (${l.acts.map((a) => a.text).join('; ')})` : ''}`;
const saveText = (s) => `${s.action}${s.count > 1 ? ` × ${s.count}` : ''}${s.items && s.items.length ? ` (${s.items.join('; ')})` : ''}`;

// Two PCs (or two agents) running at the same time for one person: a minute counts once - work first, then break, then idle.
function eachMinuteOnce(list) {
  const out = [];
  const merged = [];
  ['active', 'over', 'lunch', 'brk', 'idle', 'overIdle'].forEach((kind) => {
    const mine = [];
    list.filter((x) => x.kind === kind && x.t > x.s).sort((a, b) => a.s - b.s).forEach((x) => {
      let parts = [[x.s, x.t]];
      [...merged, ...mine.slice(-1)].forEach(([a, b]) => {
        if (b <= x.s || a >= x.t) return;
        parts = parts.flatMap(([p, q]) => (b <= p || a >= q ? [[p, q]] : [[p, a], [b, q]].filter(([m, n]) => n > m)));
      });
      parts.forEach(([s, t]) => {
        out.push({ ...x, s, t });
        const last = mine[mine.length - 1];
        if (last && s <= last[1]) last[1] = Math.max(last[1], t); else mine.push([s, t]);
      });
    });
    merged.push(...mine);
  });
  return out;
}

async function hourReport(dayIn, access = null, { employeeId = null, full = false } = {}) {
  const now = Date.now();
  const today = M.todayIst();
  const day = M.validDay(dayIn) && dayIn <= today ? dayIn : today;
  const live = day === today;
  const cfg = await M.settings();
  const WD = require('./workingDays'); // eslint-disable-line global-require
  await WD.ready().catch(() => {});
  const scopeIds = employeeId ? [employeeId] : (access && access.ids ? access.ids : null);
  const only = scopeIds ? { employeeId: { in: scopeIds } } : {};
  const [devices, rawLogs, over, catOf, leaves, rules] = await Promise.all([
    prisma.monitoringDevice.findMany({ where: { isActive: true, ...M.notLeft, ...only }, select: { employeeId: true, lastSeenAt: true, currentApp: true, currentTitle: true, currentIdle: true, pausedState: true, agentVersion: true } }),
    prisma.activityLog.findMany({ where: { day, ...only }, orderBy: { startTime: 'asc' }, select: M.LOG_SELECT }).then(M.unmeet),
    P.pieces(day, day, scopeIds).catch(() => []),
    M.categoryIndex(),
    prisma.leaveRequest.findMany({ where: { status: { in: ['Approved', 'Pending'] }, fromDate: { lte: day }, toDate: { gte: day }, ...only }, select: { employeeId: true, status: true } }),
    M.overrideIndex(),
  ]);
  const onLeave = new Set(leaves.filter((l) => l.status === 'Approved').map((l) => l.employeeId));
  const waiting = new Set(leaves.filter((l) => l.status === 'Pending').map((l) => l.employeeId));
  const ids = [...new Set([...devices.map((x) => x.employeeId), ...rawLogs.map((l) => l.employeeId), ...over.map((p) => p.employeeId), ...(employeeId ? [employeeId] : [])])];
  const emps = ids.length ? await prisma.employee.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, employeeCode: true, department: true, team: true, designation: true, userId: true } }) : [];
  const group = (list) => { const m = new Map(); list.forEach((x) => { if (!m.has(x.employeeId)) m.set(x.employeeId, []); m.get(x.employeeId).push(x); }); return m; };
  const logsBy = group(rawLogs); const overBy = group(over);
  const devBy = new Map();
  devices.forEach((x) => { const cur = devBy.get(x.employeeId); if (!cur || new Date(x.lastSeenAt || 0) > new Date(cur.lastSeenAt || 0)) devBy.set(x.employeeId, x); });
  const dayStart = M.atShift(day, '00:00', { workStart: '00:00', workEnd: '23:59' }).getTime();
  // two days: a night shift's hours run past midnight
  const saves = await savesOf(emps.map((e) => e.userId).filter(Boolean), dayStart, dayStart + 36 * HOUR);
  const say = wording(catOf);
  const LIMIT = full ? { areas: 12, acts: 8, names: 30 } : { areas: 5, acts: 3, names: 5 };

  const hrIn = live ? await M.hrCheckedIn(day, emps.map((e) => e.id)) : new Set(); // an HR check-in today: a silent PC is 'No PC signal', not 'Absent'
  const rows = emps.map((e) => {
    const mine = M.effective(cfg, rules, e);
    if (mine.excluded) return null;
    const dept = e.department || '';
    const wd = M.workDayOf(day, mine, now);
    if (!wd.ws) return null;
    const logs = logsBy.get(e.id) || []; const ot = overBy.get(e.id) || [];
    const dev = devBy.get(e.id) || null;
    const leave = onLeave.has(e.id) ? 'On leave' : waiting.has(e.id) ? 'Leave pending' : null;
    let status = live ? M.liveStatus(dev, onLeave.has(e.id), now, waiting.has(e.id)) : leave;
    if (live && M.inBreakNow(mine, day, M.hmOf(now)) && ['Online', 'Idle'].includes(status)) status = 'On break';
    if (live) status = M.absentLabel({ status, workingDay: WD.isWorking(day), wd, lastSeenAt: dev ? dev.lastSeenAt : null, hasLogs: logs.length > 0, now }, hrIn.has(e.id)) || status;
    const onNow = live && ['Online', 'Idle', 'On break'].includes(status);

    // every stretch of the day: active | idle | brk | lunch | over (outside work hours)
    const raw = logs.map((l) => ({ s: new Date(l.startTime).getTime(), t: new Date(l.endTime).getTime(), kind: l.isBreak ? (l.appName === 'Break' ? 'lunch' : 'brk') : l.isIdle ? 'idle' : 'active', app: l.appName, title: l.windowTitle }));
    ot.forEach((p) => raw.push({ s: new Date(p.startTime).getTime(), t: new Date(p.endTime).getTime(), kind: Number(p.isIdle) ? 'overIdle' : 'over', app: p.appName }));
    const segs = eachMinuteOnce(raw);
    // the first 15 minutes of idle are the personal break
    let personal = PERSONAL_MS;
    segs.filter((x) => x.kind === 'idle').sort((a, b) => a.s - b.s).forEach((x) => {
      const ms = Math.min(personal, x.t - x.s); personal -= ms;
      if (ms <= 0) return;
      segs.push({ s: x.s, t: x.s + ms, kind: 'brk' });
      x.s += ms; // eslint-disable-line no-param-reassign
    });
    const first = segs.reduce((m, x) => Math.min(m, x.s), Infinity);
    const lastRecorded = segs.reduce((m, x) => Math.max(m, x.t), 0);
    const windows = [[wd.lunchFrom, wd.lunchTo, 'lunch'], [wd.weeklyFrom, wd.weeklyTo, 'brk']].filter(([a]) => a);
    // the newest minutes of a PC that is on have not been sent yet: they count as what it is doing now
    const until = Math.min(now, wd.we);
    const workLast = logs.reduce((m, l) => Math.max(m, new Date(l.endTime).getTime()), 0);
    if (onNow && workLast && until > workLast) {
      let parts = [[Math.max(workLast, wd.ws), until]];
      windows.forEach(([a, b]) => { parts = parts.flatMap(([x, y]) => (b <= x || a >= y ? [[x, y]] : [[x, Math.min(y, a)], [Math.max(x, b), y]].filter(([p, q]) => q > p))); });
      parts.forEach(([s, t]) => segs.push({ s, t, kind: status === 'Online' ? 'active' : status === 'Idle' ? 'idle' : 'brk', app: dev.currentApp, title: dev.currentTitle }));
    }
    const mySaves = (e.userId && saves.get(e.userId)) || [];
    const dayEnd = Math.max(wd.we, lastRecorded);
    const from = hourOf(Math.min(wd.ws, first));
    const to = live ? Math.min(Math.max(now, lastRecorded), Math.max(dayEnd, lastRecorded)) : dayEnd;
    const hours = [];
    for (let hs = from; hs < to; hs += HOUR) {
      const he = hs + HOUR;
      const sum = { active: 0, idle: 0, brk: 0, lunch: 0, over: 0, overIdle: 0 };
      const work = [];
      segs.forEach((x) => {
        const ms = overlap(x.s, x.t, hs, he);
        if (!ms) return;
        sum[x.kind] += ms;
        if (x.kind === 'active' && x.app) work.push({ ...say(x.app, x.title, dept), ms });
        if (x.kind === 'over' && x.app) { const w = say(x.app, null, dept); work.push({ area: w.area, action: '', ms }); }
      });
      // the lunch / weekly break window with nothing recorded in it is still the break, not "not on the PC"
      windows.forEach(([a, b, kind]) => {
        const x = Math.max(a, hs); const y = Math.min(b, he, live ? now : b);
        if (y <= x || leave === 'On leave') return;
        const covered = segs.reduce((n, g) => n + (g.kind.startsWith('over') ? 0 : overlap(g.s, g.t, x, y)), 0);
        sum[kind] += Math.max(0, (y - x) - covered);
      });
      const inWork = overlap(hs, he, wd.ws, Math.min(wd.we, live ? now : wd.we));
      const away = leave === 'On leave' ? 0 : Math.max(0, inWork - sum.active - sum.idle - sum.brk - sum.lunch);
      const lines = workLines(work, LIMIT.areas, LIMIT.acts);
      const sv = saveLines(mySaves.filter((x) => x.at >= hs && x.at < he), LIMIT.names);
      const seen = sum.active + sum.idle + sum.brk + sum.lunch + sum.over + sum.overIdle;
      const why = !seen ? (leave || (hs >= wd.we ? '' : 'PC not on')) : !lines.length ? (sum.lunch > sum.idle + sum.brk ? 'Lunch break' : sum.brk >= sum.idle ? 'On a break' : 'PC on, not used') : '';
      hours.push({
        start: new Date(hs), label: labelOf(hs), running: live && he > now, outside: hs >= wd.we || he <= wd.ws,
        active: mins(sum.active), idle: mins(sum.idle), brk: mins(sum.brk), lunch: mins(sum.lunch), away: mins(away), overtime: mins(sum.over),
        lines, saves: sv, saved: sv.reduce((n, x) => n + x.count, 0), why,
        text: [lines.length ? lines.map(lineText).join(' · ') : why, sv.length ? `Saved in TeamLink: ${sv.map(saveText).join(' · ')}` : ''].filter(Boolean).join('. '),
      });
    }
    // no PC use and nothing to say after the end of work: not a row of the report
    while (hours.length && hours[hours.length - 1].outside && !hours[hours.length - 1].lines.length && !hours[hours.length - 1].saved) hours.pop();
    const total = (k) => hours.reduce((n, x) => n + x[k], 0);
    const dayWork = workLines(segs.filter((x) => (x.kind === 'active' || x.kind === 'over') && x.app).map((x) => ({ ...(x.kind === 'over' ? { ...say(x.app, null, dept), action: '' } : say(x.app, x.title, dept)), ms: x.t - x.s })), full ? 12 : 4, full ? 6 : 2);
    const daySaves = saveLines(mySaves.filter((x) => x.at >= from && x.at < Math.max(to, from + HOUR)), LIMIT.names);
    const on = first === Infinity ? null : new Date(first);
    const off = !lastRecorded ? null : new Date(lastRecorded);
    const t = { active: total('active'), idle: total('idle'), brk: total('brk'), lunch: total('lunch'), away: total('away'), overtime: total('overtime') };
    const summary = !on ? (leave || 'The PC was not on.') : [
      `${onNow ? `PC on since ${M.istTime(on)}` : `PC on ${M.istTime(on)} to ${M.istTime(off)}`}.`,
      `${minWord(t.active * 60000)} of work${t.idle ? `, ${minWord(t.idle * 60000)} idle` : ''}${t.away ? `, ${minWord(t.away * 60000)} not on the PC` : ''}${t.overtime ? `, ${minWord(t.overtime * 60000)} outside work hours` : ''}.`,
      dayWork.length ? `Mostly ${dayWork.slice(0, 4).map((l) => `${l.area} (${minWord(l.minutes * 60000)})`).join(', ')}.` : '',
      daySaves.length ? `Saved in TeamLink: ${daySaves.slice(0, 4).map((s) => `${s.action}${s.count > 1 ? ` × ${s.count}` : ''}`).join(', ')}.` : '',
    ].filter(Boolean).join(' ');
    return {
      employeeId: e.id, name: e.name, code: e.employeeCode || null, department: e.department || null, team: e.team || null, designation: e.designation || null,
      status, leave, on, off, onNow, totals: t, saved: daySaves.reduce((n, x) => n + x.count, 0), work: dayWork, saves: daySaves, summary, hours,
    };
  }).filter(Boolean).sort((a, b) => b.totals.active - a.totals.active || String(a.name).localeCompare(String(b.name)));
  const columns = [...new Map(rows.flatMap((r) => r.hours.map((x) => [x.start.getTime(), x.label])))].sort((a, b) => a[0] - b[0]).map(([ms, label]) => ({ start: new Date(ms), label }));
  return { day, live, madeAt: new Date(now), columns, rows, departments: [...new Set(rows.map((r) => r.department).filter(Boolean))].sort() };
}

module.exports = { hourReport, eachMinuteOnce, workLines, saveLines, labelOf, hourOf, lineText, saveText };
