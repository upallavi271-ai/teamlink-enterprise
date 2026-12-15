// PF CHARGES THE COMPANY PAYS on top of its own PF share (founder 2026-12-15: "PF admin + EDLI ni payroll employer cost lo cherchu"):
//   PF admin charges  0.5% of PF wages, at least Rs 500 a month for the whole company
//   EDLI insurance    0.5% of PF wages
// Neither is cut from anybody's salary or is part of a salary structure; they are only added to what the company pays.
// PF wages are read back from the employer share (12% of wages), so the PF limit and loss of pay are already in them.
const EMPLOYER_PF_PCT = 12;
const ADMIN_PCT = 0.5;
const EDLI_PCT = 0.5;
const ADMIN_MIN = 500;

const NONE = Object.freeze({ wages: 0, admin: 0, edli: 0, total: 0 });

// rows: ONE month's records, the employer PF under `key`. minimum: false for part of the company (one person, one department),
// because the Rs 500 is for the company's month as a whole.
function ofMonth(rows, { key = 'pfEmployer', minimum = true } = {}) {
  const share = (rows || []).reduce((n, r) => n + (Number(r[key]) || 0), 0);
  if (!(share > 0)) return { ...NONE };
  const wages = Math.round((share * 100) / EMPLOYER_PF_PCT);
  const raw = Math.round((wages * ADMIN_PCT) / 100);
  const admin = minimum ? Math.max(ADMIN_MIN, raw) : raw;
  const edli = Math.round((wages * EDLI_PCT) / 100);
  return { wages, admin, edli, total: admin + edli };
}

// Records of several months (each with `month`): every month on its own, then added up.
function ofMonths(rows, opts) {
  const by = new Map();
  (rows || []).forEach((r) => { if (!by.has(r.month)) by.set(r.month, []); by.get(r.month).push(r); });
  return [...by.values()].reduce((t, list) => {
    const m = ofMonth(list, opts);
    return { wages: t.wages + m.wages, admin: t.admin + m.admin, edli: t.edli + m.edli, total: t.total + m.total };
  }, { ...NONE });
}

module.exports = { ofMonth, ofMonths, EMPLOYER_PF_PCT, ADMIN_PCT, EDLI_PCT, ADMIN_MIN };
