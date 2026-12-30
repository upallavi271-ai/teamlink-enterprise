// ---------------------------------------------------------------------------
// RECORD A PAST INTERVIEW (founder 2026-12-21: "past interviews ainavi ats lo ma recruiter update cheyaledu, vallaki eroju update
// cheyse la option evvu").
//
// An interview that already happened, and was never booked in the ATS, is written down today on the day it really was. The Book
// dialog refused any time that had passed, so there was no way in.
//
// NOTHING GOES OUT, on purpose (the candidate was there): no calendar invite, no reminder plan, no automatic message, no app notice.
// It is a different route from /book, so the booking hooks that follow that URL (utils/scheduledReminders.js autoSyncMiddleware,
// utils/messageSchedules.js ROUTE_EVENTS, the webhooks of utils/atsPlus/integrations.js) never see it, and the step move is silent.
//
// The interview is saved as "Interview done, waiting for feedback" (PENDING_FEEDBACK) with the real date, so it shows in the
// Interview Calendar's "Interview done, no feedback" list, where the feedback is added the usual way. utils/stepSync.js (a hook on
// every Application write) then brings the step to "Interview done" with its history row.
// ---------------------------------------------------------------------------
const prisma = require('../db');
const { logAudit } = require('./audit');

const MAX_AGE_DAYS = 366; // a year is a slip of the finger, not a past interview
const MODES = { online: 'Online', 'in person': 'In Person', inperson: 'In Person', 'in-person': 'In Person', telephonic: 'Telephonic', 'conference call': 'Telephonic', conference: 'Telephonic', phone: 'Telephonic' };
const LIVE = ['SCHEDULED', 'CONFIRMED', 'STARTED', 'RESCHEDULED'];
const DAY = 86400000;

// The fields, checked. Pure: { error } or the clean values.
function check(b, now = Date.now()) {
  const date = String((b && b.date) || '').slice(0, 10);
  const time = String((b && b.time) || '').slice(0, 5);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Pick the date the interview happened.' };
  if (!/^\d{2}:\d{2}$/.test(time)) return { error: 'Pick the time the interview happened.' };
  const mode = MODES[String((b && b.mode) || '').trim().toLowerCase()];
  if (!mode) return { error: 'Pick Online, In person or Conference call.' };
  // India time, written out, so the slot never depends on the server's zone (the same as /book)
  const at = new Date(`${date}T${time}:00+05:30`);
  if (Number.isNaN(at.getTime())) return { error: 'That date or time is not valid.' };
  if (at.getTime() > now) return { error: 'This interview has not happened yet. Use Book interview for a time that is still to come.' };
  if (at.getTime() < now - MAX_AGE_DAYS * DAY) return { error: 'That date is more than a year back. Check the date and try again.' };
  let round = 1;
  if (b && b.round !== undefined && b.round !== null && b.round !== '') {
    round = Number(b.round);
    if (!Number.isInteger(round) || round < 1 || round > 20) return { error: 'Round should be a number from 1 to 20.' };
  }
  // A NIGHT TIME IS ASKED ABOUT (owner 2026-12-22: a 5 PM interview was saved as 3:30 AM and nothing warned): before 7 AM or from 9 PM the
  // form must send nightOk (its "Yes, this time is right" tick) - the same rule and words as moving an interview (routes/atsExtras.js details).
  const hh = Number(time.slice(0, 2));
  if ((hh >= 21 || hh < 7) && !(b && b.nightOk)) {
    const h12 = `${((hh + 11) % 12) + 1}:${time.slice(3)} ${hh < 12 ? 'AM' : 'PM'}`;
    return { error: `${h12} is at night. If you meant the daytime, change AM / PM; if the night time is right, tick "Yes, this time is right".`, night: true };
  }
  return { date, time, mode, at, round };
}

// the record, written. Returns { status, body }.
async function record(user, app, b, { now = Date.now() } = {}) {
  const v = check(b, now);
  if (v.error) return { status: v.night ? 409 : 400, body: v.night ? { error: v.error, code: 'NIGHT_TIME' } : { error: v.error } };
  if (LIVE.includes(app.interviewStatus)) {
    return { status: 409, body: { error: `${app.candidate.name} already has an interview booked. Press "Interview done" on that row in the Interview Calendar instead.` } };
  }
  const PANEL = require('./interviewPanel'); // eslint-disable-line global-require
  const parsed = await PANEL.parsePanel(b.panel);
  if (parsed.error) return { status: 400, body: { error: parsed.error } };
  const entries = parsed.entries && parsed.entries.length ? parsed.entries : null;
  const interviewer = (entries ? PANEL.namesOf(entries) : '').slice(0, 120);
  if (!interviewer) return { status: 400, body: { error: 'Add who took the interview (one or more people).' } };

  // the step: the same move a booking makes (the same permission and chain rules), but silent - no candidate message, no notice,
  // no automatic message - and allowed to carry a time that has passed (opts.allowNoInterviewDate)
  let movedStage = false;
  if (!['INTERVIEW_SCHEDULED', 'INTERVIEW_COMPLETED'].includes(app.stage)) {
    const { applyStageMove } = require('../routes/applications'); // eslint-disable-line global-require
    const out = await applyStageMove(user, app.id, {
      stage: 'INTERVIEW_SCHEDULED', interviewAt: v.at.toISOString(), interviewer, interviewMode: v.mode, comment: 'Interview that already happened, recorded afterwards',
    }, { skipNotice: true, silent: true, allowNoInterviewDate: true });
    if (out.status !== 200) return { status: out.status, body: out.body };
    movedStage = true;
  }

  await prisma.application.update({
    where: { id: app.id },
    data: {
      interviewAt: v.at,
      interviewStatus: 'PENDING_FEEDBACK',
      interviewMode: v.mode,
      interviewMeetingLink: null,
      interviewLocation: null,
      interviewer,
      interviewCode: app.interviewCode || `INT-${app.id.slice(-6).toUpperCase()}`,
      interviewCreatedBy: movedStage ? undefined : user.name,
      interviewCancelReason: null,
      interviewRound: v.round,
      interviewStartedAt: v.at,
      interviewCompletedAt: v.at, // the day it really was, not today: the calendar and the reports count it on that day
    },
  });
  const when = `${v.date.split('-').reverse().join('/')} ${v.time}`;
  const by = user.name;
  await prisma.interviewEvent.create({ data: { applicationId: app.id, status: 'SCHEDULED', toSlot: v.at.toISOString(), by, reason: `Round ${v.round} recorded after it happened (${when})` } });
  await prisma.interviewEvent.create({ data: { applicationId: app.id, status: 'COMPLETED', by, reason: `Round ${v.round} was held on ${when}` } });
  await prisma.interviewEvent.create({ data: { applicationId: app.id, status: 'PENDING_FEEDBACK', by: 'System' } });
  if (entries) await PANEL.setPanel(app.id, v.round, entries);
  await require('./interviewRounds').noteBooking(app.id, v.round, { // eslint-disable-line global-require
    roundType: b.roundType, scheduledAt: v.at, mode: v.mode, location: null, meetingLink: null, linkProvider: null, panel: interviewer, status: 'COMPLETED',
  }).catch(() => null);
  await logAudit({
    userId: user.id, action: 'Past interview recorded', entity: 'Application', entityId: app.id,
    fromValue: app.interviewStatus || '—', toValue: v.at.toISOString(),
  });
  return {
    status: 200,
    body: {
      ok: true,
      applicationId: app.id,
      interviewAt: v.at,
      round: v.round,
      kind: 'recorded',
      message: `Saved. ${app.candidate.name}: Round ${v.round} on ${when} is recorded as done. Nothing was sent to the candidate or the team. Add the feedback in Interview Calendar > "Interview done, no feedback".`,
    },
  };
}

module.exports = { check, record, MAX_AGE_DAYS };
