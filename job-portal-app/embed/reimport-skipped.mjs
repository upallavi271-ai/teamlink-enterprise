// ---------------------------------------------------------------------------
// ROWS AN IMPORT LEFT OUT, TAKEN IN AGAIN (founder 2026-12-24: "evaru import chesinappudu skip ayindho adhi import cheyyi").
//
// Most were left out because the wrong column had been taken as the name ("Specialization", "designation"). The rows are kept as they were
// read (candidate_imports.skipped_rows[].raw), but without their column names, so each row is read on its own: the mobile number, the
// email, the name beside the number, the status and the comments. The rows then go through the portal's ordinary import, as the person who
// uploaded the file: somebody already there is not added twice, and nobody is invited or messaged. A row with no mobile and no email is
// left out (they are the empty template rows). A row with a number but no name is kept as "Name not given".
// ---------------------------------------------------------------------------
export const NO_NAME = 'Name not given';
const SOURCE = /\b(white\s*start|green\s*start|naukri|google|shine|linked\s*in|indeed|apna|job\s*hai|work\s*india|walk.?in|referr?al|posting|form$)|^mail$/i; // whole words: "Swapna" is a name
const STATUS = /^(not\s+interested|interested|call\s*back|call\s*not|hold|on\s+hold|rejected|busy|switch(ed)?\s*off|follow\s*up|not\s+connected|not\s+answered|completed|login time)\b/i;
const clean = (v) => String(v == null ? '' : v).replace(/_x000D_/g, ' ').replace(/\s+/g, ' ').trim();

export function peopleFromSkipped(skippedRows, { cleanPhone, notAName, extractEmail, nameFromEmail }) {
  const mobile = (v) => {
    if (!v || /[A-Za-z]/.test(v) || /^\d*\.\d+$/.test(v)) return '';
    const p = cleanPhone(v).phone;
    return /^[6-9]\d{9}$/.test(p) ? p : '';
  };
  const isName = (v) => !!v && v.length <= 50 && !/[\d@:;/,]/.test(v) && v.split(' ').length <= 5 && !SOURCE.test(v) && !STATUS.test(v) && !notAName(v);
  const people = []; let noContact = 0;
  for (const s of Array.isArray(skippedRows) ? skippedRows : []) {
    if (!Array.isArray(s.raw) || String(s.reason || '').startsWith('skipped')) continue; // somebody chose to skip that one
    const cells = s.raw.map(clean);
    const phoneAt = cells.findIndex((v) => mobile(v));
    const mailAt = cells.findIndex((v) => extractEmail(v));
    const phone = phoneAt < 0 ? '' : mobile(cells[phoneAt]);
    const email = mailAt < 0 ? '' : extractEmail(cells[mailAt]);
    if (!phone && !email) { noContact += 1; continue; }
    // the name sits just before the number (or the address); when the number is the first cell, just after it
    const at = phoneAt >= 0 ? phoneAt : mailAt;
    let nameAt = -1;
    for (let i = at - 1; i >= 0; i -= 1) { if (cells[i]) { if (isName(cells[i])) nameAt = i; break; } }
    if (nameAt < 0 && at === 0 && isName(cells[1])) nameAt = 1;
    const used = new Set([nameAt, phoneAt, mailAt]);
    const rest = cells.filter((v, i) => v && !used.has(i) && !/^4\d{4}(\.\d+)?$/.test(v));
    people.push({
      name: nameAt < 0 ? ((nameFromEmail && nameFromEmail(email)) || NO_NAME) : cells[nameAt], phone, email,
      source: rest.find((v) => v.length <= 40 && SOURCE.test(v)) || '',
      status: rest.find((v) => v.length <= 40 && STATUS.test(v)) || '',
      comments: rest.join(' | ').slice(0, 2000),
    });
  }
  return { people, noContact };
}

const q = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
export const csvOf = (people) => ['Name,Phone,Email,Source,Status,Comments',
  ...people.map((p) => [p.name, p.phone, p.email, p.source, p.status, p.comments].map(q).join(','))].join('\n');
export const AGAIN = (id) => `skipped rows again ${id}.csv`;
/*
 * The uploads people made, for every count on a screen (founder 2026-12-26: "counts wrong ga undakudadhu"). The record this file's re-take
 * leaves behind is NOT an upload: what it added or found is moved, on the original upload, from "skipped" to "new" / "already there",
 * so files and rows are only what was uploaded and rows = new + already there + skipped.
 */
export const UPLOADS = `(select o.id, o.filename, o.recruiter_id, o.imported_by, o.created_at, o.total_rows,
    o.created_count + coalesce(t.created_count, 0) as created_count, o.merged_count + coalesce(t.merged_count, 0) as merged_count,
    greatest(o.skipped_count - coalesce(t.created_count + t.merged_count, 0), 0) as skipped_count
  from candidate_imports o left join (select filename, sum(created_count)::int as created_count, sum(merged_count)::int as merged_count
                 from candidate_imports where filename like 'skipped rows again %' group by filename) t on t.filename = 'skipped rows again ' || o.id || '.csv'
 where coalesce(o.filename, '') not like 'skipped rows again %')`;

/* people -> the portal's ordinary import, as whoever uploaded the file f; nobody is invited or messaged */
async function takeIn(f, people, { withUser, system, handler }) {
  const req = {
    session: f.recruiter_id ? { userId: f.user_id || f.imported_by || '', role: 'recruiter', profileId: f.recruiter_id }
      : { userId: f.imported_by || '', role: 'admin', profileId: null },
    file: { buffer: Buffer.from(csvOf(people), 'utf8'), originalname: AGAIN(f.id) },
    body: { poolDepartment: f.pool_department || '', mapping: { Name: 'name', Phone: 'phone', Email: 'email', Source: 'source', Comments: 'notes' } },
    headers: {}, get: () => '', ip: '127.0.0.1',
  };
  const out = await new Promise((done, failed) => {
    const res = { code: 200, status(c) { this.code = c; return this; }, json(b) { done(b); return this; } };
    handler(req, res, failed);
  });
  // the other columns of each new person, kept as the recruiter's note (line 1 is the header)
  const notes = ((out.detail && out.detail.imported) || []).map((x) => [x.id, (people[x.line - 2] || {}).comments]).filter((x) => x[0] && x[1]);
  if (notes.length) {
    await withUser(system, async (c) => {
      for (const [id, text] of notes) await c.query('update candidates set candidate_notes = $2 where id = $1 and candidate_notes is null', [id, text]);
    });
  }
  return out;
}

/**
 * Once per file: a file already taken again has its own import record and is passed over.
 * handler = the last handler of POST /candidates/import; helpers = its cleanPhone / notAName / extractEmail.
 */
export async function reimportSkipped({ withUser, system, handler, helpers, log = () => {} }) {
  const files = await withUser(system, async (c) => (await c.query(
    `select i.id, i.skipped_rows, i.pool_department, i.recruiter_id, i.imported_by, u.id::text as user_id
       from candidate_imports i
       left join recruiters r on r.id = i.recruiter_id
       left join users u on lower(u.email) = lower(r.email) and u.role = 'recruiter'
      where coalesce(i.skipped_count, 0) > 0 and coalesce(i.filename, '') not like 'skipped rows again %'
        and not exists (select 1 from candidate_imports d where d.filename = 'skipped rows again ' || i.id || '.csv')
      order by i.created_at`)).rows);
  const total = { files: 0, rows: 0, added: 0, already: 0, noContact: 0, failed: 0, named: 0 };
  /* people already taken in as "Name not given": the name from their email, 100 to a transaction */
  if (helpers.nameFromEmail) {
    const nameless = await withUser(system, async (c) => (await c.query(
      `select id, email from candidates where name = $1 and coalesce(email, '') <> ''`, [NO_NAME])).rows);
    const named = nameless.map((x) => [x.id, helpers.nameFromEmail(x.email)]).filter((x) => x[1]);
    for (let from = 0; from < named.length; from += 100) {
      // eslint-disable-next-line no-await-in-loop
      await withUser(system, async (c) => {
        for (const [id, name] of named.slice(from, from + 100)) await c.query('update candidates set name = $2 where id = $1', [id, name]);
      });
    }
    total.named = named.length;
  }
  for (const f of files) {
    const { people, noContact } = peopleFromSkipped(f.skipped_rows, helpers);
    total.noContact += noContact;
    if (!people.length) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      const out = await takeIn(f, people, { withUser, system, handler });
      total.files += 1; total.rows += people.length; total.added += out.imported; total.already += out.updated;
    } catch (err) {
      total.failed += 1;
      log(`skipped rows again: ${f.id} failed:`, String((err && err.message) || err).slice(0, 160));
    }
  }
  return total;
}

/*
 * EVERY KEPT LEFT-OUT ROW IS CHECKED AGAINST THE PORTAL (founder 2026-12-26: "skip ayinavi job portal loki import"). Whoever has a number or
 * an email that is nowhere in the portal is taken in; a row whose person is there is marked, and the Skipped list no longer shows it - so
 * what that list shows is only what is really not in the portal.
 */
export const NOT_A_PERSON = 'not a candidate: no phone and no email in this line';
export async function settleSkipped({ withUser, system, handler, helpers, log = () => {} }) {
  const ten = (v) => String(v || '').replace(/[^0-9]/g, '').slice(-10);
  const emails = new Set(); const phones = new Set();
  const know = (email, phone) => { if (email) emails.add(String(email).toLowerCase()); if (ten(phone).length === 10) phones.add(ten(phone)); };
  (await withUser(system, async (c) => (await c.query('select email, phone from candidates')).rows)).forEach((x) => know(x.email, x.phone));
  const ids = (await withUser(system, async (c) => (await c.query(
    `select id from candidate_imports where coalesce(skipped_count, 0) > 0 and coalesce(filename, '') not like 'skipped rows again %'
      order by created_at`)).rows)).map((x) => x.id);
  const total = { there: 0, added: 0, noContact: 0, failed: 0 };
  for (const id of ids) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const f = await withUser(system, async (c) => (await c.query(
        `select i.id, i.skipped_rows, i.pool_department, i.recruiter_id, i.imported_by, u.id::text as user_id
           from candidate_imports i left join recruiters r on r.id = i.recruiter_id
           left join users u on lower(u.email) = lower(r.email) and u.role = 'recruiter' where i.id = $1`, [id])).rows[0]);
      const rows = Array.isArray(f && f.skipped_rows) ? f.skipped_rows : [];
      const missing = []; const found = []; let relabelled = 0;
      for (const row of rows) {
        if (row.in) { total.there += 1; continue; }
        const { people, noContact } = peopleFromSkipped([row], helpers);
        total.noContact += noContact;
        /* a line with no number and no email is nobody (a job site's footer note, an empty template line): say that, not "no name" */
        if (noContact && row.reason !== NOT_A_PERSON) { row.reason = NOT_A_PERSON; relabelled += 1; }
        const p = people[0];
        if (!p) continue;
        if ((p.email && emails.has(p.email.toLowerCase())) || (p.phone && phones.has(ten(p.phone)))) { row.in = true; found.push(row); total.there += 1; }
        else { missing.push(p); know(p.email, p.phone); row.in = true; found.push(row); }
      }
      if (!found.length && !relabelled) continue;
      if (missing.length) {
        // eslint-disable-next-line no-await-in-loop
        const out = await takeIn(f, missing, { withUser, system, handler });
        total.added += out.imported; total.there += out.updated;
      }
      // eslint-disable-next-line no-await-in-loop
      await withUser(system, async (c) => c.query('update candidate_imports set skipped_rows = $2::jsonb where id = $1', [id, JSON.stringify(rows)]));
    } catch (err) {
      total.failed += 1;
      log(`skipped rows check: ${id} failed:`, String((err && err.message) || err).slice(0, 160));
    }
  }
  return total;
}
