// OLD vs NEW SALARY, as an Excel sheet (founder 2026-12-17).
//
// "Old" is what a person was on in the payroll month before the one picked, "new" what they are on in the picked month:
// pick January 2027 and it is 16 Nov - 15 Dec against 16 Dec - 15 Jan. Read only; nothing here saves anything.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;

function previousMonth(month) {
  const [y, m] = month.split('-').map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}

// rows: [{ code, name, department, designation, status, before, after }], before/after = { mode, salary, net } or null.
function changeRows(rows) {
  return rows.map((r) => {
    const { before, after } = r;
    let remark = 'No change';
    if (!before && !after) remark = 'Salary not set';
    else if (!before) remark = 'New (no earlier salary)';
    else if (!after) remark = 'No new salary';
    else if (after.salary > before.salary) remark = 'Increased';
    else if (after.salary < before.salary) remark = 'Reduced';
    else if (after.mode !== before.mode) remark = 'Pay type changed';
    const payType = before && after && before.mode !== after.mode ? `${before.mode} to ${after.mode}` : (after || before || {}).mode || '';
    return {
      ...r,
      payType,
      oldSalary: before ? before.salary : null,
      newSalary: after ? after.salary : null,
      difference: before && after ? after.salary - before.salary : null,
      oldNet: before ? before.net : null,
      newNet: after ? after.net : null,
      remark,
      changed: ['Increased', 'Reduced', 'Pay type changed'].includes(remark),
    };
  });
}

function addSheet(wb, name, title, note, heads, rows, total) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', xSplit: 3, ySplit: 3 }] });
  ws.columns = heads.map((h) => ({ key: h.key, width: h.width }));
  ws.addRow([title]).font = { bold: true, size: 13 };
  ws.addRow([note]).font = { italic: true, size: 10, color: { argb: 'FF555555' } };
  const head = ws.addRow(heads.map((h) => h.label));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.alignment = { vertical: 'middle', wrapText: true };
  head.height = 32;
  head.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } }; });
  rows.forEach((r) => ws.addRow(heads.map((h) => (r[h.key] === null || r[h.key] === undefined ? '' : r[h.key]))));
  if (total) ws.addRow(heads.map((h) => (total[h.key] === undefined ? '' : total[h.key]))).font = { bold: true };
  heads.forEach((h, i) => { if (h.money) ws.getColumn(i + 1).numFmt = '#,##0'; });
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: heads.length } };
  ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: '3:3' };
}

// periods: { before: {from,to}, after: {from,to} } (YYYY-MM-DD)
async function workbook({ rows, periods }) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const all = changeRows(rows);
  const changed = all.filter((r) => r.changed);
  const oldSpan = `${day(periods.before.from)} to ${day(periods.before.to)}`;
  const newSpan = `from ${day(periods.after.from)}`;
  const heads = [
    { key: 'sno', label: 'S.No', width: 6 },
    { key: 'code', label: 'Employee ID', width: 12 },
    { key: 'name', label: 'Name', width: 32 },
    { key: 'department', label: 'Department', width: 18 },
    { key: 'designation', label: 'Designation', width: 24 },
    { key: 'status', label: 'Status', width: 14 },
    { key: 'payType', label: 'Pay type', width: 12 },
    { key: 'oldSalary', label: `Old salary / month (${oldSpan})`, width: 24, money: true },
    { key: 'newSalary', label: `New salary / month (${newSpan})`, width: 24, money: true },
    { key: 'difference', label: 'Difference', width: 12, money: true },
    { key: 'oldNet', label: 'Old in-hand', width: 13, money: true },
    { key: 'newNet', label: 'New in-hand', width: 13, money: true },
    { key: 'remark', label: 'Remark', width: 22 },
  ];
  const note = 'Salary = monthly CTC (Package) or monthly stipend, in rupees. In-hand = after PF, PT, ESI and other fixed deductions, before any leave / attendance cuts.';
  const number = (list) => list.map((r, i) => ({ ...r, sno: i + 1 }));
  const sum = (list, key) => list.reduce((n, r) => n + (r[key] || 0), 0);
  addSheet(wb, 'Salary changes', `Salary changes: ${oldSpan} against ${newSpan} (${changed.length} employees)`, note, heads, number(changed),
    changed.length ? { name: 'TOTAL', oldSalary: sum(changed, 'oldSalary'), newSalary: sum(changed, 'newSalary'), difference: sum(changed, 'difference'), oldNet: sum(changed, 'oldNet'), newNet: sum(changed, 'newNet') } : null);
  addSheet(wb, 'All employees', `All employees: ${oldSpan} against ${newSpan} (${all.length} employees)`, note, heads, number(all), null);
  return wb;
}

module.exports = { workbook, changeRows, previousMonth };
