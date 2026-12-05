// ---------------------------------------------------------------------------
// THE CONTROL TOWER'S FILTERS (founder 2026-12-05: Department, Month / dates, Client, Recruiter / Team lead).
//
// WHAT FOLLOWS WHAT - said on the screen too, so no figure is silently narrowed:
//   open requirements, active candidates, ATS pending actions, hiring pipeline, joinings -> Department, Client, Recruiter, Team lead
//     (a recruiter / team lead means the requirement's own recruiter / team lead)
//   employees, leave waiting -> Department only (a person has no client)
//   receivables, cash        -> Client only (an invoice has no recruiter)
//   dates                    -> joinings and money received; everything else is "as it stands now"
//   needs attention, integrations, data health, activity -> never filtered
// With no filter nothing here is used and the figures are exactly what they were.
// ---------------------------------------------------------------------------
const MP = require('./multiParam');
const DR = require('./dateRange');

const list = (v) => MP.parseMulti(Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(',') : (typeof v === 'string' ? v : '')).slice(0, 100);
const day = (v) => (typeof v === 'string' && DR.validIso(v) ? v : '');

// Query parameters are gDept, gClient, gRecruiter, gTl, gFrom, gTo (the drawer's own filters use other names).
function read(q = {}) {
  const f = { department: list(q.gDept), client: list(q.gClient), recruiter: list(q.gRecruiter), tl: list(q.gTl), from: day(q.gFrom), to: day(q.gTo) };
  f.hiring = !!(f.department.length || f.client.length || f.recruiter.length || f.tl.length);
  f.dated = !!(f.from || f.to);
  f.any = f.hiring || f.dated;
  f.people = !!(f.recruiter.length || f.tl.length);
  return f;
}
const key = (f) => JSON.stringify([f.department, f.client, f.recruiter, f.tl, f.from, f.to]);

function requirementWhere(f) {
  const and = [];
  if (f.department.length) and.push({ department: { in: f.department } });
  if (f.client.length) and.push({ clientId: { in: f.client } });
  if (f.recruiter.length) and.push({ OR: f.recruiter.flatMap((id) => [{ recruiterId: id }, { recruiterIds: { contains: id } }]) });
  if (f.tl.length) and.push({ tlId: { in: f.tl } });
  return and.length ? { AND: and } : null;
}
const applicationWhere = (f) => { const r = requirementWhere(f); return r ? { requirement: { is: r } } : null; };
const employeeWhere = (f) => (f.department.length ? { department: { in: f.department } } : null);
// Leave waiting follows the department; for a client or a person it has no meaning and none is counted.
const leaveWhere = (f) => {
  if (f.client.length || f.people) return { id: '__none__' };
  return f.department.length ? { employee: { is: { department: { in: f.department } } } } : null;
};
const invoiceWhere = (f) => (f.client.length ? { clientId: { in: f.client } } : null);
function paymentWhere(f) {
  const w = {};
  if (f.client.length) w.invoice = { is: { clientId: { in: f.client } } };
  if (f.dated) w.date = { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: DR.addDays(f.to, 1) } : {}) };
  return w;
}

module.exports = { read, key, requirementWhere, applicationWhere, employeeWhere, leaveWhere, invoiceWhere, paymentWhere };
