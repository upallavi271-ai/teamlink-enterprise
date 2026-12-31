// ---------------------------------------------------------------------------
// THE PAYROLL DOWNLOAD AS THE FORMULA SHEET (founder 2026-12-31: "payroll, every time it is downloaded, should be shown like this" -
// the salary sheet with formulas of 17 Dec). The first sheet of Export Excel is the month's salary sheet: what was typed in blue,
// everything else a live formula driven by the Rules sheet. assets/salary-sheet-template.xlsx is that workbook with every name and
// figure removed (row 5 of the salary sheet is the model row); this fills it from the month's records.
//
// THE PAYROLL RECORD ALWAYS WINS. Each formula is also worked out here (the same arithmetic as the sheet); where it would not give
// the record's figure (own salary structure, edited by hand, extra pay, ...) the record's figure is typed into that cell (blue) and
// the Note column names it. So Net pay on the sheet is always the payroll's net pay.
// ---------------------------------------------------------------------------
const path = require('path');
const { neutralise } = require('./formulaGuard');
const { cellValue } = require('./tabularExport');
const { PT_SLAB, rulesFrom } = require('./salaryRules');

const TEMPLATE = path.join(__dirname, '..', '..', 'assets', 'salary-sheet-template.xlsx');
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const BLUE = { argb: 'FF0000FF' };
const FIRST = 5; // first data row of the salary sheet
const SPARE = 5; // empty rows with formulas, ready for a new person
const NO_CAP = 1000000000;

const num = (v) => Number(v) || 0;
const R = (v) => Math.round(v);
const dayMon = (iso) => `${Number(iso.slice(8, 10))} ${MON[Number(iso.slice(5, 7)) - 1]}`;

// the figures of the Rules sheet, from the month's payroll settings
function sheetRules(policy) {
  const r = rulesFrom(policy || {});
  const pick = (v, d) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? d : Number(v));
  return {
    basic: r.basicPctOfCtc / 100, hra: r.hraPctOfBasic / 100, bonus: r.bonusFixedMonthly,
    pfEmp: r.employeePfPctOfBasic / 100, pfCo: r.employerPfPctOfBasic / 100,
    pfMax: r.employeePfMonthlyCap > 0 ? r.employeePfMonthlyCap : NO_CAP,
    pfFixed: !!(policy && policy.pfFixedAtLimit), onEarned: !!(policy && policy.pfOnEarnedBasic),
    gratuity: r.gratuityPctOfBasic / 100,
    esiLimit: pick(policy && policy.esiGrossCeiling, 21000),
    esiEmp: pick(policy && policy.esiEmployeePct, 0.75) / 100, esiCo: pick(policy && policy.esiEmployerPct, 3.25) / 100,
    ptHighLimit: PT_SLAB[0].above, ptHigh: PT_SLAB[0].tax, ptMidLimit: PT_SLAB[1].above, ptMid: PT_SLAB[1].tax,
  };
}

const LABEL = { K: 'Basic', L: 'HRA', M: 'Bonus', O: 'Gross', P: 'Unpaid days amount', Q: 'Earned gross', R: 'PF', S: 'ESI', T: 'Prof. tax', U: 'TDS', V: 'Other cut', X: 'Net pay', Y: 'Company PF', Z: 'Company ESI', AA: 'Gratuity' };

// pure: the sheet's own arithmetic for one person, one column after another. `rec` = the record's figures; a column whose formula
// would not give the record's figure is listed in `typed` with the figure, and the columns after it are worked out from that figure.
function planRow(input, rec, rules) {
  const typed = {};
  const v = {};
  const stip = input.D === 'Stipend';
  const E = num(input.E); const G = num(input.G); const H = num(input.H); const F = input.F;
  const set = (col, formulaValue, recorded) => {
    const same = recorded === undefined || recorded === null || Math.abs(num(recorded) - formulaValue) < 0.005;
    v[col] = same ? formulaValue : num(recorded);
    if (!same) typed[col] = v[col];
    return v[col];
  };
  const K = set('K', stip ? 0 : R(E * rules.basic), rec.K);
  const L = set('L', stip ? 0 : R(K * rules.hra), rec.L);
  const M = set('M', stip ? 0 : rules.bonus, rec.M);
  const AF = R(Math.min(K * rules.pfCo, rules.pfMax));
  const AG = R(Math.min(K * rules.pfEmp, rules.pfMax));
  const AH = R(K * rules.gratuity);
  const AI = stip ? 0 : E - AF - AH;
  const AJ = stip ? 0 : (F === 'Yes' ? (AI > 0 ? 1 : 0) : F === 'No' ? 0 : (AI > 0 && AI <= rules.esiLimit ? 1 : 0));
  const esiCo = (x) => Math.ceil(R(x * rules.esiCo * 100) / 100);
  const AK = Math.floor(AI / (1 + rules.esiCo));
  const AL = AK + 1 + esiCo(AK + 1) <= AI ? AK + 1 : (AK + esiCo(AK) <= AI ? AK : AK - 1);
  const AM = AJ === 1 ? AL : AI;
  const O = set('O', stip ? E : AM, rec.O);
  v.N = stip ? 0 : O - K - L - M;
  const AO = Math.max(0, G - H);
  // PF on the earned Basic (NISH): the company's PF comes out of the earned "gross + company PF" (utils/payrollCalc.js pcSheetLop)
  let lop = G > 0 ? R((O * Math.min(H, G)) / G) : 0;
  if (rules.onEarned && !stip && G > 0) lop = Math.max(0, O - Math.max(0, R(((O + AF) * AO) / G - Math.min(((K * AO) / G) * rules.pfCo, rules.pfMax))));
  const P = set('P', lop, rec.P);
  const Q = set('Q', O - P, rec.Q);
  let pf = 0;
  if (!stip) {
    if (rules.onEarned) pf = G > 0 ? R(Math.min(((K * AO) / G) * rules.pfEmp, rules.pfMax)) : 0;
    else if (AO > 0) pf = rules.pfFixed && AG >= rules.pfMax && K * rules.pfEmp >= rules.pfMax ? AG : R((AG * AO) / G);
    pf = Math.min(pf, Math.max(0, Q));
  }
  const PF = set('R', pf, rec.R);
  const AN = stip ? 0 : (F === 'Yes' ? 1 : F === 'No' ? 0 : (O > 0 && O <= rules.esiLimit ? 1 : 0));
  const S = set('S', AN === 1 && Q > 0 ? Math.ceil(R(Q * rules.esiEmp * 100) / 100) : 0, rec.S);
  const T = set('T', stip ? 0 : (Q > rules.ptHighLimit ? rules.ptHigh : Q > rules.ptMidLimit ? rules.ptMid : 0), rec.T);
  const U = set('U', Math.min(Math.max(0, R(num(input.I))), Math.max(0, Q - PF - S - T)), rec.U);
  // "Other" takes every other cut the record has, so that net pay comes out as the record's
  const other = rec.X === undefined || rec.X === null ? undefined : Math.round((Q - num(rec.X) - PF - S - T - U) * 100) / 100;
  const V = set('V', Math.min(Math.max(0, R(num(input.J))), Math.max(0, Q - PF - S - T - U)), other);
  v.W = P + PF + S + T + U + V;
  set('X', O - v.W, rec.X);
  let coPf = 0;
  if (!stip && AO > 0) {
    if (rules.onEarned) coPf = R(Math.min(((K * AO) / G) * rules.pfCo, rules.pfMax));
    else coPf = rules.pfFixed && AF >= rules.pfMax && K * rules.pfCo >= rules.pfMax ? AF : R((AF * AO) / G);
  }
  set('Y', coPf, rec.Y);
  set('Z', AN === 1 && Q > 0 ? esiCo(Q) : 0, rec.Z);
  set('AA', stip || G <= 0 ? 0 : R((AH * AO) / G), rec.AA);
  Object.assign(v, { AF, AG, AH, AI, AJ, AK, AL, AM, AN, AO });
  return { values: v, typed };
}

// a record -> the sheet's inputs and figures
function fromRecord(item, days) {
  const { e, monthlyCtc, esiApplicable, edited } = item;
  const stip = e.payMode === 'Stipend';
  const extra = num(e.incentive) + num(e.arrears) + num(e.conveyance);
  const input = {
    B: e.employee.employeeCode || '', C: e.employee.name || '', D: stip ? 'Stipend' : 'Package',
    E: stip ? num(e.grossPay) - extra : (num(monthlyCtc) || num(e.grossPay) + num(e.pfEmployer) + num(e.gratuity) + num(e.esiEmployer)),
    F: esiApplicable === true ? 'Yes' : esiApplicable === false ? 'No' : 'Auto',
    G: days || num(e.workingDays), H: num(e.daysLop), I: num(e.tds), J: num(e.otherDeductions),
  };
  const rec = {
    K: e.basic, L: e.hra, M: e.bonus, O: e.grossPay, P: e.lopDeduction, Q: e.earnedGross, R: e.pfEmployee, S: e.esiEmployee,
    T: e.professionalTax, U: e.tds, X: e.netPay, Y: e.pfEmployer, Z: e.esiEmployer, AA: e.gratuity,
  };
  return { input, rec, extra, edited, net: num(e.netPay) };
}

function noteFor(row, plan) {
  const out = [];
  const cols = Object.keys(plan.typed).map((c) => LABEL[c]);
  if (cols.length) out.push(`As in payroll: ${cols.join(', ')}`);
  if (row.extra > 0) out.push(`Special Allowance includes other pay Rs ${row.extra}`);
  if (row.edited) out.push('edited by hand');
  return out.join('; ');
}

const atRow = (formula, r) => formula.replace(/(\$?[A-Z]{1,2}\$?)5(?![0-9A-Za-z_])/g, `$1${r}`);
const copy = (style) => JSON.parse(JSON.stringify(style || {}));

function addPlainSheet(wb, sheet) {
  const ws = wb.addWorksheet(sheet.name.slice(0, 31), { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.addRow(sheet.headers).font = { bold: true };
  (sheet.rows || []).forEach((r) => ws.addRow(sheet.headers.map((h, i) => cellValue(r[i]))));
  sheet.headers.forEach((h, i) => {
    const longest = (sheet.rows || []).reduce((m, r) => Math.max(m, String(r[i] === undefined || r[i] === null ? '' : r[i]).length), String(h).length);
    ws.getColumn(i + 1).width = Math.min(46, Math.max(10, longest + 2));
  });
  if (sheet.headers.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: (sheet.rows || []).length + 1, column: sheet.headers.length } };
}

// -> a Buffer. items: [{ e (record with employee), monthlyCtc, esiApplicable, edited }]; extraSheets: [{ name, headers, rows }]
async function build({ month, items, policy, cycle, dayBasis = null, extraSheets = [] }) {
  const ExcelJS = require('exceljs'); // eslint-disable-line global-require
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.readFile(TEMPLATE);
  const calc = wb.getWorksheet('Calculator');
  const ws = wb.getWorksheet('Salary Sheet');
  const rulesWs = wb.getWorksheet('Rules');
  const rules = sheetRules(policy);
  const [y, m] = month.split('-').map(Number);

  const cellsOfRules = {
    B4: rules.basic, B5: rules.hra, B6: rules.bonus, B7: rules.pfEmp, B8: rules.pfCo, B9: rules.pfMax, B10: rules.pfFixed ? 'Yes' : 'No',
    B11: rules.gratuity, B12: rules.esiLimit, B13: rules.esiEmp, B14: rules.esiCo, B15: rules.ptHighLimit, B16: rules.ptHigh, B17: rules.ptMidLimit, B18: rules.ptMid,
  };
  Object.entries(cellsOfRules).forEach(([a, value]) => { rulesWs.getCell(a).value = value; });
  rulesWs.getCell('A24').value = `Source: the payroll settings in the app on ${new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10)}, when this file was downloaded.`;

  ws.name = `Salary Sheet ${MON[m - 1]} ${y}`;
  const range = cycle && cycle.from ? ` (${dayMon(cycle.from)} to ${dayMon(cycle.to)}, ${cycle.days} days)` : '';
  ws.getCell('A1').value = `Salary sheet, ${MONTHS[m - 1]} ${y}${range}: blue figures are typed, black figures are formulas`;

  const lastCol = ws.getColumn('AO').number;
  const letters = []; for (let c = 1; c <= lastCol; c += 1) letters.push(ws.getColumn(c).letter);
  const model = new Map(); // column -> { formula, style }
  const totalStyle = new Map();
  letters.forEach((col) => {
    const cell = ws.getCell(`${col}${FIRST}`);
    model.set(col, { formula: cell.formula || null, style: copy(cell.style) });
    totalStyle.set(col, copy(ws.getCell(`${col}55`).style));
  });
  if (rules.onEarned) { // PF on the earned Basic (NISH): its own arithmetic in three columns, and no TeamLink calculator
    model.get('P').formula = 'IF($E5="","",IF(G5<=0,0,IF($D5="Stipend",ROUND(O5*MIN(H5,G5)/G5,0),MAX(0,O5-MAX(0,ROUND((O5+AF5)*AO5/G5-MIN(K5*AO5/G5*PF_co_pct,PF_max),0))))))';
    rulesWs.getCell('A23').value = 'PF is worked out on the Basic of the present days, up to the maximum; the company PF comes out of the earned gross.';
    wb.removeWorksheet(calc.id);
    const f = (pct) => `IF($E5="","",IF(OR($D5="Stipend",G5<=0),0,ROUND(MIN(K5*AO5/G5*${pct},PF_max),0)))`;
    model.get('R').formula = `IF($E5="","",MIN(${f('PF_emp_pct').slice('IF($E5="","",'.length, -1)},MAX(0,Q5)))`;
    model.get('Y').formula = f('PF_co_pct');
  }
  const wasRows = ws.rowCount;
  for (let r = FIRST; r <= wasRows; r += 1) letters.forEach((col) => { const c = ws.getCell(`${col}${r}`); c.value = null; c.style = {}; });

  const sorted = [...items].sort((a, b) => String(a.e.employee.employeeCode || '').localeCompare(String(b.e.employee.employeeCode || ''), 'en', { numeric: true }));
  const last = FIRST + sorted.length + SPARE - 1;
  for (let r = FIRST; r <= last; r += 1) {
    const item = sorted[r - FIRST];
    const row = item ? fromRecord(item, dayBasis) : null;
    const plan = row ? planRow(row.input, row.rec, rules) : null;
    letters.forEach((col) => {
      const cell = ws.getCell(`${col}${r}`);
      const mo = model.get(col);
      cell.style = copy(mo.style);
      if (col === 'A') { cell.value = r - FIRST + 1; return; }
      if (mo.formula) {
        if (plan && Object.prototype.hasOwnProperty.call(plan.typed, col)) {
          cell.value = plan.typed[col];
          cell.font = { ...(cell.font || {}), color: BLUE };
          return;
        }
        const result = plan ? (col === 'AC' ? plan.values.X - row.net : plan.values[col]) : undefined;
        cell.value = { formula: atRow(mo.formula, r), ...(result === undefined ? {} : { result }) };
        return;
      }
      if (!row) { if (col === 'D') cell.value = 'Package'; else if (col === 'F') cell.value = 'Auto'; else if (col === 'G') cell.value = dayBasis || (cycle && cycle.days) || 30; else if (['H', 'I', 'J'].includes(col)) cell.value = 0; return; }
      if (col === 'AB') cell.value = row.net;
      else if (col === 'AD') cell.value = noteFor(row, plan) || null;
      else if (Object.prototype.hasOwnProperty.call(row.input, col)) cell.value = typeof row.input[col] === 'string' ? neutralise(row.input[col]) : row.input[col];
    });
  }
  const total = last + 1;
  const sumFrom = ws.getColumn('K').number; const sumTo = ws.getColumn('AC').number;
  letters.forEach((col) => { ws.getCell(`${col}${total}`).style = copy(totalStyle.get(col)); });
  ws.getCell(`C${total}`).value = 'TOTAL';
  for (let c = sumFrom; c <= sumTo; c += 1) {
    const col = ws.getColumn(c).letter;
    ws.getCell(`${col}${total}`).value = { formula: `SUM(${col}${FIRST}:${col}${last})` };
  }

  ws.orderNo = 0; rulesWs.orderNo = 1; if (!rules.onEarned) calc.orderNo = 2;
  extraSheets.forEach((s, i) => { addPlainSheet(wb, s); wb.getWorksheet(s.name.slice(0, 31)).orderNo = 3 + i; });
  wb.views = [{ x: 0, y: 0, width: 28800, height: 15000, firstSheet: 0, activeTab: 0, visibility: 'visible' }];
  wb.calcProperties.fullCalcOnLoad = true;
  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { TEMPLATE, sheetRules, planRow, fromRecord, build };
