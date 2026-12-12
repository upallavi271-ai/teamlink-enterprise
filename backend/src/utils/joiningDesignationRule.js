// THE JOINING DESIGNATION BY DEPARTMENT (founder 2026-12-05): R&D joins as "Prompt Engineer", every other department as
// "HR-Recruiter", a BDE (by department or designation) as "Business Development Executive", and IT is left as it is. It is only a default: a value HR types on the record always wins.
// Administration is left out until the founder says otherwise; a record with no department waits until it gets one.
// The one-time change of the existing records is the migration 20261205180000_joining_designation_by_department.
// No require of ../db here: db.js itself reads this file.
const RD_TITLE = 'Prompt Engineer';
const OTHER_TITLE = 'HR-Recruiter';
const BDE_TITLE = 'Business Development Executive';
// founder 2026-12-12: Medical, Manufacturing and BDE join as plain "Recruiter", and a letter names the BDE department in full:
// "Recruiter in the Business Development Executive Department"
const RECRUITER_TITLE = 'Recruiter';
const RECRUITER_DEPARTMENTS = ['medical', 'manufacturing'];
const RD = ['r&d', 'research&development', 'researchanddevelopment'];
const KEEP = ['', 'it', 'informationtechnology', 'administration']; // no default for these
const key = (department) => String(department || '').toLowerCase().replace(/\s+/g, '');

const BDE_DEPARTMENTS = ['businessdevelopment', 'businessdevelopmentexecutive']; // and anything that starts with "bde"
const inBde = (department) => key(department).startsWith('bde') || BDE_DEPARTMENTS.includes(key(department));
const isBde = (department, designation) => {
  const d = key(department); const t = key(designation);
  return d.startsWith('bde') || BDE_DEPARTMENTS.includes(d) || t.startsWith('bde') || t === 'businessdevelopmentexecutive';
};

function defaultFor(department, designation) {
  if (inBde(department)) return RECRUITER_TITLE;
  if (isBde(department, designation)) return BDE_TITLE; // a BDE designation outside that department
  const d = key(department);
  if (RD.includes(d)) return RD_TITLE;
  if (RECRUITER_DEPARTMENTS.includes(d)) return RECRUITER_TITLE;
  return KEEP.includes(d) ? null : OTHER_TITLE;
}

// the data of a new employee, before it is written
function fill(data) {
  if (!data || String(data.joiningDesignation || '').trim()) return;
  const title = defaultFor(data.department, data.designation);
  if (title) data.joiningDesignation = title;
}

// A record saved with no department (a sheet import) takes the default when its first department is set.
const list = (values) => values.map((v) => `'${v}'`).join(', ');
const sqlKey = (col) => `lower(replace(trim(COALESCE(${col}, '')), ' ', ''))`;
const FIRST_DEPARTMENT_TRIGGER = `CREATE TRIGGER IF NOT EXISTS "Employee_joining_designation_first_department" AFTER UPDATE OF "department" ON "Employee"
  WHEN COALESCE(NEW."joiningDesignation", '') = '' AND ${sqlKey('OLD."department"')} = '' AND ${sqlKey('NEW."department"')} NOT IN (${list(KEEP)})
  BEGIN UPDATE "Employee" SET "joiningDesignation" = CASE WHEN ${sqlKey('NEW."department"')} IN (${list(RD)}) THEN '${RD_TITLE}' WHEN ${sqlKey('NEW."department"')} IN (${list(RECRUITER_DEPARTMENTS)}) THEN '${RECRUITER_TITLE}' WHEN ${sqlKey('NEW."department"')} LIKE 'bde%' OR ${sqlKey('NEW."department"')} IN (${list(BDE_DEPARTMENTS)}) THEN '${RECRUITER_TITLE}' ELSE '${OTHER_TITLE}' END WHERE "id" = NEW."id"; END`;

// How the short names read on a letter. The records themselves keep "R&D" and "BDE": screens and access go by them.
const letterDepartment = (department) => {
  const d = key(department);
  if (RD.includes(d)) return 'Research and Development';
  return inBde(department) ? BDE_TITLE : department;
};
// On a letter the short forms are written out: "TL" reads "Team Leader", "STL" "Senior Team Leader" (founder 2026-12-12).
const letterTitle = (title) => {
  if (key(title) === 'bde') return BDE_TITLE;
  return title ? String(title).replace(/\bSTL\b/gi, 'Senior Team Leader').replace(/\bTL\b/gi, 'Team Leader') : title;
};
// Every letter names the job as "<designation> in the <department> Department" (founder 2026-12-12). In the BDE department a
// record that still says "Business Development Executive" is a Recruiter in it, like everyone who joins there now.
const positionOn = (title, department) => {
  let job = String(letterTitle(title) || '').trim();
  if (inBde(department) && key(job) === key(BDE_TITLE)) job = RECRUITER_TITLE;
  const name = String(letterDepartment(department) || '').trim().replace(/\s+department$/i, '');
  return [job, name && name !== '-' ? `in the ${name} Department` : ''].filter(Boolean).join(' ');
};

// A job opened as just "recruiter" (or "internal HR trainee") in one of the four departments the founder named is written on
// the offer letter the way that department joins. Any other job title, and any other department, stays as typed.
const PLAIN_ROLE = /^(((hr|internal)[ -]?)*recruiter|internal hr trainee)$/i;
const roleFor = (department, title) => {
  const d = key(department);
  const t = String(title || '').trim();
  if (inBde(department) && /^(bde|business development executive)$/i.test(t)) return RECRUITER_TITLE;
  const named = inBde(department) || RD.includes(d) || RECRUITER_DEPARTMENTS.includes(d);
  return named && PLAIN_ROLE.test(t) ? defaultFor(department, '') : letterTitle(title);
};

module.exports = { RD_TITLE, OTHER_TITLE, BDE_TITLE, RECRUITER_TITLE, defaultFor, fill, letterDepartment, letterTitle, positionOn, roleFor, FIRST_DEPARTMENT_TRIGGER };
