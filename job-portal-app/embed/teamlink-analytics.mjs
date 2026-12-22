// THE JOB PORTAL'S TL DASHBOARD (founder 2026-12-22: "every Team Leader must be able to see the overall recruitment performance").
//
// GET /api/teamlink/analytics — an Admin and team leads. Candidates, sources, departments, jobs and people are counted in the
// portal's own database; who is interested, chatbot and form registrations, interviews and joinings are counted by TeamLink
// (backend/src/utils/portalAnalytics.js). The overall figures are the whole portal's; the recruiter-wise table is the lead's own
// team (an Admin: everyone). A BDE lead sees only the BDE department's candidates and none of the company-wide figures.
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';

const KEEP_MS = 5 * 60000;

export function analyticsRoute({ r, wrap, root, portal, system, teamlinkApi, pushSecret }) {
  const cache = new Map();
  r.get('/api/teamlink/analytics', wrap(async (req, res) => {
    const auth = await import(pathToFileURL(join(root, 'api', 'src', 'auth.js')).href);
    const cookieParser = createRequire(join(root, 'api', 'package.json'))('cookie-parser');
    const guard = [cookieParser(), auth.attachSession(), auth.requireAuth(), auth.requireRole('recruiter', 'admin')];
    for (const mw of guard) {
      const err = await new Promise((done) => mw(req, res, done));
      if (err) return res.status(err.status || 401).json({ error: err.message });
    }
    const admin = req.session.role === 'admin';
    const me = admin ? '' : String(req.session.profileId || '');
    if (!admin && !me) return res.status(403).json({ error: 'This dashboard is for team leads.' });
    const { withUser } = await portal();
    const q = (sql, args) => withUser(system, async (c) => (await c.query(sql, args)).rows);

    const lead = admin ? { bde: false } : (await q(
      `select (l.is_team_lead or exists (select 1 from recruiters x where lower(x.tl_email) = lower(l.email))) as lead,
              bde_is_limited(l.id) as bde from recruiters l where l.id = $1`, [me]))[0];
    if (!admin && !(lead && lead.lead)) return res.status(403).json({ error: 'This dashboard is for team leads.' });
    if (req.query.check) return res.json({ allowed: true });

    const hit = cache.get(me);
    if (hit && Date.now() - hit.at < KEEP_MS && !req.query.fresh) return res.json(hit.out);

    // whose candidates the overall figures count: everybody's; a BDE lead's are the BDE department's (0173)
    const scope = lead.bde ? 'x.id in (select bde_visible_ids($1))' : '($1::text is not null)';
    const day = (col) => `to_char(${col} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;

    const [totals] = await q(
      `select count(*)::int as total,
              count(*) filter (where x.availability_status not in ('not_looking','placed'))::int as active,
              count(*) filter (where x.user_id is not null)::int as registered,
              count(*) filter (where x.source = 'Shine')::int as shine,
              count(*) filter (where x.source = 'Naukri')::int as naukri,
              count(*) filter (where x.created_at >= now() - interval '7 days')::int as new7
         from candidates x where ${scope}`, [me]);
    const sources = await q(`select coalesce(x.source, 'Not recorded') as name, count(*)::int as n from candidates x where ${scope} group by 1 order by 2 desc`, [me]);
    const departments = await q(`select coalesce(x.pool_department, 'Not set') as name, count(*)::int as n from candidates x where ${scope} group by 1 order by 2 desc`, [me]);
    const categories = await q(
      `select coalesce(nullif(j.department, ''), 'Not set') as name, count(distinct a.candidate_id)::int as candidates, count(*)::int as applications
         from applications a join jobs j on j.id = a.job_id join candidates x on x.id = a.candidate_id
        where ${scope} and not a.is_demo group by 1 order by 2 desc limit 20`, [me]);
    // the portal holds a closed stand-in row for every ATS requirement it has not published: those are neither active nor closed here
    const [jobs] = await q(
      `select count(*) filter (where status = 'open')::int as active,
              count(*) filter (where status <> 'open' and coalesce(description,'') not like '[tl-status:OPEN]%')::int as closed,
              count(*) filter (where status <> 'open' and coalesce(description,'') like '[tl-status:OPEN]%')::int as unpublished
         from jobs`, []);
    const team = await q(
      `with who as (
         select w.* from recruiters w
          where $1 = ''
             or w.id = $1
             or exists (select 1 from recruiters l where l.id = $1
                          and case when coalesce(l.department,'') <> '' then w.department = l.department else lower(w.tl_email) = lower(l.email) end)),
       held as (
         select coalesce(i.recruiter_id, c.owner_recruiter_id) as rid, c.source, c.created_at
           from candidates c left join candidate_imports i on i.id = c.import_id),
       n as (
         select rid, count(*)::int as candidates, count(*) filter (where created_at >= now() - interval '7 days')::int as new7,
                count(*) filter (where source = 'Shine')::int as shine, count(*) filter (where source = 'Naukri')::int as naukri
           from held where rid is not null group by rid),
       ap as (select recruiter_id as rid, count(*)::int as n from applications where not is_demo group by recruiter_id)
       select w.name, lower(w.email) as email, coalesce(w.department,'') as department, coalesce(w.position_code, w.employee_id, '') as position,
              coalesce(n.candidates,0) as candidates, coalesce(n.new7,0) as new7, coalesce(n.shine,0) as shine, coalesce(n.naukri,0) as naukri,
              coalesce(ap.n,0) as applications
         from who w left join n on n.rid = w.id left join ap on ap.rid = w.id
        order by candidates desc, w.name`, [me]);
    const [staff] = await q(`select count(*)::int as recruiters, count(*) filter (where is_team_lead)::int as leads from recruiters`, []);
    const added = await q(
      `select ${day('x.created_at')} as d, count(*)::int as candidates,
              count(*) filter (where x.source = 'Shine')::int as shine, count(*) filter (where x.source = 'Naukri')::int as naukri
         from candidates x where ${scope} and x.created_at >= now() - interval '190 days' group by 1`, [me]);
    const signups = await q(
      `select ${day('u.created_at')} as d, count(*)::int as registered from candidates x join users u on u.id = x.user_id
        where ${scope} and u.created_at >= now() - interval '190 days' group by 1`, [me]);

    let ats = null;
    if (!lead.bde && pushSecret()) {
      try {
        const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/analytics`, {
          headers: { 'x-job-portal-secret': pushSecret() }, signal: AbortSignal.timeout(20000),
        });
        if (out.ok) ats = await out.json();
      } catch { /* the portal's own figures still show */ }
    }

    const days = {};
    const put = (d, o) => { days[d] = Object.assign(days[d] || {}, o); };
    for (const { d, ...o } of added) put(d, o);
    for (const { d, ...o } of signups) put(d, o);
    if (ats) for (const [d, o] of Object.entries(ats.days || {})) put(d, o);

    const statsOf = (email) => ats && ats.recruiters.find((x) => x.emails.includes(email));
    const out = {
      scope: admin ? 'all' : (lead.bde ? 'bde' : 'team'),
      totals,
      others: Math.max(0, totals.total - totals.shine - totals.naukri),
      sources, departments, categories, jobs,
      people: { recruiters: staff.recruiters, leads: staff.leads, team: team.length },
      team: team.map(({ email, ...x }) => {
        const s = statsOf(email);
        return { ...x, interviews: ats ? (s ? s.scheduled : 0) : null, completed: ats ? (s ? s.completed : 0) : null,
          noShow: ats ? (s ? s.noShow : 0) : null, selected: ats ? (s ? s.selected : 0) : null, joined: ats ? (s ? s.joined : 0) : null };
      }),
      ats: ats ? { interested: ats.interested, omniRegistrations: ats.omniRegistrations, chatbot: ats.chatbot, interviews: ats.interviews, funnel: ats.funnel } : null,
      days,
      at: new Date().toISOString(),
    };
    if (ats || lead.bde) cache.set(me, { at: Date.now(), out });
    return res.json(out);
  }));
}
