// Payslip wording (founder 2026-12-16: "payslip lo LOP ani mention cheyaku"). Whatever is opened from a payslip says
// "unpaid days" instead of "LOP" / "loss of pay"; the payroll desk screens keep "LOP". Words only - no number changes.

const oneOrMany = (n) => (Number(n) === 1 ? 'unpaid day' : 'unpaid days');

export function plainWords(text) {
  return String(text)
    .replace(/loss[ -]of[ -]pay/gi, 'unpaid')
    .replace(/before (any )?LOP( is cut)?/g, 'before any pay is cut')
    .replace(/\bcut as LOP\b/g, 'unpaid')
    .replace(/\bas LOP\b/g, 'as unpaid')
    .replace(/\bLOP(?= day)/g, 'unpaid') // "2 LOP days", "1 LOP day(s)"
    .replace(/(\d+(?:\.\d+)?) LOP\b/g, (m, n) => `${n} ${oneOrMany(n)}`) // "Absent: no leave applied: 2 LOP"
    .replace(/\bLOP\b/g, 'unpaid days');
}

// Fields that hold what a person typed (a leave reason, an approver's note) or a name: left exactly as typed.
const TYPED = new Set(['reason', 'note', 'decisionNote', 'cancelReason', 'name', 'by', 'decidedBy', 'cancelledBy', 'appliedBy', 'waitingFor', 'who', 'type', 'code']);

// The server's answer for the dates window, with its own sentences reworded.
export function plainData(value, key = '') {
  if (typeof value === 'string') return TYPED.has(key) ? value : plainWords(value);
  if (Array.isArray(value)) return value.map((x) => plainData(x, key));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, x]) => [k, plainData(x, k)]));
  return value;
}
