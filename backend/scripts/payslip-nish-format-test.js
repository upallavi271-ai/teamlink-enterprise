#!/usr/bin/env node
// ---------------------------------------------------------------------------
// NISH PAYSLIP FORMAT TEST (2026-12-22) - no database, no server, nothing is sent anywhere.
//   node scripts/payslip-nish-format-test.js
//
// utils/payslipPdfNish.js (NISH Technologies' own payslip layout, from the founder's sample) + utils/amountWords.js:
//   - the amount in words, the Indian way
//   - the earning / deduction rows keep every figure (totals unchanged) and take the sample's names and order
//   - the PDF carries the sample's headings, the company, the figures and the notes; one page; long values do not break it
//   - only the NISH copy (COMPANY_KEY=nish) uses it; TeamLink's own payslip layout is still what everything else prints
// ---------------------------------------------------------------------------
/* eslint-disable no-console */
const path = require('path');
const { Writable } = require('stream');

const BACK = path.resolve(__dirname, '..');
const { amountInWords } = require(path.join(BACK, 'src/utils/amountWords'));
const NISH = require(path.join(BACK, 'src/utils/payslipPdfNish'));
const { renderPayslip, styleFor } = require(path.join(BACK, 'src/utils/payslipPdf'));

let pass = 0; let fail = 0;
const ok = (cond, name, extra = '') => { if (cond) { pass += 1; console.log(`  ok   ${name}`); } else { fail += 1; console.log(`  FAIL ${name} ${extra}`); } };

// renders to a Buffer
function render(p, opts) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const sink = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
    sink.on('finish', () => resolve(Buffer.concat(chunks)));
    sink.on('error', reject);
    try { renderPayslip(p, sink, opts); } catch (err) { reject(err); }
  });
}
// the text lines of an UNCOMPRESSED pdfkit file (standard fonts write each line as hex strings inside a TJ array)
function lines(buf) {
  const src = buf.toString('latin1');
  const out = [];
  const re = /\[((?:\s*<[0-9a-fA-F]*>\s*-?[\d.]*\s*)+)\]\s*TJ/g;
  let m;
  while ((m = re.exec(src))) {
    out.push([...m[1].matchAll(/<([0-9a-fA-F]*)>/g)].map((h) => Buffer.from(h[1], 'hex').toString('latin1')).join(''));
  }
  return out;
}
const pages = (buf) => (buf.toString('latin1').match(/\/Type \/Page\b(?!s)/g) || []).length;

const person = { employeeCode: 'NT998', name: 'Abhilash B M', department: 'Staffing', designation: 'Senior Consultant', dateOfJoining: '26 Mar 2025', dateOfJoiningIso: '2025-03-26', uanNumber: '101217901403', pfNumber: 'APKKP26461140000010027', panNumber: 'BOJPA6608A' };
const payload = (over = {}) => ({
  month: '2026-11', period: 'Nov 2026', periodLabel: 'Nov 2026', payMode: 'Package', provisional: false, workingDays: 30, daysWorked: 30, lopDays: 0,
  company: { name: 'NISHTECHNOLOGIES INDIA PVT LTD', address: null, letterhead: { name: 'NISHTECHNOLOGIES INDIA PVT LTD', address: '', phone: '', email: '', website: '' } },
  employee: person,
  earnings: [{ label: 'Basic', amount: 75000 }, { label: 'HRA', amount: 30000 }, { label: 'Special Allowance', amount: 45000 }],
  deductions: [{ label: 'PT', amount: 200 }, { label: 'PF', amount: 3000 }, { label: 'TDS', amount: 12650 }, { label: 'Other Deductions', amount: 2400 }, { label: 'Insurance', amount: 1200 }],
  gross: 150000, totalDeductions: 19450, netPay: 130550,
  ...over,
});
const sum = (rows) => rows.reduce((s, r) => s + r.amount, 0);

(async () => {
  console.log('Amount in words');
  ok(amountInWords(127550) === 'One Lakh Twenty Seven Thousand Five Hundred Fifty Rupees Only', 'the sample\'s net salary', amountInWords(127550));
  ok(amountInWords(11784) === 'Eleven Thousand Seven Hundred Eighty Four Rupees Only', '11,784', amountInWords(11784));
  ok(amountInWords(0) === 'Zero Rupees Only', 'zero');
  ok(amountInWords(100) === 'One Hundred Rupees Only' && amountInWords(1000) === 'One Thousand Rupees Only' && amountInWords(100000) === 'One Lakh Rupees Only', 'round numbers');
  ok(amountInWords(1234.5) === 'One Thousand Two Hundred Thirty Four Rupees and Fifty Paise Only', 'paise', amountInWords(1234.5));
  ok(amountInWords(123456789) === 'Twelve Crore Thirty Four Lakh Fifty Six Thousand Seven Hundred Eighty Nine Rupees Only', 'crores', amountInWords(123456789));
  ok(amountInWords(20507) === 'Twenty Thousand Five Hundred Seven Rupees Only' && amountInWords(10001) === 'Ten Thousand One Rupees Only', 'no stray "and" or zero words');
  ok(amountInWords(-500) === 'Minus Five Hundred Rupees Only' && amountInWords(null) === 'Zero Rupees Only' && amountInWords('abc') === 'Zero Rupees Only', 'negative and unreadable amounts');
  ok(amountInWords(14999.996) === 'Fifteen Thousand Rupees Only', 'rounds to the paisa', amountInWords(14999.996));

  console.log('\nRows');
  const p = payload();
  const earn = NISH.earningRows(p);
  const ded = NISH.deductionRows(p);
  ok(sum(earn) === p.gross, 'earnings add up to the gross', `${sum(earn)} vs ${p.gross}`);
  ok(earn.map((r) => r.label).join('|') === 'Basic|HRA|Special Allowance|Arrears', 'an Arrears row of 0.00 is always listed (as the sample)', earn.map((r) => r.label).join('|'));
  ok(sum(ded) === p.totalDeductions, 'deductions add up to the total deductions', `${sum(ded)} vs ${p.totalDeductions}`);
  ok(ded.map((r) => r.label).join('|') === 'Professional Tax|Provident Fund Employee|Total Income Tax|Employee ESI|Insurance|Other Deductions', 'sample names and order, Other Deductions last', ded.map((r) => r.label).join('|'));
  ok(ded.find((r) => r.label === 'Employee ESI').amount === 0, 'Employee ESI shows 0.00 when nothing was taken');
  const lopRun = payload({ deductions: [{ label: 'PF', amount: 810 }, { label: 'PT', amount: 0 }, { label: 'ESI', amount: 96 }, { label: 'Unpaid days (3)', amount: 1410 }, { label: 'Late arrivals (2)', amount: 100 }], totalDeductions: 2416 });
  const dl = NISH.deductionRows(lopRun);
  ok(sum(dl) === 2416 && dl.map((r) => r.label).join('|') === 'Professional Tax|Provident Fund Employee|Total Income Tax|Employee ESI|Unpaid days (3)|Late arrivals (2)|Other Deductions', 'unpaid days and late arrivals sit before Other Deductions, total unchanged', dl.map((r) => r.label).join('|'));
  const withInc = NISH.earningRows(payload({ earnings: [{ label: 'Basic', amount: 100 }, { label: 'Incentive', amount: 50 }] }));
  ok(withInc.map((r) => r.label).join('|') === 'Basic|Arrears|Incentive', 'Arrears goes before an Incentive line');
  const stip = payload({ payMode: 'Stipend', earnings: [{ label: 'Stipend', amount: 15000 }], deductions: [{ label: 'Unpaid days (2)', amount: 1000 }], gross: 15000, totalDeductions: 1000, netPay: 14000 });
  ok(NISH.earningRows(stip).map((r) => r.label).join('|') === 'Stipend' && NISH.deductionRows(stip).map((r) => r.label).join('|') === 'Unpaid days (2)', 'a stipend payslip lists no PF / PT / ESI / tax rows');
  ok(NISH.deductionRows(payload({ payMode: 'Stipend', earnings: [{ label: 'Stipend', amount: 10000 }], deductions: [], gross: 10000, totalDeductions: 0, netPay: 10000 })).length === 0, 'a stipend with no deduction has an empty list');
  ok(NISH.monthTitle({ month: '2026-11' }) === 'NOV 2026' && NISH.monthTitle({ month: '2027-01' }) === 'JAN 2027' && NISH.monthTitle({ month: '2026-12' }) === 'DEC 2026', 'month title');

  console.log('\nThe PDF');
  const buf = await render(p, { style: 'nish', compress: false });
  const L = lines(buf);
  const has = (t) => L.includes(t);
  ok(buf.slice(0, 5).toString() === '%PDF-' && pages(buf) === 1, 'a one-page PDF', `pages ${pages(buf)}`);
  ok(has('PAYSLIP NOV 2026'), 'title PAYSLIP NOV 2026');
  ok(has('NISH TECHNOLOGIES INDIA PRIVATE LIMITED') && has('EMINENT PLAZA PLOT NO 140 & 141,') && has('KPHB 6TH PHASE RD, K P H B PHASE 6,') && has('KUKATPALLY, HYDERABAD, TELANGANA 500085'), 'company name and the three address lines');
  ok(has('ABHILASH B M'), 'employee name in capitals');
  ok(['Employee Number', 'Date Joined', 'Department', 'Designation', 'Payment Mode', 'UAN', 'PF Number', 'PAN Number'].every(has), 'the eight grid headings');
  ok(['NT998', '2025-03-26', 'Staffing', 'Senior Consultant', 'Bank Transfer', '101217901403', 'APKKP26461140000010027', 'BOJPA6608A'].every(has), 'the eight grid values (date joined as 2025-03-26)');
  ok(has('SALARY DETAILS') && has('Payable Units: 30 Days') && has('EARNINGS') && has('TAXES & DEDUCTIONS'), 'salary details headings and payable units');
  ok(['Basic', 'HRA', 'Special Allowance', 'Arrears', 'Professional Tax', 'Provident Fund Employee', 'Total Income Tax', 'Employee ESI', 'Other Deductions', 'Insurance'].every(has), 'earning and deduction labels');
  ok(['75,000.00', '30,000.00', '45,000.00', '0.00', '200.00', '3,000.00', '12,650.00', '2,400.00', '1,200.00'].every(has), 'amounts with Indian grouping');
  ok(has('Total Earnings (A)') && has('1,50,000.00') && has('Total Taxes & Deductions (B)') && has('19,450.00'), 'totals');
  ok(has('Net Salary Payable ( A - B )') && has('1,30,550.00') && has('Net Salary in words') && has('One Lakh Thirty Thousand Five Hundred Fifty Rupees Only'), 'net salary and the words');
  ok(has('Note:') && has('All amounts displayed in this payslip are in INR') && has('* This is computer generated statement, does not require signature.'), 'the two notes');
  ok(!L.some((t) => /GROSS SALARY|Teamlink|TeamLink|Connect\. Hire/i.test(t)), 'nothing of TeamLink\'s own layout or name');

  const half = await render(payload({ daysWorked: 27.5, lopDays: 2.5 }), { style: 'nish', compress: false });
  ok(lines(half).includes('Payable Units: 27.5 Days'), 'a half day shows as 27.5 Days');
  const noDays = await render(payload({ daysWorked: null, workingDays: null }), { style: 'nish', compress: false });
  ok(!lines(noDays).some((t) => t.startsWith('Payable Units')), 'no payable units line when the days are unknown');
  const prov = await render(payload({ provisional: true }), { style: 'nish', compress: false });
  ok(!lines(prov).some((t) => /provisional|not yet approved|can still change/i.test(t)) && lines(prov).includes('* This is computer generated statement, does not require signature.'), 'a provisional payslip carries no "provisional / can still change" sentence, and has the normal last note');
  const awl = await render(payload({ absentNoLeave: { text: '2 unpaid days without leave', amount: 5000, dates: ['02 Nov 2026'], halfDates: [] } }), { style: 'nish', compress: false });
  ok(lines(awl).some((t) => t.includes('2 unpaid days without leave')), 'the absent-without-leave line is kept');

  const blank = await render(payload({ employee: { ...person, uanNumber: null, pfNumber: '', panNumber: undefined, designation: null, dateOfJoiningIso: null, dateOfJoining: null } }), { style: 'nish', compress: false });
  const dashes = lines(blank).filter((t) => t === '\x97').length; // an em dash is byte 0x97 in the PDF's Windows-1252 text
  ok(dashes === 5, 'missing UAN / PF / PAN / designation / date show a dash', `${dashes} dashes`);
  const longOnes = await render(payload({
    employee: { ...person, name: 'Venkata Satya Narayana Murthy Gopalakrishnan Subramanian Iyer', designation: 'Senior Vice President - Strategic Accounts and Enterprise Delivery', department: 'Corporate Staffing and Talent Acquisition Operations' },
    gross: 123456789.5, totalDeductions: 19450.25, netPay: 123437339.25,
  }), { style: 'nish', compress: false });
  ok(pages(longOnes) === 1 && lines(longOnes).includes('12,34,56,789.50') && lines(longOnes).some((t) => /^Twelve Crore Thirty Four Lakh .*Paise Only$/.test(t)), 'long names and a very large amount still fit on one page');
  const manyRows = await render(payload({ earnings: Array.from({ length: 12 }, (_, i) => ({ label: `Allowance ${i + 1}`, amount: 100 })), deductions: Array.from({ length: 12 }, (_, i) => ({ label: `Recovery ${i + 1}`, amount: 10 })), gross: 1200, totalDeductions: 120, netPay: 1080 }), { style: 'nish', compress: false });
  ok(pages(manyRows) === 1 && lines(manyRows).includes('Allowance 12') && lines(manyRows).includes('Recovery 12'), 'twelve earning and twelve deduction lines still fit on one page');
  const compressed = await render(p, { style: 'nish' });
  ok(compressed.slice(0, 5).toString() === '%PDF-' && compressed.length > 5000, 'the normal (compressed) PDF is produced');

  console.log('\nThe on-screen sheet (View / Print in the NISH copy) is the same data as the PDF');
  const sm = NISH.screenModel(p);
  ok(sm.title === 'PAYSLIP NOV 2026' && sm.companyName === 'NISH TECHNOLOGIES INDIA PRIVATE LIMITED' && sm.companyAddress.join('|') === 'EMINENT PLAZA PLOT NO 140 & 141,|KPHB 6TH PHASE RD, K P H B PHASE 6,|KUKATPALLY, HYDERABAD, TELANGANA 500085', 'title, company name and the three address lines');
  ok(sm.employeeName === 'ABHILASH B M', 'employee name in capitals');
  ok(sm.grid1.map((r) => r[0]).join('|') === 'Employee Number|Date Joined|Department|Designation' && sm.grid1.map((r) => r[1]).join('|') === 'NT998|2025-03-26|Staffing|Senior Consultant', 'first grid: headings and values');
  ok(sm.grid2.map((r) => r[0]).join('|') === 'Payment Mode|UAN|PF Number|PAN Number' && sm.grid2.map((r) => r[1]).join('|') === 'Bank Transfer|101217901403|APKKP26461140000010027|BOJPA6608A', 'second grid: headings and values');
  ok(JSON.stringify(sm.earnings) === JSON.stringify(NISH.earningRows(p)) && JSON.stringify(sm.deductions) === JSON.stringify(NISH.deductionRows(p)), 'the same earning and deduction rows the PDF prints');
  ok(sum(sm.earnings) === sm.totalEarnings && sum(sm.deductions) === sm.totalDeductions && sm.totalEarnings - sm.totalDeductions === sm.netPay, 'rows add up to the totals, and A - B is the net salary');
  ok(sm.netInWords === 'One Lakh Thirty Thousand Five Hundred Fifty Rupees Only', 'net salary in words');
  ok(sm.unitsText === 'Payable Units: 30 Days' && NISH.screenModel(payload({ daysWorked: 27.5, lopDays: 2.5 })).unitsText === 'Payable Units: 27.5 Days' && NISH.screenModel(payload({ daysWorked: null, workingDays: null })).unitsText === null, 'payable units (whole, half, unknown)');
  ok(sm.notes[0] === 'All amounts displayed in this payslip are in INR' && sm.notes[1] === '* This is computer generated statement, does not require signature.', 'the two notes');
  ok(NISH.screenModel(payload({ provisional: true })).notes[1] === '* This is computer generated statement, does not require signature.', 'a provisional payslip has the normal last note on screen too');
  const smBlank = NISH.screenModel(payload({ employee: { ...person, uanNumber: null, pfNumber: '', panNumber: undefined, designation: null, dateOfJoiningIso: null, dateOfJoining: null } }));
  ok(smBlank.grid1[1][1] === '\u2014' && smBlank.grid1[3][1] === '\u2014' && smBlank.grid2[1][1] === '\u2014' && smBlank.grid2[2][1] === '\u2014' && smBlank.grid2[3][1] === '\u2014', 'missing values show a dash');
  ok(JSON.stringify(sm).indexOf('TeamLink') < 0 && NISH.screenModel(payload({ payMode: 'Stipend', earnings: [{ label: 'Stipend', amount: 15000 }], deductions: [], gross: 15000, totalDeductions: 0, netPay: 15000 })).deductions.length === 0, 'nothing of TeamLink in it; a stipend lists no tax rows');

  console.log('\nWhich layout');
  const keep = process.env.COMPANY_KEY;
  delete process.env.COMPANY_KEY;
  ok(styleFor() === 'teamlink' && styleFor({}) === 'teamlink', 'TeamLink itself (no COMPANY_KEY): its own layout');
  process.env.COMPANY_KEY = 'nish';
  ok(styleFor() === 'nish' && styleFor({}) === 'nish', 'the NISH copy (COMPANY_KEY=nish): the NISH layout');
  process.env.COMPANY_KEY = 'NISH';
  ok(styleFor() === 'nish', 'the key is read in any letter case');
  process.env.COMPANY_KEY = 'acme';
  ok(styleFor() === 'teamlink', 'another company copy keeps TeamLink\'s layout');
  ok(styleFor({ style: 'nish' }) === 'nish', 'opts.style forces a layout');
  process.env.COMPANY_KEY = 'nish';
  const viaEnv = await render(p, { compress: false });
  ok(lines(viaEnv).includes('PAYSLIP NOV 2026'), 'a NISH copy prints the NISH payslip without being told');
  delete process.env.COMPANY_KEY;
  const tl = await render(p, { compress: false });
  ok(tl.slice(0, 5).toString() === '%PDF-' && pages(tl) === 1 && !lines(tl).includes('PAYSLIP NOV 2026'), 'TeamLink prints its own payslip (one page, not the NISH title)');
  const tlProv = await render(payload({ provisional: true }), { compress: false });
  // TeamLink's payslip uses an embedded font, so its text cannot be read back line by line: a provisional one must print exactly like a normal one
  const strip = (b) => b.toString('latin1').replace(/\/(CreationDate|ModDate)\s*\([^)]*\)/g, '').replace(/\(D:\d{14}[^)]*\)/g, '(date)').replace(/\/ID\s*\[[^\]]*\]/g, '');
  ok(pages(tlProv) === 1 && strip(tlProv) === strip(tl), 'TeamLink\'s provisional payslip prints exactly like a normal one (no "provisional / can still change" sentence)', (() => { const x = strip(tlProv); const y = strip(tl); let k = 0; while (k < x.length && x[k] === y[k]) k += 1; return `first difference at ${k}: ${JSON.stringify(x.slice(Math.max(0, k - 40), k + 40))} vs ${JSON.stringify(y.slice(Math.max(0, k - 40), k + 40))}`; })());
  if (keep === undefined) delete process.env.COMPANY_KEY; else process.env.COMPANY_KEY = keep;

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
