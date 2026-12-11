'use strict';
// ---------------------------------------------------------------------------
// THE FOUR AGENT REQUESTS PEOPLE MAKE MOST THAT THE TOOL LIST DOES NOT COVER (founder 2026-12-11: "AI agent is not working").
// Approve a leave, reject a leave, raise a ticket, give a task. Before this they waited on the AI model on our own server, which takes
// longer than the web server allows. Here they are read by rule. NOTHING IS DONE HERE: what comes out goes through the action's own
// checks (utils/agentActions.js) and the same Confirm card as before.
//
//   kindOf(message)                 -> action name, or null
//   read(kind, ctx, message)        -> { params }  or  { ask, options }  (options are whole sentences the person can press)
// ---------------------------------------------------------------------------
const { parseWhen, niceDate } = require('./lib/dates');

const KINDS = {
  // the screen's own button "Which leave requests are waiting for me?" was read as applying for leave
  waiting_leaves: (t) => /\b(which|what|show|list)\b[^.]*\bleaves?\b[^.]*\b(waiting|pending)\b[^.]*\b(me|my approval)\b/.test(t),
  approve_leave: (t) => /\bapprove\b/.test(t) && /\bleaves?\b/.test(t) && !/regulari|expense|claim|\bapply\b/.test(t),
  reject_leave: (t) => /\b(reject|decline|refuse)\b/.test(t) && /\bleaves?\b/.test(t) && !/regulari|\bapply\b/.test(t),
  raise_helpdesk_ticket: (t) => /\b(raise|create|open|log|file|new)\b[^.:]{0,25}\bticket\b|^\s*ticket\s*[:-]/.test(t),
  // "create a requirement for a task manager" is a requirement, not a task
  create_task: (t) => /\b(create|give|assign|add|set)\b[^.:]{0,40}\btask\b|^\s*task\s*[:-]/.test(t) && !/\b(requirement|client|candidate|invoice|interview|announcement|employee|expense|asset|job)s?\b/.test(t.split(/\btask\b/)[0]),
};
const kindOf = (message) => {
  const t = String(message || '').toLowerCase();
  return Object.keys(KINDS).find((k) => KINDS[k](t)) || null;
};

const esc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const words = (name) => String(name || '').toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 3);
const hasWord = (text, w) => new RegExp(`\\b${esc(w)}('s)?\\b`, 'i').test(text);
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);
// "Tue 22 Dec" is the 22nd, not "next Tuesday": a weekday written before a day and month is dropped before reading
const WEEKDAY_BEFORE_DATE = /\b(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(?=\d{1,2}(?:st|nd|rd|th)?\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/gi;
const dateOf = (message) => { const w = parseWhen(String(message).replace(WEEKDAY_BEFORE_DATE, '')); return (w.dates && w.dates[0]) || null; };
const dayText = (d) => niceDate(d).replace(/^[A-Za-z]+\s+/, ''); // "22 Dec 2026": no weekday, so it reads back the same

// --- approve / reject a leave --------------------------------------------------------------------------------------------------------
function leave(kind, ctx, message) {
  const verb = kind === 'approve_leave' ? 'Approve' : 'Reject';
  const list = ctx.lists.leaves || [];
  const line = (r) => `${verb} ${r.employee ? r.employee.name : 'the'}'s leave from ${dayText(r.fromDate)}`;
  const waiting = () => list.slice(0, 6).map((r) => `${r.employee ? r.employee.name : '-'} (${r.type}, ${niceDate(r.fromDate)})`).join('; ');
  const named = list.filter((r) => words(r.employee && r.employee.name).some((w) => hasWord(message, w)));
  // somebody was named who has nothing waiting: never act on a different person's request
  const spoken = message.match(/\b(?:approve|reject|decline|refuse)\s+(?!the\b|this\b|that\b|a\b|my\b|it\b|all\b|please\b|pending\b|leaves?\b|chey\w*|kar\w*)([a-z]+)/i);
  let hits = named.length ? named : (spoken ? [] : list);
  const when = dateOf(message);
  if (when && hits.length > 1) { const on = hits.filter((r) => r.fromDate === when); if (on.length) hits = on; }
  if (hits.length !== 1) {
    const pool = hits.length ? hits : list;
    const lead = hits.length ? 'Which one?' : 'I found nothing waiting from that person.';
    return { ask: `${lead} Waiting for you: ${waiting()}.`, options: pool.slice(0, 3).map(line) };
  }
  const r = hits[0];
  const params = { request: r.id };
  const why = message.match(/(?:\bbecause\b(?:\s+of)?|\breason\b\s*(?:is)?|\bsince\b|\s[-–—]\s|:)\s*(.{3,})$/i);
  const said = why ? why[1].trim().replace(/[.!]+$/, '') : '';
  if (kind === 'reject_leave') {
    if (!said) return { ask: `A rejection needs a reason. Say it in one line, for example "${line(r)} because of month-end work".` };
    params.reason = said;
  } else if (r.needsReason) {
    const reason = (ctx.leaveReasons || []).find((x) => message.toLowerCase().includes(String(x).toLowerCase()));
    if (!reason) return { ask: `Approving ${r.days} days needs an approval reason. Which one: ${(ctx.leaveReasons || []).join(', ')}?`, options: (ctx.leaveReasons || []).slice(0, 3).map((x) => `${line(r)} - ${x}`) };
    params.approvalReason = reason;
  } else if (r.needsLeadReason) {
    if (!said) return { ask: `A Team Lead approval needs a short reason. Say it in one line, for example "${line(r)} because the work is covered".`, options: (ctx.leaveReasons || []).slice(0, 3).map((x) => `${line(r)} - ${x}`) };
    params.approvalReason = said;
  }
  return { params };
}

// only a list, with a button for each: nothing is approved by asking
function waiting(ctx) {
  const list = ctx.lists.leaves || [];
  if (!list.length) return { ask: 'There is no leave request waiting for your decision right now.' };
  return {
    ask: `Waiting for you: ${list.slice(0, 8).map((r) => `${r.employee ? r.employee.name : '-'} (${r.type}, ${dayText(r.fromDate)})`).join('; ')}${list.length > 8 ? ` and ${list.length - 8} more` : ''}.`,
    options: list.slice(0, 3).map((r) => `Approve ${r.employee ? r.employee.name : 'the'}'s leave from ${dayText(r.fromDate)}`),
  };
}

// --- raise a ticket ------------------------------------------------------------------------------------------------------------------
const HINTS = [
  [/\b(laptop|computer|desktop|system|internet|wifi|wi-fi|network|password|login|email|mail|printer|software|mouse|keyboard|monitor|headset)\b/i, /^it\b|tech|system|computer/i],
  [/\b(salary|payslip|pay slip|pf|esi|payroll|reimbursement|incentive)\b/i, /payroll|account|finance|salary/i],
  [/\b(leave|attendance|id card|letter|certificate|document|offer|policy)\b/i, /^hr\b|human/i],
  [/\b(chair|desk|ac|a\/c|fan|light|water|washroom|cleaning|stationery|parking)\b/i, /admin|facilit|office/i],
];
function ticket(ctx, message) {
  const cats = (ctx.helpdesk && ctx.helpdesk.categories) || [];
  let rest = message.replace(/^[\s\S]*?\bticket\b/i, '');
  let category = cats.find((c) => new RegExp(`^\\s*(in|under)\\s+${esc(c)}(?![a-z])`, 'i').test(rest)) || null;
  if (category) rest = rest.replace(new RegExp(`^\\s*(in|under)\\s+${esc(category)}`, 'i'), '');
  const subject = cap(rest.replace(/^\s*(?:[:\-–—,]|for\b|about\b|that\b|saying\b|regarding\b)\s*/i, '').trim().replace(/[.!]+$/, ''));
  if (subject.length < 4) return { ask: 'What is the problem, in a line? For example "Raise a ticket: my laptop is not charging".' };
  if (!category) {
    const hint = HINTS.find(([said]) => said.test(subject));
    category = (hint && cats.find((c) => hint[1].test(c))) || null;
  }
  if (!category) return { ask: `Which category fits: ${cats.join(', ')}?`, options: cats.slice(0, 3).map((c) => `Raise a ticket in ${c}: ${subject}`) };
  return { params: { subject, category } };
}

// --- give a task ---------------------------------------------------------------------------------------------------------------------
const MONTH = '(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*';
const DATE_TAIL = new RegExp(`(?:\\s+(?:on|by|from|starting|due))?\\s+(?:today|tomorrow|day after tomorrow|(?:next|this|coming)\\s+[a-z]+|(?:mon|tues|wednes|thurs|fri|satur|sun)day|(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\\s+)?\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}(?:\\s+\\d{4})?|\\d{4}-\\d{2}-\\d{2})\\s*[.!]*$`, 'i');
const FILLER = new Set(['give', 'assign', 'create', 'add', 'set', 'a', 'an', 'the', 'new', 'one', 'me', 'my', 'myself', 'please', 'can', 'could', 'you', 'i', 'want', 'need', 'to', 'for', 'kindly', 'also']);
function task(ctx, message) {
  const options = ctx.taskOptions || { departments: [] };
  const depts = options.departments || [];
  const before = message.split(/\btask\b/i)[0];
  let rest = message.replace(/^[\s\S]*?\btask\b/i, '');
  const people = (ctx.lists.people || []).filter((p) => p.assignable && p.id !== ctx.user.id);
  // who: "give Kiran a task ...", or "task for / to Kiran ..." - a name inside the task's own words is not the assignee
  const after = rest.match(/^\s*(?:for|to)\s+([a-z]+)(?:\s+([a-z]+))?/i);
  const spots = `${before} ${after ? `${after[1]} ${after[2] || ''}` : ''}`;
  let who = people.filter((p) => words(p.name).some((w) => hasWord(spots, w)));
  if (who.length > 1) { const full = who.filter((p) => words(p.name).every((w) => hasWord(spots, w))); if (full.length) who = full; }
  if (who.length > 1) return { ask: `Which one: ${who.slice(0, 5).map((p) => p.name).join(', ')}? Say it again with the full name.` };
  const person = who[0] || null;
  const unknown = before.toLowerCase().split(/[^a-z]+/).filter((w) => w && !FILLER.has(w));
  if (!person && unknown.length) return { ask: `I cannot give a task to "${unknown.join(' ')}". Name someone you are allowed to assign work to, or say "for me".` };
  if (person) {
    const parts = words(person.name).map(esc).join('|');
    rest = rest.replace(new RegExp(`^\\s*(?:for|to)\\s+(?:(?:${parts})\\b[\\s.]*)+`, 'i'), ' ');
  }
  rest = rest.replace(/^\s*for\s+(me|myself)\b/i, '');
  const department = depts.find((d) => new RegExp(`\\bin\\s+${esc(d)}(?![a-z])`, 'i').test(message)) || (depts.length === 1 ? depts[0] : null);
  const deptTail = department ? new RegExp(`\\s+in\\s+${esc(department)}(?:\\s+department)?\\s*[.!]*$`, 'i') : null;
  if (department) rest = rest.replace(new RegExp(`^\\s*in\\s+${esc(department)}`, 'i'), '');
  const trim = (s) => { let out = s.trim().replace(/[.!]+$/, ''); for (let i = 0; i < 2; i += 1) { if (deptTail) out = out.replace(deptTail, ''); out = out.replace(DATE_TAIL, ''); } return out.trim(); };
  const name = cap(trim(rest.replace(/^\s*(?:to\b|[:\-–—,]|that\b)\s*/i, '')));
  if (name.length < 4) return { ask: 'What is the task? For example "Give Kiran a task to call the client tomorrow".' };
  const startDate = dateOf(message);
  if (!startDate) return { ask: 'When does it start? Say it in one line, for example "Give Kiran a task to call the client tomorrow".' };
  if (!department) {
    const own = person || (ctx.lists.people || []).find((p) => p.id === ctx.user.id);
    const first = own && own.department && depts.includes(own.department) ? [own.department] : [];
    const offer = [...first, ...depts.filter((d) => !first.includes(d))].slice(0, 3);
    return {
      ask: `Which department is it for: ${depts.join(', ')}?`,
      options: offer.map((d) => `Create a task ${person ? `for ${person.name}` : 'for me'} in ${d} to ${name} on ${dayText(startDate)}`),
    };
  }
  return { params: { name, department, startDate, ...(person ? { assignee: person.id } : {}) } };
}

function read(kind, ctx, message) {
  if (kind === 'waiting_leaves') return waiting(ctx);
  if (kind === 'approve_leave' || kind === 'reject_leave') return leave(kind, ctx, message);
  if (kind === 'raise_helpdesk_ticket') return ticket(ctx, message);
  if (kind === 'create_task') return task(ctx, message);
  return null;
}

module.exports = { kindOf, read };
