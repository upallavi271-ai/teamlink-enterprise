// ---------------------------------------------------------------------------
// SALARY STRUCTURE RULES — the one place a CTC becomes pay components.
//
// The rules are the user's Standard Package (2026-09-25):
//
//   Basic             = basicPctOfCtc % of the MONTHLY CTC            (40%)
//   HRA               = hraPctOfBasic % of Basic                      (40%)
//   Bonus             = a fixed monthly amount, bonusFixedMonthly     (₹1,000)
//   Employer PF       = employerPfPctOfBasic % of Basic (monthly cap) (12%)
//   Gratuity          = gratuityPctOfBasic % of Basic, rounded        (4.81%)
//   Special Allowance = CTC − (Basic + HRA + Bonus + Employer PF + Gratuity + company ESI)
//                       (the company ESI, 3.25%, is inside the CTC when ESI applies: since 2026-12-15)
//   Gross             = Basic + HRA + Bonus + Special Allowance
//   Employee PF       = employeePfPctOfBasic % of Basic (monthly cap) (12%)
//   PT                = the professional-tax slab below, on Gross
//   Total Deductions  = Employee PF + PT;   Net = Gross − Total Deductions
//
// Every figure is a whole rupee, and Special Allowance is computed LAST from
// the rounded pieces, so it absorbs the rounding and Gross + Employer PF +
// Gratuity is exactly the monthly CTC.
//
// Monthly CTC 25,000 → Basic 10,000 · HRA 4,000 · Bonus 1,000 · Special 8,319 ·
// Gross 23,319 · PF 1,200 · PT 200 · Deductions 1,400 · Net 21,919 ·
// Employer PF 1,200 · Gratuity 481 · CTC 25,000.
//
// The percentages, PF caps and the bonus live on HrConfig (Payroll → Salary
// Structure → CTC Split Configuration). The PT slab lives HERE, below.
// ---------------------------------------------------------------------------

// Professional tax — Telangana slab, on monthly gross. Checked top down: the
// first row whose `above` the gross exceeds wins. THE ONLY copy of the slab.
const PT_SLAB = [
  { above: 20000, tax: 200 }, // gross > 20,000
  { above: 15000, tax: 150 }, // 15,001 – 20,000
  { above: 0, tax: 0 }, // up to 15,000
];
const PT_STATE = 'Telangana';

function professionalTaxFor(gross) {
  const g = Number(gross) || 0;
  const row = PT_SLAB.find((r) => g > r.above);
  return row ? row.tax : 0;
}

// Used when there is no HrConfig row, and for any column a row leaves null.
const DEFAULT_RULES = {
  basicPctOfCtc: 40,
  hraPctOfBasic: 40,
  bonusFixedMonthly: 1000,
  employeePfPctOfBasic: 12,
  employerPfPctOfBasic: 12,
  employeePfMonthlyCap: 1800,
  employerPfMonthlyCap: 1800,
  gratuityPctOfBasic: 4.81,
};

function num(v, fallback) {
  const n = Number(v);
  return v == null || v === '' || Number.isNaN(n) ? fallback : n;
}

function rulesFrom(cfg = {}) {
  const out = {};
  Object.keys(DEFAULT_RULES).forEach((k) => { out[k] = num(cfg[k], DEFAULT_RULES[k]); });
  return out;
}

// A cap of 0 (or less) means "no cap".
function capped(value, cap) {
  return cap > 0 ? Math.min(value, cap) : value;
}

// THE COMPANY ESI IS PART OF THE CTC (founder 2026-12-15: a cost to the company above the CTC is a mistake). The CTC minus company PF
// and gratuity is `gross0`; when ESI applies (same test as before: gross0 within the ESI ceiling, or the person's own Yes / No) the
// gross is lowered so that gross + company ESI = gross0, with the ESI worked out on the lowered gross, rounded up like ESIC does.
function esiInsideCtc(gross0, cfg, esiApplicable) {
  const enabled = cfg ? cfg.esiEnabled !== false : true;
  const ceiling = Number(cfg && cfg.esiGrossCeiling != null ? cfg.esiGrossCeiling : 21000);
  const on = esiApplicable === true || esiApplicable === false ? esiApplicable : (enabled && gross0 > 0 && gross0 <= ceiling);
  if (!on || !(gross0 > 0)) return { gross: gross0, esiEmployer: 0 };
  const rPct = Number(cfg && cfg.esiEmployerPct != null ? cfg.esiEmployerPct : 3.25);
  const er = (g) => Math.ceil(Math.round(g * rPct) / 100);
  let x = Math.floor(gross0 / (1 + rPct / 100));
  while (x + er(x) < gross0 && x + 1 + er(x + 1) <= gross0) x += 1;
  while (x > 0 && x + er(x) > gross0) x -= 1;
  return { gross: x, esiEmployer: er(x) };
}

// What the pieces of a stored salary add up to as a monthly CTC: gross + company PF + gratuity, and the company ESI too when the
// record has it inside its CTC (it then reaches the CTC to within a rupee). Records from before 2026-12-15 keep the ESI outside.
function ctcSum({ monthlyCtc, gross, employerPf, gratuity, esiEmployer }) {
  const base = (Number(gross) || 0) + (Number(employerPf) || 0) + (Number(gratuity) || 0);
  const esi = Number(esiEmployer) || 0;
  const m = Number(monthlyCtc) || 0;
  return esi > 0 && m > 0 && Math.abs(base + esi - m) <= 1 ? m : base;
}

// monthlyCtc → the full structure. `opts.bonus` overrides the configured bonus
// for this one computation (the reference card's Bonus field). `opts.esiApplicable`
// is the person's own ESI Yes / No (null or absent = automatic).
function computeStructure(monthlyCtc, cfg, opts = {}) {
  const r = rulesFrom(cfg);
  const ctc = Math.max(0, Math.round(Number(monthlyCtc) || 0));
  const basic = Math.round(ctc * (r.basicPctOfCtc / 100));
  const hra = Math.round(basic * (r.hraPctOfBasic / 100));
  const bonus = Math.round(num(opts.bonus, r.bonusFixedMonthly));
  const employerPf = Math.round(capped(basic * (r.employerPfPctOfBasic / 100), r.employerPfMonthlyCap));
  const gratuity = Math.round(basic * (r.gratuityPctOfBasic / 100));
  const inside = esiInsideCtc(ctc - employerPf - gratuity, cfg, opts.esiApplicable);
  const special = inside.gross - (basic + hra + bonus);
  const esiEmployer = inside.esiEmployer;
  const gross = basic + hra + bonus + special;
  const employeePf = Math.round(capped(basic * (r.employeePfPctOfBasic / 100), r.employeePfMonthlyCap));
  const professionalTax = professionalTaxFor(gross);
  const deductions = employeePf + professionalTax;
  const net = gross - deductions;
  return {
    monthlyCtc: ctc,
    annualCtc: ctc * 12,
    basic, hra, bonus, special, gross,
    employeePf, professionalTax, deductions, net,
    employerPf, gratuity, esiEmployer,
    ctcCheck: ctcSum({ monthlyCtc: ctc, gross, employerPf, gratuity, esiEmployer }), // the ESI rounds up, so a rupee can stay unspent: still the CTC
    // A CTC too small to carry the fixed pieces leaves Special negative; the
    // screens show it rather than silently inventing money.
    valid: special >= 0,
  };
}

// The same shape, read back from a stored SalaryStructure row (which may carry
// HR's overrides). Totals are always recomputed from the stored pieces.
function structureFromRow(ss) {
  const basic = Number(ss.basic) || 0;
  const hra = Number(ss.hra) || 0;
  const bonus = Number(ss.bonus) || 0;
  const special = Number(ss.specialAllowance) || 0;
  const employerPf = Number(ss.employerPf) || 0;
  const gratuity = Number(ss.gratuity) || 0;
  const employeePf = Number(ss.employeePf) || 0;
  const professionalTax = Number(ss.professionalTax) || 0;
  const gross = basic + hra + bonus + special;
  const deductions = employeePf + professionalTax;
  const monthlyCtc = Math.round((Number(ss.ctc) || 0) / 12);
  return {
    monthlyCtc,
    annualCtc: Number(ss.ctc) || 0,
    basic, hra, bonus, special, gross,
    employeePf, professionalTax, deductions, net: gross - deductions,
    employerPf, gratuity, esiEmployer: Number(ss.esiEmployer) || 0,
    ctcCheck: ctcSum({ monthlyCtc, gross, employerPf, gratuity, esiEmployer: ss.esiEmployer }),
    valid: special >= 0,
  };
}

module.exports = {
  PT_SLAB, PT_STATE, DEFAULT_RULES, professionalTaxFor, computeStructure, structureFromRow, rulesFrom, ctcSum, esiInsideCtc,
};
