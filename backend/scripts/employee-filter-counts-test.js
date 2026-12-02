#!/usr/bin/env node
// ---------------------------------------------------------------------------
// EMPLOYEES DIRECTORY: THE NUMBERS BESIDE THE DROPDOWN CHOICES (founder 2026-12-02)
//
//   cd backend && node scripts/employee-filter-counts-test.js        (or: npm run employee-filter-counts-test)
//
// "When I pick Active, the department dropdown must count the active people, not everybody." Pure checks, no database and no server:
// frontend/src/employeeFilters.js holds the ONE rule the table uses (employeeMatches) and the numbers beside the Departments,
// Designations, Positions and Roles choices (filterCounts), counted under every OTHER filter that is on. A number must equal what the
// table shows if that choice is picked now - checked here against the table rule itself, on a made-up directory.
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const path = require('path');
const { pathToFileURL } = require('url');

let pass = 0; let fail = 0;
const check = (name, ok, detail) => {
  if (ok) pass += 1; else fail += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok ? '' : `  -> ${detail}`}`);
};
const stable = (v) => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const same = (a, b) => stable(a) === stable(b);

// --- a made-up directory --------------------------------------------------------------------------------------------------------
let seq = 0;
const seat = (code, department) => ({ code, department, from: '2025-01-01', to: null });
const person = (department, designation, employmentStatus, extra = {}) => {
  seq += 1;
  return {
    id: `p${seq}`, name: `Person ${seq}`, employeeCode: `T-${String(seq).padStart(3, '0')}`, email: `p${seq}@example.test`, phone: '',
    department, designation, employmentStatus, loginStatus: extra.login === undefined ? 'Active' : extra.login,
    role: extra.role === undefined ? 'EMPLOYEE' : extra.role, productRoles: extra.productRoles || { hrms: 'EMPLOYEE', ats: 'NONE', accounts: 'NONE' },
    seats: extra.seats || [], rejoined: !!extra.rejoined,
  };
};
const rows = [
  // Active (directory rule: not exited, not on notice, login not switched off)
  person('HR', 'HR Executive', 'Active'), person('HR', 'HR Executive', 'Active'), person('HR', 'TL', 'On Probation', { role: 'TL' }),
  person('Education', 'Recruiter', 'Active', { role: 'RECRUITER', productRoles: { hrms: 'EMPLOYEE', ats: 'RECRUITER', accounts: 'NONE' }, seats: [seat('EDU-1', 'Education')] }),
  person('Education', 'Employee', 'Active', { role: 'EMPLOYEE', productRoles: { hrms: 'EMPLOYEE', ats: 'RECRUITER', accounts: 'NONE' } }), // role Recruiter only as a product role
  person('BDE', 'BDE', 'Active', { role: 'BDE', seats: [seat('BDE-1', 'BDE')] }),
  person('Medical', 'Recruiter', 'Active', { role: 'RECRUITER', seats: [seat('MED-1', 'Medical')] }),
  person('Medical', 'Recruiter', 'Active', { role: 'RECRUITER', seats: [{ code: 'MED-2', department: 'Medical', from: '2025-01-01', to: null }, { code: 'MED-1', department: 'Medical', from: '2023-01-01', to: '2024-12-31' }] }), // two seats
  person('Marketing', 'Marketing Executive', 'Active', { login: 'No login', role: null, productRoles: null }),
  // not Active in the directory
  person('HR', 'HR Executive', 'Notice Period'),                         // serving notice: hidden from Active, shown under Notice Period
  person('Medical', 'Recruiter', 'Exit Process', { role: 'RECRUITER' }), // counts as Exit
  person('Education', 'Recruiter', 'Active', { login: 'Inactive', role: 'RECRUITER' }), // login switched off -> Inactive group
  person('BDE', 'BDE', 'Active', { login: 'Suspended', role: 'BDE' }),
  person('HR', 'HR Executive', 'Exited', { login: 'No login', role: null, productRoles: null, seats: [{ code: 'EDU-1', department: 'Education', from: '2023-01-01', to: '2024-12-31' }] }),
  person('HR', 'TL', 'Relieved', { login: 'No login', role: null, productRoles: null }),
  person('HR', 'HR Executive', 'Exited', { login: 'No login', role: null, productRoles: null }),
  person('Education', 'Recruiter', 'Exited', { login: 'No login', role: null, productRoles: null, seats: [{ code: 'EDU-1', department: 'Education', from: '2023-01-01', to: '2024-12-31' }] }),
  person('Recruitment', 'Recruiter', 'Relieved', { login: 'No login', role: null, productRoles: null }), // a department that is switched off in the masters
  person(null, 'Recruiter', 'Active'),                                   // a person with no department at all
];

(async () => {
  const F = await import(pathToFileURL(path.resolve(__dirname, '../../frontend/src/employeeFilters.js')).href);
  const { employeeMatches, filterCounts, inStatus, positionLabel } = F;
  const none = { q: '', dept: '', designation: '', role: '', position: '', status: '', login: '' };
  const table = (f, opts = {}) => rows.filter((e) => employeeMatches(e, f, opts));
  const total = (f, opts) => table(f, opts).length;
  const sumBy = (by) => Object.values(by).reduce((s, n) => s + n, 0);

  // 1. WHO IS ACTIVE did not change: the directory's five-status Active
  const active = table({ ...none, status: 'Active' });
  check('Active = not exited, not on notice, login not off: 10 people here', active.length === 10, active.length);
  check('a person serving notice is NOT in Active (they are under Notice Period)', !inStatus(rows[9], 'Active') && inStatus(rows[9], 'Notice Period'), '');
  check('Exit Process counts as Exit, not Active', !inStatus(rows[10], 'Active') && inStatus(rows[10], 'Exit'), '');
  check('a switched-off login is Inactive, a suspended one Suspended', inStatus(rows[11], 'Inactive') && inStatus(rows[12], 'Suspended'), '');
  check('On Probation is inside Active', inStatus(rows[2], 'Active'), '');

  // 2. THE FOUNDER'S CASE: Status = Active -> the department numbers are the active people
  const A = { ...none, status: 'Active' };
  let c = filterCounts(rows, A);
  check('Active: "All departments" equals what the table shows', c.department.all === total(A) - 1 /* the person with no department */, `${c.department.all} vs ${total(A)}`);
  check('Active: department numbers add up to it', sumBy(c.department.by) === c.department.all, `${sumBy(c.department.by)} vs ${c.department.all}`);
  check('Active: HR 3, Education 2, BDE 1, Medical 2, Marketing 1', same(c.department.by, { HR: 3, Education: 2, BDE: 1, Medical: 2, Marketing: 1 }), JSON.stringify(c.department.by));
  check('Active: leavers and the notice-period person are not counted (HR is not 8)', c.department.by.HR === 3 && !c.department.by.Recruitment, JSON.stringify(c.department.by));

  // 3. a number = what the table shows when that choice is picked (every dropdown, every status, login state and search)
  const scenarios = [
    ['Active', A], ['All statuses', none], ['Exit', { ...none, status: 'Exit' }], ['Notice Period', { ...none, status: 'Notice Period' }],
    ['Inactive', { ...none, status: 'Inactive' }], ['Active + login Inactive', { ...A, login: 'Inactive' }], ['No login', { ...none, login: 'No login' }],
    ['Active + dept HR', { ...A, dept: 'HR' }], ['Active + role RECRUITER', { ...A, role: 'RECRUITER' }], ['Active + designation Recruiter', { ...A, designation: 'Recruiter' }],
    ['Active + position MED-1', { ...A, position: 'MED-1' }], ['Exit + dept Education', { ...none, status: 'Exit', dept: 'Education' }],
    ['Active + search "person 1"', { ...A, q: 'person 1' }], ['Active + search + dept HR', { ...A, q: 'person', dept: 'HR' }],
  ];
  scenarios.forEach(([label, f]) => {
    [false, true].forEach((barOn) => {
      const o = { barOn };
      const cc = filterCounts(rows, f, o);
      const tag = `${label}${barOn ? ' (shared bar on)' : ''}`;
      const wrong = [];
      // Departments / designations: one value each
      const deptNames = [...new Set(rows.map((e) => e.department).filter(Boolean))];
      deptNames.forEach((d) => { const want = total({ ...f, dept: d }, o); if ((cc.department.by[d] || 0) !== want) wrong.push(`dept ${d}: ${cc.department.by[d] || 0} vs ${want}`); });
      [...new Set(rows.map((e) => e.designation).filter(Boolean))].forEach((d) => { const want = total({ ...f, designation: d }, o); if ((cc.designation.by[d] || 0) !== want) wrong.push(`designation ${d}: ${cc.designation.by[d] || 0} vs ${want}`); });
      // Roles: the account role or any product role
      ['EMPLOYEE', 'TL', 'RECRUITER', 'BDE'].forEach((r) => { const want = total({ ...f, role: r }, o); if ((cc.role.by[r] || 0) !== want) wrong.push(`role ${r}: ${cc.role.by[r] || 0} vs ${want}`); });
      // Positions: "everybody who sat in it" = the table once it is chosen; "shown" = those the Status filter also lets through
      ['EDU-1', 'BDE-1', 'MED-1', 'MED-2'].forEach((code) => {
        const wantAll = total({ ...f, position: code }, o);
        if ((cc.position.byAll[code] || 0) !== wantAll) wrong.push(`seat ${code} (all): ${cc.position.byAll[code] || 0} vs ${wantAll}`);
        const wantShown = table({ ...f, position: '' }, o).filter((e) => (e.seats || []).some((t) => t.code === code)).length;
        if ((cc.position.by[code] || 0) !== wantShown) wrong.push(`seat ${code} (shown): ${cc.position.by[code] || 0} vs ${wantShown}`);
      });
      // "All ..." lines
      const allDept = table({ ...f, dept: '' }, o).filter((e) => e.department).length;
      if (cc.department.all !== allDept) wrong.push(`All departments ${cc.department.all} vs ${allDept}`);
      const allDes = table({ ...f, designation: '' }, o).filter((e) => e.designation).length;
      if (cc.designation.all !== allDes) wrong.push(`All designations ${cc.designation.all} vs ${allDes}`);
      const allRole = table({ ...f, role: '' }, o).filter((e) => e.role).length;
      if (cc.role.all !== allRole) wrong.push(`All roles ${cc.role.all} vs ${allRole}`);
      check(`${tag}: every number equals what the table shows if it were picked`, wrong.length === 0, wrong.join('; '));
    });
  });

  // 4. a dropdown leaves its OWN choice out, so every choice stays on offer with its number
  const withHR = filterCounts(rows, { ...A, dept: 'HR' });
  check('with HR picked the Departments numbers are the same as with none picked', same(withHR.department, c.department), JSON.stringify(withHR.department));
  check('with HR picked the other dropdowns narrow to HR (designations, roles, positions)', withHR.designation.all === 3 && withHR.designation.by.Recruiter === undefined && withHR.designation.by['HR Executive'] === 2, JSON.stringify(withHR.designation));
  const withRole = filterCounts(rows, { ...A, role: 'RECRUITER' });
  check('with a role picked the Roles numbers still list every role', same(withRole.role, c.role), JSON.stringify(withRole.role));

  // 5. other statuses, login state and search move the numbers the same way
  const exit = filterCounts(rows, { ...none, status: 'Exit' });
  check('Exit: "All departments" equals the table (people with no department apart)', exit.department.all === total({ ...none, status: 'Exit' }), `${exit.department.all}`);
  check('Exit: HR 3 (two Exited, one Relieved), Education 1, Medical 1 (Exit Process), Recruitment 1', same(exit.department.by, { HR: 3, Education: 1, Medical: 1, Recruitment: 1 }), JSON.stringify(exit.department.by));
  const everyone = filterCounts(rows, none);
  check('All statuses: the overall numbers (HR 7: 3 active, 1 on notice, 3 left)', everyone.department.by.HR === 7 && everyone.department.all === rows.length - 1, JSON.stringify(everyone.department));
  const login = filterCounts(rows, { ...A, login: 'Active' });
  check('login state narrows the counts too (Active + login Active)', login.department.all === total({ ...A, login: 'Active' }) - 1, `${login.department.all}`);
  // a search or a shared-bar filter looks at everybody (whole history, founder 2026-11-20) - and so do the numbers
  const searched = filterCounts(rows, { ...A, q: 'person' });
  check('typing in Search widens Active to everybody, in the numbers as in the table', searched.department.all === total({ ...A, q: 'person' }) - 1 && searched.department.all > c.department.all, `${searched.department.all}`);
  const bar = filterCounts(rows, A, { barOn: true });
  check('a shared-bar filter on widens Active to everybody, in the numbers as in the table', bar.department.all === total(A, { barOn: true }) - 1 && bar.department.all === everyone.department.all, `${bar.department.all}`);
  // the numbers are over the rows given (the people the shared bar lets through), not the whole directory
  const subset = rows.filter((e) => e.department === 'Medical');
  const sub = filterCounts(subset, A);
  check('only the rows given are counted (the shared bar narrows the numbers)', same(sub.department.by, { Medical: 2 }) && sub.department.all === 2, JSON.stringify(sub.department));

  // 6. zero: a choice nobody passes still appears in the list (the page shows it as (0)); here it is simply absent from `by`
  check('a department nobody passes has no entry (shown as 0, still selectable)', c.department.by.Recruitment === undefined, JSON.stringify(c.department.by));

  // 7. positions: "1 of 4 people" tells why choosing the seat lists more than the Status shows
  const pos = filterCounts(rows, A).position;
  check('MED-1: 2 held it, both active -> label "MED-1 · 2 people"', pos.by['MED-1'] === 2 && pos.byAll['MED-1'] === 2 && positionLabel('MED-1', 2, 2) === 'MED-1 · 2 people', JSON.stringify(pos));
  check('EDU-1: three held it, one is active -> label "EDU-1 · 1 of 3 people"', pos.by['EDU-1'] === 1 && pos.byAll['EDU-1'] === 3 && positionLabel('EDU-1', 1, 3) === 'EDU-1 · 1 of 3 people', JSON.stringify(pos));
  check('label wording for one person and for none', positionLabel('MKT-1', 1, 1) === 'MKT-1 · 1 person' && positionLabel('X-1', 0, 1) === 'X-1 · 0 of 1 person', '');
  check('choosing EDU-1 lists everybody who held it, whatever the status says (rule unchanged)', total({ ...A, position: 'EDU-1' }) === 3, `${total({ ...A, position: 'EDU-1' })}`);

  // 8. random directories and filter combinations: every number against the table rule
  let s = 12345;
  const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
  const pickOne = (a) => a[Math.floor(rnd() * a.length)];
  const DEPTS = ['HR', 'Education', 'BDE', 'Medical', null]; const DESIG = ['TL', 'Recruiter', 'HR Executive', 'Employee', null];
  const STAT = ['Active', 'Active', 'On Probation', 'Notice Period', 'Exit Process', 'Exited', 'Relieved', 'Inactive', 'Suspended'];
  const LOGIN = ['Active', 'Active', 'Inactive', 'Suspended', 'No login']; const ROLES = ['EMPLOYEE', 'TL', 'RECRUITER', 'BDE', null];
  const CODES = ['EDU-1', 'EDU-2', 'MED-1', 'BDE-1', 'HR-1'];
  let bad = 0; let worst = '';
  for (let round = 0; round < 60; round += 1) {
    const pool = [];
    for (let i = 0; i < 40; i += 1) {
      const st = pickOne(STAT); const lg = pickOne(LOGIN); const r = pickOne(ROLES);
      const n = Math.floor(rnd() * 3);
      const seats = Array.from({ length: n }, () => ({ code: pickOne(CODES), department: pickOne(DEPTS), from: '2024-01-01', to: null }));
      pool.push({
        id: `r${round}-${i}`, name: `N${i}`, employeeCode: `E${i}`, email: '', phone: '', department: pickOne(DEPTS), designation: pickOne(DESIG),
        employmentStatus: ['Inactive', 'Suspended'].includes(st) ? 'Active' : st, loginStatus: st === 'Inactive' ? 'Inactive' : st === 'Suspended' ? 'Suspended' : lg,
        role: r, productRoles: r ? { hrms: r, ats: pickOne([...ROLES, 'NONE']), accounts: 'NONE' } : null, seats, rejoined: rnd() < 0.1,
      });
    }
    const f = {
      q: rnd() < 0.15 ? 'n1' : '', dept: rnd() < 0.3 ? pickOne(['HR', 'Education', 'BDE', 'Medical']) : '', designation: rnd() < 0.3 ? pickOne(['TL', 'Recruiter', 'Employee']) : '',
      role: rnd() < 0.3 ? pickOne(['EMPLOYEE', 'TL', 'RECRUITER', 'BDE']) : '', position: rnd() < 0.2 ? pickOne(CODES) : '',
      status: rnd() < 0.8 ? pickOne(['Active', 'Active', 'Exit', 'Notice Period', 'Inactive', 'Suspended', 'On Probation', 'Rejoined']) : '', login: rnd() < 0.2 ? pickOne(['Active', 'Inactive', 'No login']) : '',
    };
    const o = { barOn: rnd() < 0.2 };
    const cc = filterCounts(pool, f, o);
    const t = (g) => pool.filter((e) => employeeMatches(e, g, o)).length;
    ['HR', 'Education', 'BDE', 'Medical'].forEach((d) => { if ((cc.department.by[d] || 0) !== t({ ...f, dept: d })) { bad += 1; worst = `dept ${d} ${JSON.stringify(f)}`; } });
    ['TL', 'Recruiter', 'HR Executive', 'Employee'].forEach((d) => { if ((cc.designation.by[d] || 0) !== t({ ...f, designation: d })) { bad += 1; worst = `designation ${d} ${JSON.stringify(f)}`; } });
    ['EMPLOYEE', 'TL', 'RECRUITER', 'BDE', 'NONE'].forEach((r) => { if (r === 'NONE') return; if ((cc.role.by[r] || 0) !== t({ ...f, role: r })) { bad += 1; worst = `role ${r} ${JSON.stringify(f)}`; } });
    CODES.forEach((code) => { if ((cc.position.byAll[code] || 0) !== t({ ...f, position: code })) { bad += 1; worst = `seat ${code} ${JSON.stringify(f)}`; } });
    if (cc.department.all !== pool.filter((e) => employeeMatches(e, { ...f, dept: '' }, o) && e.department).length) { bad += 1; worst = `All departments ${JSON.stringify(f)}`; }
  }
  check('60 random directories x filter combinations: every number equals the table rule', bad === 0, `${bad} wrong, e.g. ${worst}`);

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
