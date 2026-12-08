// ---------------------------------------------------------------------------
// WHAT A CLIENT OWES FOR A JOINING, BY ITS OWN AGREEMENT (founder 2026-12-08: "andharki same vundavu, agreement lo terms & conditions.
// agreements ni base cheskoni calculate avvali. be careful"). Read only: nothing here writes.
//
//   termsOf(client, creditDays, stage)  the agreement's own terms as the client record holds them: fee rule, GST, TDS, payment, replacement,
//                                    and signed: true only for a Signed / Active agreement (a Draft's terms are only typed on the record),
//                                    and the agreement's written notes (commercial notes / replacement terms / special terms)
//   noteConflicts(client)            where the written notes say something else than the fields the sums use (a fee %, "20 days of
//                                    salary", "Replacement: 2 Months" / "No") - shown so somebody checks; the sums never guess from words
//   expectedFor(client, ctc, slabs)  salary x the agreement's fee (atsFlowConfig.feeFor - the rule that raises the invoice), + GST,
//                                    - TDS (invoiceTax.calcTax, the same sums; TDS only when the client is marked "TDS: Yes", as invoices are raised)
//   checkInvoice(inv, expected, ctcNow)  line by line, where a raised invoice differs from its agreement today: fee %, salary, GST, TDS
//   replacementOf(client, joinDay)   the last day of free replacement after the joining day ("30 Days", "3 Months", "1.5 Months")
// ---------------------------------------------------------------------------
const FC = require('./atsFlowConfig');
const TAX = require('./invoiceTax');

const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const ONE_MONTH = 8.33;
const pct = (n) => `${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

function sums(fee, gstPercent, tdsPercent) {
  const t = TAX.calcTax({ base: fee, gstType: Number(gstPercent) > 0 ? 'CGST_SGST' : 'NONE', gstPercent, tdsPercent, tdsBase: 'base' });
  return { fee: t.base, gstPercent: t.gstPercent, gst: t.gst, gross: r2(t.base + t.gst), tdsPercent: Number(tdsPercent) || 0, tds: t.tds, receive: r2(t.base + t.gst - t.tds) };
}

// a period in words -> days (a month is 30 days); null when no number is in it; 0 for "No"
function periodDays(text) {
  const s = String(text || '').trim();
  if (!s) return null;
  if (/^(no|nil|none)\b/i.test(s)) return 0;
  if (/\bone\s+month\b/i.test(s)) return 30;
  const m = s.match(/(\d+(?:\.\d+)?)\s*-?\s*(day|week|month|year)?/i);
  if (!m) return null;
  const n = Number(m[1]); const unit = (m[2] || 'day').toLowerCase();
  return Math.round(n * ({ day: 1, week: 7, month: 30, year: 365 }[unit]));
}

// "30 Days", "3 Months", "1.5 Months" after the joining day -> { period, until, over }; whole months on the calendar, the rest as days
function replacementOf(client, joinDay, today) {
  const txt = client && client.guaranteePeriod ? String(client.guaranteePeriod).trim() : '';
  if (!txt) return null;
  const m = txt.match(/(\d+(?:\.\d+)?)\s*-?\s*(day|week|month|year)?/i);
  if (/^(no|nil|none)\b/i.test(txt)) return { period: txt, none: true };
  if (!m || !joinDay) return { period: txt };
  const d = new Date(`${String(joinDay).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return { period: txt };
  const n = Number(m[1]); const unit = (m[2] || 'day').toLowerCase();
  if (unit === 'month' || unit === 'year') {
    const months = unit === 'year' ? n * 12 : n;
    const whole = Math.floor(months);
    const day = d.getUTCDate();
    d.setUTCMonth(d.getUTCMonth() + whole);
    if (d.getUTCDate() !== day) d.setUTCDate(0); // 30 Nov + 3 months is 28 Feb, not 2 Mar
    d.setUTCDate(d.getUTCDate() + Math.round((months - whole) * 30));
  } else d.setUTCDate(d.getUTCDate() + Math.round(n * (unit === 'week' ? 7 : 1)));
  const until = d.toISOString().slice(0, 10);
  return { period: txt, until, over: !!today && until < today };
}

// the fee the written notes give, as a % of annual CTC: "Charges: 7.5 +18%GST", "8.33% of annual fixed CTC", "20 days of candidate salary",
// "one month salary" (8.33%). null when the notes name no fee.
function noteFee(text) {
  const s = String(text || '');
  let m = s.match(/(\d+(?:\.\d+)?)\s*days?\s*(?:of\s*)?(?:the\s*)?candidate'?s?\s*salary/i);
  if (m) return { pct: r2((Number(m[1]) / 30) * ONE_MONTH), words: `${m[1]} days of salary` };
  m = s.match(/charges?\s*:\s*(\d+(?:\.\d+)?)\s*(%|\+|of\b)/i) || s.match(/(\d+(?:\.\d+)?)\s*%\s*(?:of\s+(?:the\s+)?(?:annual|candidate|ctc))/i);
  if (m) return { pct: Number(m[1]), words: `${m[1]}%` };
  if (/one\s+month(?:'s)?\s+salary/i.test(s)) return { pct: ONE_MONTH, words: 'one month salary (8.33%)' };
  return null;
}
// the replacement the written notes give: "Replacement: 2 Month", "Replacement: No", "Free replacement within 3 months"
function noteReplacement(client) {
  const notes = String((client && client.commercialNotes) || '');
  const m = notes.match(/replacement\s*:\s*([^|\n]+)/i);
  const txt = m ? m[1].trim() : String((client && client.replacementTerms) || '').trim();
  if (!txt) return null;
  const days = periodDays(txt.replace(/^.*?(?=\b(no|nil|none|one\s+month|\d))/i, ''));
  return days == null ? null : { days, words: txt };
}

function noteConflicts(client) {
  if (!client) return [];
  const out = [];
  const fee = noteFee(`${client.commercialNotes || ''} ${client.specialTerms || ''}`);
  const field = client.agreementFeePercent != null ? Number(client.agreementFeePercent) : null;
  const fixed = ['FIXED', 'PER_CANDIDATE'].includes(client.feeType) && Number(client.feeAmount) > 0;
  if (fee && !fixed && field != null && Math.abs(fee.pct - field) > 0.05) {
    out.push(`The agreement notes say the fee is ${fee.words}, but the fee on the client is ${pct(field)}: check which is right.`);
  }
  const rep = noteReplacement(client);
  const repField = periodDays(client.guaranteePeriod);
  if (rep && repField != null && Math.abs(rep.days - repField) > 1) {
    out.push(`The agreement notes say replacement "${rep.words}", but the client's replacement period is ${client.guaranteePeriod}: check which is right.`);
  }
  return out;
}

// stage = the agreement's step (agreementWorkflow.stageOf / labelOf): only Signed or Active is a signed agreement (founder 2026-12-08, Nova:
// "nova ki asalu agreement ey ledhu kadha?" - a Draft still with the BDE is NOT an agreement; its terms are only typed on the client record)
const SIGNED = ['SIGNED', 'ACTIVE'];
function termsOf(client, creditDays = null, stage = null) {
  if (!client) return null;
  const st = (stage && stage.stage) || String(client.agreementStatus || 'DRAFT').toUpperCase();
  const def = TAX.defaultsFor(client, {}, { gst: 0, tds: 0 });
  const payment = creditDays != null ? `${creditDays} days after invoice (credit period)` : (client.paymentDue || client.paymentTerms || null);
  const notes = [client.commercialNotes, client.replacementTerms && `Replacement: ${client.replacementTerms}`, client.specialTerms && `Special terms: ${client.specialTerms}`]
    .map((x) => String(x || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
  return {
    gst: def.gstPercent > 0 ? `GST ${pct(def.gstPercent)}` : 'No GST',
    tds: def.tdsPercent > 0 ? `TDS ${pct(def.tdsPercent)} deducted by the client` : (/^no$/i.test(String(client.tdsApplicable || '').trim()) ? 'No TDS' : 'TDS not marked on the client (no TDS taken off)'),
    trigger: client.invoiceTrigger || null,
    payment,
    notes: notes ? notes.slice(0, 400) : null,
    conflicts: noteConflicts(client),
    signed: SIGNED.includes(st),
    stage: st,
    stageLabel: (stage && stage.label) || null,
  };
}

function expectedFor(client, ctc, slabs = null) {
  if (!client) return null;
  const f = FC.feeFor(client, ctc, { slabs });
  const def = TAX.defaultsFor(client, {}, { gst: 0, tds: 0 });
  if (f.amount == null) return { ctc: ctc || null, feePercent: f.feePercent, basis: f.basis, waits: true, gstPercent: def.gstPercent, tdsPercent: def.tdsPercent };
  return { ctc: ctc || null, feePercent: f.feePercent, basis: f.basis, ...sums(f.amount, def.gstPercent, def.tdsPercent) };
}

// the invoice as raised (its own saved figures - an invoice is never re-priced). The fee % is ALWAYS given (founder 2026-12-08: "8.33 ahh entha
// aneydhi kuda clear ga visible avvali"): the invoice's own %, else what its fee works out to of the yearly salary. Invoices brought in from the
// old invoice sheet carry the MONTHLY salary in their CTC (₹55,000 with a fee of ₹46,200 = 7% of ₹6,60,000): a salary is read as monthly when
// twelve times it is the ATS's yearly CTC, or when the fee would be over a quarter of it.
const near = (a, b) => Math.abs(a - b) <= Math.max(2, Math.abs(b) * 0.01);
function billedOf(v, ctcNow = null) {
  const amount = Number(v.amount) || 0;
  const waits = !(amount > 0) && /^FEE TO BE FILLED/.test(String(v.notes || ''));
  const gp = v.gstPercent != null ? Number(v.gstPercent) : (amount > 0 ? r2(((Number(v.gst) || 0) * 100) / amount) : 0);
  const tp = v.tdsPercent != null ? Number(v.tdsPercent) : (amount > 0 ? r2(((Number(v.tds) || 0) * 100) / amount) : 0);
  const gross = r2(amount + (Number(v.gst) || 0));
  const raw = Number(v.offeredCtc) > 0 ? Number(v.offeredCtc) : null;
  let monthly = false;
  if (raw && amount > 0) {
    if (ctcNow && near(raw * 12, ctcNow) && !near(raw, ctcNow)) monthly = true;
    else if (amount / raw > 0.25) monthly = true;
  }
  const yearly = raw ? (monthly ? raw * 12 : raw) : null;
  const stored = v.feePercent != null ? Number(v.feePercent) : null;
  const eff = yearly && amount > 0 ? r2((amount * 100) / yearly) : null;
  const fixedNote = String(v.notes || '').startsWith('Fee: ') ? String(v.notes).slice(5) : null;
  return {
    ctc: yearly, monthlySalary: monthly ? raw : null,
    feePercent: stored != null ? stored : eff, feePercentSaved: stored != null,
    basis: stored != null ? `${pct(stored)} of the yearly salary${Math.abs(stored - ONE_MONTH) < 0.005 ? " (one month's salary)" : ''}`
      : (eff != null ? `works out to ${pct(eff)} of the yearly salary${Math.abs(eff - ONE_MONTH) < 0.01 ? " (one month's salary)" : ''}` : fixedNote),
    fee: r2(amount), gstPercent: gp, gst: r2(v.gst), gross, tdsPercent: tp, tds: r2(v.tds), receive: r2(Math.max(0, gross - (Number(v.tds) || 0))), waits,
  };
}

// where the raised invoice and its agreement differ today, each with what it does to the money; tone 'red' when the invoice total is off,
// 'amber' when only the amount the client sends (TDS) is. 8.33% taken exactly or as one twelfth (₹19,992 or ₹20,000 on ₹2,40,000) is the same fee.
function checkInvoice(billed, expected, ctcNow, signed = true) {
  const out = [];
  const says = signed ? 'the agreement says' : 'the client record says (no signed agreement)';
  if (!billed || billed.waits || !expected) return out;
  const fixed = expected.feePercent == null;
  if (!fixed && billed.feePercent != null) {
    const tol = billed.feePercentSaved ? 0.005 : 0.05;
    if (Math.abs(billed.feePercent - expected.feePercent) > tol) {
      out.push({ tone: 'red', text: `Fee: the invoice took ${pct(billed.feePercent)} (${inr(billed.fee)}), ${says} ${pct(expected.feePercent)}.` });
    }
  } else if (fixed && !expected.waits && Math.abs((expected.fee || 0) - billed.fee) > 1) {
    out.push({ tone: 'red', text: `Fee: the invoice took ${inr(billed.fee)}, ${says} ${inr(expected.fee)}.` });
  }
  if (billed.ctc && ctcNow && !near(billed.ctc, ctcNow)) {
    out.push({ tone: 'red', text: `Salary: the invoice used ${inr(billed.ctc)} a year${billed.monthlySalary ? ` (${inr(billed.monthlySalary)} a month)` : ''}, the ATS now has ${inr(ctcNow)} a year.` });
  }
  if (Math.abs((billed.gstPercent || 0) - (expected.gstPercent || 0)) > 0.01) {
    out.push({ tone: 'red', text: `GST: the invoice has ${pct(billed.gstPercent || 0)}, the client's terms say ${pct(expected.gstPercent || 0)}.` });
  }
  if (Math.abs((billed.tdsPercent || 0) - (expected.tdsPercent || 0)) > 0.01) {
    out.push({ tone: 'amber', text: `TDS: the invoice takes off ${pct(billed.tdsPercent || 0)}, the client's terms say ${expected.tdsPercent ? pct(expected.tdsPercent) : 'none (TDS not marked Yes)'}.` });
  }
  return out;
}

module.exports = { termsOf, noteConflicts, noteFee, noteReplacement, periodDays, expectedFor, billedOf, checkInvoice, replacementOf, sums };
