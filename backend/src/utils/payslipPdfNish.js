// ---------------------------------------------------------------------------
// NISH TECHNOLOGIES PAYSLIP PDF (founder 2026-12-22: "these are the Nishi Technology references, this is the format for only the
// payslip" - the sample is payslip_abhilash_b_m_202611_...pdf).
//
// Used for the NISH copy only (COMPANY_KEY=nish, see payslipPdf.js); TeamLink's own payslip keeps its layout. Same payload as the
// on-screen payslip (routes/payroll.js payslipPayload), so no figure can differ - only the layout changes:
//
//   PAYSLIP NOV 2026                                          [NISH logo]
//   company name + address
//   ------------------------------------------------------------------
//   EMPLOYEE NAME
//   [ Employee Number | Date Joined | Department | Designation ]       grey heads, value row under each
//   [ Payment Mode    | UAN         | PF Number  | PAN Number  ]
//   SALARY DETAILS  (rule)
//   Payable Units: 30 Days
//   EARNINGS ............ amounts      TAXES & DEDUCTIONS ........... amounts
//   Total Earnings (A)                 Total Taxes & Deductions (B)
//   [grey box]  Net Salary Payable ( A - B )                      1,27,550.00
//               Net Salary in words   One Lakh ... Rupees Only
//   Note: All amounts displayed in this payslip are in INR
//   * This is computer generated statement, does not require signature.
//
// Helvetica (built in) and no rupee sign, as the sample: no font file is needed on the server.
// ---------------------------------------------------------------------------
const fs = require('fs');
const path = require('path');
const PDFDocument = require('pdfkit');
const { amountInWords } = require('./amountWords');

const LOGO = path.resolve(__dirname, '../../assets/nish-logo.png'); // the file NISH sent (1029 x 558, navy background)
const LOGO_SRC_W = 1029;
const LOGO_CROP = { x: 100, y: 116, w: 860, h: 322 }; // the part of the picture the sample shows (source pixels): the logo with a navy border

// the company as the sample prints it
const COMPANY = {
  name: 'NISH TECHNOLOGIES INDIA PRIVATE LIMITED',
  address: ['EMINENT PLAZA PLOT NO 140 & 141,', 'KPHB 6TH PHASE RD, K P H B PHASE 6,', 'KUKATPALLY, HYDERABAD, TELANGANA 500085'],
};

const INK = '#111111';
const BODY = '#333333';
const MUTED = '#555555';
const BORDER = '#cccccc';
const HEAD_BG = '#f2f2f2';
const BOX_BG = '#f4f4f4';
const AMBER = '#b45309';
const REG = 'Helvetica';
const BOLD = 'Helvetica-Bold';
const ITAL = 'Helvetica-Oblique';
const DASH = '—';

function money(n) {
  return (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
const show = (v) => (v === null || v === undefined || String(v).trim() === '' ? DASH : String(v));

// "2026-11" -> "NOV 2026"
function monthTitle(p) {
  if (/^\d{4}-\d{2}$/.test(String(p.month || ''))) {
    const [y, m] = p.month.split('-').map(Number);
    return `${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][m - 1]} ${y}`;
  }
  return String(p.periodLabel || p.period || '').toUpperCase();
}

// "Payable Units: 30 Days" - whole days, or a half day
function daysText(n) {
  const v = Math.round(Number(n) * 2) / 2;
  return `${Number.isInteger(v) ? v : v.toFixed(1)} Days`;
}

// The sample names its lines in full; the payroll payload uses short names. Same figures, the sample's words.
const DEDUCTION_NAMES = { PF: 'Provident Fund Employee', PT: 'Professional Tax', ESI: 'Employee ESI', TDS: 'Total Income Tax' };
const FIXED_DEDUCTIONS = ['Professional Tax', 'Provident Fund Employee', 'Total Income Tax', 'Employee ESI']; // always listed (0.00 when nothing), as the sample lists Employee ESI 0.00

// EARNINGS rows: the payload's rows, and an Arrears row (0.00) as the sample always lists one
function earningRows(p) {
  const rows = (p.earnings || []).map((r) => ({ label: r.label, amount: Number(r.amount) || 0 }));
  if (p.payMode !== 'Stipend' && !rows.some((r) => r.label === 'Arrears')) {
    const at = rows.findIndex((r) => r.label === 'Incentive');
    rows.splice(at < 0 ? rows.length : at, 0, { label: 'Arrears', amount: 0 });
  }
  return rows;
}

// TAXES & DEDUCTIONS rows: Professional Tax, PF, Income Tax, ESI first, then anything else the payroll took (unpaid days, late arrivals, an edit's
// own lines), "Other Deductions" last - as in the sample. The total is the sum of the payload's own rows, so adding the 0.00 lines changes nothing.
function deductionRows(p) {
  const rows = (p.deductions || []).map((r) => ({ label: DEDUCTION_NAMES[r.label] || r.label, amount: Number(r.amount) || 0 }));
  const take = (label) => rows.filter((r) => r.label === label).reduce((s, r) => s + r.amount, 0);
  const named = new Set([...FIXED_DEDUCTIONS, 'Other Deductions']);
  const stipend = p.payMode === 'Stipend';
  const head = stipend ? [] : FIXED_DEDUCTIONS.map((label) => ({ label, amount: take(label) }));
  const middle = rows.filter((r) => !named.has(r.label) || (stipend && r.label !== 'Other Deductions'));
  const other = take('Other Deductions');
  const tail = stipend && !other ? [] : [{ label: 'Other Deductions', amount: other }];
  return [...head, ...middle.filter((r) => !head.some((h) => h.label === r.label)), ...tail];
}

// Writes the PDF for one payslip payload to `out` (an HTTP response or a file stream). opts.compress = false is for tests that read the text.
function renderPayslipNish(p, out, opts = {}) {
  const e = p.employee || {};
  const doc = new PDFDocument({
    size: 'A4',
    margin: 0,
    compress: opts.compress !== false,
    info: {
      Title: `Payslip ${monthTitle(p)} - ${e.name || ''}`,
      Author: COMPANY.name,
      Subject: `Payslip for ${monthTitle(p)}`,
    },
  });
  doc.pipe(out);

  const X = 40;
  const W = doc.page.width - 2 * X; // 515.28

  const text = (t, x, y, { size = 10, font = REG, color = BODY, width, align = 'left' } = {}) => {
    doc.font(font).fontSize(size).fillColor(color).text(String(t), x, y, { width: width === undefined ? W : width, align, lineBreak: false });
  };
  // one line of text vertically centred on yMid, shrunk (never wrapped) until it fits `w`
  const fitted = (t, x, yMid, w, { size = 10, font = REG, color = BODY, align = 'left' } = {}) => {
    let s = size;
    doc.font(font).fontSize(s);
    while (s > 6.5 && doc.widthOfString(String(t)) > w) { s -= 0.5; doc.fontSize(s); }
    const lh = doc.currentLineHeight();
    doc.fillColor(color).text(String(t), x, yMid - lh / 2, { width: w, align, lineBreak: false, ellipsis: true });
  };
  const rule = (y, w = 1) => doc.lineWidth(w).strokeColor(INK).moveTo(X, y).lineTo(X + W, y).stroke();

  // Calculated but not approved yet: said at the very top, as on TeamLink's payslip
  if (p.provisional) {
    text('PROVISIONAL PAYSLIP - calculated, not yet approved. The figures can still change until payroll is approved.', X, 11,
      { size: 8.5, font: BOLD, color: AMBER, align: 'center' });
  }

  // --- Title, company, logo --------------------------------------------------
  text(`PAYSLIP ${monthTitle(p)}`, X, 28, { size: 19, font: BOLD, color: INK });
  text(COMPANY.name, X, 54.5, { size: 10.5, font: BOLD, color: INK, width: W - 170 });
  COMPANY.address.forEach((line, i) => text(line, X, 70 + i * 14.4, { size: 10.5, color: BODY, width: W - 170 }));
  if (fs.existsSync(LOGO)) {
    try {
      const bw = 152;
      const bh = (bw * LOGO_CROP.h) / LOGO_CROP.w;
      const k = bw / LOGO_CROP.w;
      const bx = X + W - bw;
      const by = 28;
      doc.save();
      doc.rect(bx, by, bw, bh).clip();
      doc.image(LOGO, bx - LOGO_CROP.x * k, by - LOGO_CROP.y * k, { width: LOGO_SRC_W * k });
      doc.restore();
    } catch { /* the company name beside it stands in */ }
  }
  rule(121);

  // --- Employee ---------------------------------------------------------------
  text(show(e.name).toUpperCase(), X, 133.4, { size: 11, font: BOLD, color: INK });

  // a two-row table: grey heading cells, value cells under them
  const gridAt = (y, cols, widths, headH, valH) => {
    let x = X;
    cols.forEach(([head, value], i) => {
      const w = widths[i] * W;
      doc.lineWidth(0.6).strokeColor(BORDER);
      doc.rect(x, y, w, headH).fillAndStroke(HEAD_BG, BORDER);
      doc.rect(x, y + headH, w, valH).stroke();
      fitted(head, x + 6, y + headH / 2 + 0.8, w - 12, { size: 9, font: BOLD, color: INK });
      fitted(show(value), x + 6, y + headH + valH / 2 + 0.8, w - 12, { size: 9, color: MUTED });
      x += w;
    });
    return y + headH + valH;
  };
  let y = gridAt(148.5, [
    ['Employee Number', e.employeeCode],
    ['Date Joined', e.dateOfJoiningIso || e.dateOfJoining],
    ['Department', e.department],
    ['Designation', e.designation],
  ], [0.306, 0.21, 0.205, 0.279], 19.6, 21.3);
  y = gridAt(y + 3.4, [
    ['Payment Mode', 'Bank Transfer'],
    ['UAN', e.uanNumber],
    ['PF Number', e.pfNumber],
    ['PAN Number', e.panNumber],
  ], [0.22, 0.21, 0.375, 0.195], 19.6, 22.2);

  // --- Salary details ---------------------------------------------------------
  text('SALARY DETAILS', X, y + 15.4, { size: 10.5, font: BOLD, color: INK });
  rule(y + 26);
  const units = p.daysWorked != null ? p.daysWorked : p.workingDays;
  if (units != null) text(`Payable Units: ${daysText(units)}`, X, y + 34.2, { size: 10, color: INK });

  const colY = y + 51.5;
  const LX = X + 2.6; const LA = X + 280; // left column: label start, amount's right edge
  const RX = X + 286; const RA = X + W - 1.8; // right column
  text('EARNINGS', LX, colY + 3.4, { size: 10.5, font: BOLD, color: INK, width: 200 });
  text('TAXES & DEDUCTIONS', RX, colY + 3.4, { size: 10.5, font: BOLD, color: INK, width: 200 });

  const earn = earningRows(p);
  const ded = deductionRows(p);
  const PITCH = 16.4;
  let rowMid = colY + 24.2; // centre of the first row
  const amountAt = (value, rightEdge, mid, bold) => fitted(money(value), rightEdge - 90, mid, 90, { size: 10, font: bold ? BOLD : REG, color: bold ? INK : BODY, align: 'right' });
  const rows = Math.max(earn.length, ded.length);
  for (let i = 0; i < rows; i += 1) {
    if (earn[i]) { fitted(earn[i].label, LX, rowMid, LA - LX - 92, { size: 10, color: BODY }); amountAt(earn[i].amount, LA, rowMid); }
    if (ded[i]) { fitted(ded[i].label, RX, rowMid, RA - RX - 92, { size: 10, color: BODY }); amountAt(ded[i].amount, RA, rowMid); }
    rowMid += PITCH;
  }
  // totals, on the row after the longer list
  fitted('Total Earnings (A)', LX, rowMid, LA - LX - 92, { size: 10, font: BOLD, color: INK });
  amountAt(p.gross, LA, rowMid, true);
  fitted('Total Taxes & Deductions (B)', RX, rowMid, RA - RX - 92, { size: 10, font: BOLD, color: INK });
  amountAt(p.totalDeductions, RA, rowMid, true);

  // --- Net salary box ----------------------------------------------------------
  const boxY = rowMid + 20.1;
  const boxH = 58;
  doc.rect(X, boxY, W, boxH).fill(BOX_BG);
  fitted('Net Salary Payable ( A - B )', X + 12, boxY + 16.2, 250, { size: 10, color: INK });
  fitted(money(p.netPay), X + W - 13.6 - 140, boxY + 16.2, 140, { size: 10.5, font: BOLD, color: INK, align: 'right' });
  fitted('Net Salary in words', X + 12, boxY + 38.4, 110, { size: 10, color: INK });
  fitted(amountInWords(p.netPay), X + 130, boxY + 38.4, W - 130 - 14, { size: 10, font: BOLD, color: INK });

  // --- Notes -------------------------------------------------------------------
  let ny = boxY + boxH + 14.5;
  text('Note:', X, ny, { size: 9.5, font: BOLD, color: INK, width: 40 });
  text('All amounts displayed in this payslip are in INR', X + 31, ny, { size: 9.5, font: ITAL, color: INK, width: W - 31 });
  ny += 18;
  text(p.provisional
    ? '* Provisional: this becomes your payslip once payroll is approved. Check with HR if anything looks wrong.'
    : '* This is computer generated statement, does not require signature.', X, ny, { size: 9.5, font: ITAL, color: INK });
  // Absent without leave: plain words under the notes (the rupees are inside the unpaid days line)
  if (p.absentNoLeave) {
    const a = p.absentNoLeave;
    const dates = [...(a.dates || []), ...(a.halfDates || [])].join(', ');
    ny += 18;
    doc.font(REG).fontSize(9).fillColor(INK)
      .text(`${a.text} - Rs.${money(a.amount)} (inside the unpaid days amount).${dates ? ` Dates: ${dates}.` : ''}`, X, ny, { width: W, align: 'left' });
  }

  doc.end();
  return doc;
}

// The same sheet as DATA, for the on-screen payslip (View / Print) in the NISH copy: the rows, names, words and notes are worked out here once,
// so the screen and the PDF above can never differ. Pure.
function screenModel(p) {
  const e = p.employee || {};
  const units = p.daysWorked != null ? p.daysWorked : p.workingDays;
  return {
    title: `PAYSLIP ${monthTitle(p)}`,
    companyName: COMPANY.name,
    companyAddress: COMPANY.address.slice(),
    employeeName: show(e.name).toUpperCase(),
    grid1: [
      ['Employee Number', show(e.employeeCode)],
      ['Date Joined', show(e.dateOfJoiningIso || e.dateOfJoining)],
      ['Department', show(e.department)],
      ['Designation', show(e.designation)],
    ],
    grid2: [
      ['Payment Mode', 'Bank Transfer'],
      ['UAN', show(e.uanNumber)],
      ['PF Number', show(e.pfNumber)],
      ['PAN Number', show(e.panNumber)],
    ],
    unitsText: units != null ? `Payable Units: ${daysText(units)}` : null,
    earnings: earningRows(p),
    deductions: deductionRows(p),
    totalEarnings: Number(p.gross) || 0,
    totalDeductions: Number(p.totalDeductions) || 0,
    netPay: Number(p.netPay) || 0,
    netInWords: amountInWords(p.netPay),
    notes: [
      'All amounts displayed in this payslip are in INR',
      p.provisional
        ? '* Provisional: this becomes your payslip once payroll is approved. Check with HR if anything looks wrong.'
        : '* This is computer generated statement, does not require signature.',
    ],
  };
}

module.exports = { renderPayslipNish, screenModel, earningRows, deductionRows, monthTitle, COMPANY };
