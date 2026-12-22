// ---------------------------------------------------------------------------
// THE APPOINTMENT LETTER (founder 2026-12-12: the layout of the company's Team Lead appointment letter, on our letterhead):
//   the letter with both signatures · Annexure A, the salary as a boxed table · Annexure B, the terms, with the leave rules of the
//   Leave Policy (6 casual, 6 sick, 12 earned, 11 holidays).
// The name, designation, department, dates, probation and every rupee come from the record; only the sentences are here.
// ---------------------------------------------------------------------------
const { isLead } = require('./probationLength');

const NAVY_TITLE_A = 'ANNEXURE A – SALARY STRUCTURE';
const NAVY_TITLE_B = 'ANNEXURE B – TERMS AND CONDITIONS';

const amount = (n) => Math.round(Number(n) || 0).toLocaleString('en-IN');
const rupees = (n) => `Rs. ${amount(n)}`;
// "Rupees Twelve Thousand Five Hundred only", "Rupees Two Lakhs Forty Thousand only"
const words = (n) => require('./accounts').wordsINR(Math.round(Number(n))) // eslint-disable-line global-require
  .replace(/^Indian Rupee /, 'Rupees ')
  .replace(/ Only$/, ' only');
const ending = (t) => (t.endsWith('.') ? t : `${t}.`);
const p = (t) => [{ b: false, t }];
const bold = (t) => [{ b: true, t }];
const H = (heading) => ({ heading });
// the name to greet with: the first word that is not an initial ("B Koushik", "K. Sai Kumar" -> Koushik, Sai)
const greeting = (name) => name.split(/[\s.]+/).find((x) => x.length > 2) || name;

// Annexure A. Components are monthly in Payroll, the CTC is yearly; a stipend is monthly.
function salaryTable(s) {
  const sum = (list) => list.reduce((a, [, v]) => a + Number(v), 0);
  const table = [['Salary component', 'Per month (Rs.)', 'Per year (Rs.)']];
  const strong = [];
  const bands = [];
  const line = (label, month, year = month * 12) => table.push([label, amount(month), amount(year)]);
  const total = (label, month, year) => { strong.push(table.length); line(label, month, year); };
  const band = (label) => { bands.push(table.length); table.push([label]); };

  // Split like the company's own salary annexure: every component has its row, a nil one too, with a total under each part. A
  // stipend, or a CTC for which Payroll holds no break-up, is one earning line: no amount is ever made up.
  const paid = Number(s.ctc) > 0;
  const monthly = paid ? Number(s.ctc) / 12 : Number(s.stipend);
  const list = (rows) => rows.map(([k, v]) => [k, Number(v) || 0]);
  let earnings = list([['Basic salary', s.basic], ['House rent allowance', s.hra], ['Special allowance', s.specialAllowance], ['Conveyance allowance', s.conveyance], ['Bonus', s.bonus]]);
  if (!paid || !(sum(earnings) > 0)) earnings = [[paid ? 'Consolidated salary' : 'Monthly stipend', monthly]];
  const employer = list([['Employer PF', s.employerPf], ['Employer ESI', s.esiEmployer]]).concat(Number(s.gratuity) > 0 ? [['Gratuity provision', Number(s.gratuity)]] : []);
  const own = list([['Professional Tax', s.professionalTax], ['Employee PF', s.employeePf], ['Employee ESI', s.esiEmployee]]);
  const gross = sum(earnings);
  const unit = paid ? 'salary' : 'stipend';
  band('A. Earnings');
  earnings.forEach(([k, v]) => line(k, v));
  total(`Gross ${unit} (A)`, gross);
  band('B. Employer contributions');
  employer.forEach(([k, v]) => line(k, v));
  total('Total employer contributions (B)', sum(employer));
  // whether the parts in Payroll add up to the CTC; when they do not, the CTC line does not claim to be their sum
  if (!paid) total('Total (A + B)', gross + sum(employer));
  else total(Math.abs(gross + sum(employer) - monthly) <= 2 ? 'Cost to Company (CTC = A + B)' : 'Cost to Company (CTC)', monthly, Number(s.ctc));
  band(`C. Less: deductions from ${unit}`);
  own.forEach(([k, v]) => line(k, v));
  total('Total deductions (C)', sum(own));
  total(`Net take-home ${unit} (A \u2013 C)`, gross - sum(own));
  return { table, strong, bands, widths: [0.5, 0.25, 0.25], right: [1, 2], pad: 5.5 };
}

function terms(f, lead, notice) {
  const approval = lead
    ? 'Your leave requests are approved by the Super Admin.'
    : 'Your Team Leader approves your first 2 leaves in a month; the Super Admin approves any further leave.';
  return [
    { title: NAVY_TITLE_B, newPage: true },
    H('1. Conditions of appointment'),
    p('Your appointment is subject to: (a) submission of your original documents, including identity proof, address proof, educational certificates, previous relieving and experience letters and recent pay slips, if applicable, within the time given by HR; (b) satisfactory background verification; and (c) satisfactory completion of probation.'),
    H('2. Transfer and deputation'),
    p('You are appointed to a specific position. The company may transfer, assign or depute you to any of its offices, projects or departments, in India or abroad, according to business needs.'),
    H('3. Training'),
    p('You will attend the training the company assigns to you, at the company’s expense. Refusing training without a valid reason may lead to disciplinary action.'),
    H('4. Working hours and attendance'),
    { bullets: [
      'Monday to Saturday, 9:00 AM to 6:00 PM (9 working hours a day). Sunday is the weekly off. Lunch break: 12:30 PM to 1:15 PM.',
      'Check-in by 9:15 AM is on time. Check-in from 9:16 AM to 10:00 AM is a late login.',
      '3 late logins are allowed in a payroll month. Every 4th late login (the 4th, 8th and so on) is 1 LOP (1 day’s salary).',
      'Complete the 9 hours even after a late login, and inform your team by email. Leaving early needs prior approval.',
    ] },
    H('5. Leave'),
    { grid: [
      ['Leave type', 'Days a year', 'When to apply', 'Unused on 15 December'],
      ['Casual leave', '6', 'At least 1 day before', 'Closes'],
      ['Sick leave', '6', 'The night before is enough', 'Closes'],
      ['Earned leave', '12 (1 a month)', '4 to 5 days before', 'Carried forward or paid'],
      ['Public holidays', '11', 'Not needed', 'Not applicable'],
    ], widths: [0.23, 0.18, 0.31, 0.28], size: 9.5 },
    { bullets: [
      'From 16 December 2026 the leave year runs from 16 December to 15 December.',
      '2 paid leaves in a payroll month (16th to 15th): 1 casual or sick leave and 1 earned leave. A half day counts as 0.5 day.',
      'If no leave is taken in a payroll month, 1 casual leave is deducted from the balance.',
      'Every further leave is planned leave and needs the Super Admin’s approval. Approved without earned leave balance: 1 LOP a day. Rejected and you are absent: 2 LOP a day.',
      approval,
      'Name the team mate who takes over your work, and confirm approval before you are absent. A request not decided by the end of the leave date is rejected automatically; absence then counts as 2 LOP.',
      'Sandwich rule: leave on both Saturday and Monday also counts the Sunday between them. Full rules: Leave Policy (HR-02).',
    ] },
    H('6. Code of conduct and discipline'),
    p('You will follow the company’s code of conduct, standing orders, rules and service conditions, as in force and as updated from time to time. Misconduct may lead to progressive disciplinary action; breaches of different rules count together. Serious misconduct or breach of this letter may lead to termination without notice.'),
    p('You are expected to devote your full working time to the company. During employment you must not take up any other paid work without written approval.'),
    p('Absence without permission for 7 days in a row may be treated as abandonment of employment, after the company has written to you.'),
    H('7. Confidentiality'),
    p('During your employment and after it, you must not disclose or use, for any purpose other than the company’s work, any information about its business, clients, candidates, employees, processes, reports or systems.'),
    H('8. Internet and company systems'),
    p('The internet, email, devices and software provided by the company are for work only.'),
    H('9. Performance appraisal'),
    p(`Your performance is reviewed periodically. The overall rating is used for salary revision and is signed by you, your reporting manager and the manager above.${lead ? ' As a Team Leader, your team’s results are part of your review.' : ''}`),
    H('10. Grievances and prevention of sexual harassment'),
    p('Raise a concern with your reporting manager first, and with HR if it is not resolved or it concerns your manager. The company does not tolerate sexual harassment; complaints are handled under its POSH policy and the law.'),
    H('11. Notice period and termination'),
    p(`The notice period is ${notice}. Either side may end the employment by giving this notice, and the company may pay salary in lieu of notice. The company may end it immediately on disciplinary grounds. After you complete six months of service, the company will end your employment only for reasonable cause, with at least 45 days’ notice in writing or salary in lieu, except where the law allows otherwise.`),
    H('12. Resignation and final clearance'),
    p('Give your resignation in writing to your reporting manager. Hand over your work, return company property and complete clearance from the departments before your last working day. Experience and relieving letters are issued after clearance, as per HR-08.'),
    { room: 100 },
    bold('I have read and understood this letter, Annexure A and Annexure B, and I agree to abide by them.'),
    p('Employee signature: ______________________'),
    p(`Name: ${f.name}                    Date: ______________`),
  ];
}

// The parts of the model that are special to this letter; hrLetters.modelOf adds the letterhead, date, address and signatory.
// f = the facts of the employee, i = what HR typed, notice = the company's notice sentence, joined = the joining date in words
function parts(f, i, { notice, joined, acceptBy }) {
  const s = f.salary;
  const paid = Number(s.ctc) > 0;
  const monthly = paid ? Number(s.ctc) / 12 : Number(s.stipend);
  // Someone who is a Team Leader now is named so on this letter too (founder 2026-12-12); everyone else by the role they joined in.
  const title = /team\s*lead/i.test(f.designation || '') ? f.designation : f.joiningDesignation;
  const lead = isLead({ designation: title });
  // a Senior Team Lead or a manager also has leave approved by the Super Admin
  const senior = lead || /\b(stl|senior team lead(er)?|manager|head|director)\b/i.test(title);
  const months = `${f.joiningProbationMonths} month${Number(f.joiningProbationMonths) === 1 ? '' : 's'}`;
  const pay = paid
    ? `Your monthly compensation is ${rupees(monthly)} (${words(monthly)}), and your annual Cost to Company (CTC) is ${rupees(s.ctc)} (${words(s.ctc)}). The break-up is in Annexure A.`
    : `Your monthly stipend is ${rupees(monthly)} (${words(monthly)}). The details are in Annexure A.`;
  const role = title; // already written out: utils/joiningDesignationRule.js letterTitle
  const to = f.department ? [{ b: false, t: ' in the ' }, { b: true, t: f.department }] : [];

  return {
    dateAlign: 'right',
    salutation: `Dear ${greeting(f.name)},`,
    subject: `Subject: Appointment as ${role}`,
    signInBody: true,
    accept: f.name,
    tight: true,
    lineGap: 1.5,
    paraGap: 0.35,
    paras: [
      bold('Welcome aboard!'),
      p(`${ending(`Congratulations on your selection, and welcome to ${f.company.name}`)} We look forward to a long association built on mutual respect, sincerity and a shared commitment to excellence.`),
      [{ b: false, t: 'Further to your application and interview, we are pleased to appoint you as ' }, { b: true, t: role }, ...to,
        // "Department" and its comma are one piece, so a line never starts with the comma
        { b: false, t: `${f.department ? ' Department' : ''}${f.place ? `, based at ${f.place}` : ''}, on the following terms and conditions.` }],
      H('1. Date of appointment'),
      p(`Your appointment takes effect from ${joined}.${f.manager ? ` ${ending(`You will report to ${f.manager}`)}` : ''}`),
      H('2. Compensation'),
      p(`${pay} Salary is paid for the period from the 16th to the 15th of the next month and is credited by the 30th. It is subject to applicable taxes and statutory deductions.`),
      H('3. Probation and confirmation'),
      p(`You will be on probation for ${months} from the date of joining. On successful completion, with performance that meets the company’s standards, you will be confirmed in writing as a permanent employee, with the benefits that apply to permanent employees. Any revision of your salary depends on your performance and is given to you in writing.`),
      { room: 150 + (f.signatory && f.signatory.png ? require('./letterStyle').SEAL_ROOM : 0) }, // the stamp and signature need more room above the line // eslint-disable-line global-require
      p(`Your employment is governed by the terms and conditions in Annexure B. The notice period is ${notice}. Please sign and return a copy of this letter${acceptBy ? ` by ${acceptBy}` : ''} to confirm your acceptance.`),
      { signs: true },
      { annexure: true },
      ...terms(f, senior, notice),
    ],
    annexure: {
      title: NAVY_TITLE_A,
      sub: `Name: ${f.name}   |   Designation: ${role}   |   Date of joining: ${joined}`,
      ...salaryTable(s),
      note: 'Figures are in rupees. PF, ESI, Professional Tax and income tax are deducted wherever they apply under law, so the amount on your monthly payslip may differ.',
    },
  };
}

module.exports = { parts, salaryTable, greeting };
