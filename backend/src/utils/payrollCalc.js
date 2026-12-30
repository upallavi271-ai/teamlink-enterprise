// ---------------------------------------------------------------------------
// PAYROLL CALC — the ONE place the edit screen's money is worked out (user spec
// 2026-10-13, item 5 "Edit and Recalculate"). A PURE function: calc(components,
// rules) -> every figure. The browser editor runs a COPY of the block below for
// its live "Before -> After" preview; the server runs this one on Save and REJECTS
// totals that do not match (never trusts the client).
//
// KEEP IN SYNC: frontend/src/utils/payrollCalc.js holds the same block between the
// BEGIN / END markers; backend/scripts/payroll-calc-test.js fails when they differ.
// Edit THIS file, then copy the block over.
//
// The formulas are exactly the payroll engine's (utils/payrollEngine.js computeEntry),
// whole rupees (Math.round), so an unedited record recalculates to itself:
//
//   baseGross       Basic + HRA + Bonus + Special + Conveyance   (or the Stipend)
//   perDay          baseGross / workingDays
//   LOP amount      round(baseGross x LOP days / working days)
//   grossPay        baseGross + Incentive + Other earnings (arrears + added rows)
//   earnedGross     grossPay - LOP amount
//   PF employee     full-month PF x (working - LOP)/working   (full PF = % of Basic, capped,
//                   or the structure's own figure while Basic is untouched)
//   ESI employee    ceil(round(earnedGross x 0.75)/100) when baseGross <= ESI ceiling
//   Prof. tax       Telangana slab on earnedGross (min the structure's own PT while gross untouched)
//   TDS             the structure's figure, else policy % of earnedGross; never above what is left
//   Other deduct.   Other + Loan/Advance + added rows (typed)
//   totalDeductions PF + ESI + PT + TDS + LOP + other
//   netPay          grossPay - totalDeductions
//   CTC (the month) earnedGross + employer PF + employer ESI + gratuity
//
// A line in `manual` ("I will type this deduction myself") keeps the typed value on
// every recalculation instead of the rule.
//
// PAY REGISTER MODE (rules.register, founder 2026-10-28, utils/payrollRegister.js): from the month the
// register rules start, amounts are in PAISE and follow the team's Excel Pay Register:
//   earned part     round2(full-month part x paid days / working days) for Basic, HRA, Conveyance, Special, Bonus
//   LOP amount      full gross - the sum of the earned parts (stipend: round2(stipend x paid / working))
//   PF employee     rules.pf.rule: PCT -> round2(earned Basic x pct%), FIXED -> the amount (LOP does not reduce it);
//                   no rule -> the full-month PF x paid-day ratio (paise)
//   ESI employee    ceil(earned gross x 0.75%) when the full gross <= the ESI ceiling; never on a stipend
//   Prof. tax       the slab on earned gross, NOT capped by the structure's stored PT
// ---------------------------------------------------------------------------
// ---- BEGIN SHARED ----
const PAYROLL_CALC_AUTO = ['lopDeduction', 'pfEmployee', 'esiEmployee', 'professionalTax', 'tds', 'pfEmployer', 'esiEmployer', 'gratuity'];
const PAYROLL_CALC_LIMIT = 10000000;

function pcR0(n) { return Math.round(Number(n) || 0); }
function pcNn(n) { return Math.max(0, pcR0(n)); }
function pcSum(list) { return (list || []).reduce((a, x) => a + pcNn(x), 0); }
// paise (Excel ROUND(x, 2)) for the pay-register mode
function pcR2(n) { const x = Number(n) || 0; const s = x < 0 ? -1 : 1; return (s * Math.round(Math.abs(x) * 100 + 1e-6)) / 100; }
function pcNn2(n) { return Math.max(0, pcR2(n)); }
function pcSum2(list) { return pcR2((list || []).reduce((a, x) => a + pcNn2(x), 0)); }
function pcCeil(n) { return Math.ceil(Number((Number(n) || 0).toFixed(6))); }
function pcCap(value, cap) { return Number(cap) > 0 ? Math.min(value, Number(cap)) : value; }
// The part of a month's salary that is paid. Without rules.dayBasis: paid days / working days. With it (30, the Leave Policy of
// 16 Dec 2026): each LOP day is 1/30; rules.partialMonth (joined / left inside the month) pays 1/30 for each day that counts.
function pcShare(workingDays, daysLop, rules) {
  const wd = Number(workingDays) || 0;
  const lop = Math.max(0, Number(daysLop) || 0);
  const basis = Number(rules && rules.dayBasis) || 0;
  if (!basis) return wd > 0 ? (wd - lop) / wd : 1;
  if (wd > 0 && lop >= wd) return 0;
  return (rules.partialMonth ? Math.min(basis, Math.max(0, wd - lop)) : basis - Math.min(basis, lop)) / basis;
}
// PF AT THE LIMIT (founder 2026-11-27): Basic x pct% reaches the monthly cap (Basic Rs 25,000 and above at 12% / Rs 3,000)
function pcPfAtLimit(basic, full, pct, cap) { return Number(cap) > 0 && Number(full) >= Number(cap) && (Number(basic) * (Number(pct) || 0)) / 100 >= Number(cap); }
// PF ON THE EARNED BASIC (founder 2026-12-28, rules.pf.onEarnedBasic): IF(earned Basic >= 25,000, 3,000, earned Basic x 12%), and the company's
// PF comes out of the earned "gross + company PF", so what is left after Basic and HRA is the Special allowance. -> the PF, not yet rounded
function pcEarnedPf(basic, ratio, pct, cap) { return pcCap(((Number(basic) || 0) * ratio * (Number(pct) || 0)) / 100, cap); }
// ...and the loss of pay that goes with it: full gross - (round((gross + full company PF) x paid part - company PF)).
function pcSheetLop(baseGross, ratio, erFull, erPf) { return Math.max(0, baseGross - Math.max(0, Math.round((baseGross + erFull) * ratio - erPf))); }
function pcSlab(slab, g) {
  const gross = Number(g) || 0;
  const row = (slab || []).find((r) => gross > r.above);
  return row ? row.tax : 0;
}

function payrollCalc(c, rules) {
  const R = rules || {};
  if (R.register) return payrollCalcRegister(c, R);
  const manual = c.manual || {};
  const stipend = R.payMode === 'Stipend';
  const workingDays = Math.max(0, Number(c.workingDays) || 0);
  const daysLop = Math.max(0, Math.min(workingDays, Number(c.daysLop) || 0));
  const ratio = pcShare(workingDays, daysLop, R);

  const basic = stipend ? 0 : pcNn(c.basic);
  const hra = stipend ? 0 : pcNn(c.hra);
  const bonus = stipend ? 0 : pcNn(c.bonus);
  const specialAllowance = stipend ? 0 : pcNn(c.specialAllowance);
  const conveyance = stipend ? 0 : pcNn(c.conveyance);
  const baseGross = stipend ? pcNn(c.stipend) : basic + hra + bonus + specialAllowance + conveyance;
  const perDay = R.dayBasis ? baseGross / R.dayBasis : (workingDays > 0 ? baseGross / workingDays : 0);
  const pf = R.pf || {};
  const onEarned = !stipend && !!pf.onEarnedBasic;
  const erOn = onEarned && pcNn(pf.employerFull) > 0; // a salary with no PF stays without PF
  const erFullOnBasic = erOn ? pcR0(pcEarnedPf(basic, 1, pf.erPct, pf.erCap)) : 0;
  const erEarned = erOn ? pcEarnedPf(basic, ratio, pf.erPct, pf.erCap) : 0;
  // PF and gratuity of a new joiner's held days, paid with this month: on top of this month's own (utils/payrollJoiners.js)
  const carried = R.carried || {};
  const lopAuto = erOn ? pcSheetLop(baseGross, ratio, erFullOnBasic, manual.pfEmployer ? pcNn(c.pfEmployer) - pcNn(carried.pfEmployer) : erEarned)
    : R.dayBasis ? pcR0(baseGross * (1 - ratio)) : (workingDays > 0 ? pcR0((baseGross * daysLop) / workingDays) : 0);
  const lopDeduction = manual.lopDeduction ? pcNn(c.lopDeduction) : lopAuto;

  const incentive = pcNn(c.incentive);
  const arrears = pcNn(c.arrears) + pcSum(c.extraEarn); // "Other earnings" column
  const grossPay = baseGross + incentive + arrears;
  const earnedGross = grossPay - lopDeduction;

  // Provident fund + gratuity: the structure's own full-month figure while Basic is untouched,
  // otherwise the configured % of Basic (monthly cap), then x the paid-day ratio.
  const basicSame = pf.basicRef === undefined || pf.basicRef === null || basic === pcR0(pf.basicRef);
  const empFull = basicSame ? pcNn(pf.employeeFull) : pcR0(pcCap((basic * (Number(pf.empPct) || 0)) / 100, pf.empCap));
  const erFull = basicSame ? pcNn(pf.employerFull) : pcR0(pcCap((basic * (Number(pf.erPct) || 0)) / 100, pf.erCap));
  const gratFull = basicSame ? pcNn(pf.gratuityFull) : pcR0((basic * (Number(pf.gratuityPct) || 0)) / 100);
  // PF at the limit (rules.pf.fixedAtLimit): the structure's PF is not reduced for unpaid days; no paid day = no PF.
  const pfShare = (full, pct, cap) => (pf.fixedAtLimit && pcPfAtLimit(basic, full, pct, cap) ? (ratio > 0 ? full : 0) : pcR0(full * ratio));
  const empAuto = onEarned ? (empFull > 0 ? pcR0(pcEarnedPf(basic, ratio, pf.empPct, pf.empCap)) : 0) : pfShare(empFull, pf.empPct, pf.empCap);
  const pfEmployee = manual.pfEmployee ? pcNn(c.pfEmployee) : (stipend ? 0 : Math.min(empAuto, pcNn(earnedGross))) + pcNn(carried.pfEmployee);
  const pfEmployer = manual.pfEmployer ? pcNn(c.pfEmployer) : (stipend ? 0 : onEarned ? pcR0(erEarned) : pfShare(erFull, pf.erPct, pf.erCap)) + pcNn(carried.pfEmployer);
  const gratuity = manual.gratuity ? pcNn(c.gratuity) : (stipend ? 0 : pcR0(gratFull * ratio)) + pcNn(carried.gratuity);

  // ESI: decided on the full-month base gross, charged on what was earned.
  const esi = R.esi || {};
  const ceiling = esi.ceiling === undefined || esi.ceiling === null ? 21000 : Number(esi.ceiling);
  const eligible = esi.applicable === true || esi.applicable === false
    ? esi.applicable
    : (esi.enabled !== false && baseGross > 0 && baseGross <= ceiling);
  const ePct = esi.empPct === undefined || esi.empPct === null ? 0.75 : Number(esi.empPct);
  const rPct = esi.erPct === undefined || esi.erPct === null ? 3.25 : Number(esi.erPct);
  const esiOn = eligible && earnedGross > 0;
  const esiEmployee = manual.esiEmployee ? pcNn(c.esiEmployee) : (esiOn ? Math.ceil(Math.round(earnedGross * ePct) / 100) : 0);
  const esiEmployer = manual.esiEmployer ? pcNn(c.esiEmployer) : (esiOn ? Math.ceil(Math.round(earnedGross * rPct) / 100) : 0);

  // Professional tax: the slab on what was earned (never above the structure's own PT while the gross is untouched).
  const pt = R.pt || {};
  const ptSame = pt.baseGrossRef === undefined || pt.baseGrossRef === null || baseGross === pcR0(pt.baseGrossRef);
  const ptSlab = pcSlab(pt.slab, earnedGross);
  const ptAuto = stipend ? 0 : (ptSame && pt.versionMax !== undefined && pt.versionMax !== null ? Math.min(pcNn(pt.versionMax), ptSlab) : ptSlab);
  const professionalTax = manual.professionalTax ? pcNn(c.professionalTax) : ptAuto;

  // TDS: never more than what is left after PF, ESI and PT.
  const tdsR = R.tds || {};
  const statutory = pfEmployee + esiEmployee + professionalTax;
  const room = Math.max(0, earnedGross - statutory);
  const want = tdsR.fixed !== undefined && tdsR.fixed !== null
    ? pcR0(tdsR.fixed)
    : pcR0((earnedGross * (Number(tdsR.pct) || 0)) / 100);
  const tds = manual.tds ? pcNn(c.tds) : Math.min(Math.max(0, want), room);

  const other = pcNn(c.otherDeductions);
  const loan = pcNn(c.loan);
  const otherDeductions = other + loan + pcSum(c.extraDed); // "Other deductions" column
  const totalDeductions = pfEmployee + esiEmployee + professionalTax + tds + lopDeduction + otherDeductions;
  const netPay = grossPay - totalDeductions;
  const ctc = earnedGross + pfEmployer + esiEmployer + gratuity;
  return {
    workingDays, daysLop, ratio, perDay, baseGross,
    basic, hra, bonus, specialAllowance, conveyance, incentive, arrears,
    grossPay, lopDeduction, earnedGross,
    pfEmployee, esiEmployee, professionalTax, tds, otherDeductions, totalDeductions, netPay,
    pfEmployer, esiEmployer, gratuity, ctc,
    negativeNet: netPay < 0,
  };
}

// The pay-register mode (see the header): the same inputs and outputs, in paise.
function payrollCalcRegister(c, R) {
  const manual = c.manual || {};
  const stipendMode = R.payMode === 'Stipend';
  const workingDays = Math.max(0, Number(c.workingDays) || 0);
  const daysLop = Math.max(0, Math.min(workingDays, Number(c.daysLop) || 0));
  const ratio = pcShare(workingDays, daysLop, R);
  const earn = (full) => (R.dayBasis ? pcR2(full * ratio) : (workingDays > 0 ? pcR2((full * (workingDays - daysLop)) / workingDays) : full));

  const basic = stipendMode ? 0 : pcNn2(c.basic);
  const hra = stipendMode ? 0 : pcNn2(c.hra);
  const bonus = stipendMode ? 0 : pcNn2(c.bonus);
  const specialAllowance = stipendMode ? 0 : pcNn2(c.specialAllowance);
  const conveyance = stipendMode ? 0 : pcNn2(c.conveyance);
  const stipendFull = stipendMode ? pcNn2(c.stipend) : 0;
  const baseGross = stipendMode ? stipendFull : pcR2(basic + hra + bonus + specialAllowance + conveyance);
  const earnedBasic = earn(basic);
  const earnedBase = stipendMode ? earn(stipendFull) : pcR2(earnedBasic + earn(hra) + earn(bonus) + earn(specialAllowance) + earn(conveyance));
  const perDay = R.dayBasis ? baseGross / R.dayBasis : (workingDays > 0 ? baseGross / workingDays : 0);
  const lopAuto = pcR2(baseGross - earnedBase);
  const lopDeduction = manual.lopDeduction ? pcNn2(c.lopDeduction) : lopAuto;

  const incentive = pcNn2(c.incentive);
  const arrears = pcR2(pcNn2(c.arrears) + pcSum2(c.extraEarn));
  const grossPay = pcR2(baseGross + incentive + arrears);
  const earnedGross = pcR2(grossPay - lopDeduction);

  const pf = R.pf || {};
  const rule = pf.rule || null;
  const basicSame = pf.basicRef === undefined || pf.basicRef === null || basic === pcR2(pf.basicRef);
  const empFull = basicSame ? pcNn2(pf.employeeFull) : pcR2(pcCap((basic * (Number(pf.empPct) || 0)) / 100, pf.empCap));
  const erFull = basicSame ? pcNn2(pf.employerFull) : pcR2(pcCap((basic * (Number(pf.erPct) || 0)) / 100, pf.erCap));
  const gratFull = basicSame ? pcNn2(pf.gratuityFull) : pcR2((basic * (Number(pf.gratuityPct) || 0)) / 100);
  let pfRuleAmt;
  if (stipendMode || earnedBase <= 0) pfRuleAmt = 0;
  else if (rule && rule.mode === 'PCT') pfRuleAmt = pcR2((earnedBasic * (Number(rule.pct) || 0)) / 100);
  else if (rule && rule.mode === 'FIXED') pfRuleAmt = pcNn2(rule.amount);
  else pfRuleAmt = pcR2(empFull * ratio);
  const pfEmployee = manual.pfEmployee ? pcNn2(c.pfEmployee) : pfRuleAmt;
  const pfEmployer = manual.pfEmployer ? pcNn2(c.pfEmployer) : (stipendMode ? 0 : pcR2(erFull * ratio));
  const gratuity = manual.gratuity ? pcNn2(c.gratuity) : (stipendMode ? 0 : pcR2(gratFull * ratio));

  const esi = R.esi || {};
  const ceiling = esi.ceiling === undefined || esi.ceiling === null ? 21000 : Number(esi.ceiling);
  const eligible = esi.applicable === true || esi.applicable === false
    ? esi.applicable
    : (esi.enabled !== false && baseGross > 0 && baseGross <= ceiling);
  const ePct = esi.empPct === undefined || esi.empPct === null ? 0.75 : Number(esi.empPct);
  const rPct = esi.erPct === undefined || esi.erPct === null ? 3.25 : Number(esi.erPct);
  const esiOn = !stipendMode && eligible && earnedGross > 0;
  const esiEmployee = manual.esiEmployee ? pcNn2(c.esiEmployee) : (esiOn ? pcCeil((earnedGross * ePct) / 100) : 0);
  const esiEmployer = manual.esiEmployer ? pcNn2(c.esiEmployer) : (esiOn ? pcCeil((earnedGross * rPct) / 100) : 0);

  const pt = R.pt || {};
  const ptAuto = stipendMode ? 0 : pcSlab(pt.slab, earnedGross);
  const professionalTax = manual.professionalTax ? pcNn2(c.professionalTax) : ptAuto;

  const tdsR = R.tds || {};
  const statutory = pcR2(pfEmployee + esiEmployee + professionalTax);
  const room = Math.max(0, pcR2(earnedGross - statutory));
  const want = tdsR.fixed !== undefined && tdsR.fixed !== null
    ? pcR2(tdsR.fixed)
    : pcR2((earnedGross * (Number(tdsR.pct) || 0)) / 100);
  const tds = manual.tds ? pcNn2(c.tds) : Math.min(Math.max(0, want), room);

  const otherDeductions = pcR2(pcNn2(c.otherDeductions) + pcNn2(c.loan) + pcSum2(c.extraDed));
  const totalDeductions = pcR2(pfEmployee + esiEmployee + professionalTax + tds + lopDeduction + otherDeductions);
  const netPay = pcR2(grossPay - totalDeductions);
  const ctc = pcR2(earnedGross + pfEmployer + esiEmployer + gratuity);
  return {
    workingDays, daysLop, ratio, perDay, baseGross,
    basic, hra, bonus, specialAllowance, conveyance, incentive, arrears,
    grossPay, lopDeduction, earnedGross,
    pfEmployee, esiEmployee, professionalTax, tds, otherDeductions, totalDeductions, netPay,
    pfEmployer, esiEmployer, gratuity, ctc,
    negativeNet: netPay < 0,
  };
}

// Plain-words problems with a set of components; [] = fine.
function payrollCalcProblems(c, res, opts) {
  const o = opts || {};
  const out = [];
  const wd = Number(c.workingDays);
  const lop = Number(c.daysLop);
  if (!Number.isFinite(wd) || wd < 1 || wd > 31) out.push({ field: 'workingDays', message: 'Working days must be between 1 and 31.' });
  if (!Number.isFinite(lop) || lop < 0 || (Number.isFinite(wd) && lop > wd)) out.push({ field: 'daysLop', message: 'LOP days must be between 0 and the working days.' });
  if (Number.isFinite(lop) && (lop * 2) % 1) out.push({ field: 'daysLop', message: 'Days are whole or half days.' });
  if (Number.isFinite(wd) && (wd * 2) % 1) out.push({ field: 'workingDays', message: 'Days are whole or half days.' });
  const money = ['basic', 'hra', 'bonus', 'specialAllowance', 'conveyance', 'incentive', 'arrears', 'stipend', 'loan', 'otherDeductions',
    'pfEmployee', 'esiEmployee', 'professionalTax', 'tds', 'pfEmployer', 'esiEmployer', 'gratuity', 'lopDeduction'];
  money.forEach((k) => {
    if (c[k] === undefined || c[k] === null || c[k] === '') return;
    const n = Number(c[k]);
    if (!Number.isFinite(n)) out.push({ field: k, message: 'Type a number.' });
    else if (n < 0) out.push({ field: k, message: 'An amount cannot be below 0.' });
    else if (n > PAYROLL_CALC_LIMIT) out.push({ field: k, message: 'That amount is too large.' });
  });
  ['extraEarn', 'extraDed'].forEach((k) => {
    (c[k] || []).forEach((x) => {
      const n = Number(x);
      if (!Number.isFinite(n) || n < 0 || n > PAYROLL_CALC_LIMIT) out.push({ field: k, message: 'Every added line needs an amount from 0 up.' });
    });
  });
  Object.keys(c.manual || {}).forEach((k) => {
    if (c.manual[k] && PAYROLL_CALC_AUTO.indexOf(k) < 0) out.push({ field: k, message: 'That line cannot be typed by hand.' });
  });
  if (res && res.earnedGross < 0) out.push({ field: 'lopDeduction', message: 'The loss-of-pay amount is more than the gross pay.' });
  if (res && res.netPay < 0 && !o.allowNegativeReason) out.push({ field: 'netPay', message: 'Net pay would be below 0. Reduce a deduction, or tick "Allow negative net pay" and say why.' });
  return out;
}
// ---- END SHARED ----

module.exports = { payrollCalc, payrollCalcProblems, PAYROLL_CALC_AUTO, PAYROLL_CALC_LIMIT, pcR2, pcPfAtLimit, pcShare, pcEarnedPf, pcSheetLop };
