// WHAT MUST NOT BE DONE NOW (founder 2026-12-11, the one-page record: "what is allowed next, and what is not"), in plain words, by where the record
// stands. The server refuses these anyway (routes/applications.js, utils/workflow ...); saying them beside the buttons saves the wrong click.
const CAND = {
  team: ['Do not send the profile to the client before the team lead has checked it.'],
  client: ['Do not mark selected before the client has answered.', 'Do not add the same person again to this requirement.'],
  ivsoon: ['Do not mark selected or rejected before the interview is over.', 'If the day changes, change this interview. Do not book a second one.'],
  noshow: ['Do not mark selected: the interview did not happen.'],
  feedback: ['Do not mark selected or joined before the client gives the feedback.'],
  selected: ['Do not mark joined before they really join.', 'Do not send them to another client while this one is waiting.'],
  will: ['Do not mark joined before the joining day.', 'No invoice until they join.'],
  notint: ['Do not count them as joined.'],
  joined: ['Do not send them to another client while the guarantee runs.', 'If they leave, mark dropped. Do not delete the joining.'],
  left: ['Do not delete the joining: the replacement and the invoice need it.'],
  rejected: ['Do not send them to the same client again without asking the team lead.'],
  hold: ['Do not move them until the hold is over.'],
};
// TeamLink's own hiring has no team lead, client or invoice (owner 2026-12-30): those lines are for client work only
export const dontFor = (g, ownHire = false) => (CAND[g] || []).filter((t) => !ownHire || !/team lead|client|invoice/i.test(t));

const LIVE = ['OPEN', 'RECRUITER_ASSIGNED', 'SOURCING', 'CANDIDATES_AVAILABLE'];
export function reqDont(status, inProcess = 0) {
  if (status === 'CLOSED') return ['No new candidate can be added. Open it again first.'];
  if (status === 'ON_HOLD') return ['No new candidate can be added until it is started again.'];
  if (['DRAFT', 'AGREEMENT_CHECK'].includes(status)) return ['Do not send profiles yet: it is not open.'];
  if (LIVE.includes(status) && inProcess) return [`Do not close it yet: ${inProcess} candidate${inProcess === 1 ? ' is' : 's are'} still in process.`];
  return [];
}

// agreement: { status, end } as the login may see it (nothing when it may not)
export function clientDo(cl, openReqs, today) {
  const todo = []; const dont = [];
  const st = String((cl && cl.agreementStatus) || '').toUpperCase();
  const end = /^\d{4}-\d{2}-\d{2}/.test(String((cl && cl.agreementEnd) || '')) ? cl.agreementEnd.slice(0, 10) : '';
  const ended = st === 'EXPIRED' || (st === 'ACTIVE' && end && end < today);
  if (st && !['ACTIVE', 'EXPIRED', 'REJECTED'].includes(st)) { todo.push({ text: 'Get the agreement signed', late: 0 }); dont.push('Do not open a new requirement before the agreement is active.'); }
  if (ended) { todo.push({ text: 'Renew the agreement: its end date is over', late: 1 }); dont.push('Do not open a new requirement before the agreement is renewed.'); } else if (st === 'ACTIVE' && end) {
    const days = Math.round((new Date(`${end}T00:00:00`) - new Date(`${today}T00:00:00`)) / 86400000);
    if (days <= 30) todo.push({ text: `Renew the agreement: it ends in ${days} day${days === 1 ? '' : 's'}`, late: 0 });
  }
  if (st === 'REJECTED') todo.push({ text: 'Agreement refused by the client: change the terms and send again', late: 1 });
  if (cl && /inactive|stopped|archived|paused|hold/i.test(String(cl.status || ''))) dont.push('This client is not active: no new requirement until it is started again.');
  if (openReqs === 0 && !todo.length) todo.push({ text: 'Ask the client for a new requirement', late: 0 });
  return { todo, dont };
}
