// THE JOB PORTAL'S TL DASHBOARD (founder 2026-12-22: "every Team Leader must be able to see the overall recruitment performance").
//
// GET /api/teamlink/analytics — an Admin and team leads. Candidates, sources, departments, jobs and people are counted in the
// portal's own database; who is interested, chatbot and form registrations, interviews and joinings are counted by TeamLink
// (backend/src/utils/portalAnalytics.js). The overall figures are the whole portal's; the recruiter-wise table is the lead's own
// team (an Admin: everyone). A BDE lead sees only the BDE department's candidates and none of the company-wide figures.
//
// Filters: from, to (India days), recruiter, department (the recruiter's), source, category (the job's department). A lead may
// pick only a recruiter of their own team: the server checks it, whatever the screen sends.
import { UPLOADS } from './reimport-skipped.mjs';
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

    const text = (k) => String(req.query[k] || '').trim().slice(0, 80);
    const day = (k) => (/^\d{4}-\d{2}-\d{2}$/.test(text(k)) ? text(k) : '');
    const f = { from: day('from'), to: day('to'), recruiter: text('recruiter'), department: text('department'), source: text('source'), category: text('category') };
    const filtered = Object.values(f).some(Boolean);
    const key = me + '|' + JSON.stringify(f);
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < KEEP_MS && !req.query.fresh) return res.json(hit.out);

    // the recruiters this person may see one by one: everybody (Admin), else themself and their team
    const mine = await q(
      `select w.id, w.name, lower(w.email) as email, coalesce(w.department,'') as department, coalesce(w.position_code, w.employee_id, '') as position
         from recruiters w
        where $1 = '' or w.id = $1
           or exists (select 1 from recruiters l where l.id = $1
                        and case when coalesce(l.department,'') <> '' then w.department = l.department else lower(w.tl_email) = lower(l.email) end)
        order by w.name`, [me]);
    if (f.recruiter && !mine.some((x) => x.id === f.recruiter)) return res.status(403).json({ error: 'That recruiter is not in your team.' });

    /* A team lead sees their own department only (founder 2026-12-23: "department matrame"): the candidates of that
       department's pool (0173), or with no pool department, held by the team; the team's jobs, interviews and joinings.
       The Admin sees the company; a BDE lead what 0173 lets them. */
    const teamOnly = !admin && !lead.bde;
    const myDept = teamOnly ? ((mine.find((x) => x.id === me) || {}).department || '') : '';
    const teamIds = mine.map((x) => x.id);

    // whose candidates the figures count, then the filters
    const params = [];
    const p = (v) => { params.push(v); return `$${params.length}`; };
    const where = [];
    const holder = 'coalesce((select i.recruiter_id from candidate_imports i where i.id = x.import_id), x.owner_recruiter_id)';
    if (lead.bde) where.push(`x.id in (select bde_visible_ids(${p(me)}))`);
    if (teamOnly) {
      where.push(myDept
        ? `(x.pool_department = ${p(myDept)} or (coalesce(x.pool_department, '') = '' and ${holder} = any(${p(teamIds)}::text[])))`
        : `${holder} = any(${p(teamIds)}::text[])`);
      // what a BDE imported or holds is the BDE's only (0178)
      where.push(`not exists (select 1 from recruiters b where b.id = ${holder} and b.department = 'BDE')`);
    }
    if (f.recruiter) where.push(`${holder} = ${p(f.recruiter)}`);
    if (f.department) where.push(`${holder} in (select id from recruiters where department = ${p(f.department)})`);
    if (f.source) where.push(`coalesce(x.source, 'Not recorded') = ${p(f.source)}`);
    if (f.category) where.push(`x.id in (select a.candidate_id from applications a join jobs j on j.id = a.job_id where coalesce(nullif(j.department, ''), 'Not set') = ${p(f.category)})`);
    const range = (col) => [f.from && `(${col} at time zone 'Asia/Kolkata')::date >= ${p(f.from)}::date`,
      f.to && `(${col} at time zone 'Asia/Kolkata')::date <= ${p(f.to)}::date`].filter(Boolean);
    const who = [...where]; // without the dates: a sign-up is dated by its own day
    const whoParams = params.length;
    where.push(...range('x.created_at'));
    const scope = where.join(' and ') || 'true';
    const day_ = (col) => `to_char(${col} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;

    const [totals] = await q(
      `select count(*)::int as total,
              count(*) filter (where x.availability_status not in ('not_looking','placed'))::int as active,
              count(*) filter (where x.user_id is not null)::int as registered,
              count(*) filter (where x.source = 'Shine')::int as shine,
              count(*) filter (where x.source = 'Naukri')::int as naukri,
              count(*) filter (where x.created_at >= now() - interval '7 days')::int as new7
         from candidates x where ${scope}`, params);
    const sources = await q(`select coalesce(x.source, 'Not recorded') as name, count(*)::int as n from candidates x where ${scope} group by 1 order by 2 desc`, params);
    const departments = await q(
      `select coalesce(nullif(w.department, ''), 'Not with a recruiter') as name, count(*)::int as n
         from candidates x left join recruiters w on w.id = ${holder} where ${scope} group by 1 order by 2 desc`, params);
    let categories = await q(
      `select coalesce(nullif(j.department, ''), 'Not set') as name, count(distinct a.candidate_id)::int as candidates, count(*)::int as applications
         from applications a join jobs j on j.id = a.job_id join candidates x on x.id = a.candidate_id
        where ${scope} and not a.is_demo group by 1 order by 2 desc limit 20`, params);
    // a department's lead reads their own job categories only ("Medical" takes "Non IT Medical" too)
    const ours = (name) => !myDept || String(name).toLowerCase().includes(myDept.toLowerCase());
    categories = categories.filter((x) => ours(x.name));
    /* what the filter boxes offer */
    const options = {
      recruiters: mine.map((x) => ({ id: x.id, name: x.name })),
      departments: teamOnly ? [...new Set(mine.map((x) => x.department).filter(Boolean))]
        : (await q(`select distinct department as name from recruiters where coalesce(department,'') <> '' order by 1`, [])).map((x) => x.name),
      sources: (await q(`select distinct coalesce(source, 'Not recorded') as name from candidates order by 1`, [])).map((x) => x.name),
      categories: (await q(`select distinct coalesce(nullif(department, ''), 'Not set') as name from jobs order by 1`, [])).map((x) => x.name).filter(ours),
    };
    // the portal holds a closed stand-in row for every ATS requirement it has not published: those are neither active nor closed here
    // a team's jobs: on one of them, or (most have no recruiter) of their department by name
    const [jobs] = await q(
      `select count(*) filter (where status = 'open')::int as active,
              count(*) filter (where status <> 'open' and coalesce(description,'') not like '[tl-status:OPEN]%')::int as closed,
              count(*) filter (where status <> 'open' and coalesce(description,'') like '[tl-status:OPEN]%')::int as unpublished
         from jobs${teamOnly ? ` where recruiter_id = any($1::text[]) or (recruiter_id is null and $2 <> '' and position(lower($2) in lower(coalesce(department,''))) > 0)` : ''}`,
      teamOnly ? [teamIds, myDept] : []);
    // the recruiter table: the same recruiters the person may pick, narrowed by the recruiter / department filter
    const shown = mine.filter((x) => (!f.recruiter || x.id === f.recruiter) && (!f.department || x.department === f.department));
    const tp = [shown.map((x) => x.id)];
    const t = (v) => { tp.push(v); return `$${tp.length}`; };
    const dates = (col) => [f.from && `(${col} at time zone 'Asia/Kolkata')::date >= ${t(f.from)}::date`,
      f.to && `(${col} at time zone 'Asia/Kolkata')::date <= ${t(f.to)}::date`].filter(Boolean).map((c) => ` and ${c}`).join('');
    const bySource = f.source ? ` and coalesce(c.source, 'Not recorded') = ${t(f.source)}` : '';
    const byCategory = f.category ? ` and c.id in (select a.candidate_id from applications a join jobs j on j.id = a.job_id where coalesce(nullif(j.department, ''), 'Not set') = ${t(f.category)})` : '';
    const held = `select coalesce(i.recruiter_id, c.owner_recruiter_id) as rid, c.source, c.created_at
                    from candidates c left join candidate_imports i on i.id = c.import_id where true${dates('c.created_at')}${bySource}${byCategory}`;
    const appsMade = `select a.recruiter_id as rid, count(*)::int as n from applications a join candidates c on c.id = a.candidate_id
                       where not a.is_demo${dates('a.applied_at')}${bySource}${byCategory} group by a.recruiter_id`;
    /* what each of them imported: files and the rows in them (the date filter is the day of the import) */
    const ip = [shown.map((x) => x.id)];
    const iv = (v) => { ip.push(v); return `$${ip.length}`; };
    const during = [f.from && ` and (created_at at time zone 'Asia/Kolkata')::date >= ${iv(f.from)}::date`,
      f.to && ` and (created_at at time zone 'Asia/Kolkata')::date <= ${iv(f.to)}::date`].filter(Boolean).join('');
    const imported = new Map((await q(
      `select recruiter_id as id, count(*)::int as files, coalesce(sum(total_rows), 0)::int as rows from ${UPLOADS} u
        where recruiter_id = any($1::text[])${during} group by recruiter_id`, ip)).map((x) => [x.id, x]));
    /* resumes each of them imported (recorded from 2026-12-23) */
    const rp = [shown.map((x) => x.id)];
    const rv = (v) => { rp.push(v); return `$${rp.length}`; };
    const rDays = [f.from && ` and (a.created_at at time zone 'Asia/Kolkata')::date >= ${rv(f.from)}::date`,
      f.to && ` and (a.created_at at time zone 'Asia/Kolkata')::date <= ${rv(f.to)}::date`].filter(Boolean).join('');
    const resumes = new Map((await q(
      `select w.id, count(*)::int as n from candidate_activity a join recruiters w on w.user_id::text = a.actor
        where a.kind = 'resume_imported' and w.id = any($1::text[])${rDays} group by w.id`, rp)).map((x) => [x.id, x.n]));
    const counts = new Map((await q(
      `with held as (${held}),
       n as (select rid, count(*)::int as candidates, count(*) filter (where created_at >= now() - interval '7 days')::int as new7,
                    count(*) filter (where source = 'Shine')::int as shine, count(*) filter (where source = 'Naukri')::int as naukri
               from held where rid = any($1::text[]) group by rid),
       ap as (${appsMade})
       select w.id, coalesce(n.candidates,0) as candidates, coalesce(n.new7,0) as new7, coalesce(n.shine,0) as shine, coalesce(n.naukri,0) as naukri,
              coalesce(ap.n,0) as applications
         from recruiters w left join n on n.rid = w.id left join ap on ap.rid = w.id where w.id = any($1::text[])`, tp)).map((x) => [x.id, x]));
    const team = shown.map((w) => {
      const { id, ...n } = counts.get(w.id) || { id: w.id, candidates: 0, new7: 0, shine: 0, naukri: 0, applications: 0 };
      const im = imported.get(w.id) || {};
      return { name: w.name, email: w.email, department: w.department, position: w.position, ...n, files: im.files || 0, rows: im.rows || 0, resumes: resumes.get(w.id) || 0 };
    }).sort((a, b) => b.candidates - a.candidates || a.name.localeCompare(b.name));
    const [staff] = await q(`select count(*)::int as recruiters, count(*) filter (where is_team_lead)::int as leads from recruiters
                              ${teamOnly ? 'where id = any($1::text[])' : ''}`, teamOnly ? [teamIds] : []);
    // the department's latest registrations (the company's list on the home page is not for this view)
    const recent = teamOnly ? await q(
      `select x.name, x.location, case when x.source_details = 'Chatbot' then 'Chatbot' when x.user_id is not null then 'Registered'
              else coalesce(x.source, 'Added') end as how, coalesce(u.created_at, x.created_at) as at
         from candidates x left join users u on u.id = x.user_id
        where ${who.join(' and ') || 'true'} and (x.user_id is not null or x.source_details = 'Chatbot')
        order by coalesce(u.created_at, x.created_at) desc limit 15`, params.slice(0, whoParams)) : null;
    const added = await q(
      `select ${day_('x.created_at')} as d, count(*)::int as candidates,
              count(*) filter (where x.source = 'Shine')::int as shine, count(*) filter (where x.source = 'Naukri')::int as naukri
         from candidates x where ${scope} and x.created_at >= now() - interval '190 days' group by 1`, params);
    const sp = params.slice(0, whoParams);
    const sq = (v) => { sp.push(v); return `$${sp.length}`; };
    const signedUp = [...who, f.from && `(u.created_at at time zone 'Asia/Kolkata')::date >= ${sq(f.from)}::date`,
      f.to && `(u.created_at at time zone 'Asia/Kolkata')::date <= ${sq(f.to)}::date`].filter(Boolean).join(' and ') || 'true';
    const signups = await q(
      `select ${day_('u.created_at')} as d, count(*)::int as registered from candidates x join users u on u.id = x.user_id
        where ${signedUp} and u.created_at >= now() - interval '190 days' group by 1`, sp);

    let ats = null;
    if (!lead.bde && pushSecret()) {
      try {
        const ask = new URLSearchParams();
        if (f.from) ask.set('from', f.from);
        if (f.to) ask.set('to', f.to);
        // never an empty list: TeamLink reads that as everybody
        if (teamOnly || f.recruiter || f.department) ask.set('emails', shown.map((x) => x.email).join(',') || 'none');
        const out = await fetch(`${String(teamlinkApi()).replace(/\/+$/, '')}/api/public/job-portal/analytics?${ask}`, {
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
      scope: admin ? 'all' : (lead.bde ? 'bde' : 'department'), department: myDept, recent,
      totals,
      others: Math.max(0, totals.total - totals.shine - totals.naukri),
      sources, departments, categories, jobs, options, filters: f, filtered,
      people: { recruiters: staff.recruiters, leads: staff.leads, team: shown.length },
      team: team.map(({ email, ...x }) => {
        const s = statsOf(email);
        return { ...x, interviews: ats ? (s ? s.scheduled : 0) : null, completed: ats ? (s ? s.completed : 0) : null,
          noShow: ats ? (s ? s.noShow : 0) : null, selected: ats ? (s ? s.selected : 0) : null, joined: ats ? (s ? s.joined : 0) : null };
      }),
      ats: ats ? { interested: ats.interested, omniRegistrations: ats.omniRegistrations, chatbot: ats.chatbot, interviews: ats.interviews, funnel: ats.funnel } : null,
      days,
      at: new Date().toISOString(),
    };
    if (cache.size > 200) cache.clear();
    if (ats || lead.bde) cache.set(key, { at: Date.now(), out });
    return res.json(out);
  }));
}
