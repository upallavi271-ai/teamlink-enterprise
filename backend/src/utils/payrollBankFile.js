// ---------------------------------------------------------------------------
// BANK DETAILS IN THE PAYROLL EXCEL (founder 2026-12-10: the bank salary upload sheet, filled by hand until now, "into payroll Excel").
// The month's Excel export (never the CSV) gets:
//   - six columns after the payroll columns, on every payroll sheet;
//   - a "Bank file" sheet in the upload sheet's own 21 columns: one row per record that still has money to pay (not zero, not Paid).
// Only for people who may post payroll to Accounts (Super Admin, Admin, Accounts): the file carries bank account numbers.
// Date = the record's salary date (utils/payrollSalaryDate.js), blank where that rule is off.
// Debit account: AppSetting 'payroll.bankFile' {debitAccountId}, else the ONE active company bank account (number + IFSC), else blank.
// A person with no account number / IFSC on the profile stays on the list with the cell empty - nobody is left out silently.
// ---------------------------------------------------------------------------
const prisma = require('../db');

const SHEET_HEADERS = ['Debit Ac No', 'Beneficiary Ac No', 'Beneficiary Name', 'Amt', 'Pay Mod', 'Date', 'IFSC', 'Payable Location', 'Print Location',
  'Bene Mobile No.', 'Bene Email ID', 'Bene add1', 'Bene add2', 'Bene add3', 'Bene add4', 'Add Details 1', 'Add Details 2', 'Add Details 3', 'Add Details 4', 'Add Details 5', 'Remarks'];
const EXTRA_HEADERS = ['Debit Ac No', 'Beneficiary Ac No', 'IFSC', 'Pay Mod', 'Date', 'Remarks'];
const PAY_MODE = 'N'; // NEFT, as on the founder's sheet
const REMARKS = 'Salary';
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// '2026-12-10' -> '10-Dec-2026'
const bankDate = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ''));
  return m ? `${m[3]}-${MONTHS[Number(m[2]) - 1]}-${m[1]}` : '';
};
const noSpaces = (s) => String(s || '').replace(/\s+/g, '');
const ifscOf = (s) => noSpaces(s).toUpperCase();

async function debitAccount() {
  const [setting, accounts] = await Promise.all([
    prisma.appSetting.findUnique({ where: { key: 'payroll.bankFile' } }).catch(() => null),
    prisma.bankAccount.findMany({ where: { active: true }, select: { id: true, accNo: true, ifsc: true } }),
  ]);
  const usable = accounts.filter((a) => noSpaces(a.accNo) && noSpaces(a.ifsc)); // an IFSC keeps credit cards out
  let wanted = null;
  try { wanted = setting ? JSON.parse(setting.value).debitAccountId : null; } catch { /* unreadable setting: the rule below */ }
  const chosen = usable.find((a) => a.id === wanted) || (usable.length === 1 ? usable[0] : null);
  return chosen ? noSpaces(chosen.accNo) : '';
}

// the six columns of one payroll row; blank when the record has nothing to pay
const extraCells = (debit, employee, net, date) => (net > 0
  ? [debit, noSpaces(employee.bankAccountNumber), ifscOf(employee.ifscCode), PAY_MODE, bankDate(date), REMARKS]
  : EXTRA_HEADERS.map(() => ''));

// records: [{ employee, net, date, status }] -> the rows of the upload sheet, each salary date together, then by name
function sheetRows(debit, records) {
  return records
    .filter((r) => r.net > 0 && r.status !== 'PAID')
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.employee.name).localeCompare(String(b.employee.name)))
    .map((r) => [debit, noSpaces(r.employee.bankAccountNumber), String(r.employee.name || '').trim(), r.net, PAY_MODE, bankDate(r.date), ifscOf(r.employee.ifscCode),
      '', '', '', '', '', '', '', '', '', '', '', '', '', REMARKS]);
}

module.exports = { SHEET_HEADERS, EXTRA_HEADERS, bankDate, debitAccount, extraCells, sheetRows };
