#!/usr/bin/env node
// ---------------------------------------------------------------------------
// BANK DETAILS IN THE PAYROLL EXCEL (founder 2026-12-10). SANDBOX ONLY.
//   TL_API=http://localhost:4011 node scripts/payroll-bank-file-test.js
// Proves: the Excel gets six bank columns + a "Bank file" sheet in the upload sheet's 21 columns; account numbers keep every digit;
// zero and Paid records are not on the upload sheet; a person without bank details stays on it with the cell empty; HR / Manager / the
// CSV get exactly what they got before; the audit trail says when bank details were taken.
// ---------------------------------------------------------------------------
const Z = require('./lib/zzfix')('PBF');
const XLSX = require('xlsx');

const MONTH = '2031-08';
const SIX = ['Debit Ac No', 'Beneficiary Ac No', 'IFSC', 'Pay Mod', 'Date', 'Remarks'];
const UPLOAD = ['Debit Ac No', 'Beneficiary Ac No', 'Beneficiary Name', 'Amt', 'Pay Mod', 'Date', 'IFSC', 'Payable Location', 'Print Location', 'Bene Mobile No.', 'Bene Email ID',
  'Bene add1', 'Bene add2', 'Bene add3', 'Bene add4', 'Add Details 1', 'Add Details 2', 'Add Details 3', 'Add Details 4', 'Add Details 5', 'Remarks'];
const ACC = '5010099887766554'; // 16 digits: as a number it would lose the last one
const DEBIT = '999000111222';

(async () => {
  const { prisma } = Z;
  const kept = {};
  try {
    kept.rule = await prisma.appSetting.findUnique({ where: { key: 'payroll.salaryDates' } });
    kept.pick = await prisma.appSetting.findUnique({ where: { key: 'payroll.bankFile' } });
    kept.active = (await prisma.bankAccount.findMany({ where: { active: true }, select: { id: true } })).map((a) => a.id);
    await prisma.appSetting.upsert({ where: { key: 'payroll.salaryDates' }, update: { value: JSON.stringify({ on: true, from: '2026-11', leaveDays: 2, lateDay: 10 }) }, create: { key: 'payroll.salaryDates', value: JSON.stringify({ on: true, from: '2026-11', leaveDays: 2, lateDay: 10 }) } });
    await prisma.appSetting.deleteMany({ where: { key: 'payroll.bankFile' } });
    await prisma.bankAccount.updateMany({ where: { id: { in: kept.active } }, data: { active: false } });
    kept.mine = (await prisma.bankAccount.create({ data: { bank: 'ZZTEST PBF Bank', accNo: DEBIT, ifsc: 'ICIC0000001' } })).id;
    kept.card = (await prisma.bankAccount.create({ data: { bank: 'ZZTEST PBF Card', accNo: '4111000011112222' } })).id; // no IFSC: never the debit account

    const mkEmp = async (tag, extra) => {
      const e = await prisma.employee.create({ data: { employeeCode: `ZZTEST-PBF-${tag}-${Z.RUN}`, name: `ZZTEST PBF ${tag}`, email: `zz-pbf-${tag.toLowerCase()}-${Z.RUN}@example.test`, department: 'ZZTEST PBF', employmentStatus: 'Active', ...extra } });
      Z.made.emps.push(e.id);
      return e;
    };
    const run = (employeeId, status, net, payMode = 'Package') => prisma.employeePayrollRun.create({
      data: { employeeId, month: MONTH, year: 2031, monthNum: 8, status, payMode, workingDays: 26, daysPresent: 26, basic: net, grossPay: net, earnedGross: net, netPay: net },
    });
    const a = await mkEmp('A', { bankAccountNumber: ACC, ifscCode: ' hdfc0000364 ' });
    const b = await mkEmp('B', {});
    const c = await mkEmp('C', { bankAccountNumber: '001234567890', ifscCode: 'INDB0001418' });
    const d = await mkEmp('D', { bankAccountNumber: '123456789012', ifscCode: 'INDB0001418' });
    const e = await mkEmp('E', { bankAccountNumber: '001234567890', ifscCode: 'INDB0001418' });
    await run(a.id, 'DRAFT', 21919.5); await run(b.id, 'APPROVED', 5000); await run(c.id, 'DRAFT', 0); await run(d.id, 'PAID', 1000); await run(e.id, 'APPROVED', 9000, 'Stipend');

    const login = async (role, tag = role.toLowerCase()) => Z.mint(await Z.mkUser(tag, {
      role, hrmsRole: role, atsRole: role === 'HR' ? 'HR' : 'RECRUITER', accountsRole: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(role) ? role : 'NONE',
      hrmsAccess: true, atsAccess: false, accountsAccess: ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'].includes(role),
    }));
    const dept = encodeURIComponent('ZZTEST PBF');
    const get = (token, format = 'xlsx') => Z.call('GET', `/api/payroll/runs/${MONTH}/export?format=${format}&department=${dept}`, token);
    const book = (r) => {
      const wb = XLSX.read(r.buf, { type: 'buffer' });
      return { names: wb.SheetNames, sheet: (n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: '' }), all: JSON.stringify(wb.SheetNames.map((n) => XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1 }))) };
    };

    const SA = await login('SUPER_ADMIN');
    const sa = await get(SA);
    Z.check('B1 Super Admin gets the Excel', sa.status === 200, [sa.status, sa.text.slice(0, 200)]);
    const x = book(sa);
    Z.check('B2 sheets: the salary sheet with formulas first (2026-12-31), then Payroll, Group A, Stipend, Bank file', /^Salary Sheet /.test(x.names[0]) && JSON.stringify(x.names.slice(1)) === JSON.stringify(['Rules', 'Calculator', 'Payroll', 'Group A', 'Stipend', 'Bank file']), x.names);
    const pay = x.sheet('Payroll');
    const head = pay[0];
    Z.check('B3 the six bank columns are the last ones', JSON.stringify(head.slice(-6)) === JSON.stringify(SIX), head.slice(-8));
    const col = (name) => head.indexOf(name);
    const rowOfName = (n) => pay.find((r) => r[col('Name')] === `ZZTEST PBF ${n}`);
    const A = rowOfName('A');
    Z.check('B4 account number keeps all 16 digits, IFSC tidied', A[col('Beneficiary Ac No')] === ACC && A[col('IFSC')] === 'HDFC0000364', [A[col('Beneficiary Ac No')], A[col('IFSC')]]);
    Z.check('B5 debit account, NEFT, remarks', String(A[col('Debit Ac No')]) === DEBIT && A[col('Pay Mod')] === 'N' && A[col('Remarks')] === 'Salary', A.slice(-6));
    Z.check('B6 Date is the salary date written 31-Aug-2031', A[col('Date')] === '31-Aug-2031' && A[col('Salary date')] === '2031-08-31', [A[col('Date')], A[col('Salary date')]]);
    Z.check('B7 a record with nothing to pay has the six cells empty', rowOfName('C').slice(-6).every((v) => v === ''), rowOfName('C').slice(-6));
    const total = pay[pay.length - 1];
    Z.check('B8 TOTAL row: net pay adds up under Net pay, bank cells empty', total[col('Name')] === 'TOTAL' && Math.abs(total[col('Net pay')] - 36919.5) < 0.01 && total.slice(-6).every((v) => v === ''), [total[col('Net pay')], total.slice(-6)]);
    Z.check('B9 Group A and Stipend carry the same columns', JSON.stringify(x.sheet('Group A')[0]) === JSON.stringify(head) && JSON.stringify(x.sheet('Stipend')[0]) === JSON.stringify(head));

    const up = x.sheet('Bank file');
    Z.check('B10 Bank file has the 21 upload columns in order', JSON.stringify(up[0]) === JSON.stringify(UPLOAD), up[0]);
    const names = up.slice(1).map((r) => r[2]);
    Z.check('B11 on the upload list: A, B, E - not the zero one (C), not the Paid one (D), no TOTAL row', JSON.stringify(names) === JSON.stringify(['ZZTEST PBF A', 'ZZTEST PBF B', 'ZZTEST PBF E']), names);
    const uA = up[1];
    Z.check('B12 upload row of A', String(uA[0]) === DEBIT && uA[1] === ACC && uA[3] === 21919.5 && uA[4] === 'N' && uA[5] === '31-Aug-2031' && uA[6] === 'HDFC0000364' && uA[20] === 'Salary' && uA.slice(7, 20).every((v) => v === ''), uA);
    Z.check('B13 no bank details on the profile: still listed, cells empty', up[2][1] === '' && up[2][6] === '' && up[2][3] === 5000, up[2]);
    Z.check('B14 a leading zero stays', up[3][1] === '001234567890', up[3][1]);

    const csv = await get(SA, 'csv');
    Z.check('B15 CSV is unchanged: no bank columns, no account number', csv.status === 200 && !/Beneficiary|IFSC|Debit Ac/.test(csv.text) && !csv.text.includes(ACC), csv.text.slice(0, 120));

    for (const role of ['ADMIN', 'ACCOUNTANT', 'HR', 'MANAGER']) {
      const money = ['ADMIN', 'ACCOUNTANT'].includes(role);
      const r = await get(await login(role));
      if (r.status !== 200) { Z.check(`B16 ${role}: refused the export as before (${r.status})`, r.status === 403 && !r.text.includes(ACC), r.text.slice(0, 160)); continue; }
      const y = book(r);
      const has = y.names.includes('Bank file');
      if (money) Z.check(`B16 ${role}: gets the bank columns and the Bank file`, has && y.all.includes(ACC), y.names);
      else Z.check(`B16 ${role}: no bank sheet, no bank columns, no account number`, !has && !y.all.includes(ACC) && !y.all.includes(DEBIT) && JSON.stringify(y.sheet('Payroll')[0]) === JSON.stringify(head.slice(0, -6)), [y.names, y.sheet('Payroll')[0].slice(-3)]);
    }

    const log = await prisma.auditLog.findMany({ where: { action: 'Payroll exported (XLSX)', toValue: { startsWith: `${MONTH} -` } } });
    Z.check('B17 the audit trail says which downloads carried bank details', log.some((l) => /with bank details/.test(l.toValue)), log.map((l) => l.toValue));

    const second = (await prisma.bankAccount.create({ data: { bank: 'ZZTEST PBF Bank 2', accNo: '888000111222', ifsc: 'SBIN0000001' } })).id;
    kept.second = second;
    let y = book(await get(SA));
    Z.check('B18 two company accounts and no choice stored: debit account left empty, not guessed', y.sheet('Bank file')[1][0] === '', y.sheet('Bank file')[1][0]);
    await prisma.appSetting.create({ data: { key: 'payroll.bankFile', value: JSON.stringify({ debitAccountId: second }) } });
    y = book(await get(SA));
    Z.check('B19 the stored choice is used', String(y.sheet('Bank file')[1][0]) === '888000111222', y.sheet('Bank file')[1][0]);

    // PAY MOD (founder 2026-12-12): I for the paying bank's own customers, N for every other bank. The paying account is now SBIN...;
    // person A banks with HDFC. Then the paying account is made an HDFC one.
    const modeOf = async () => {
      const bk = book(await get(SA));
      const sheet = bk.sheet('Bank file');
      const row = (n) => sheet.find((r) => r[2] === `ZZTEST PBF ${n}`);
      const payRows = bk.sheet('Payroll');
      const i = payRows[0].indexOf('Pay Mod');
      const inPay = (n) => payRows.find((r) => r[payRows[0].indexOf('Name')] === `ZZTEST PBF ${n}`)[i];
      return { sheetA: row('A')[4], payA: inPay('A'), all: sheet.slice(1).map((r) => [r[2], r[4], r[6]]) };
    };
    const other = await modeOf();
    Z.check('P1 another bank: Pay Mod N', other.sheetA === 'N' && other.payA === 'N', other);
    await prisma.bankAccount.update({ where: { id: second }, data: { ifsc: 'hdfc0009999' } });
    const same = await modeOf();
    Z.check('P2 the paying bank itself (HDFC): Pay Mod I, on the upload sheet and the payroll sheet', same.sheetA === 'I' && same.payA === 'I', same);
    Z.check('P3 everybody else keeps N, and nobody without an IFSC gets I', same.all.every(([, mode, ifsc]) => mode === (String(ifsc).startsWith('HDFC') ? 'I' : 'N')), same.all);

    // THE SEPARATE .xls (founder 2026-12-11)
    const bank = (token, q = '') => Z.call('GET', `/api/payroll/runs/${MONTH}/bank-file${q}`, token);
    const f = await bank(SA);
    Z.check('C1 Super Admin gets an old-style Excel (.xls)', f.status === 200 && f.buf.slice(0, 4).toString('hex') === 'd0cf11e0', [f.status, f.text.slice(0, 160)]);
    const wb = XLSX.read(f.buf, { type: 'buffer', cellNF: true });
    const aoa = XLSX.utils.sheet_to_json(wb.Sheets.Sheet1, { header: 1, raw: true, defval: '' });
    Z.check('C2 one sheet "Sheet1" with the 21 columns', wb.SheetNames.join() === 'Sheet1' && JSON.stringify(aoa[0]) === JSON.stringify(UPLOAD), [wb.SheetNames, aoa[0]]);
    const mine = (n) => aoa.find((r) => r[2] === `ZZTEST PBF ${n}`);
    Z.check('C3 a 16-digit account stays text with every digit', mine('A')[1] === ACC, mine('A')[1]);
    Z.check('C4 a leading zero stays', mine('E')[1] === '001234567890', mine('E')[1]);
    Z.check('C5 amount is a number, date written 31-Aug-2031, IFSC tidied, remarks', mine('A')[3] === 21919.5 && mine('A')[5] === '31-Aug-2031' && mine('A')[6] === 'HDFC0000364' && mine('A')[20] === 'Salary', mine('A'));
    Z.check('C6 zero and Paid records are not in it', !mine('C') && !mine('D'), aoa.map((r) => r[2]));
    const only = await bank(SA, '?date=2031-08-31');
    Z.check('C7 one salary date: the file is named after it', only.status === 200 && XLSX.read(only.buf, { type: 'buffer' }).SheetNames.length === 1, only.status);
    Z.check('C8 a date nobody is paid on is said, not an empty file', (await bank(SA, '?date=2031-01-01')).status === 404);
    for (const role of ['HR', 'MANAGER']) {
      const r = await bank(await login(role, `bank-${role.toLowerCase()}`));
      Z.check(`C9 ${role} cannot get the bank file`, r.status === 403 && !r.text.includes(ACC), [r.status, r.text.slice(0, 120)]);
    }
    Z.check('C10 the download is in the audit trail', (await prisma.auditLog.count({ where: { action: 'Payroll bank file downloaded', toValue: { startsWith: MONTH } } })) >= 2);

    await prisma.appSetting.update({ where: { key: 'payroll.salaryDates' }, data: { value: JSON.stringify({ on: false, from: '2026-11' }) } });
    y = book(await get(SA));
    Z.check('B20 salary-date rule off: Date left empty, the rest still there', y.sheet('Bank file')[1][5] === '' && y.sheet('Bank file')[1][1] === ACC, y.sheet('Bank file')[1].slice(0, 7));
  } catch (err) { Z.fail += 1; console.log('FAIL  crashed', err && err.stack ? err.stack.slice(0, 900) : err); } finally {
    const back = async (key, row) => {
      await prisma.appSetting.deleteMany({ where: { key } });
      if (row) await prisma.appSetting.create({ data: row });
    };
    try {
      await back('payroll.salaryDates', kept.rule);
      await back('payroll.bankFile', kept.pick);
      await prisma.bankAccount.deleteMany({ where: { bank: { startsWith: 'ZZTEST PBF' } } });
      if (kept.active) await prisma.bankAccount.updateMany({ where: { id: { in: kept.active } }, data: { active: true } });
    } catch (e) { console.log('restore problem', String(e.message).slice(0, 200)); }
    await Z.cleanup([
      (p) => p.employeePayrollRun.deleteMany({ where: { month: MONTH, employeeId: { in: Z.made.emps } } }),
      (p) => p.auditLog.deleteMany({ where: { action: { startsWith: 'Payroll exported' }, toValue: { startsWith: `${MONTH} -` } } }),
      (p) => p.auditLog.deleteMany({ where: { action: 'Payroll bank file downloaded', toValue: { startsWith: MONTH } } }),
    ]).catch((e) => console.log('cleanup problem', String(e.message).slice(0, 160)));
    console.log(`\n${Z.pass} passed, ${Z.fail} failed`);
    await Z.prisma.$disconnect();
    process.exit(Z.fail ? 1 : 0);
  }
})();
